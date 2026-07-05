// api/admin-students.js — admin-only student management (Vercel serverless).
// Creates real login accounts (email + password) and manages student profiles,
// parent details, enrollment and progress. Uses the Supabase service-role key,
// which stays server-side ONLY. Every request is authorised: the caller must
// present their Supabase access token AND be an admin (profiles.is_admin).
//
// Required Vercel env vars:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//
// No npm dependencies — talks to the Supabase Auth Admin + REST APIs via fetch.

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function json(res, code, body) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (_) { return {}; } }
  return await new Promise((resolve) => {
    let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch (_) { resolve({}); } });
  });
}
// Supabase REST (PostgREST) helper — service role, bypasses RLS.
async function rest(path, { method = 'GET', body, prefer } = {}) {
  const h = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
  if (prefer) h.Prefer = prefer;
  const r = await fetch(`${URL}/rest/v1/${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch (_) { d = t; }
  if (!r.ok) throw new Error((d && d.message) || `REST ${r.status}`);
  return d;
}
// Supabase Auth Admin helper.
async function authAdmin(path, { method = 'POST', body } = {}) {
  const r = await fetch(`${URL}/auth/v1/admin/${path}`, {
    method, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch (_) { d = t; }
  if (!r.ok) throw new Error((d && (d.msg || d.message || d.error_description)) || `Auth ${r.status}`);
  return d;
}

module.exports = async function handler(req, res) {
  if (!URL || !KEY) return json(res, 500, { error: 'Server not configured: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.' });
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST.' });

  // --- authorise: caller must be a signed-in admin ---
  const auth = req.headers.authorization || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return json(res, 401, { error: 'Sign in first.' });
  let caller;
  try {
    const r = await fetch(`${URL}/auth/v1/user`, { headers: { apikey: KEY, Authorization: `Bearer ${token}` } });
    if (!r.ok) throw 0; caller = await r.json();
  } catch (_) { return json(res, 401, { error: 'Invalid session.' }); }
  try {
    const p = await rest(`profiles?id=eq.${caller.id}&select=is_admin`);
    if (!p || !p[0] || !p[0].is_admin) return json(res, 403, { error: 'Admins only.' });
  } catch (e) { return json(res, 500, { error: String(e.message || e) }); }

  const body = await readBody(req);
  const action = body.action;
  try {
    if (action === 'list') {
      const [profiles, enrollments, progress, results] = await Promise.all([
        rest('profiles?select=*&order=enrolled_at.desc'),
        rest('enrollments?select=*'),
        rest('lesson_progress?select=user_id,course_id,lesson_id,completed_at'),
        rest('test_results?select=user_id,test_key,percent,taken_at'),
      ]);
      return json(res, 200, { profiles, enrollments, progress, results });
    }

    if (action === 'create') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(res, 400, { error: 'Enter a valid email.' });
      if (password.length < 6) return json(res, 400, { error: 'Password must be at least 6 characters.' });
      const user = await authAdmin('users', { body: { email, password, email_confirm: true } });
      const prof = profileFields(body); prof.id = user.id; prof.email = email;
      await rest('profiles?on_conflict=id', { method: 'POST', body: prof, prefer: 'resolution=merge-duplicates,return=minimal' });
      await enroll(user.id, email, body.course_ids || []);
      return json(res, 200, { ok: true, id: user.id });
    }

    if (action === 'update') {
      const id = body.id; if (!id) return json(res, 400, { error: 'Missing student id.' });
      if (body.password) {
        if (String(body.password).length < 6) return json(res, 400, { error: 'Password must be at least 6 characters.' });
        await authAdmin(`users/${id}`, { method: 'PUT', body: { password: String(body.password) } });
      }
      const prof = profileFields(body);
      if (Object.keys(prof).length) await rest(`profiles?id=eq.${id}`, { method: 'PATCH', body: prof, prefer: 'return=minimal' });
      if (Array.isArray(body.course_ids) && body.email) await reconcileEnrollments(String(body.email).toLowerCase(), body.course_ids);
      return json(res, 200, { ok: true });
    }

    if (action === 'delete') {
      const id = body.id, email = String(body.email || '').toLowerCase();
      if (!id) return json(res, 400, { error: 'Missing student id.' });
      if (email) await rest(`enrollments?student_email=eq.${encodeURIComponent(email)}`, { method: 'DELETE', prefer: 'return=minimal' });
      await authAdmin(`users/${id}`, { method: 'DELETE' }); // profile cascades on auth user delete
      return json(res, 200, { ok: true });
    }

    return json(res, 400, { error: 'Unknown action.' });
  } catch (e) {
    return json(res, 500, { error: String(e.message || e) });
  }
};

// Whitelist the profile fields an admin may set (never is_admin here).
function profileFields(b) {
  const out = {};
  ['full_name', 'phone', 'grade', 'school', 'parent_name', 'parent_email', 'parent_phone', 'status', 'fee_status', 'notes', 'tags']
    .forEach((k) => { if (b[k] !== undefined) out[k] = b[k]; });
  return out;
}
async function enroll(userId, email, courseIds) {
  for (const cid of courseIds) {
    try { await rest('enrollments', { method: 'POST', body: { course_id: cid, student_email: email, status: 'active' }, prefer: 'return=minimal' }); }
    catch (e) { if (!/duplicate|unique/i.test(String(e.message))) throw e; }
  }
}
async function reconcileEnrollments(email, courseIds) {
  const cur = await rest(`enrollments?student_email=eq.${encodeURIComponent(email)}&select=id,course_id`);
  const have = new Set((cur || []).map((e) => e.course_id));
  const want = new Set(courseIds.map(Number));
  for (const e of cur || []) if (!want.has(e.course_id)) await rest(`enrollments?id=eq.${e.id}`, { method: 'DELETE', prefer: 'return=minimal' });
  for (const cid of want) if (!have.has(cid)) await enroll(null, email, [cid]);
}

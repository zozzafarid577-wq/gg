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

// Invite emails ("complete your information") go out through Brevo:
//   BREVO_API_KEY, SENDER_EMAIL, SENDER_NAME   (optional SITE_URL, default https://gcourses.site)
// Without BREVO_API_KEY the student is still created and the sign-in link is
// returned to the admin to share by hand.

const crypto = require('crypto');
const URL = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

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
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      return json(res, 401, { error: `Invalid session (${r.status}). ${diagnose(token, t)}` });
    }
    caller = await r.json();
  } catch (e) { return json(res, 401, { error: `Invalid session — could not reach Supabase at ${URL || '(SUPABASE_URL empty)'}: ${e.message || e}` }); }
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
      if (password && password.length < 6) return json(res, 400, { error: 'Password must be at least 6 characters.' });
      // No password given → a random one; the student sets their own from the invite link.
      const pw = password || crypto.randomBytes(18).toString('base64url');
      const user = await authAdmin('users', { body: { email, password: pw, email_confirm: true } });
      const prof = profileFields(body); prof.id = user.id; prof.email = email;
      await rest('profiles?on_conflict=id', { method: 'POST', body: prof, prefer: 'resolution=merge-duplicates,return=minimal' });
      await enroll(user.id, email, body.course_ids || []);
      let invite = null;
      if (body.send_invite !== false) invite = await sendInvite(req, user.id, email, prof.full_name);
      return json(res, 200, { ok: true, id: user.id, invite });
    }

    if (action === 'invite') {
      const id = body.id, email = String(body.email || '').trim().toLowerCase();
      if (!id || !email) return json(res, 400, { error: 'Missing student.' });
      const invite = await sendInvite(req, id, email, body.full_name);
      return json(res, 200, { ok: true, invite });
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
  ['full_name', 'phone', 'grade', 'school', 'parent_name', 'parent_email', 'parent_phone', 'status', 'fee_status', 'notes', 'tags', 'batch']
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

// ---- invite: one-click sign-in link → portal "Complete your information" ----
// Where the invite link lands. Only a public https address is trusted — never
// localhost — so a stray SITE_URL or a local admin session can't break invites.
function siteUrl(req) {
  const ok = (u) => /^https:\/\/[^/]+$/.test(u) && !/localhost|127\.0\.0\.1|\.local\b/i.test(u);
  const env = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (ok(env)) return env;
  const o = String((req.headers && req.headers.origin) || '').replace(/\/+$/, '');
  if (ok(o) && !/\.vercel\.app$/i.test(o)) return o;
  return 'https://gcourses.site';
}
function escHtml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function inviteHtml(site, name, link) {
  const hi = name ? `Hi ${escHtml(String(name).split(' ')[0])},` : 'Hi there,';
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f3e7f3;font-family:Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3e7f3;padding:28px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fdfafd;border-radius:13px;overflow:hidden;box-shadow:0 10px 40px rgba(160,80,159,0.15);">
      <tr><td style="background:linear-gradient(135deg,#a0509f,#6b3569);padding:28px 32px;text-align:center;">
        <img src="${site}/gcourses-logo.png" alt="Gcourses" height="42" style="height:42px;display:inline-block;" />
        <div style="color:#f3e7f3;font-size:13px;letter-spacing:0.08em;margin-top:8px;">WELCOME TO YOUR STUDENT PORTAL</div>
      </td></tr>
      <tr><td style="padding:30px 32px 10px;">
        <p style="margin:0 0 14px;font-size:16px;color:#2e1a2e;">${hi}</p>
        <p style="margin:0 0 14px;font-size:15px;color:#6b3569;line-height:1.6;">Your Gcourses account is ready. Tap the button below to sign in, complete your information and choose your password — then your courses are waiting for you.</p>
      </td></tr>
      <tr><td style="padding:8px 32px 26px;">
        <a href="${link}" style="display:inline-block;background:#a0509f;color:#fff;text-decoration:none;font-size:14px;font-weight:600;padding:13px 28px;border-radius:100px;">Complete my information →</a>
        <p style="margin:18px 0 0;font-size:12px;color:#8a6a88;line-height:1.6;">This link works once and expires soon. If it has expired, open <a href="${site}/portal.html" style="color:#a0509f;">${site.replace(/^https?:\/\//, '')}/portal.html</a> and choose “Email me a sign-in link”.</p>
      </td></tr>
      <tr><td style="background:#3b1a3a;padding:16px 32px;text-align:center;">
        <div style="color:#dab5d5;font-size:12px;">Study with Gigi · Gcourses</div>
      </td></tr>
    </table>
  </td></tr></table></body></html>`;
}
async function sendInvite(req, userId, email, name) {
  const site = siteUrl(req);
  const d = await authAdmin('generate_link', { body: { type: 'magiclink', email, redirect_to: `${site}/portal.html?welcome=1` } });
  // Link straight to the portal with the one-time token hash; the portal signs the
  // student in itself (verifyOtp), so Supabase's Site URL / redirect list can't send
  // them anywhere else (e.g. localhost).
  const hashed = d && (d.hashed_token || (d.properties && d.properties.hashed_token));
  const link = hashed
    ? `${site}/portal.html?welcome=1&th=${encodeURIComponent(hashed)}`
    : ((d && (d.action_link || (d.properties && d.properties.action_link))) || '');
  if (!link) throw new Error('Could not create the sign-in link.');
  try { await rest(`profiles?id=eq.${userId}`, { method: 'PATCH', body: { invited_at: new Date().toISOString() }, prefer: 'return=minimal' }); } catch (_) {}
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, link, reason: 'BREVO_API_KEY is not set — share this link with the student yourself.' };
  const SENDER_EMAIL = process.env.SENDER_EMAIL || 'gigiimofarid@gmail.com';
  const SENDER_NAME = process.env.SENDER_NAME || 'Gcourses · Gigi';
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: SENDER_NAME, email: SENDER_EMAIL },
      to: [{ email, name: name || undefined }],
      replyTo: { email: SENDER_EMAIL, name: SENDER_NAME },
      subject: 'Your Gcourses portal is ready — complete your information',
      htmlContent: inviteHtml(site, name, link),
    }),
  });
  if (!r.ok) return { sent: false, link, reason: 'Email failed (' + r.status + ') — share this link with the student yourself.' };
  return { sent: true };
}

// Explain an auth failure in plain words (most often: env vars point at another project).
function diagnose(token, body) {
  let tokenRef = '';
  try {
    const p = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString());
    const m = String(p.iss || '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/);
    tokenRef = m ? m[1] : '';
  } catch (_) {}
  const envRef = (URL.match(/https:\/\/([a-z0-9]+)\.supabase\.co/) || [])[1] || '';
  let keyRef = '';
  try { keyRef = JSON.parse(Buffer.from(KEY.split('.')[1], 'base64url').toString()).ref || ''; } catch (_) {}
  if (tokenRef && envRef && tokenRef !== envRef)
    return `SUPABASE_URL in Vercel is project "${envRef}" but the portal signs in to "${tokenRef}". Set SUPABASE_URL=https://${tokenRef}.supabase.co and that project's service_role key, then redeploy.`;
  if (keyRef && envRef && keyRef !== envRef)
    return `SUPABASE_SERVICE_ROLE_KEY belongs to project "${keyRef}", not "${envRef}". Copy the service_role key from the right project (Supabase → Settings → API), then redeploy.`;
  if (/expired/i.test(body)) return 'Your login expired — log out and back in.';
  return 'Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel (same project as the portal), then redeploy. ' + String(body || '').slice(0, 160);
}

-- ============================================================================
-- Student records — richer profiles for the admin's student management.
-- Run ONCE in Supabase → SQL Editor (idempotent, safe to re-run).
-- Depends on: public.profiles, public.enrollments, public.is_admin() (portal-v2).
-- ============================================================================

-- 1. Extend profiles with contact / parent / enrollment metadata.
alter table public.profiles add column if not exists full_name    text;
alter table public.profiles add column if not exists phone        text;
alter table public.profiles add column if not exists grade        text;   -- grade / year
alter table public.profiles add column if not exists school       text;
alter table public.profiles add column if not exists parent_name  text;
alter table public.profiles add column if not exists parent_email text;
alter table public.profiles add column if not exists parent_phone text;
alter table public.profiles add column if not exists status       text default 'active';  -- active | paused
alter table public.profiles add column if not exists fee_status   text default 'unpaid';  -- paid | partial | unpaid
alter table public.profiles add column if not exists notes        text;
alter table public.profiles add column if not exists tags         text;
alter table public.profiles add column if not exists enrolled_at  timestamptz default now();

-- 2. profiles RLS: a user sees/edits their own row; admins see/edit everyone.
--    (The admin serverless function uses the service role and bypasses RLS;
--     these policies cover any direct client reads.)
alter table public.profiles enable row level security;
drop policy if exists "profiles self or admin read" on public.profiles;
create policy "profiles self or admin read" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_admin());
drop policy if exists "profiles self or admin write" on public.profiles;
create policy "profiles self or admin write" on public.profiles
  for update to authenticated using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- 3. enrollments: add status + timestamp (id / course_id / student_email exist).
alter table public.enrollments add column if not exists status      text default 'active';
alter table public.enrollments add column if not exists enrolled_at timestamptz default now();

-- 4. Let admins read all enrollments / progress / results for the student table.
alter table public.enrollments enable row level security;
drop policy if exists "enroll admin read" on public.enrollments;
create policy "enroll admin read" on public.enrollments
  for select to authenticated using (public.is_admin() or lower(student_email) = lower((select email from public.profiles where id = auth.uid())));

-- ============================================================================
-- Accounts (email + password) are created by the admin through the serverless
-- function api/admin-students.js, which uses the Supabase service-role key.
-- Set these environment variables in Vercel (Project → Settings → Environment):
--   SUPABASE_URL                = https://<project-ref>.supabase.co
--   SUPABASE_SERVICE_ROLE_KEY   = <service_role secret from Supabase → API>
-- NEVER expose the service-role key in client code.
-- ============================================================================

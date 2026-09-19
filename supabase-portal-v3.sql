-- ============================================================================
-- Gcourses Portal — Schema v3: batches, student self-onboarding, assignments.
-- Run ONCE in Supabase → SQL Editor, AFTER supabase-portal-v2.sql and
-- supabase-students.sql. Idempotent (safe to re-run).
--
--   1. profiles.batch / profile_completed / invited_at
--   2. Guard: a student can edit their own profile but NEVER make themselves admin
--   3. submissions table — "Test Your Knowledge" work students hand in
--   4. "submissions" storage bucket (private) — each student writes only to
--      their own folder; admins read everything
-- ============================================================================

-- 1. Profile additions -------------------------------------------------------
alter table public.profiles add column if not exists batch             text;
alter table public.profiles add column if not exists profile_completed boolean default false;
alter table public.profiles add column if not exists invited_at        timestamptz;

-- Existing students who already have a name on file count as "completed".
update public.profiles set profile_completed = true
  where coalesce(profile_completed, false) = false and coalesce(full_name, '') <> '';

-- 2. Privilege guard ---------------------------------------------------------
-- The "profiles self or admin write" policy lets a student update their own row
-- (needed for the "Complete your information" form). This trigger stops a
-- non-admin from flipping admin-only columns on their own row.
create or replace function public.profiles_guard()
  returns trigger language plpgsql security definer
  set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.is_admin   := old.is_admin;
    new.email      := old.email;
    new.status     := old.status;
    new.fee_status := old.fee_status;
    new.notes      := old.notes;
    new.tags       := old.tags;
    new.batch      := old.batch;
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.profiles_guard();

-- 3. Submissions ------------------------------------------------------------
create table if not exists public.submissions (
  id           bigint generated always as identity primary key,
  user_id      uuid references auth.users on delete cascade,
  user_email   text,
  course_id    bigint references public.courses(id) on delete cascade,
  lesson_id    text not null,
  lesson_title text default '',
  file_path    text not null,              -- path inside the "submissions" bucket
  file_name    text default '',
  kind         text default 'upload',      -- 'annotated' (solved in the portal) | 'upload'
  status       text default 'submitted',   -- 'submitted' | 'reviewed'
  score        text default '',            -- free text, e.g. "18/20" or "90%"
  feedback     text default '',
  submitted_at timestamptz not null default now(),
  reviewed_at  timestamptz
);
alter table public.submissions enable row level security;
create index if not exists submissions_user_idx   on public.submissions (user_id);
create index if not exists submissions_lesson_idx on public.submissions (course_id, lesson_id);

drop policy if exists "subm insert own" on public.submissions;
create policy "subm insert own" on public.submissions
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "subm read own or admin" on public.submissions;
create policy "subm read own or admin" on public.submissions
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "subm admin update" on public.submissions;
create policy "subm admin update" on public.submissions
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "subm delete own unreviewed or admin" on public.submissions;
create policy "subm delete own unreviewed or admin" on public.submissions
  for delete to authenticated using (public.is_admin() or (user_id = auth.uid() and status = 'submitted'));

-- 4. Storage bucket for submitted work (private: read via signed URLs) -------
insert into storage.buckets (id, name, public)
values ('submissions', 'submissions', false)
on conflict (id) do update set public = false;

-- Files live at  <user_id>/<lesson_id>/<timestamp>-<name>
drop policy if exists "submissions own insert" on storage.objects;
create policy "submissions own insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'submissions' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "submissions own or admin read" on storage.objects;
create policy "submissions own or admin read" on storage.objects
  for select to authenticated
  using (bucket_id = 'submissions' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

drop policy if exists "submissions own or admin delete" on storage.objects;
create policy "submissions own or admin delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'submissions' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- ============================================================================
-- Also (one-time, in the Supabase dashboard — not SQL):
--   Authentication → URL Configuration → Redirect URLs: add
--     https://gcourses.site/portal.html
--   so the "complete your information" link in the invite email lands on the portal.
-- ============================================================================

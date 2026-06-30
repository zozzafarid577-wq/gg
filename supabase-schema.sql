-- ============================================================================
-- Gcourses Portal — full schema (run once after restoring/creating the project)
-- Supabase dashboard → SQL Editor → New query → paste ALL of this → Run.
-- Recreates everything portal.html needs: profiles, courses, enrollments,
-- the new-user trigger, the is_admin() helper, and all RLS policies.
-- ============================================================================

-- 1) profiles: one row per user, with an is_admin flag -----------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  is_admin boolean default false,
  created_at timestamptz default now()
);
alter table public.profiles enable row level security;

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select using (auth.uid() = id);

-- auto-create a profile on signup; the listed emails become admins
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, email, is_admin)
  values (
    new.id,
    new.email,
    lower(new.email) in ('gigiimofarid@gmail.com','gcourrrses@gmail.com')
  );
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2) is_admin() helper (security definer avoids RLS recursion) ---------------
create or replace function public.is_admin()
  returns boolean language sql security definer stable
  set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- 3) courses: each row = one course, modules/lessons live in `data` ----------
create table if not exists public.courses (
  id bigint generated always as identity primary key,
  title text not null default 'Untitled course',
  intro text default '',
  data jsonb not null default '{"modules":[]}'::jsonb,
  sort int default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table public.courses enable row level security;

-- 4) enrollments: which student email belongs to which course ----------------
create table if not exists public.enrollments (
  id bigint generated always as identity primary key,
  course_id bigint references public.courses(id) on delete cascade,
  student_email text not null,
  created_at timestamptz default now(),
  unique (course_id, student_email)
);
alter table public.enrollments enable row level security;
create index if not exists enrollments_email_idx on public.enrollments (lower(student_email));

-- 5) policies ----------------------------------------------------------------
-- courses
drop policy if exists "courses admin all" on public.courses;
create policy "courses admin all" on public.courses for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "courses student read" on public.courses;
create policy "courses student read" on public.courses for select to authenticated
  using (
    public.is_admin()
    or exists (select 1 from public.enrollments e
               where e.course_id = courses.id
               and lower(e.student_email) = lower(coalesce(auth.jwt() ->> 'email','')))
  );

-- enrollments
drop policy if exists "enroll admin all" on public.enrollments;
create policy "enroll admin all" on public.enrollments for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "enroll student read own" on public.enrollments;
create policy "enroll student read own" on public.enrollments for select to authenticated
  using (lower(student_email) = lower(coalesce(auth.jwt() ->> 'email','')));

-- let admins list every student (Students tab)
drop policy if exists "profiles admin read all" on public.profiles;
create policy "profiles admin read all" on public.profiles for select to authenticated
  using (public.is_admin());

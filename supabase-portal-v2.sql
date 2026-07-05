-- ============================================================================
-- Gcourses Portal — Schema v2 (source-of-truth additions)
-- Run ONCE in Supabase → SQL Editor, AFTER supabase-schema.sql.
-- Idempotent: safe to re-run. Adds four tables + RLS:
--   question_banks   all test questions (so tests load from the DB, not inline)
--   annotations      teacher freehand drawings per question (admin draws, students see)
--   test_results     every student's test scores (admin can see them all)
--   lesson_progress  durable per-student lesson completion (replaces localStorage)
-- Depends on: public.profiles, public.courses  (from earlier setup)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. Prerequisites — make this script self-sufficient (safe if already present)
--    Ensures profiles.is_admin exists and the is_admin() helper is defined,
--    so the policies below never fail with "column is_admin does not exist".
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  is_admin boolean default false,
  created_at timestamptz default now()
);
alter table public.profiles add column if not exists is_admin boolean default false;

create or replace function public.is_admin()
  returns boolean language sql security definer stable
  set search_path = public as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()), false);
$$;

-- ---------------------------------------------------------------------------
-- 1. question_banks — one row per module test, questions as JSON
-- ---------------------------------------------------------------------------
create table if not exists public.question_banks (
  module_key text primary key,                 -- e.g. 'ch1-m1-evolution'
  title      text not null default '',
  questions  jsonb not null default '[]'::jsonb, -- [{id,q,opts[],a,ex,needs_review}]
  updated_at timestamptz not null default now()
);
alter table public.question_banks enable row level security;

-- any logged-in user may read the questions (needed to sit a test)
drop policy if exists "qbank read" on public.question_banks;
create policy "qbank read" on public.question_banks
  for select to authenticated using (true);

-- only admins may create/edit/delete question banks
drop policy if exists "qbank admin write" on public.question_banks;
create policy "qbank admin write" on public.question_banks
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- 2. annotations — teacher freehand marks on a specific question
--    (SVG strokes stored as JSON). Admins draw; every student can read them.
-- ---------------------------------------------------------------------------
create table if not exists public.annotations (
  id          bigint generated always as identity primary key,
  test_key    text not null,                    -- e.g. 'evolution' (revision.html ?t=)
  question_id text not null,                     -- stable per-question id
  author_id   uuid references auth.users on delete cascade,
  strokes     jsonb not null default '[]'::jsonb,-- [{d:"M..",color,width}] SVG paths
  note        text default '',                   -- optional typed caption
  updated_at  timestamptz not null default now(),
  unique (test_key, question_id, author_id)
);
alter table public.annotations enable row level security;
create index if not exists annotations_q_idx on public.annotations (test_key, question_id);

-- students (any authenticated user) can read teacher annotations
drop policy if exists "annot read" on public.annotations;
create policy "annot read" on public.annotations
  for select to authenticated using (true);

-- only admins can write, and only rows they author
drop policy if exists "annot admin insert" on public.annotations;
create policy "annot admin insert" on public.annotations
  for insert to authenticated with check (public.is_admin() and author_id = auth.uid());
drop policy if exists "annot admin update" on public.annotations;
create policy "annot admin update" on public.annotations
  for update to authenticated using (public.is_admin() and author_id = auth.uid())
  with check (public.is_admin() and author_id = auth.uid());
drop policy if exists "annot admin delete" on public.annotations;
create policy "annot admin delete" on public.annotations
  for delete to authenticated using (public.is_admin() and author_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 3. test_results — one row per completed test attempt
-- ---------------------------------------------------------------------------
create table if not exists public.test_results (
  id         bigint generated always as identity primary key,
  user_id    uuid references auth.users on delete cascade,
  user_email text,
  test_key   text not null,
  score      int  not null default 0,
  total      int  not null default 0,
  percent    numeric(5,2) not null default 0,
  answers    jsonb not null default '[]'::jsonb,  -- chosen option per question
  duration_seconds int default 0,
  taken_at   timestamptz not null default now()
);
alter table public.test_results enable row level security;
create index if not exists test_results_user_idx on public.test_results (user_id);
create index if not exists test_results_test_idx on public.test_results (test_key);

-- a student may insert and read their OWN results; admins read everyone's
drop policy if exists "results insert own" on public.test_results;
create policy "results insert own" on public.test_results
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "results read own or admin" on public.test_results;
create policy "results read own or admin" on public.test_results
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------------
-- 4. lesson_progress — durable per-lesson completion (server-side)
-- ---------------------------------------------------------------------------
create table if not exists public.lesson_progress (
  id         bigint generated always as identity primary key,
  user_id    uuid references auth.users on delete cascade,
  user_email text,
  course_id  bigint references public.courses(id) on delete cascade,
  lesson_id  text not null,
  completed_at timestamptz not null default now(),
  unique (user_id, course_id, lesson_id)
);
alter table public.lesson_progress enable row level security;
create index if not exists lesson_progress_user_idx on public.lesson_progress (user_id);

-- a student manages their OWN progress; admins can read all of it
drop policy if exists "progress upsert own" on public.lesson_progress;
create policy "progress upsert own" on public.lesson_progress
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "progress delete own" on public.lesson_progress;
create policy "progress delete own" on public.lesson_progress
  for delete to authenticated using (user_id = auth.uid());
drop policy if exists "progress read own or admin" on public.lesson_progress;
create policy "progress read own or admin" on public.lesson_progress
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- ============================================================================
-- Done. Question banks are seeded separately by supabase-seed-questions.sql
-- (generated from the OCR'd Test-Your-Knowledge banks).
-- ============================================================================

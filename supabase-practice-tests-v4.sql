-- ============================================================================
-- Gcourses Portal — v4: how a practice test is sat
-- Run ONCE in Supabase → SQL Editor, AFTER supabase-portal-v2.sql.
-- Idempotent: safe to re-run.
--
-- Two settings per test, both set in Manage → Practice tests:
--   test_mode      'practice' — every question on one page, answer in any order
--                  'mock'     — one question at a time, like the real exam
--   time_limit_min  minutes on the clock; NULL = untimed (the clock counts up)
--
-- Until this has been run, the portal still saves tests — it just cannot keep
-- the mode or the time limit, and says so.
-- ============================================================================

alter table public.question_banks add column if not exists test_mode text not null default 'practice';
alter table public.question_banks add column if not exists time_limit_min int;

-- Only the two modes the test page knows how to render.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'question_banks_mode_chk') then
    alter table public.question_banks
      add constraint question_banks_mode_chk check (test_mode in ('practice', 'mock'));
  end if;
end $$;

-- A limit is minutes, and a test nobody can finish is a mistake, not a setting.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'question_banks_time_chk') then
    alter table public.question_banks
      add constraint question_banks_time_chk
      check (time_limit_min is null or (time_limit_min > 0 and time_limit_min <= 600));
  end if;
end $$;

-- ============================================================================
-- Done. Existing tests keep working: they read as 'practice' and untimed,
-- which is exactly how they behaved before this file existed.
-- ============================================================================

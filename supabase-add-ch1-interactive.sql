-- ============================================================================
-- Add the Animal Behavior + Ecology interactive lessons to the EXISTING course.
-- Non-destructive & idempotent (skips if already present; no delete; keeps
-- enrollments). Run in Supabase → SQL Editor after the course exists.
-- ============================================================================

-- Animal Behavior (module ch1-m2)
update public.courses c
set data = jsonb_set(c.data,'{modules}',(
  select jsonb_agg(
    case when m->>'id'='ch1-m2' and not (m->'lessons' @> '[{"id":"ch1-m2-interactive"}]')
      then jsonb_set(m,'{lessons}',
        '[{"id":"ch1-m2-interactive","type":"interactive","title":"Interactive Lesson — Simulation + Quiz","description":"Explore taxis & learning live, then check your understanding.","url":"/textbook/animal-behavior.html","text":""}]'::jsonb
        || coalesce(m->'lessons','[]'::jsonb))
      else m end)
  from jsonb_array_elements(c.data->'modules') m), true),
  updated_at = now()
where c.data->'modules' @> '[{"id":"ch1-m2"}]'
  and not (c.data #> '{modules}' @> '[{"id":"ch1-m2","lessons":[{"id":"ch1-m2-interactive"}]}]');

-- Ecology (module ch1-m3)
update public.courses c
set data = jsonb_set(c.data,'{modules}',(
  select jsonb_agg(
    case when m->>'id'='ch1-m3' and not (m->'lessons' @> '[{"id":"ch1-m3-interactive"}]')
      then jsonb_set(m,'{lessons}',
        '[{"id":"ch1-m3-interactive","type":"interactive","title":"Interactive Lesson — Simulation + Quiz","description":"Explore population growth live, then check your understanding.","url":"/textbook/ecology.html","text":""}]'::jsonb
        || coalesce(m->'lessons','[]'::jsonb))
      else m end)
  from jsonb_array_elements(c.data->'modules') m), true),
  updated_at = now()
where c.data->'modules' @> '[{"id":"ch1-m3"}]'
  and not (c.data #> '{modules}' @> '[{"id":"ch1-m3","lessons":[{"id":"ch1-m3-interactive"}]}]');

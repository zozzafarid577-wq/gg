-- ============================================================================
-- Add the interactive Evolution lesson to the EXISTING course (non-destructive).
-- Safe & idempotent: only adds the lesson if it isn't already there, and does
-- NOT delete the course or touch enrollments. Run in Supabase → SQL Editor.
-- ============================================================================
update public.courses c
set data = jsonb_set(
  c.data,
  '{modules}',
  (
    select jsonb_agg(
      case
        when m->>'id' = 'ch1-m1' and not (m->'lessons' @> '[{"id":"ch1-m1-interactive"}]')
        then jsonb_set(
          m, '{lessons}',
          '[{"id":"ch1-m1-interactive","type":"interactive","title":"Interactive Lesson — Simulation + Quiz","description":"Explore natural selection live, then check your understanding.","url":"/textbook/evolution.html","text":""}]'::jsonb
          || coalesce(m->'lessons', '[]'::jsonb)
        )
        else m
      end
    )
    from jsonb_array_elements(c.data->'modules') m
  ),
  true
),
updated_at = now()
where c.data->'modules' @> '[{"id":"ch1-m1"}]'
  and not (c.data #> '{modules}' @> '[{"id":"ch1-m1","lessons":[{"id":"ch1-m1-interactive"}]}]');

-- Verify (run as the admin, or check the Table Editor):
-- select title, jsonb_path_query_array(data, '$.modules[0].lessons[*].title') from public.courses;

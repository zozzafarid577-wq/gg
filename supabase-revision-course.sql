-- ============================================================================
-- Create the separate REVISION (test-only) course. Run in Supabase → SQL Editor.
-- Idempotent: removes any existing course with this title first, then recreates.
-- Enroll students into it separately (Manage → Students) so they see the tests.
-- ============================================================================
delete from public.courses where title = 'ACT/EST Biology — Revision (Tests)';
insert into public.courses (title, intro, data, sort)
values ('ACT/EST Biology — Revision (Tests)', 'Timed, auto-graded practice tests — one per module. Pure exam practice, separate from the study modules.', '{"chapters": [{"id": "rev-ch1", "title": "Chapter 1 · Practice Tests", "_open": true, "modules": [{"id": "rev-m1", "title": "Evolution — Test", "lessons": [{"id": "rev-evolution", "type": "interactive", "title": "Evolution Revision Test", "description": "14 auto-graded questions · timed", "url": "/textbook/revision.html?t=evolution", "text": ""}]}, {"id": "rev-m2", "title": "Animal Behavior — Test", "lessons": [{"id": "rev-animal-behavior", "type": "interactive", "title": "Animal Behavior Revision Test", "description": "34 auto-graded questions · timed", "url": "/textbook/revision.html?t=animal-behavior", "text": ""}]}, {"id": "rev-m3", "title": "Ecology — Test", "lessons": [{"id": "rev-ecology", "type": "interactive", "title": "Ecology Revision Test", "description": "30 auto-graded questions · timed", "url": "/textbook/revision.html?t=ecology", "text": ""}]}]}]}'::jsonb, 1);

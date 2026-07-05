-- Keep ONLY the two courses: Full Course + Revision. Deletes any others (and their enrollments).
-- Review the list first if unsure:  select id,title from public.courses;
delete from public.courses
  where title not in ('ACT / EST Biology — Full Course','ACT / EST Biology — Revision');

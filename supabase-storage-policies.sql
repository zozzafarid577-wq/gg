-- ============================================================================
-- Storage policies for the "portal-files" bucket (PDF / file uploads).
-- Fixes: "new row violates row-level security policy" when adding a PDF.
-- Run ONCE in Supabase → SQL Editor. Idempotent (safe to re-run).
-- Depends on: public.is_admin() (from supabase-portal-v2.sql).
-- ============================================================================

-- 1. Make sure the bucket exists and is public (files served by URL).
insert into storage.buckets (id, name, public)
values ('portal-files', 'portal-files', true)
on conflict (id) do update set public = true;

-- 2. Row-level policies on storage.objects, scoped to this bucket.
--    Admins may upload / replace / remove; everyone may read (public bucket).
drop policy if exists "portal-files admin insert" on storage.objects;
create policy "portal-files admin insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'portal-files' and public.is_admin());

drop policy if exists "portal-files admin update" on storage.objects;
create policy "portal-files admin update" on storage.objects
  for update to authenticated
  using (bucket_id = 'portal-files' and public.is_admin())
  with check (bucket_id = 'portal-files' and public.is_admin());

drop policy if exists "portal-files admin delete" on storage.objects;
create policy "portal-files admin delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'portal-files' and public.is_admin());

drop policy if exists "portal-files public read" on storage.objects;
create policy "portal-files public read" on storage.objects
  for select to public
  using (bucket_id = 'portal-files');

-- ============================================================================
-- After running this, uploading a PDF in the course editor will work.
-- NOTE: the write policies require the uploader to be an admin
-- (profiles.is_admin = true). You already are if you can open the editor.
-- ============================================================================

-- AFFiNE's local Yjs updates and original blobs are private to the Leafmark owner.
insert into storage.buckets (id, name, public, file_size_limit)
values ('affine-trial', 'affine-trial', false, 52428800)
on conflict (id) do nothing;

create policy "Read own AFFiNE trial objects" on storage.objects for select to authenticated
using (bucket_id = 'affine-trial' and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select public.is_library_owner()));
create policy "Add immutable AFFiNE trial objects" on storage.objects for insert to authenticated
with check (bucket_id = 'affine-trial' and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select public.is_library_owner()));

create or replace function public.purge_migrated_notebooks(p_notebook_ids text[])
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  who uuid := auth.uid();
  notebook_id text;
  entry public.library_entries;
  next_revision bigint;
  removed integer := 0;
begin
  if who is null or not public.is_library_owner() then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  if p_notebook_ids is null or cardinality(p_notebook_ids)=0 or cardinality(p_notebook_ids)>100 then
    raise exception 'Invalid notebook selection';
  end if;

  insert into private.sync_clock(owner_id) values(who) on conflict do nothing;
  perform 1 from private.sync_clock where owner_id=who for update;

  foreach notebook_id in array p_notebook_ids loop
    if not exists (
      select 1 from public.library_entries
      where owner_id=who and kind='notebook' and id=notebook_id and deleted
    ) then
      raise exception 'Notebook must be moved to Trash before permanent cleanup';
    end if;

    if exists (
      select 1 from public.library_entries e
      where e.owner_id=who and not e.deleted and (
        (e.kind='notebook-section' and e.payload->>'notebookId'=notebook_id)
        or (e.kind='notebook-note' and e.payload->>'notebookId'=notebook_id)
        or (e.kind in ('notebook-media','notebook-image','notebook-overlay') and e.payload->>'noteId' in (
          select n.id from public.library_entries n where n.owner_id=who and n.kind='notebook-note' and n.payload->>'notebookId'=notebook_id
        ))
        or (e.kind='ink-stroke' and e.payload->'target'->>'type'='notebook' and e.payload->'target'->>'noteId' in (
          select n.id from public.library_entries n where n.owner_id=who and n.kind='notebook-note' and n.payload->>'notebookId'=notebook_id
        ))
      )
    ) then
      raise exception 'Notebook records must be moved to Trash before permanent cleanup';
    end if;

    for entry in
      select e.* from public.library_entries e
      where e.owner_id=who and (
        (e.kind='notebook' and e.id=notebook_id)
        or (e.kind in ('notebook-section','notebook-note') and e.payload->>'notebookId'=notebook_id)
        or (e.kind in ('notebook-media','notebook-image','notebook-overlay') and e.payload->>'noteId' in (
          select n.id from public.library_entries n where n.owner_id=who and n.kind='notebook-note' and n.payload->>'notebookId'=notebook_id
        ))
        or (e.kind='ink-stroke' and e.payload->'target'->>'type'='notebook' and e.payload->'target'->>'noteId' in (
          select n.id from public.library_entries n where n.owner_id=who and n.kind='notebook-note' and n.payload->>'notebookId'=notebook_id
        ))
      )
      for update
    loop
      if not entry.deleted then raise exception 'Notebook records must be moved to Trash before permanent cleanup'; end if;
      update private.sync_clock set revision=revision+1 where owner_id=who returning revision into next_revision;
      update public.library_entries set
        payload=jsonb_build_object('id',entry.id,'purgedAt',now()),
        deleted=true,
        revision=next_revision,
        updated_at=now(),
        edited_at=clock_timestamp(),
        edit_id=gen_random_uuid()
      where owner_id=who and kind=entry.kind and id=entry.id;
      delete from private.sync_receipts
      where owner_id=who and result->'row'->>'key'=(entry.kind||':'||entry.id);
      removed:=removed+1;
    end loop;
  end loop;
  return removed;
end;
$$;

revoke all on function public.purge_migrated_notebooks(text[]) from public, anon;
grant execute on function public.purge_migrated_notebooks(text[]) to authenticated;

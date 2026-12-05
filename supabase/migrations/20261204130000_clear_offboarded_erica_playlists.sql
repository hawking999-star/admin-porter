begin;

-- Erika foi desligada da equipe. Esvazia todas as playlists vinculadas ao
-- cadastro inativo exato e envia para a fila segura somente os objetos que
-- deixarem de ter qualquer outra referencia.
do $$
declare
  v_operator public.operators%rowtype;
  v_playlist_ids uuid[] := '{}'::uuid[];
  v_track_ids uuid[] := '{}'::uuid[];
  v_removed integer := 0;
  v_cleanup_queued integer := 0;
begin
  select *
    into v_operator
    from public.operators
   where id = 'bb9ec7fa-bd93-41b6-ad45-ab88235ef6f8'::uuid
   for update;

  if not found
     or lower(coalesce(v_operator.username, '')) <> 'erica.silva'
     or upper(btrim(v_operator.display_name)) <> 'ERICA'
     or v_operator.active is not false then
    raise exception 'offboarded_erica_identity_mismatch';
  end if;

  select coalesce(array_agg(p.id order by p.id), '{}'::uuid[])
    into v_playlist_ids
    from public.playlists p
   where p.created_by_operator_id = v_operator.id;

  perform 1
    from public.playlists p
   where p.id = any(v_playlist_ids)
   order by p.id
   for update;

  update public.download_jobs j
     set status = 'error',
         error = 'operator_offboarded_playlist_cleared',
         finished_at = coalesce(j.finished_at, now()),
         updated_at = now()
   where j.playlist_id = any(v_playlist_ids)
     and j.status in ('queued', 'running');

  select coalesce(array_agg(distinct pt.track_id order by pt.track_id), '{}'::uuid[])
    into v_track_ids
    from public.playlist_tracks pt
   where pt.playlist_id = any(v_playlist_ids);

  delete from public.playlist_tracks pt
   where pt.playlist_id = any(v_playlist_ids);
  get diagnostics v_removed = row_count;

  if v_removed > 0 then
    update public.playlists p
       set revision = p.revision + 1,
           updated_at = now()
     where p.id = any(v_playlist_ids);
  end if;

  with candidates as (
    select t.id, t.storage_object_key
      from public.tracks t
     where t.id = any(v_track_ids)
       and t.status = 'available'
       and nullif(btrim(t.storage_object_key), '') is not null
       and not exists (
         select 1
           from public.playlist_tracks remaining
          where remaining.track_id = t.id
       )
     for update
  ), disabled as (
    update public.tracks t
       set status = 'disabled',
           revision = t.revision + 1,
           updated_at = now()
      from candidates c
     where t.id = c.id
     returning t.id, t.storage_object_key
  ), queued as (
    insert into public.storage_deletion_jobs (
      track_id, storage_object_key, status, next_attempt_at, last_error
    )
    select id, storage_object_key, 'queued', now(), null
      from disabled
    on conflict (track_id) do update
      set status = 'queued',
          next_attempt_at = now(),
          last_error = null,
          locked_at = null,
          updated_at = now()
    returning id
  )
  select count(*) into v_cleanup_queued from queued;

  if exists (
    select 1
      from public.playlist_tracks pt
      join public.playlists p on p.id = pt.playlist_id
     where p.created_by_operator_id = v_operator.id
  ) then
    raise exception 'offboarded_erica_playlist_cleanup_incomplete';
  end if;

  insert into public.operational_events (
    event_type,
    operator_id,
    unit_id,
    related_entity_type,
    related_entity_id,
    idempotency_key,
    payload
  ) values (
    'admin_operator_playlists_cleared',
    v_operator.id,
    v_operator.unit_id,
    'operator',
    v_operator.id,
    'e911c27b-132b-4c7d-82b7-852e2e55c643'::uuid,
    jsonb_build_object(
      'reason', 'operator_offboarded',
      'playlist_ids', to_jsonb(v_playlist_ids),
      'removed_playlist_tracks', v_removed,
      'storage_cleanup_queued', v_cleanup_queued
    )
  )
  on conflict (idempotency_key) do nothing;

  raise notice 'ERICA playlists cleared: removed %, storage cleanup queued %',
    v_removed, v_cleanup_queued;
end;
$$;

commit;

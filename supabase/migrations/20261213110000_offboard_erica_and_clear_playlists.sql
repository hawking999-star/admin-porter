begin;

-- Reaplica de forma idempotente o desligamento da operadora exata. Uma
-- alteração posterior reativou o cadastro e voltou a popular suas playlists.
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
     or upper(btrim(v_operator.display_name)) <> 'ERICA' then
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

  select coalesce(array_agg(distinct pt.track_id order by pt.track_id), '{}'::uuid[])
    into v_track_ids
    from public.playlist_tracks pt
   where pt.playlist_id = any(v_playlist_ids);

  update public.download_jobs job
     set status = 'error',
         error = 'operator_offboarded_playlist_cleared',
         finished_at = coalesce(job.finished_at, pg_catalog.now()),
         updated_at = pg_catalog.now()
   where job.playlist_id = any(v_playlist_ids)
     and job.status in ('queued', 'running');

  delete from public.playlist_tracks pt
   where pt.playlist_id = any(v_playlist_ids);
  get diagnostics v_removed = row_count;

  update public.playlists playlist
     set revision = playlist.revision + 1,
         updated_at = pg_catalog.now()
   where playlist.id = any(v_playlist_ids)
     and v_removed > 0;

  update public.operator_sessions session
     set status = 'revoked',
         ended_at = coalesce(session.ended_at, pg_catalog.now()),
         end_reason = 'operator_offboarded',
         updated_at = pg_catalog.now()
   where session.operator_id = v_operator.id
     and session.status = 'active';

  update public.operator_states state
     set status = 'offline',
         activity = null,
         reason_code = 'operator_offboarded',
         effective_at = pg_catalog.now(),
         revision = state.revision + 1,
         updated_at = pg_catalog.now()
   where state.operator_id = v_operator.id;

  update public.operators operator
     set active = false,
         default_shift_id = null,
         revision = operator.revision + 1,
         updated_at = pg_catalog.now()
   where operator.id = v_operator.id;

  with candidates as (
    select track.id, track.storage_object_key
      from public.tracks track
     where track.id = any(v_track_ids)
       and track.status = 'available'
       and nullif(pg_catalog.btrim(track.storage_object_key), '') is not null
       and not exists (
         select 1
           from public.playlist_tracks remaining
          where remaining.track_id = track.id
       )
     for update
  ), disabled as (
    update public.tracks track
       set status = 'disabled',
           revision = track.revision + 1,
           updated_at = pg_catalog.now()
      from candidates candidate
     where track.id = candidate.id
     returning track.id, track.storage_object_key
  ), queued as (
    insert into public.storage_deletion_jobs(
      track_id, storage_object_key, status, next_attempt_at, last_error
    )
    select id, storage_object_key, 'queued', pg_catalog.now(), null
      from disabled
    on conflict (track_id) do update
      set status = 'queued',
          next_attempt_at = pg_catalog.now(),
          last_error = null,
          locked_at = null,
          updated_at = pg_catalog.now()
    returning id
  )
  select pg_catalog.count(*) into v_cleanup_queued from queued;

  if exists (
    select 1
      from public.playlist_tracks pt
      join public.playlists playlist on playlist.id = pt.playlist_id
     where playlist.created_by_operator_id = v_operator.id
  ) then
    raise exception 'offboarded_erica_playlist_cleanup_incomplete';
  end if;

  insert into public.admin_audit_logs(
    action, entity_type, entity_id, before_data, after_data, occurred_at
  ) values (
    'operator_offboarded_playlists_cleared',
    'operator',
    v_operator.id,
    pg_catalog.jsonb_build_object('active', v_operator.active),
    pg_catalog.jsonb_build_object(
      'active', false,
      'removed_playlist_tracks', v_removed,
      'storage_cleanup_queued', v_cleanup_queued
    ),
    pg_catalog.now()
  );

  insert into public.operational_events(
    event_type, operator_id, unit_id, related_entity_type, related_entity_id,
    idempotency_key, payload
  ) values (
    'admin_operator_playlists_cleared',
    v_operator.id,
    v_operator.unit_id,
    'operator',
    v_operator.id,
    'bc3ea1d5-d3b5-4d7d-a810-43de17f77bc3'::uuid,
    pg_catalog.jsonb_build_object(
      'reason', 'operator_offboarded_reconciled',
      'playlist_ids', pg_catalog.to_jsonb(v_playlist_ids),
      'removed_playlist_tracks', v_removed,
      'storage_cleanup_queued', v_cleanup_queued
    )
  )
  on conflict (idempotency_key) do nothing;

  raise notice 'ERICA offboarded: removed %, storage cleanup queued %',
    v_removed, v_cleanup_queued;
end;
$$;

commit;

begin;

do $$
declare
  v_queued integer;
  v_active integer;
  v_pending_deletions integer;
begin
  select pg_catalog.count(*)::integer
    into v_active
    from public.audio_remediation_queue
   where processing_version = 'audio-v2'
     and status in ('queued', 'processing');

  select pg_catalog.count(*)::integer
    into v_pending_deletions
    from public.audio_replaced_object_deletions
   where status not in ('deleted', 'cancelled');

  if v_active <> 0 then
    raise exception 'audio_revision3_canary_active_jobs:%', v_active;
  end if;
  if v_pending_deletions <> 0 then
    raise exception 'audio_revision3_canary_pending_deletions:%', v_pending_deletions;
  end if;

  with candidates as (
    select
      track.id,
      track.storage_object_key,
      coalesce(
        track.metadata->>'public_url',
        track.metadata->>'source_url',
        track.metadata->>'spotify_url'
      ) as source_url
    from public.tracks track
    where track.status = 'available'
      and coalesce(track.metadata#>>'{audio_v2,processing_revision}', '0')::integer < 3
      and track.storage_object_key like 'tracks/%'
      and track.id <> '01c5a014-7852-4688-b6b3-0358bc5bc722'::uuid
    order by track.id
    limit 9
    for update skip locked
  ), queued as (
    insert into public.audio_remediation_queue (
      track_id, source_url, status, old_storage_object_key, processing_version,
      attempts, new_storage_object_key, error_code, error_message, updated_at
    )
    select
      id, source_url, 'queued', storage_object_key, 'audio-v2',
      0, null, null, null, pg_catalog.now()
    from candidates
    on conflict (track_id, processing_version) do update
      set source_url = excluded.source_url,
          status = 'queued',
          old_storage_object_key = excluded.old_storage_object_key,
          attempts = 0,
          new_storage_object_key = null,
          error_code = null,
          error_message = null,
          updated_at = pg_catalog.now()
    returning track_id
  )
  select pg_catalog.count(*)::integer into v_queued from queued;

  if v_queued <> 9 then
    raise exception 'audio_revision3_canary_expected_9_got_%', v_queued;
  end if;
end;
$$;

commit;

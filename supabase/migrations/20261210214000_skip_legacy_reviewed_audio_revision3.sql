begin;

create or replace function public.worker_enqueue_audio_revision3_batch(p_limit integer default 25)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 25);
  v_count integer;
  v_ids jsonb;
  v_pending_deletions bigint;
  v_active_remediations bigint;
  v_failed_remediations bigint;
  v_remaining bigint;
begin
  select pg_catalog.count(*) into v_pending_deletions
    from public.audio_replaced_object_deletions
   where status not in ('deleted', 'cancelled');
  if v_pending_deletions > 0 then
    return pg_catalog.jsonb_build_object(
      'queued', 0,
      'status', 'waiting_cleanup',
      'pending_deletions', v_pending_deletions
    );
  end if;

  select pg_catalog.count(*) into v_active_remediations
    from public.audio_remediation_queue
   where processing_version = 'audio-v2'
     and status in ('queued', 'processing');
  if v_active_remediations > 0 then
    return pg_catalog.jsonb_build_object(
      'queued', 0,
      'status', 'waiting_batch',
      'active_remediations', v_active_remediations
    );
  end if;

  select pg_catalog.count(*) into v_failed_remediations
    from public.audio_remediation_queue
   where processing_version = 'audio-v2'
     and status = 'failed';
  if v_failed_remediations > 0 then
    return pg_catalog.jsonb_build_object(
      'queued', 0,
      'status', 'blocked_failed',
      'failed_remediations', v_failed_remediations
    );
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
      and coalesce(track.metadata->>'audio_audit_result', '') <> 'legacy_reviewed'
    order by track.id
    limit v_limit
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
  select
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.jsonb_agg(track_id order by track_id), '[]'::jsonb)
  into v_count, v_ids
  from queued;

  select pg_catalog.count(*) into v_remaining
    from public.tracks track
   where track.status = 'available'
     and coalesce(track.metadata#>>'{audio_v2,processing_revision}', '0')::integer < 3
     and track.storage_object_key like 'tracks/%'
     and coalesce(track.metadata->>'audio_audit_result', '') <> 'legacy_reviewed';

  return pg_catalog.jsonb_build_object(
    'queued', v_count,
    'status', case when v_count = 0 then 'complete' else 'queued' end,
    'track_ids', v_ids,
    'batch_limit', v_limit,
    'remaining_including_batch', v_remaining
  );
end;
$$;

revoke all on function public.worker_enqueue_audio_revision3_batch(integer)
from public, anon, authenticated;
grant execute on function public.worker_enqueue_audio_revision3_batch(integer)
to service_role;

notify pgrst, 'reload schema';
commit;

-- Keep the storage panel aligned with the objects the R2 worker actually audits.
-- Historical/deleted rows and legacy Supabase Storage objects are intentionally
-- outside this scope. Failed HEAD checks are surfaced separately instead of
-- leaving the panel looking permanently unfinished.

create or replace function public.admin_music_storage_overview()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform private.require_admin_for_backend(
    array['superadmin', 'unit_manager', 'operations_manager', 'content_manager'],
    null
  );

  select pg_catalog.jsonb_build_object(
    'total_tracks', count(*),
    'linked_tracks', count(*) filter (
      where exists (
        select 1 from public.playlist_tracks pt where pt.track_id = track.id
      )
    ),
    'orphaned_tracks', count(*) filter (
      where not exists (
        select 1 from public.playlist_tracks pt where pt.track_id = track.id
      )
    ),
    'queued_deletions', (
      select count(*)
        from public.storage_deletion_jobs job
       where job.status in ('queued', 'running', 'error')
    ),
    'failed_deletions', (
      select count(*)
        from public.storage_deletion_jobs job
       where job.status = 'error'
    ),
    'measured_tracks', count(*) filter (
      where coalesce(track.metadata->>'size_bytes', '') ~ '^[0-9]+$'
        and coalesce(track.metadata->>'storage_audit_error', '') = ''
    ),
    'failed_measurements', count(*) filter (
      where coalesce(track.metadata->>'storage_audit_error', '') <> ''
    ),
    'used_bytes', coalesce(sum(
      case
        when coalesce(track.metadata->>'size_bytes', '') ~ '^[0-9]+$'
          and coalesce(track.metadata->>'storage_audit_error', '') = ''
          then (track.metadata->>'size_bytes')::bigint
        else 0
      end
    ), 0),
    'last_measured_at', max(
      nullif(track.metadata->>'storage_checked_at', '')::timestamptz
    )
  ) into v_result
  from public.tracks track
  where track.status = 'available'
    and track.storage_object_key like 'tracks/%';

  return v_result;
end;
$$;

create or replace function public.admin_list_orphaned_music_tracks(p_limit integer default 50)
returns table(
  id uuid,
  title text,
  artist text,
  storage_object_key text,
  size_bytes bigint,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin_for_backend(
    array['superadmin', 'unit_manager', 'operations_manager', 'content_manager'],
    null
  );

  return query
  select
    track.id,
    track.title,
    track.artist,
    track.storage_object_key,
    case
      when coalesce(track.metadata->>'size_bytes', '') ~ '^[0-9]+$'
        then (track.metadata->>'size_bytes')::bigint
      else null
    end,
    track.created_at
  from public.tracks track
  where track.status = 'available'
    and track.storage_object_key like 'tracks/%'
    and not exists (
      select 1 from public.playlist_tracks pt where pt.track_id = track.id
    )
  order by track.created_at asc
  limit greatest(1, least(coalesce(p_limit, 50), 100));
end;
$$;

create or replace function public.admin_queue_orphaned_music_deletions()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_queued integer := 0;
begin
  perform private.require_admin_for_backend(
    array['superadmin', 'unit_manager', 'operations_manager', 'content_manager'],
    null
  );

  with candidates as (
    select track.id, track.storage_object_key
      from public.tracks track
     where track.status = 'available'
       and track.storage_object_key like 'tracks/%'
       and not exists (
         select 1 from public.playlist_tracks pt where pt.track_id = track.id
       )
     for update
  ), disabled as (
    update public.tracks track
       set status = 'disabled',
           revision = revision + 1,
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
  select count(*) into v_queued from queued;

  return pg_catalog.jsonb_build_object('queued', v_queued);
end;
$$;

revoke all on function public.admin_music_storage_overview() from public, anon;
revoke all on function public.admin_list_orphaned_music_tracks(integer) from public, anon;
revoke all on function public.admin_queue_orphaned_music_deletions() from public, anon;
grant execute on function public.admin_music_storage_overview() to authenticated;
grant execute on function public.admin_list_orphaned_music_tracks(integer) to authenticated;
grant execute on function public.admin_queue_orphaned_music_deletions() to authenticated;

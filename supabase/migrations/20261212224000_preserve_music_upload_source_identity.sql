begin;

-- Keep the source identity of a request item attached to the authorized upload
-- task. The worker uses these fields only as track metadata; credentials and
-- private storage paths remain outside the public contract.
create or replace function public.worker_get_music_upload_task(p_task_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'task_id', task.id,
    'playlist_id', task.playlist_id,
    'playlist_request_id', task.playlist_request_id,
    'request_item_id', task.request_item_id,
    'session_id', upload.id,
    'staging_object_key', upload.staging_object_key,
    'original_filename', upload.original_filename,
    'declared_mime', upload.declared_mime,
    'declared_size_bytes', upload.declared_size_bytes,
    'rights_statement', upload.rights_statement,
    'admin_user_id', upload.admin_user_id,
    'position', item.position,
    'title', coalesce(
      item.title,
      pg_catalog.regexp_replace(upload.original_filename, '\.[^.]+$', '')
    ),
    'artists', coalesce(item.artists, '[]'::jsonb),
    'source_track_id', item.source_track_id,
    'source_url', item.source_url,
    'album', item.album,
    'isrc', coalesce(
      nullif(item.metadata ->> 'isrc', ''),
      nullif(item.metadata ->> 'spotify_isrc', ''),
      nullif(item.metadata #>> '{spotify,isrc}', '')
    )
  )
  from private.music_import_tasks task
  join private.music_upload_sessions upload on upload.id = task.upload_session_id
  left join public.playlist_request_tracks item on item.id = task.request_item_id
  where task.id = p_task_id
    and task.task_kind = 'upload'
$$;

revoke all on function public.worker_get_music_upload_task(uuid)
  from public, anon, authenticated;
grant execute on function public.worker_get_music_upload_task(uuid)
  to service_role;

commit;

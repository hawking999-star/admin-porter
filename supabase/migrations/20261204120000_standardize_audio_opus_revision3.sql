begin;

-- Universal audio revision 3: Ogg Opus VBR 192 kbps, 48 kHz, stereo,
-- -18 LUFS and a true-peak ceiling of -2 dBTP.

create or replace function public.admin_prepare_music_upload(
  p_item_id uuid,
  p_filename text,
  p_mime text,
  p_size_bytes bigint,
  p_rights_statement text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.playlist_request_tracks%rowtype;
  v_request public.playlist_requests%rowtype;
  v_playlist public.playlists%rowtype;
  v_admin public.admin_users%rowtype;
  v_session private.music_upload_sessions%rowtype;
  v_extension text;
begin
  select * into v_item from public.playlist_request_tracks where id = p_item_id;
  if not found then raise exception 'music_upload_item_not_found'; end if;
  select * into v_request from public.playlist_requests where id = v_item.playlist_request_id;
  select * into v_playlist from public.playlists where id = v_request.playlist_id;
  v_admin := private.require_admin_for_backend(
    array['superadmin', 'unit_manager', 'operations_manager', 'content_manager'],
    v_playlist.unit_id
  );
  if v_request.status <> 'approved' then raise exception 'music_upload_request_not_approved'; end if;
  if p_size_bytes is null or p_size_bytes < 1 or p_size_bytes > 41943040 then raise exception 'music_upload_size_invalid'; end if;
  if pg_catalog.lower(pg_catalog.coalesce(p_mime, '')) not in (
    'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg',
    'audio/webm', 'audio/flac', 'audio/x-flac',
    'audio/wav', 'audio/x-wav', 'audio/vnd.wave'
  ) then raise exception 'music_upload_mime_invalid'; end if;
  v_extension := pg_catalog.lower(substring(pg_catalog.coalesce(p_filename, '') from '\.([a-z0-9]+)$'));
  if v_extension not in ('mp3', 'm4a', 'aac', 'ogg', 'opus', 'webm', 'wav', 'flac') then
    raise exception 'music_upload_extension_invalid';
  end if;
  if pg_catalog.length(pg_catalog.btrim(pg_catalog.coalesce(p_rights_statement, ''))) < 10 then
    raise exception 'music_upload_rights_required';
  end if;

  insert into private.music_upload_sessions (
    playlist_id, playlist_request_id, request_item_id, admin_user_id,
    original_filename, declared_mime, declared_size_bytes,
    rights_attested, rights_statement, staging_object_key, expires_at
  ) values (
    v_playlist.id, v_request.id, v_item.id, v_admin.id,
    pg_catalog.left(p_filename, 255), pg_catalog.lower(p_mime), p_size_bytes,
    true, pg_catalog.left(pg_catalog.btrim(p_rights_statement), 1000),
    'music-uploads/staging/' || pg_catalog.encode(extensions.gen_random_bytes(24), 'hex') || '.' || v_extension,
    pg_catalog.now() + interval '15 minutes'
  ) returning * into v_session;

  insert into public.admin_audit_logs (admin_user_id, action, entity_type, entity_id, after_data)
  values (v_admin.id, 'music_upload_prepared', 'playlist_request_track', v_item.id,
    pg_catalog.jsonb_build_object('session_id', v_session.id, 'playlist_id', v_playlist.id,
      'filename', pg_catalog.left(p_filename, 255), 'mime', pg_catalog.lower(p_mime),
      'size_bytes', p_size_bytes,
      'rights_statement', pg_catalog.left(pg_catalog.btrim(p_rights_statement), 1000)));

  return pg_catalog.jsonb_build_object(
    'session_id', v_session.id, 'staging_object_key', v_session.staging_object_key,
    'expires_at', v_session.expires_at, 'declared_mime', v_session.declared_mime,
    'declared_size_bytes', v_session.declared_size_bytes
  );
end;
$$;

create or replace function public.admin_prepare_library_music_upload(
  p_playlist_id uuid,
  p_filename text,
  p_mime text,
  p_size_bytes bigint,
  p_rights_statement text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_playlist public.playlists%rowtype;
  v_admin public.admin_users%rowtype;
  v_session private.music_upload_sessions%rowtype;
  v_extension text;
  v_link_count integer;
  v_pending_count integer;
  v_principal_limit integer;
begin
  select * into v_playlist from public.playlists where id = p_playlist_id for update;
  if v_playlist.id is null or v_playlist.status = 'archived' then
    raise exception 'music_upload_playlist_not_found';
  end if;
  v_admin := private.require_admin_for_backend(
    array['superadmin', 'unit_manager', 'operations_manager', 'content_manager'],
    v_playlist.unit_id
  );
  if p_size_bytes is null or p_size_bytes < 1 or p_size_bytes > 41943040 then raise exception 'music_upload_size_invalid'; end if;
  if pg_catalog.lower(pg_catalog.coalesce(p_mime, '')) not in (
    'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg',
    'audio/webm', 'audio/flac', 'audio/x-flac',
    'audio/wav', 'audio/x-wav', 'audio/vnd.wave'
  ) then raise exception 'music_upload_mime_invalid'; end if;
  v_extension := pg_catalog.lower(substring(pg_catalog.coalesce(p_filename, '') from '\.([a-z0-9]+)$'));
  if v_extension not in ('mp3', 'm4a', 'aac', 'ogg', 'opus', 'webm', 'wav', 'flac') then
    raise exception 'music_upload_extension_invalid';
  end if;
  if pg_catalog.length(pg_catalog.btrim(pg_catalog.coalesce(p_rights_statement, ''))) < 10 then
    raise exception 'music_upload_rights_required';
  end if;

  select pg_catalog.count(*) into v_link_count
    from public.playlist_tracks link
    join public.tracks track on track.id = link.track_id
   where link.playlist_id = v_playlist.id and track.status = 'available';
  select pg_catalog.count(*) into v_pending_count
    from private.music_upload_sessions upload
   where upload.playlist_id = v_playlist.id
     and upload.request_item_id is null
     and (upload.status = 'processing'
       or (upload.status = 'prepared' and upload.expires_at > pg_catalog.now()));
  v_principal_limit := private.principal_track_limit_for_playlist(v_playlist.id);
  if v_playlist.type = 'principal' and v_link_count + v_pending_count >= v_principal_limit then
    raise exception 'PRINCIPAL_TRACK_LIMIT_REACHED';
  end if;

  insert into private.music_upload_sessions (
    playlist_id, playlist_request_id, request_item_id, admin_user_id,
    original_filename, declared_mime, declared_size_bytes,
    rights_attested, rights_statement, staging_object_key, expires_at
  ) values (
    v_playlist.id, null, null, v_admin.id,
    pg_catalog.left(p_filename, 255), pg_catalog.lower(p_mime), p_size_bytes,
    true, pg_catalog.left(pg_catalog.btrim(p_rights_statement), 1000),
    'music-uploads/staging/' || pg_catalog.encode(extensions.gen_random_bytes(24), 'hex') || '.' || v_extension,
    pg_catalog.now() + interval '15 minutes'
  ) returning * into v_session;

  insert into public.admin_audit_logs (admin_user_id, action, entity_type, entity_id, after_data)
  values (v_admin.id, 'library_music_upload_prepared', 'playlist', v_playlist.id,
    pg_catalog.jsonb_build_object(
      'session_id', v_session.id, 'filename', pg_catalog.left(p_filename, 255),
      'mime', pg_catalog.lower(p_mime), 'size_bytes', p_size_bytes,
      'rights_statement', pg_catalog.left(pg_catalog.btrim(p_rights_statement), 1000),
      'principal_track_limit', v_principal_limit));

  return pg_catalog.jsonb_build_object(
    'session_id', v_session.id, 'staging_object_key', v_session.staging_object_key,
    'expires_at', v_session.expires_at, 'declared_mime', v_session.declared_mime,
    'declared_size_bytes', v_session.declared_size_bytes,
    'principal_track_limit', v_principal_limit
  );
end;
$$;

create or replace function public.worker_complete_audio_remediation(
  p_queue_id uuid,
  p_new_storage_object_key text,
  p_public_url text,
  p_content_sha256 text,
  p_mime_type text,
  p_size_bytes bigint,
  p_audio_profile jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_queue public.audio_remediation_queue%rowtype;
  v_track public.tracks%rowtype;
  v_metadata jsonb;
begin
  if p_new_storage_object_key is null
     or p_new_storage_object_key !~ '^tracks/audio-v2/[0-9a-f-]{36}/[0-9a-f]{64}\.opus$' then
    raise exception 'audio_remediation_key_invalid';
  end if;
  if p_content_sha256 is null or p_content_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'audio_remediation_hash_invalid';
  end if;
  if p_mime_type <> 'audio/ogg' or p_size_bytes < 1 or p_size_bytes > 41943040 then
    raise exception 'audio_remediation_format_invalid';
  end if;
  if pg_catalog.coalesce(p_audio_profile->>'processing_version','') <> 'audio-v2'
     or pg_catalog.coalesce(p_audio_profile->>'processing_revision','0')::int <> 3
     or pg_catalog.coalesce(p_audio_profile->>'codec','') <> 'opus'
     or pg_catalog.coalesce(p_audio_profile->>'container','') <> 'ogg'
     or pg_catalog.coalesce(p_audio_profile->>'extension','') <> 'opus'
     or pg_catalog.coalesce(p_audio_profile->>'mime_type','') <> 'audio/ogg'
     or pg_catalog.coalesce(p_audio_profile->>'bitrate_mode','') <> 'vbr'
     or pg_catalog.coalesce(p_audio_profile->>'target_bitrate','0')::int <> 192000
     or pg_catalog.coalesce(p_audio_profile->>'sample_rate','0')::int <> 48000
     or pg_catalog.coalesce(p_audio_profile->>'channels','0')::int <> 2
     or pg_catalog.coalesce(p_audio_profile->>'normalization_target_lufs','0')::numeric <> -18
     or pg_catalog.coalesce(p_audio_profile->>'true_peak_target_dbtp','0')::numeric <> -2
     or pg_catalog.coalesce(p_audio_profile->>'loudness_lufs','999')::numeric not between -18.5 and -17.5
     or pg_catalog.coalesce(p_audio_profile->>'true_peak_dbtp',p_audio_profile->>'true_peak_dbfs','999')::numeric > -2
     or pg_catalog.coalesce(p_audio_profile->>'loudness_gain_db','1')::numeric <> 0
     or pg_catalog.coalesce(p_audio_profile->>'equalization','') <> 'neutral'
     or pg_catalog.coalesce(p_audio_profile->>'clipping_protection','false')::boolean is not true
     or pg_catalog.coalesce(p_audio_profile->>'automatic_gain','') <> 'controlled'
     or pg_catalog.coalesce(p_audio_profile->>'standard_compliant','false')::boolean is not true
     or pg_catalog.coalesce(p_audio_profile->>'audit_status','') <> 'validated' then
    raise exception 'audio_remediation_profile_invalid';
  end if;

  select * into v_queue from public.audio_remediation_queue where id = p_queue_id for update;
  if v_queue.id is null then raise exception 'audio_remediation_not_found'; end if;
  if v_queue.status = 'validated' then
    return pg_catalog.jsonb_build_object('completed', true, 'idempotent', true, 'track_id', v_queue.track_id);
  end if;
  if v_queue.status <> 'processing' then raise exception 'audio_remediation_not_processing'; end if;
  select * into v_track from public.tracks where id = v_queue.track_id for update;
  if v_track.id is null or v_track.status <> 'available' then raise exception 'audio_remediation_track_unavailable'; end if;

  v_metadata := pg_catalog.coalesce(v_track.metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object(
    'audio_v2', p_audio_profile || pg_catalog.jsonb_build_object('sha256', p_content_sha256),
    'processing_version', 'audio-v2', 'audio_audit_result', 'validated',
    'storage_provider', 'r2', 'public_url', p_public_url,
    'size_bytes', p_size_bytes, 'content_sha256', p_content_sha256,
    'storage_checked_at', pg_catalog.now()
  );
  update public.tracks
     set storage_object_key = p_new_storage_object_key,
         content_hash = p_content_sha256,
         mime_type = p_mime_type,
         metadata = v_metadata,
         revision = revision + 1,
         updated_at = pg_catalog.now()
   where id = v_track.id;
  update public.audio_remediation_queue
     set status = 'validated', new_storage_object_key = p_new_storage_object_key,
         error_code = null, error_message = null, updated_at = pg_catalog.now()
   where id = v_queue.id;
  if v_track.storage_object_key is not null and v_track.storage_object_key <> p_new_storage_object_key then
    insert into public.audio_replaced_object_deletions(track_id, storage_object_key, status, next_attempt_at)
    values(v_track.id, v_track.storage_object_key, 'queued', pg_catalog.now())
    on conflict(storage_object_key) do nothing;
  end if;
  return pg_catalog.jsonb_build_object(
    'completed', true, 'idempotent', false, 'track_id', v_track.id,
    'old_storage_object_key', v_track.storage_object_key,
    'new_storage_object_key', p_new_storage_object_key
  );
end;
$$;

create or replace function public.admin_enqueue_audio_reprocess(p_track_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_track public.tracks%rowtype;
  v_source text;
begin
  perform private.require_admin_for_backend(array['superadmin'], null);
  select * into v_track from public.tracks where id = p_track_id;
  if v_track.id is null then raise exception 'track_not_found'; end if;
  v_source := pg_catalog.coalesce(
    v_track.metadata->>'public_url', v_track.metadata->>'source_url', v_track.metadata->>'spotify_url'
  );
  if (pg_catalog.coalesce(v_track.storage_object_key, '') not like 'tracks/%'
      and pg_catalog.coalesce(v_track.metadata->>'audio_audit_result', '') = 'legacy_reviewed')
     or (pg_catalog.coalesce(v_track.storage_object_key, '') not like 'tracks/%'
         and pg_catalog.nullif(v_source, '') is null) then
    return pg_catalog.jsonb_build_object('queued', false, 'status', 'pending', 'reason', 'SOURCE_UNAVAILABLE');
  end if;
  insert into public.audio_remediation_queue(
    track_id, source_url, status, old_storage_object_key, processing_version, updated_at
  ) values (
    p_track_id, v_source, 'queued', v_track.storage_object_key, 'audio-v2', pg_catalog.now()
  )
  on conflict(track_id, processing_version) do update
    set source_url = excluded.source_url, status = 'queued', attempts = 0,
        old_storage_object_key = excluded.old_storage_object_key,
        new_storage_object_key = null, error_code = null, error_message = null,
        updated_at = pg_catalog.now();
  return pg_catalog.jsonb_build_object('queued', true, 'status', 'queued');
end;
$$;

create or replace function public.admin_enqueue_audio_revision3_batch(p_limit int default 10)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int := pg_catalog.least(pg_catalog.greatest(pg_catalog.coalesce(p_limit, 10), 1), 25);
  v_count int;
  v_ids jsonb;
  v_pending_deletions bigint;
  v_active_remediations bigint;
begin
  perform private.require_admin_for_backend(array['superadmin'], null);
  select pg_catalog.count(*) into v_pending_deletions
    from public.audio_replaced_object_deletions
   where status not in ('deleted', 'cancelled');
  if v_pending_deletions > 0 then
    return pg_catalog.jsonb_build_object(
      'queued', 0, 'status', 'waiting_cleanup', 'pending_deletions', v_pending_deletions
    );
  end if;
  select pg_catalog.count(*) into v_active_remediations
    from public.audio_remediation_queue
   where processing_version = 'audio-v2' and status in ('queued', 'processing');
  if v_active_remediations > 0 then
    return pg_catalog.jsonb_build_object(
      'queued', 0, 'status', 'waiting_batch', 'active_remediations', v_active_remediations
    );
  end if;
  with candidates as (
    select t.id, t.storage_object_key,
      pg_catalog.coalesce(t.metadata->>'public_url', t.metadata->>'source_url', t.metadata->>'spotify_url') source_url
    from public.tracks t
    where t.status = 'available'
      and pg_catalog.coalesce(t.metadata#>>'{audio_v2,processing_revision}', '0')::int < 3
      and t.storage_object_key like 'tracks/%'
    order by t.id
    limit v_limit
    for update skip locked
  ), queued as (
    insert into public.audio_remediation_queue(
      track_id, source_url, status, old_storage_object_key, processing_version, attempts,
      new_storage_object_key, error_code, error_message, updated_at
    )
    select id, source_url, 'queued', storage_object_key, 'audio-v2', 0, null, null, null, pg_catalog.now()
    from candidates
    on conflict(track_id, processing_version) do update
      set source_url = excluded.source_url, status = 'queued', attempts = 0,
          old_storage_object_key = excluded.old_storage_object_key,
          new_storage_object_key = null, error_code = null, error_message = null,
          updated_at = pg_catalog.now()
    returning track_id
  )
  select pg_catalog.count(*)::int,
         pg_catalog.coalesce(pg_catalog.jsonb_agg(track_id order by track_id), '[]'::jsonb)
    into v_count, v_ids from queued;
  return pg_catalog.jsonb_build_object('queued', v_count, 'track_ids', v_ids, 'batch_limit', v_limit);
end;
$$;

create or replace function public.admin_audio_processing_page(
  p_search text default null,
  p_status text default null,
  p_limit int default 25,
  p_offset int default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows jsonb;
  v_total bigint;
  v_search text := pg_catalog.nullif(pg_catalog.btrim(p_search), '');
  v_status text := pg_catalog.nullif(pg_catalog.lower(pg_catalog.btrim(p_status)), '');
begin
  perform private.require_admin_for_backend(array['superadmin','operations_manager'], null);
  if v_status is not null and v_status not in ('queued','processing','validated','legacy_reviewed','failed','pending') then
    raise exception 'audio_processing_status_invalid';
  end if;
  with records as (
    select t.*, q.status remediation_status,
      q.attempts, q.error_code, q.error_message, q.old_storage_object_key,
      q.new_storage_object_key, q.created_at queue_created_at, q.updated_at queue_updated_at,
      pg_catalog.coalesce(t.metadata#>>'{audio_v2,processing_revision}', '0')::int processing_revision,
      pg_catalog.coalesce(t.metadata#>>'{audio_v2,standard_compliant}', 'false')::boolean standard_compliant,
      case
        when q.status in ('queued','processing','failed') then q.status
        when pg_catalog.coalesce(t.metadata#>>'{audio_v2,processing_revision}', '0')::int >= 3
         and pg_catalog.coalesce(t.metadata#>>'{audio_v2,standard_compliant}', 'false')::boolean then 'validated'
        else 'pending'
      end effective_status
    from public.tracks t
    left join public.audio_remediation_queue q on q.track_id = t.id and q.processing_version = 'audio-v2'
    where t.status = 'available'
  )
  select pg_catalog.count(*) into v_total from records
  where (v_search is null or title ilike '%'||v_search||'%' or pg_catalog.coalesce(artist,'') ilike '%'||v_search||'%')
    and (v_status is null or effective_status = v_status);

  with records as (
    select t.*, q.status remediation_status,
      q.attempts, q.error_code, q.error_message, q.old_storage_object_key,
      q.new_storage_object_key, q.created_at queue_created_at, q.updated_at queue_updated_at,
      pg_catalog.coalesce(t.metadata#>>'{audio_v2,processing_revision}', '0')::int processing_revision,
      pg_catalog.coalesce(t.metadata#>>'{audio_v2,standard_compliant}', 'false')::boolean standard_compliant,
      case
        when q.status in ('queued','processing','failed') then q.status
        when pg_catalog.coalesce(t.metadata#>>'{audio_v2,processing_revision}', '0')::int >= 3
         and pg_catalog.coalesce(t.metadata#>>'{audio_v2,standard_compliant}', 'false')::boolean then 'validated'
        else 'pending'
      end effective_status
    from public.tracks t
    left join public.audio_remediation_queue q on q.track_id = t.id and q.processing_version = 'audio-v2'
    where t.status = 'available'
  )
  select pg_catalog.coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(row_data) order by row_data.updated_at desc), '[]'::jsonb)
    into v_rows
  from (
    select id, title, artist, duration_ms, mime_type, storage_object_key, updated_at, content_hash,
      pg_catalog.nullif(metadata->>'size_bytes','')::bigint size_bytes,
      metadata->>'public_url' public_url, metadata->>'source' source,
      pg_catalog.coalesce(metadata->>'processing_version', metadata#>>'{audio_v2,processing_version}', 'legacy') processing_version,
      processing_revision, standard_compliant,
      pg_catalog.coalesce(metadata->>'audio_audit_result', metadata#>>'{audio_v2,audit_status}', 'pending') audit_status,
      metadata#>>'{audio_v2,codec}' codec,
      pg_catalog.nullif(metadata#>>'{audio_v2,bitrate}','')::bigint bitrate,
      pg_catalog.nullif(metadata#>>'{audio_v2,target_bitrate}','')::bigint target_bitrate,
      metadata#>>'{audio_v2,bitrate_mode}' bitrate_mode,
      pg_catalog.nullif(metadata#>>'{audio_v2,sample_rate}','')::int sample_rate,
      pg_catalog.nullif(metadata#>>'{audio_v2,channels}','')::int channels,
      pg_catalog.nullif(metadata#>>'{audio_v2,loudness_lufs}','')::numeric loudness_lufs,
      pg_catalog.nullif(metadata#>>'{audio_v2,true_peak_dbfs}','')::numeric true_peak_dbfs,
      pg_catalog.nullif(metadata#>>'{audio_v2,loudness_gain_db}','')::numeric loudness_gain_db,
      pg_catalog.nullif(metadata#>>'{audio_v2,normalization_target_lufs}','')::numeric normalization_target_lufs,
      pg_catalog.nullif(metadata#>>'{audio_v2,true_peak_target_dbtp}','')::numeric true_peak_target_dbtp,
      effective_status queue_status, pg_catalog.coalesce(attempts, 0) attempts,
      error_code, error_message, old_storage_object_key, new_storage_object_key,
      queue_created_at, queue_updated_at
    from records
    where (v_search is null or title ilike '%'||v_search||'%' or pg_catalog.coalesce(artist,'') ilike '%'||v_search||'%')
      and (v_status is null or effective_status = v_status)
    order by updated_at desc
    limit pg_catalog.least(pg_catalog.greatest(p_limit, 1), 100)
    offset pg_catalog.greatest(p_offset, 0)
  ) row_data;
  return pg_catalog.jsonb_build_object(
    'rows', v_rows, 'total', v_total, 'processing_version', 'audio-v2',
    'processing_revision', 3, 'generated_at', pg_catalog.now()
  );
end;
$$;

revoke all on function public.admin_prepare_music_upload(uuid,text,text,bigint,text),
  public.admin_prepare_library_music_upload(uuid,text,text,bigint,text),
  public.worker_complete_audio_remediation(uuid,text,text,text,text,bigint,jsonb),
  public.admin_enqueue_audio_reprocess(uuid),
  public.admin_enqueue_audio_revision3_batch(int),
  public.admin_audio_processing_page(text,text,int,int)
from public, anon;

grant execute on function public.admin_prepare_music_upload(uuid,text,text,bigint,text),
  public.admin_prepare_library_music_upload(uuid,text,text,bigint,text),
  public.admin_enqueue_audio_reprocess(uuid),
  public.admin_enqueue_audio_revision3_batch(int),
  public.admin_audio_processing_page(text,text,int,int)
to authenticated;

revoke all on function public.worker_complete_audio_remediation(uuid,text,text,text,text,bigint,jsonb)
from authenticated;
grant execute on function public.worker_complete_audio_remediation(uuid,text,text,text,text,bigint,jsonb)
to service_role;

notify pgrst, 'reload schema';
commit;

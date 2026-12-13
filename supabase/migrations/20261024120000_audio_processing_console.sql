-- Dedicated audio-v2 processing console. Storage remains focused on capacity
-- and deletion; this RPC exposes the processing queue and validated metadata.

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
  v_search text := nullif(pg_catalog.btrim(p_search), '');
  v_status text := nullif(pg_catalog.lower(pg_catalog.btrim(p_status)), '');
begin
  perform private.require_admin_for_backend(array['superadmin','operations_manager'], null);
  if v_status is not null and v_status not in ('queued','processing','validated','legacy_reviewed','failed','pending') then
    raise exception 'audio_processing_status_invalid';
  end if;

  select count(*) into v_total
  from public.tracks t
  left join public.audio_remediation_queue q
    on q.track_id=t.id and q.processing_version='audio-v2'
  where t.status='available'
    and (v_search is null or t.title ilike '%'||v_search||'%' or coalesce(t.artist,'') ilike '%'||v_search||'%')
    and (v_status is null or coalesce(q.status,
      case when coalesce(t.metadata->>'audio_audit_result',t.metadata#>>'{audio_v2,audit_status}')='validated'
        then 'validated' else 'pending' end)=v_status);

  select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.updated_at desc),'[]'::jsonb)
  into v_rows
  from (
    select t.id,t.title,t.artist,t.duration_ms,t.mime_type,t.storage_object_key,t.updated_at,
      t.content_hash,
      nullif(t.metadata->>'size_bytes','')::bigint size_bytes,
      t.metadata->>'public_url' public_url,
      t.metadata->>'source' source,
      coalesce(t.metadata->>'processing_version',t.metadata#>>'{audio_v2,processing_version}','legacy') processing_version,
      coalesce(t.metadata->>'audio_audit_result',t.metadata#>>'{audio_v2,audit_status}','pending') audit_status,
      t.metadata#>>'{audio_v2,codec}' codec,
      nullif(t.metadata#>>'{audio_v2,bitrate}','')::bigint bitrate,
      nullif(t.metadata#>>'{audio_v2,sample_rate}','')::int sample_rate,
      nullif(t.metadata#>>'{audio_v2,channels}','')::int channels,
      nullif(t.metadata#>>'{audio_v2,loudness_lufs}','')::numeric loudness_lufs,
      nullif(t.metadata#>>'{audio_v2,true_peak_dbfs}','')::numeric true_peak_dbfs,
      nullif(t.metadata#>>'{audio_v2,loudness_gain_db}','')::numeric loudness_gain_db,
      coalesce(q.status,case when coalesce(t.metadata->>'audio_audit_result',t.metadata#>>'{audio_v2,audit_status}')='validated'
        then 'validated' else 'pending' end) queue_status,
      coalesce(q.attempts,0) attempts,q.error_code,q.error_message,
      q.old_storage_object_key,q.new_storage_object_key,q.created_at queue_created_at,q.updated_at queue_updated_at
    from public.tracks t
    left join public.audio_remediation_queue q
      on q.track_id=t.id and q.processing_version='audio-v2'
    where t.status='available'
      and (v_search is null or t.title ilike '%'||v_search||'%' or coalesce(t.artist,'') ilike '%'||v_search||'%')
      and (v_status is null or coalesce(q.status,
        case when coalesce(t.metadata->>'audio_audit_result',t.metadata#>>'{audio_v2,audit_status}')='validated'
          then 'validated' else 'pending' end)=v_status)
    order by t.updated_at desc
    limit least(greatest(p_limit,1),100) offset greatest(p_offset,0)
  ) row_data;
  return jsonb_build_object('rows',v_rows,'total',v_total,'processing_version','audio-v2','generated_at',now());
end;
$$;

-- Reprocessing changes production media, so Operations remains read-only.
create or replace function public.admin_enqueue_audio_reprocess(p_track_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_track public.tracks%rowtype; v_source text;
begin
  perform private.require_admin_for_backend(array['superadmin'],null);
  select * into v_track from public.tracks where id=p_track_id;
  if v_track.id is null then raise exception 'track_not_found'; end if;
  v_source:=coalesce(v_track.metadata->>'source_url',v_track.metadata->>'spotify_url');
  if nullif(v_source,'') is null then
    update public.tracks set metadata=jsonb_set(coalesce(metadata,'{}'::jsonb),'{audio_audit_result}','"legacy_reviewed"'::jsonb,true)
    where id=p_track_id;
    insert into public.audio_remediation_queue(track_id,source_url,status,old_storage_object_key,processing_version,error_code,error_message,updated_at)
    values(p_track_id,null,'legacy_reviewed',v_track.storage_object_key,'audio-v2','SOURCE_UNAVAILABLE',
      'Fonte original indisponível; arquivo atual preservado.',now())
    on conflict(track_id,processing_version) do update set status='legacy_reviewed',error_code='SOURCE_UNAVAILABLE',
      error_message='Fonte original indisponível; arquivo atual preservado.',updated_at=now();
    return jsonb_build_object('queued',false,'status','legacy_reviewed');
  end if;
  insert into public.audio_remediation_queue(track_id,source_url,status,old_storage_object_key,processing_version,updated_at)
  values(p_track_id,v_source,'queued',v_track.storage_object_key,'audio-v2',now())
  on conflict(track_id,processing_version) do update set source_url=excluded.source_url,status='queued',error_code=null,error_message=null,updated_at=now();
  return jsonb_build_object('queued',true,'status','queued');
end $$;

revoke all on function public.admin_audio_processing_page(text,text,int,int),
  public.admin_enqueue_audio_reprocess(uuid) from public,anon;
grant execute on function public.admin_audio_processing_page(text,text,int,int),
  public.admin_enqueue_audio_reprocess(uuid) to authenticated;
notify pgrst, 'reload schema';

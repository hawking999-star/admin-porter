begin;

-- A healthy provider must be checked before the next real import, not only after
-- a user has already hit an expired YouTube session.  The canary shares the
-- same global semaphore as real downloads, even when there is no playlist to
-- associate with a preventive probe.
alter table private.music_import_operation_leases
  alter column playlist_id drop not null;

comment on column private.music_import_operation_leases.playlist_id is
  'Playlist owning the operation, or NULL for a preventive provider canary.';

create or replace function public.worker_claim_youtube_probe(
  p_lease_seconds integer default 180
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_health private.music_provider_health%rowtype;
  v_playlist_id uuid;
begin
  select * into v_health
    from private.music_provider_health
   where provider = 'youtube'
   for update;

  if not found
     or v_health.next_probe_at is null
     or v_health.next_probe_at > pg_catalog.now()
     or coalesce(v_health.probe_lease_until, '-infinity'::timestamptz) > pg_catalog.now() then
    return pg_catalog.jsonb_build_object(
      'claimed', false,
      'status', v_health.status,
      'next_probe_at', v_health.next_probe_at
    );
  end if;

  select job.playlist_id into v_playlist_id
    from public.download_jobs job
   where job.operational_status = 'waiting_provider'
   order by job.provider_first_deferred_at nulls last, job.created_at, job.id
   limit 1;

  update private.music_provider_health
     set status = 'probing',
         probe_lease_until = pg_catalog.now() + pg_catalog.make_interval(
           secs => least(greatest(coalesce(p_lease_seconds, 180), 30), 600)
         ),
         updated_at = pg_catalog.now()
   where provider = 'youtube';

  return pg_catalog.jsonb_build_object(
    'claimed', true,
    'status', v_health.status,
    'next_probe_at', v_health.next_probe_at,
    'probe_playlist_id', v_playlist_id,
    'preventive', v_health.status = 'healthy'
  );
end;
$$;

create or replace function public.worker_record_youtube_probe_result(
  p_success boolean,
  p_error_code text default null,
  p_error_message text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resumed integer := 0;
  v_failures integer := 0;
  v_next timestamptz;
begin
  if p_success then
    -- YouTube sessions and PO tokens can rotate within the same day.  Six hours
    -- catches that drift before a normal import while keeping the canary light.
    v_next := pg_catalog.now() + interval '6 hours';

    update private.music_provider_health
       set total_blocked_seconds = total_blocked_seconds + case
             when first_failure_at is null then 0
             else greatest(
               extract(epoch from pg_catalog.now() - first_failure_at)::bigint,
               0
             )
           end,
           status = 'healthy',
           consecutive_failures = 0,
           first_failure_at = null,
           last_success_at = pg_catalog.now(),
           next_probe_at = v_next,
           probe_lease_until = null,
           error_code = null,
           error_message = null,
           updated_at = pg_catalog.now()
     where provider = 'youtube';

    update public.download_jobs
       set operational_status = 'queued',
           next_attempt_at = pg_catalog.now(),
           provider_resume_at = pg_catalog.now(),
           error_message = 'YouTube validado. Importação devolvida à fila.',
           updated_at = pg_catalog.now()
     where status = 'queued'
       and operational_status = 'waiting_provider';
    get diagnostics v_resumed = row_count;

    update private.music_import_tasks
       set status = 'queued',
           next_attempt_at = pg_catalog.now(),
           error_code = null,
           error_message = null,
           updated_at = pg_catalog.now()
     where status = 'waiting_provider';

    return pg_catalog.jsonb_build_object(
      'healthy', true,
      'resumed_jobs', v_resumed,
      'next_probe_at', v_next
    );
  end if;

  select coalesce(consecutive_failures, 0) into v_failures
    from private.music_provider_health
   where provider = 'youtube'
   for update;

  v_failures := greatest(v_failures + 1, 3);
  v_next := pg_catalog.now() + interval '60 minutes';

  update private.music_provider_health
     set status = 'blocked',
         consecutive_failures = v_failures,
         first_failure_at = coalesce(first_failure_at, pg_catalog.now()),
         last_failure_at = pg_catalog.now(),
         next_probe_at = v_next,
         probe_lease_until = null,
         error_code = left(coalesce(p_error_code, 'YOUTUBE_CANARY_FAILED'), 120),
         error_message = left(
           coalesce(p_error_message, 'Falha no canário do YouTube.'),
           1000
         ),
         updated_at = pg_catalog.now()
   where provider = 'youtube';

  return pg_catalog.jsonb_build_object(
    'healthy', false,
    'next_probe_at', v_next
  );
end;
$$;

revoke all on function public.worker_claim_youtube_probe(integer)
  from public, anon, authenticated;
revoke all on function public.worker_record_youtube_probe_result(boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.worker_claim_youtube_probe(integer) to service_role;
grant execute on function public.worker_record_youtube_probe_result(boolean, text, text)
  to service_role;

-- Existing healthy installations did not have a next probe because the old
-- circuit only tested after a failure.  Queue one preventive check after deploy.
update private.music_provider_health
   set next_probe_at = pg_catalog.now(),
       updated_at = pg_catalog.now()
 where provider = 'youtube'
   and status = 'healthy'
   and next_probe_at is null;

-- Production currently runs one Railway replica.  Keep the admin health card
-- truthful; this can be raised together with Railway scaling later.
update private.music_import_runtime_config
   set worker_replica_target = 1,
       updated_at = pg_catalog.now()
 where singleton
   and worker_replica_target <> 1;

commit;

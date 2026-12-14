begin;

-- YouTube can rotate an otherwise valid session within a few hours.  A six-hour
-- health window left the admin reporting the provider as healthy after the
-- Railway egress had already started receiving bot challenges.  Keep the probe
-- lightweight, but refresh it often enough to fail closed before a real import.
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
    v_next := pg_catalog.now() + interval '30 minutes';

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
  v_next := pg_catalog.now() + interval '15 minutes';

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

revoke all on function public.worker_record_youtube_probe_result(boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.worker_record_youtube_probe_result(boolean, text, text)
  to service_role;

update private.music_provider_health
   set next_probe_at = least(
         coalesce(next_probe_at, pg_catalog.now()),
         pg_catalog.now() + interval '30 minutes'
       ),
       updated_at = pg_catalog.now()
 where provider = 'youtube';

commit;

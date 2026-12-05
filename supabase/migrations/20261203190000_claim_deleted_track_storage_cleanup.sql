-- Tracks removed by the current deletion flow use status `deleted`.  The
-- original claimant only accepted the legacy `disabled` status, leaving R2
-- objects queued forever until the bucket reached its capacity limit.
create or replace function public.claim_storage_deletion_job()
returns table(job_id uuid, track_id uuid, storage_object_key text, attempts integer)
language sql
security definer
set search_path = ''
as $$
  with candidate as (
    select job.id
      from public.storage_deletion_jobs job
      join public.tracks track
        on track.id = job.track_id
       and track.status in ('disabled', 'deleted')
     where (
       (
         job.status in ('queued', 'error')
         and job.next_attempt_at <= pg_catalog.now()
       )
       or (
         job.status = 'running'
         and job.locked_at < pg_catalog.now() - interval '10 minutes'
       )
     )
       and not exists (
         select 1
           from public.playlist_tracks playlist_track
          where playlist_track.track_id = job.track_id
       )
     order by job.created_at
     for update of job skip locked
     limit 1
  ), claimed as (
    update public.storage_deletion_jobs job
       set status = 'running',
           attempts = job.attempts + 1,
           locked_at = pg_catalog.now(),
           updated_at = pg_catalog.now()
      from candidate
     where job.id = candidate.id
    returning job.id, job.track_id, job.storage_object_key, job.attempts
  )
  select id, track_id, storage_object_key, attempts
    from claimed;
$$;

revoke all on function public.claim_storage_deletion_job()
  from public, anon, authenticated;
grant execute on function public.claim_storage_deletion_job() to service_role;

-- Historical request snapshots and terminal legacy jobs retained active item
-- states after the resilient importer was introduced. Reconcile only rows that
-- are provably terminal; genuine review work remains untouched.

update public.playlist_request_tracks item
   set item_status = 'completed',
       error_message = null,
       last_error_code = null,
       locked_at = null,
       updated_at = pg_catalog.now()
 where item.item_status in ('pending', 'resolving', 'resolved', 'processing')
   and item.track_id is not null
   and (
     item.download_job_id is null
     or exists (
       select 1
         from public.download_jobs job
        where job.id = item.download_job_id
          and job.operational_status in (
            'completed', 'completed_with_issues', 'failed', 'cancelled'
          )
     )
   );

update public.playlist_request_tracks item
   set item_status = 'skipped',
       error_message = 'Item histórico encerrado porque a importação já terminou sem uma faixa vinculada.',
       last_error_code = 'ADMIN_RECONCILED_TERMINAL_IMPORT',
       locked_at = null,
       updated_at = pg_catalog.now()
 where item.item_status in ('pending', 'resolving', 'resolved', 'processing')
   and item.track_id is null
   and exists (
     select 1
       from public.download_jobs job
      where job.id = item.download_job_id
        and job.operational_status in (
          'completed', 'completed_with_issues', 'failed', 'cancelled'
        )
   );

-- Jobs created before the resilient importer received operational_status='queued'
-- as a column default even when their legacy status was already terminal. This
-- made the Admin report 132 completed historical imports as active work.

update public.download_jobs
   set operational_status = case status
     when 'done' then 'completed'
     when 'partial' then 'completed_with_issues'
     when 'error' then 'failed'
     else operational_status
   end
 where operational_status = 'queued'
   and status in ('done', 'partial', 'error');

comment on column public.download_jobs.operational_status is
  'Operational state used by the resilient importer; historical terminal legacy jobs are reconciled by migration 20261211193000.';

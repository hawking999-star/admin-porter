-- The previous circuit schedule was produced by the strategy order that spent
-- the entire deadline before trying valid cookies. Ask the deployed worker to
-- run its authorized canary now; the worker still decides health from the real
-- download result.

update private.music_provider_health
   set status = 'degraded',
       next_probe_at = pg_catalog.now(),
       probe_lease_until = null,
       updated_at = pg_catalog.now()
 where provider = 'youtube'
   and status in ('blocked', 'degraded', 'probing');

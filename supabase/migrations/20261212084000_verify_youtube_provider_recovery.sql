-- Run the production provider probe once more after the canary stopped using
-- remote metadata extraction. This is deliberately idempotent for healthy
-- providers so a successful probe is never reopened by a later replay.

update private.music_provider_health
   set status = 'degraded',
       next_probe_at = pg_catalog.now(),
       probe_lease_until = null,
       updated_at = pg_catalog.now()
 where provider = 'youtube'
   and status in ('blocked', 'degraded', 'probing');

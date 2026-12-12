-- The configured health-check media is intentionally silent. The deployed
-- worker now probes provider delivery without treating that media content as
-- a global YouTube failure, so request one immediate production verification.

update private.music_provider_health
   set status = 'degraded',
       next_probe_at = pg_catalog.now(),
       probe_lease_until = null,
       updated_at = pg_catalog.now()
 where provider = 'youtube'
   and status in ('blocked', 'degraded', 'probing');

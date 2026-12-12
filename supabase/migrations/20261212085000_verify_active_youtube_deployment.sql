-- The prior probe was claimed by the draining Railway replica during deploy.
-- Request one final probe now that only the browser-impersonating replica is
-- active. Healthy providers remain unchanged on replay.

update private.music_provider_health
   set status = 'degraded',
       next_probe_at = pg_catalog.now(),
       probe_lease_until = null,
       updated_at = pg_catalog.now()
 where provider = 'youtube'
   and status in ('blocked', 'degraded', 'probing');

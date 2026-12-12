-- Request the production canary after enabling curl_cffi browser
-- impersonation. Healthy providers are intentionally left untouched.

update private.music_provider_health
   set status = 'degraded',
       next_probe_at = pg_catalog.now(),
       probe_lease_until = null,
       updated_at = pg_catalog.now()
 where provider = 'youtube'
   and status in ('blocked', 'degraded', 'probing');

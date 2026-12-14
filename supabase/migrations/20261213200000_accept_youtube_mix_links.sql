begin;

create or replace function public.parse_music_url(p_url text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_url text := nullif(pg_catalog.btrim(p_url), '');
  v_match text[];
  v_path text;
  v_video text;
  v_playlist text;
  v_normalized text;
begin
  if v_url is null or pg_catalog.length(v_url) > 2048 then return null; end if;
  v_match := pg_catalog.regexp_match(
    pg_catalog.regexp_replace(v_url, '[?#].*$', ''),
    '^https?://open[.]spotify[.]com/(intl-[a-z]{2}/)?(track|album|playlist)/([A-Za-z0-9]{22})/?$', 'i');
  if v_match is not null then
    return pg_catalog.jsonb_build_object('source', 'spotify',
      'resourceType', pg_catalog.lower(v_match[2]), 'resourceId', v_match[3],
      'originalUrl', p_url, 'normalizedUrl',
      'https://open.spotify.com/' || pg_catalog.lower(v_match[2]) || '/' || v_match[3]);
  end if;

  v_match := pg_catalog.regexp_match(v_url,
    '^https?://youtu[.]be/([A-Za-z0-9_-]{11})/?([?#].*)?$', 'i');
  if v_match is not null then
    v_video := v_match[1];
    v_path := '/watch';
  else
    v_match := pg_catalog.regexp_match(v_url,
      '^https?://(www[.]|music[.]|m[.])?youtube[.]com(/[^?#]*)?([?#].*)?$', 'i');
    if v_match is null then return null; end if;
    v_path := v_match[2];
    if v_path not in ('/playlist', '/watch') or v_path is null then return null; end if;
    if v_path = '/watch' then
      v_video := (pg_catalog.regexp_match(v_url, '[?&]v=([A-Za-z0-9_-]{11})(&|#|$)', 'i'))[1];
    end if;
  end if;

  if v_url ~* '[?&]list=' then
    v_playlist := (pg_catalog.regexp_match(v_url, '[?&]list=([A-Za-z0-9_-]+)(&|#|$)', 'i'))[1];
    if v_playlist is null or pg_catalog.upper(pg_catalog.left(v_playlist, 2)) = any(array['UL','LL','WL']) then
      return null;
    end if;
    if pg_catalog.upper(pg_catalog.left(v_playlist, 2)) = 'RD' then
      if v_video is null then return null; end if;
      v_normalized := 'https://www.youtube.com/watch?v=' || v_video || '&list=' || v_playlist;
    else
      v_normalized := 'https://www.youtube.com/playlist?list=' || v_playlist;
    end if;
    return pg_catalog.jsonb_build_object('source', 'youtube', 'resourceType', 'playlist',
      'resourceId', v_playlist, 'originalUrl', p_url, 'normalizedUrl', v_normalized);
  end if;
  if v_path = '/watch' and v_video is not null then
    return pg_catalog.jsonb_build_object('source', 'youtube', 'resourceType', 'video',
      'resourceId', v_video, 'originalUrl', p_url,
      'normalizedUrl', 'https://www.youtube.com/watch?v=' || v_video);
  end if;
  return null;
end;
$$;

-- Validate the canonical RPC contract before committing the parser change.
do $$
declare v_url text;
begin
  foreach v_url in array array[
    'https://www.youtube.com/watch?v=hQf7MeBTR2E&list=RDhQf7MeBTR2E&start_radio=1',
    'https://youtu.be/hQf7MeBTR2E?list=RDhQf7MeBTR2E',
    'https://m.youtube.com/watch?v=hQf7MeBTR2E&list=RDhQf7MeBTR2E'
  ] loop
    if public.parse_music_url(v_url)->>'normalizedUrl' is distinct from
      'https://www.youtube.com/watch?v=hQf7MeBTR2E&list=RDhQf7MeBTR2E' then
      raise exception 'MIX_NORMALIZATION_FAILED';
    end if;
  end loop;
  foreach v_url in array array[
    'https://youtube.com/playlist?list=RDexample',
    'https://youtube.com/watch?v=invalid&list=RDexample',
    'https://youtube.com/watch?v=hQf7MeBTR2E&list=WL',
    'https://youtube.com.evil.test/watch?v=hQf7MeBTR2E&list=RDexample'
  ] loop
    if public.parse_music_url(v_url) is not null then raise exception 'INVALID_MIX_ACCEPTED'; end if;
  end loop;
  if public.parse_music_url('https://youtube.com/playlist?list=PLexample')->>'resourceType' is distinct from 'playlist'
    or public.parse_music_url('https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl')->>'resourceType' is distinct from 'track'
  then raise exception 'LEGACY_LINK_REGRESSION'; end if;
end;
$$;
notify pgrst, 'reload schema';
commit;

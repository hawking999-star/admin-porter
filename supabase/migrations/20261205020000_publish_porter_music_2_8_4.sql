begin;

do $$
declare
  v_release_id uuid;
  v_released_at timestamptz := pg_catalog.now();
begin
  update public.app_releases
     set status = case when status = 'released' then 'superseded' else status end,
         is_current = false
   where channel = 'stable'
     and is_current = true
     and version <> '2.8.4';

  insert into public.app_releases (
    version, platform, channel, status, is_current, mandatory, minimum_version,
    title, release_notes, manifest_key, installer_key, blockmap_key,
    sha512, size_bytes, approved_at, released_at
  ) values (
    '2.8.4', 'win32-x64', 'stable', 'released', true, true, null,
    'Áudio Opus padronizado e reprodução protegida',
    'Padroniza o player para faixas Opus revision 3 com ganho neutro e proteção de pico em -2 dBTP. Faixas legadas continuam com o comportamento anterior até a migração segura.',
    'stable/manifests/2.8.4.yml',
    'stable/Porter-Music-Setup-2.8.4-x64.exe',
    'stable/Porter-Music-Setup-2.8.4-x64.exe.blockmap',
    'lCuuBnJoyiHluowTzQy+qO6ftj1BwMA43Eg3ybfHrRaAm9uVTs7RcY5odlPiUDN2aT1Rat8GrrNpv9aF5KUsjQ==',
    141839733, v_released_at, v_released_at
  )
  on conflict (version) do update
    set platform = excluded.platform,
        channel = excluded.channel,
        status = excluded.status,
        is_current = excluded.is_current,
        mandatory = excluded.mandatory,
        minimum_version = excluded.minimum_version,
        title = excluded.title,
        release_notes = excluded.release_notes,
        manifest_key = excluded.manifest_key,
        installer_key = excluded.installer_key,
        blockmap_key = excluded.blockmap_key,
        sha512 = excluded.sha512,
        size_bytes = excluded.size_bytes,
        approved_at = coalesce(public.app_releases.approved_at, excluded.approved_at),
        released_at = coalesce(public.app_releases.released_at, excluded.released_at)
  returning id into v_release_id;

  insert into public.app_release_notes (
    app_release_id, version_number, title, summary, content, status, published_at
  ) values (
    v_release_id,
    '2.8.4',
    'Áudio mais uniforme e protegido',
    'O Porter Music agora reconhece o novo padrão de áudio Opus usado nas faixas processadas.',
    E'• Reprodução neutra para faixas no padrão Opus revision 3\n• Proteção de pico em -2 dBTP\n• Compatibilidade preservada para as faixas antigas\n• Melhor continuidade nas trocas de faixa',
    'published',
    v_released_at
  )
  on conflict (app_release_id) do update
    set version_number = excluded.version_number,
        title = excluded.title,
        summary = excluded.summary,
        content = excluded.content,
        status = excluded.status,
        published_at = excluded.published_at,
        updated_at = pg_catalog.now();

  insert into public.app_release_audit (
    release_id, action, previous_status, new_status, metadata
  ) values (
    v_release_id,
    'released',
    'approved',
    'released',
    pg_catalog.jsonb_build_object(
      'version', '2.8.4',
      'channel', 'stable',
      'source', 'production_audio_revision3_rollout',
      'artifact_size_bytes', 141839733
    )
  );
end;
$$;

notify pgrst, 'reload schema';
commit;

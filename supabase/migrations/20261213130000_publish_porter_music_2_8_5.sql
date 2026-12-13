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
     and version <> '2.8.5';

  insert into public.app_releases(
    version, platform, channel, status, is_current, mandatory, minimum_version,
    title, release_notes, manifest_key, installer_key, blockmap_key,
    sha512, size_bytes, approved_at, released_at
  ) values (
    '2.8.5', 'win32-x64', 'stable', 'released', true, true, null,
    'Turnos corrigidos, chamadas mais rápidas e nova barra superior',
    'Corrige a validação dos turnos 12x36, reduz o tempo de retomada após chamadas, libera capturas de tela para suporte e realinha o cabeçalho. O catálogo Opus revision 3 permanece com ganho neutro e proteção de pico.',
    'stable/manifests/2.8.5.yml',
    'stable/Porter-Music-Setup-2.8.5-x64.exe',
    'stable/Porter-Music-Setup-2.8.5-x64.exe.blockmap',
    '3c37tjWmZe4oGzeYbSyb05eej+N+vZmCB5JihI9A3aOZtY1taMfPWyOzboERQQroOl+dWFXqTM2JQLHkTahYGg==',
    141839699, v_released_at, v_released_at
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

  insert into public.app_release_notes(
    app_release_id, version_number, title, summary, content, status, published_at
  ) values (
    v_release_id,
    '2.8.5',
    'Mais agilidade nas chamadas e correção de turno',
    'Esta atualização corrige o acesso dentro do turno e melhora a experiência da janela principal.',
    E'• Turnos 12x36 diurno e noturno corrigidos\n• Retomada mais rápida após encerrar uma chamada\n• Capturas de tela liberadas para pedidos de suporte\n• Cabeçalho e controles superiores realinhados\n• Catálogo de áudio integralmente padronizado em Opus',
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

  insert into public.app_release_audit(
    release_id, action, previous_status, new_status, metadata
  ) values (
    v_release_id,
    'released',
    'approved',
    'released',
    pg_catalog.jsonb_build_object(
      'version', '2.8.5',
      'channel', 'stable',
      'source', 'shift_call_and_titlebar_rollout',
      'artifact_size_bytes', 141839699
    )
  );
end;
$$;

notify pgrst, 'reload schema';
commit;

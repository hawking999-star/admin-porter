begin;
do $$
declare v_id uuid;
begin
  update public.app_releases
     set status = case when status = 'released' then 'superseded' else status end,
         is_current = false
   where channel = 'stable' and is_current and version <> '2.8.6';

  insert into public.app_releases(
    version, platform, channel, status, is_current, mandatory, minimum_version,
    title, release_notes, manifest_key, installer_key, blockmap_key,
    sha512, size_bytes, approved_at, released_at
  ) values (
    '2.8.6', 'win32-x64', 'stable', 'released', true, true, null,
    'Mix do YouTube, cabeçalho alinhado e correções de turno',
    'Aceita Mix do YouTube, organiza o resumo do operador e inclui as correções de turno, retomada após chamadas e capturas de tela da versão 2.8.5.',
    'stable/manifests/2.8.6.yml',
    'stable/Porter-Music-Setup-2.8.6-x64.exe',
    'stable/Porter-Music-Setup-2.8.6-x64.exe.blockmap',
    'rNWD62yG5PcDtSwHqvVM+7RZ19NhHv+r8Ve85+hx0jgrSFH3rRb735lwsun9TsX7e3/Iy6aUCWI7Qrt32k1tng==',
    141839705, pg_catalog.now(), pg_catalog.now()
  ) on conflict (version) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.app_releases where version = '2.8.6'
      and sha512 = 'rNWD62yG5PcDtSwHqvVM+7RZ19NhHv+r8Ve85+hx0jgrSFH3rRb735lwsun9TsX7e3/Iy6aUCWI7Qrt32k1tng=='
      and size_bytes = 141839705;
    if v_id is null then raise exception 'RELEASE_ARTIFACT_MISMATCH'; end if;
    update public.app_releases set status='released', is_current=true where id=v_id;
  end if;

  insert into public.app_release_notes(
    app_release_id, version_number, title, summary, content, status, published_at
  ) values (
    v_id, '2.8.6', 'Mix do YouTube e melhorias no aplicativo',
    'Compartilhe seu Mix e aproveite o cabeçalho reorganizado, com as correções de turno e chamadas.',
    E'• Links compartilhados de Mix do YouTube aceitos\n• Nome, status e tempo restante reorganizados\n• Correção do acesso nos turnos diurno e noturno\n• Retomada mais rápida após chamadas\n• Capturas de tela liberadas para suporte\n• Reprodução Opus com ganho neutro e proteção de pico',
    'published', pg_catalog.now()
  ) on conflict (app_release_id) do nothing;

  insert into public.app_release_audit(release_id, action, previous_status, new_status, metadata)
  values (v_id, 'released', 'approved', 'released',
    pg_catalog.jsonb_build_object('version','2.8.6','source','mix_and_header_completion','artifact_size_bytes',141839705));
end;
$$;

update public.app_notices
set title = 'Atualização 2.8.6 disponível',
    message = E'A versão 2.8.6 traz correções de turno, retomada mais rápida após chamadas, capturas de tela liberadas, cabeçalho reorganizado e suporte a Mix do YouTube. Conclua a instalação quando o aplicativo oferecer a atualização.\n\nNovas importações estão temporariamente limitadas pelo espaço de armazenamento. A reprodução das faixas disponíveis continua funcionando. Algumas faixas antigas permanecem pendentes de recuperação da fonte. Se precisar de suporte, envie uma captura da tela.',
    severity = 'warning', starts_at = pg_catalog.now(),
    ends_at = pg_catalog.now() + interval '3 days', updated_at = pg_catalog.now()
where id = 'e1d0e665-182e-41bd-934a-85021dcf50f7'::uuid;

notify pgrst, 'reload schema';
commit;

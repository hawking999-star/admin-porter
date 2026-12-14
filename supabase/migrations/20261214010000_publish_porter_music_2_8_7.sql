begin;
do $$
declare v_id uuid;
begin
  -- Do not overwrite a newer release published concurrently.
  if exists (select 1 from public.app_releases where channel='stable' and is_current
    and version not in ('2.8.6','2.8.7')) then
    raise exception 'CURRENT_RELEASE_CHANGED';
  end if;
  update public.app_releases
     set status = case when status='released' then 'superseded' else status end,
         is_current=false
   where channel='stable' and is_current and version <> '2.8.7';

  insert into public.app_releases(
    version, platform, channel, status, is_current, mandatory, minimum_version,
    title, release_notes, manifest_key, installer_key, blockmap_key,
    sha512, size_bytes, approved_at, released_at
  ) values (
    '2.8.7', 'win32-x64', 'stable', 'released', true, true, null,
    'Novo cabeçalho com tempo restante compacto',
    'Organiza identidade e status à esquerda, com tempo restante menor à direita. Preserva o nome colorido e a coroa de Superadmin e apresenta o turno oficial abaixo do contador.',
    'stable/manifests/2.8.7.yml',
    'stable/Porter-Music-Setup-2.8.7-x64.exe',
    'stable/Porter-Music-Setup-2.8.7-x64.exe.blockmap',
    'hdhJAFPA/qIBqrroOW5EhTLCAMShkXg7GW2sRfipxjvnlKU7ZuOWdoQH5gvXmMjYCpwfxK/xuEkdHimXmmUFNg==',
    141839999, pg_catalog.now(), pg_catalog.now()
  ) on conflict (version) do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from public.app_releases where version='2.8.7'
      and sha512='hdhJAFPA/qIBqrroOW5EhTLCAMShkXg7GW2sRfipxjvnlKU7ZuOWdoQH5gvXmMjYCpwfxK/xuEkdHimXmmUFNg=='
      and size_bytes=141839999;
    if v_id is null then raise exception 'RELEASE_ARTIFACT_MISMATCH'; end if;
    update public.app_releases set status='released',is_current=true where id=v_id;
  end if;

  insert into public.app_release_notes(
    app_release_id, version_number, title, summary, content, status, published_at
  ) values (
    v_id, '2.8.7', 'Novo cabeçalho do Porter Music',
    'Informações do operador e do turno mais organizadas, com contador discreto.',
    E'• Identidade e status à esquerda\n• Tempo restante compacto à direita\n• Nome colorido e coroa de Superadmin preservados\n• Turno oficial abaixo do contador\n• Layout ajustado para janelas estreitas\n• Sem alterações nas regras de acesso ou reprodução',
    'published', pg_catalog.now()
  ) on conflict (app_release_id) do nothing;
  insert into public.app_release_audit(release_id,action,previous_status,new_status,metadata)
  values (v_id,'released','approved','released',pg_catalog.jsonb_build_object(
    'version','2.8.7','source','approved_shift_header','artifact_size_bytes',141839999,
    'storage_exception','installer_only','audio_storage_cap_bytes',9500000000));
end;
$$;

-- Preserve the storage warning and any user-edited notice.
update public.app_notices
set title='Atualização 2.8.7 disponível',
    message=pg_catalog.replace(message,'A versão 2.8.6 traz','A versão 2.8.7 traz um novo cabeçalho com contador compacto, além de'),
    updated_at=pg_catalog.now()
where id='e1d0e665-182e-41bd-934a-85021dcf50f7'::uuid
  and title='Atualização 2.8.6 disponível'
  and message like 'A versão 2.8.6 traz%';
notify pgrst, 'reload schema';
commit;

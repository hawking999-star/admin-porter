begin;

update public.app_notices
   set status = 'disabled',
       is_active = false,
       updated_at = pg_catalog.now()
 where id = 'ad1e5be1-5969-4c4e-82de-afad48338eec'::uuid
   and (status <> 'disabled' or is_active is true);

insert into public.app_notices(
  id, title, message, severity, status, starts_at, ends_at, is_active,
  audience_type, requires_ack, created_at, updated_at
) values (
  'e1d0e665-182e-41bd-934a-85021dcf50f7'::uuid,
  'Manutenção concluída',
  E'As melhorias do Porter Music foram concluídas. O catálogo de áudio foi padronizado, os turnos foram corrigidos e a versão 2.8.5 está disponível.\n\nAo receber a atualização, conclua a instalação normalmente. Se notar qualquer comportamento inesperado, agora você pode tirar uma captura da tela e enviá-la ao suporte.',
  'success',
  'active',
  pg_catalog.now(),
  pg_catalog.now() + interval '3 days',
  true,
  'all',
  false,
  pg_catalog.now(),
  pg_catalog.now()
)
on conflict (id) do update
  set title = excluded.title,
      message = excluded.message,
      severity = excluded.severity,
      status = excluded.status,
      starts_at = excluded.starts_at,
      ends_at = excluded.ends_at,
      is_active = excluded.is_active,
      audience_type = excluded.audience_type,
      condominium_id = null,
      operator_id = null,
      shift = null,
      requires_ack = excluded.requires_ack,
      updated_at = pg_catalog.now();

commit;

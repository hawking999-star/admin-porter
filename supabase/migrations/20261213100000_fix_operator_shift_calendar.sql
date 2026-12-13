begin;

-- Os turnos oferecidos pelo Admin são horários operacionais diários. O valor
-- histórico de segunda a sexta fazia operadores válidos parecerem fora do
-- turno aos fins de semana.
update public.shifts
set days_of_week = array[0,1,2,3,4,5,6]::smallint[],
    updated_at = pg_catalog.now()
where active is true
  and name in ('12x36 Diurno', '12x36 Noturno');

-- O modelo 6x1 foi retirado. Converte registros existentes para o 12x36 mais
-- próximo, preservando as referências atuais dos operadores e das sessões.
update public.shifts
set name = case when starts_at < time '12:00' then '12x36 Diurno' else '12x36 Noturno' end,
    starts_at = case when starts_at < time '12:00' then time '06:00' else time '18:00' end,
    ends_at = case when starts_at < time '12:00' then time '18:00' else time '06:00' end,
    days_of_week = array[0,1,2,3,4,5,6]::smallint[],
    timezone = 'America/Sao_Paulo',
    updated_at = pg_catalog.now()
where active is true
  and name = '6x1';

-- Restaura somente atribuições removidas nos últimos três dias durante o
-- incidente. Contas antigas que já estavam sem turno permanecem intactas.
with latest_assignment as (
  select distinct on (log.entity_id)
    log.entity_id as operator_id,
    log.admin_user_id,
    (log.after_data->>'shift_id')::uuid as shift_id,
    log.occurred_at
  from public.admin_audit_logs log
  where log.entity_type = 'operator'
    and log.action = 'operator_shift_updated'
    and log.after_data->>'shift_id' is not null
  order by log.entity_id, log.occurred_at desc
), restored as (
  update public.operators operator
     set default_shift_id = assignment.shift_id,
         updated_at = pg_catalog.now()
    from latest_assignment assignment
    join public.shifts shift on shift.id = assignment.shift_id and shift.active is true
   where operator.id = assignment.operator_id
     and operator.active is true
     and operator.default_shift_id is null
     and operator.updated_at >= pg_catalog.now() - interval '3 days'
     and assignment.occurred_at <= operator.updated_at
  returning operator.id, assignment.admin_user_id, assignment.shift_id
)
insert into public.admin_audit_logs(
  admin_user_id, action, entity_type, entity_id, before_data, after_data, occurred_at
)
select
  admin_user_id,
  'operator_shift_restored_after_calendar_fix',
  'operator',
  id,
  pg_catalog.jsonb_build_object('shift_id', null),
  pg_catalog.jsonb_build_object('shift_id', shift_id, 'reason', 'weekend_calendar_fix'),
  pg_catalog.now()
from restored;

create or replace function public.admin_set_operator_shift(
  p_operator uuid,
  p_kind text,
  p_start text default null,
  p_end text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.admin_users%rowtype;
  v_operator public.operators%rowtype;
  v_previous_shift uuid;
  v_shift_id uuid;
  v_name text;
  v_start time;
  v_end time;
begin
  select * into v_operator
  from public.operators
  where id = p_operator
  for update;

  if v_operator.id is null then
    raise exception 'operator_not_found';
  end if;

  v_admin := private.require_admin(
    array['superadmin','unit_manager','operations_manager'],
    v_operator.unit_id
  );
  v_previous_shift := v_operator.default_shift_id;

  if p_kind = 'none' then
    update public.operators
       set default_shift_id = null,
           updated_at = pg_catalog.now()
     where id = p_operator;

    insert into public.admin_audit_logs(
      admin_user_id, action, entity_type, entity_id, before_data, after_data, occurred_at
    ) values (
      v_admin.id, 'operator_shift_updated', 'operator', p_operator,
      pg_catalog.jsonb_build_object('shift_id', v_previous_shift),
      pg_catalog.jsonb_build_object('shift_id', null, 'kind', 'none'),
      pg_catalog.now()
    );
    return null;
  elsif p_kind = '12x36_dia' then
    v_name := '12x36 Diurno';
    v_start := time '06:00';
    v_end := time '18:00';
  elsif p_kind = '12x36_noite' then
    v_name := '12x36 Noturno';
    v_start := time '18:00';
    v_end := time '06:00';
  else
    raise exception 'shift_kind_invalid';
  end if;

  insert into public.shifts(
    unit_id, name, starts_at, ends_at, days_of_week, timezone, active, created_at, updated_at
  ) values (
    v_operator.unit_id, v_name, v_start, v_end,
    array[0,1,2,3,4,5,6]::smallint[], 'America/Sao_Paulo', true,
    pg_catalog.now(), pg_catalog.now()
  ) returning id into v_shift_id;

  update public.operators
     set default_shift_id = v_shift_id,
         updated_at = pg_catalog.now()
   where id = p_operator;

  insert into public.admin_audit_logs(
    admin_user_id, action, entity_type, entity_id, before_data, after_data, occurred_at
  ) values (
    v_admin.id, 'operator_shift_updated', 'operator', p_operator,
    pg_catalog.jsonb_build_object('shift_id', v_previous_shift),
    pg_catalog.jsonb_build_object(
      'shift_id', v_shift_id, 'kind', p_kind, 'starts_at', v_start, 'ends_at', v_end,
      'days_of_week', array[0,1,2,3,4,5,6]::smallint[]
    ),
    pg_catalog.now()
  );

  return v_shift_id;
end;
$$;

revoke all on function public.admin_set_operator_shift(uuid, text, text, text)
from public, anon;
grant execute on function public.admin_set_operator_shift(uuid, text, text, text)
to authenticated;

-- Sessões continuam válidas. Estados que estavam fora do turno são
-- reconciliados imediatamente quando a nova janela já está ativa.
update public.operator_states state
set status = 'active',
    reason_code = 'shift_calendar_reconciled',
    effective_at = pg_catalog.now(),
    revision = state.revision + 1,
    updated_at = pg_catalog.now()
from public.operators operator
left join lateral (
  select session.shift_id
  from public.operator_sessions session
  where session.operator_id = operator.id
    and session.status = 'active'
  order by session.started_at desc
  limit 1
) current_session on true
where state.operator_id = operator.id
  and state.status = 'outside_shift'
  and coalesce(
    (public._app_shift_info(coalesce(current_session.shift_id, operator.default_shift_id))->>'in_shift')::boolean,
    true
  );

notify pgrst, 'reload schema';
commit;

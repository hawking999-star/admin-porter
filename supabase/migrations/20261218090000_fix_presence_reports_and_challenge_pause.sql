-- Revisão geral de 17/12/2026: presença real, relatórios corretos e pausa de desafios.
--
-- Compatível com os apps 2.8.x já instalados: nenhuma função chamada pelo app muda
-- de assinatura ou de resposta, e nenhuma sessão válida é encerrada.
-- Reversão: docs/relatorios/2026-12-17-revisao-geral/rollback.sql

begin;

-- 1. Presença -------------------------------------------------------------------
-- O app confirma a sessão a cada 60 s. Sem sinal por 5 min, o painel deixa de
-- mostrá-la como online, mas NÃO a encerra: se o app voltar, ela volta a aparecer.

create or replace function private.operator_session_is_live(
  p_status text,
  p_expires_at timestamptz,
  p_last_heartbeat_at timestamptz,
  p_started_at timestamptz
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    p_status = 'active'
      and p_expires_at > pg_catalog.now()
      and coalesce(p_last_heartbeat_at, p_started_at) > pg_catalog.now() - interval '5 minutes',
    false
  )
$$;

-- Fim real de uma sessão para os relatórios.
-- Logout normal: vale a hora da saída. Sessão que caiu: vale o último sinal de vida
-- ou a última atividade registrada (versões antigas do app quase não enviavam sinal).
create or replace function private.operator_session_effective_end(p_session_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when s.status = 'ended' and s.ended_at is not null then s.ended_at
    when private.operator_session_is_live(
      s.status, s.expires_at, s.last_heartbeat_at, s.started_at
    ) then pg_catalog.now()
    else least(
      coalesce(s.ended_at, s.expires_at),
      pg_catalog.now(),
      greatest(
        s.started_at,
        s.last_heartbeat_at,
        (
          select max(h.occurred_at)
          from public.operator_status_history h
          where h.session_id = s.id
            and h.reason_code <> 'session_expired'
        )
      ) + interval '5 minutes'
    )
  end
  from public.operator_sessions s
  where s.id = p_session_id
$$;

revoke all on function private.operator_session_is_live(text, timestamptz, timestamptz, timestamptz)
  from public, anon, authenticated;
revoke all on function private.operator_session_effective_end(uuid)
  from public, anon, authenticated;

create index if not exists operator_status_history_session_idx
  on public.operator_status_history(session_id, occurred_at desc);

-- Causa do "online fantasma": ao vencer, a sessão virava 'expired' e o estado do
-- Operador continuava 'active'. Logout e novo login já tratam o estado sozinhos.
create or replace function private.set_operator_offline_on_session_expired()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state public.operator_states%rowtype;
begin
  update public.operator_states
     set status = 'offline',
         reason_code = 'session_expired',
         effective_at = pg_catalog.now(),
         revision = revision + 1,
         updated_at = pg_catalog.now()
   where operator_id = new.operator_id
     and session_id = new.id
     and status <> 'offline'
  returning * into v_state;

  if found then
    insert into public.operator_status_history(
      operator_id, session_id, from_status, to_status, reason_code, source, state_revision
    ) values (
      new.operator_id, new.id, null, 'offline', 'session_expired', 'backend', v_state.revision
    );
  end if;

  return new;
end;
$$;

revoke all on function private.set_operator_offline_on_session_expired()
  from public, anon, authenticated;

drop trigger if exists operator_sessions_expired_offline on public.operator_sessions;
create trigger operator_sessions_expired_offline
  after update of status on public.operator_sessions
  for each row
  when (old.status = 'active' and new.status = 'expired')
  execute function private.set_operator_offline_on_session_expired();

-- Limpeza única. Só toca sessões cujo prazo já acabou e que o servidor já recusa.
update public.operator_sessions
   set status = 'expired',
       updated_at = pg_catalog.now()
 where status = 'active'
   and expires_at <= pg_catalog.now();

with stale as (
  update public.operator_states st
     set status = 'offline',
         reason_code = 'session_expired',
         effective_at = pg_catalog.now(),
         revision = st.revision + 1,
         updated_at = pg_catalog.now()
    from public.operator_sessions s
   where s.id = st.session_id
     and s.status <> 'active'
     and st.status <> 'offline'
  returning st.operator_id, st.session_id, st.revision
)
insert into public.operator_status_history(
  operator_id, session_id, from_status, to_status, reason_code, source, state_revision
)
select operator_id, session_id, null, 'offline', 'session_expired', 'backend', revision
from stale;

-- 2. Contadores da Visão Geral -------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_overview_counts(p_statistics_since timestamp with time zone DEFAULT NULL::timestamp with time zone, p_unit_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_admin public.admin_users%rowtype;
  v_today timestamptz := date_trunc('day', clock_timestamp() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  v_ended_since timestamptz;
begin
  v_admin := private.require_admin_for_backend(
    array[
      'superadmin', 'unit_manager', 'operations_manager', 'content_manager',
      'challenge_manager', 'release_manager', 'auditor', 'support_readonly'
    ],
    null
  );
  v_ended_since := greatest(coalesce(p_statistics_since, v_today), v_today);

  return jsonb_build_object(
    'operators', (
      select count(*) from public.operators operator_row
      where operator_row.active = true
        and (p_unit_id is null or operator_row.unit_id = p_unit_id)
    ),
    'operatorsOnline', (
      select count(*)
      from public.operator_states state_row
      join public.operators operator_row on operator_row.id = state_row.operator_id
      join public.operator_sessions session_row on session_row.id = state_row.session_id
      where operator_row.active = true
        and state_row.status <> 'offline'
        and private.operator_session_is_live(
          session_row.status, session_row.expires_at, session_row.last_heartbeat_at, session_row.started_at
        )
        and (p_unit_id is null or operator_row.unit_id = p_unit_id)
    ),
    'activeSessions', (
      select count(*) from public.operator_sessions session_row
      where private.operator_session_is_live(
          session_row.status, session_row.expires_at, session_row.last_heartbeat_at, session_row.started_at
        )
        and (p_unit_id is null or session_row.unit_id = p_unit_id)
    ),
    'sessionsEndedToday', (
      select count(*) from public.operator_sessions session_row
      where session_row.status = 'ended'
        and session_row.ended_at >= v_ended_since
        and (p_unit_id is null or session_row.unit_id = p_unit_id)
    ),
    'pendingFeedback', (
      select count(*) from public.feedback feedback_row
      where feedback_row.status = 'new'
        and (p_unit_id is null or feedback_row.unit_id = p_unit_id)
    ),
    'pendingPlaylists', (
      select count(*) from public.playlists playlist_row
      where playlist_row.approval_status = 'pending'
        and (p_unit_id is null or playlist_row.unit_id = p_unit_id)
    )
  );
end;
$function$;

-- 3. Relatórios -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_analytics_dashboard(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_admin public.admin_users%rowtype;
  v_start timestamptz := coalesce(nullif(p_request->>'start_at', '')::timestamptz, date_trunc('day', now()));
  v_end timestamptz := coalesce(nullif(p_request->>'end_at', '')::timestamptz, now());
  v_unit uuid := nullif(p_request->>'unit_id', '')::uuid;
  v_operator uuid := nullif(p_request->>'operator_id', '')::uuid;
  v_shift text := coalesce(nullif(p_request->>'shift', ''), 'all');
  v_rank_page int := greatest(coalesce(nullif(p_request->>'ranking_page', '')::int, 1), 1);
  v_rank_page_size int := least(greatest(coalesce(nullif(p_request->>'ranking_page_size', '')::int, 50), 1), 50);
  v_rank_offset int;
  v_bucket_interval interval;
  v_bucket_grain text;
  v_payload jsonb;
begin
  select * into v_admin
  from public.admin_users
  where auth_user_id = auth.uid()
    and active = true
  limit 1;

  if v_admin.id is null then
    raise exception 'forbidden';
  end if;

  if v_shift not in ('all', 'day', 'night', 'other') then
    v_shift := 'all';
  end if;

  if v_end <= v_start then
    raise exception 'invalid_period';
  end if;

  v_rank_offset := (v_rank_page - 1) * v_rank_page_size;

  if v_end - v_start <= interval '2 days' then
    v_bucket_interval := interval '1 hour';
    v_bucket_grain := 'hour';
  else
    v_bucket_interval := interval '1 day';
    v_bucket_grain := 'day';
  end if;

  with visible_units as (
    select u.id, u.name, u.city, u.state, u.active
    from public.units u
    where u.active = true
      and (public.is_superadmin() or public.admin_can_manage_operator_unit(u.id))
      and (v_unit is null or u.id = v_unit)
  ),
  operator_base as (
    select
      o.id,
      o.display_name,
      o.unit_id,
      u.name as unit_name,
      s.id as shift_id,
      s.name as shift_name,
      case
        when s.id is null then 'other'
        when s.name ilike '%noturn%' then 'night'
        when s.name ilike '%diurn%' then 'day'
        when s.starts_at is not null and s.ends_at is not null and s.ends_at <= s.starts_at then 'night'
        when s.starts_at is not null and s.ends_at is not null then 'day'
        else 'other'
      end as shift_kind
    from public.operators o
    join visible_units u on u.id = o.unit_id
    left join public.shifts s on s.id = o.default_shift_id
    where o.active = true
      and (v_operator is null or o.id = v_operator)
  ),
  visible_operators as (
    select *
    from operator_base
    where v_shift = 'all' or shift_kind = v_shift
  ),
  all_filter_units as (
    select u.id, u.name
    from public.units u
    where u.active = true
      and (public.is_superadmin() or public.admin_can_manage_operator_unit(u.id))
  ),
  all_filter_operators as (
    select o.id, o.display_name, o.unit_id
    from public.operators o
    join all_filter_units u on u.id = o.unit_id
    where o.active = true
  ),
  raw_sessions as (
    select
      s.id,
      s.operator_id,
      s.unit_id,
      s.shift_id,
      s.status,
      s.started_at,
      private.operator_session_effective_end(s.id) as raw_end
    from public.operator_sessions s
    join visible_operators o on o.id = s.operator_id
    where s.started_at < v_end
      and private.operator_session_effective_end(s.id) > v_start
  ),
  session_segments as (
    select
      id,
      operator_id,
      unit_id,
      shift_id,
      greatest(started_at, v_start) as seg_start,
      least(raw_end, v_end) as seg_end,
      started_at,
      raw_end
    from raw_sessions
    where raw_end > started_at
  ),
  session_agg as (
    select
      count(*)::int as total_sessions,
      count(distinct operator_id)::int as active_operators,
      coalesce(sum(extract(epoch from (seg_end - seg_start)))::bigint, 0) as online_seconds
    from session_segments
    where seg_end > seg_start
  ),
  session_limits as materialized (
    select s.id, private.operator_session_effective_end(s.id) as effective_end
    from public.operator_sessions s
    join visible_operators o on o.id = s.operator_id
    where s.started_at < v_end
  ),
  ordered_status as (
    select
      h.operator_id,
      h.session_id,
      h.to_status as status,
      h.occurred_at,
      lead(h.occurred_at) over (partition by h.operator_id order by h.occurred_at, h.id) as next_at
    from public.operator_status_history h
    join visible_operators o on o.id = h.operator_id
    where h.occurred_at < v_end
  ),
  status_segments as (
    -- Um status nunca dura mais que a sessão em que ele aconteceu.
    select
      os.operator_id,
      os.session_id,
      os.status,
      greatest(os.occurred_at, v_start) as seg_start,
      least(coalesce(os.next_at, v_end), v_end, now(), sl.effective_end) as seg_end
    from ordered_status os
    left join session_limits sl on sl.id = os.session_id
    where os.occurred_at < v_end
      and least(coalesce(os.next_at, v_end), v_end, now(), sl.effective_end)
        > greatest(os.occurred_at, v_start)
  ),
  status_duration as (
    select
      coalesce(sum(extract(epoch from (seg_end - seg_start))) filter (where status = 'idle'), 0)::bigint as idle_seconds,
      coalesce(sum(extract(epoch from (seg_end - seg_start))) filter (where status = 'in_call'), 0)::bigint as call_seconds
    from status_segments
    where seg_end > seg_start
  ),
  challenge_scope as (
    select cl.*
    from public.challenge_logs cl
    join visible_operators o on o.id = cl.operator_id
    where cl.created_at >= v_start
      and cl.created_at < v_end
      -- Desafio só agendado nunca chegou ao Operador e não conta como recebido.
      and (cl.displayed_at is not null or cl.answered_at is not null)
  ),
  challenge_agg as (
    select
      count(*)::int as received,
      count(*) filter (where answered_at is not null or status = 'answered')::int as answered,
      count(*) filter (where answer_result in ('correct', 'success', 'right', 'ok'))::int as correct
    from challenge_scope
  ),
  current_status as (
    select live.status, count(*)::int as count
    from (
      select case
        when private.operator_session_is_live(
          s.status, s.expires_at, s.last_heartbeat_at, s.started_at
        ) then coalesce(st.status, 'offline')
        else 'offline'
      end as status
      from visible_operators o
      left join public.operator_states st on st.operator_id = o.id
      left join public.operator_sessions s on s.id = st.session_id
    ) live
    group by live.status
  ),
  status_json as (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'status', status_name,
        'label', status_label,
        'count', coalesce(cs.count, 0)
      )
      order by sort_order
    ), '[]'::jsonb) as rows
    from (
      values
        ('active', 'Online', 1),
        ('in_call', 'Em atendimento', 2),
        ('idle', 'Ocioso', 3),
        ('blocked', 'Bloqueado', 4),
        ('outside_shift', 'Fora do turno', 5),
        ('offline', 'Offline', 6)
    ) as expected(status_name, status_label, sort_order)
    left join current_status cs on cs.status = expected.status_name
  ),
  buckets as (
    -- Dias e horas seguem o relógio de Brasília, não o UTC do servidor.
    select
      gs at time zone 'America/Sao_Paulo' as bucket_start,
      least((gs + v_bucket_interval) at time zone 'America/Sao_Paulo', v_end) as bucket_end
    from generate_series(
      date_trunc(v_bucket_grain, v_start at time zone 'America/Sao_Paulo'),
      v_end at time zone 'America/Sao_Paulo',
      v_bucket_interval
    ) gs
    where gs at time zone 'America/Sao_Paulo' < v_end
  ),
  timeseries as (
    select
      b.bucket_start,
      coalesce((
        select count(*)::int
        from raw_sessions s
        where s.started_at >= b.bucket_start
          and s.started_at < b.bucket_end
      ), 0) as sessions,
      coalesce((
        select sum(extract(epoch from (least(s.seg_end, b.bucket_end) - greatest(s.seg_start, b.bucket_start))))::bigint
        from session_segments s
        where s.seg_start < b.bucket_end
          and s.seg_end > b.bucket_start
      ), 0) as online_seconds,
      coalesce((
        select sum(extract(epoch from (least(st.seg_end, b.bucket_end) - greatest(st.seg_start, b.bucket_start))))::bigint
        from status_segments st
        where st.status = 'idle'
          and st.seg_start < b.bucket_end
          and st.seg_end > b.bucket_start
      ), 0) as idle_seconds,
      coalesce((
        select sum(extract(epoch from (least(st.seg_end, b.bucket_end) - greatest(st.seg_start, b.bucket_start))))::bigint
        from status_segments st
        where st.status = 'in_call'
          and st.seg_start < b.bucket_end
          and st.seg_end > b.bucket_start
      ), 0) as call_seconds
    from buckets b
  ),
  unit_sessions as (
    select
      unit_id,
      count(*)::int as sessions,
      count(distinct operator_id)::int as active_operators,
      coalesce(sum(extract(epoch from (seg_end - seg_start)))::bigint, 0) as online_seconds
    from session_segments
    where seg_end > seg_start
    group by unit_id
  ),
  unit_status as (
    select
      o.unit_id,
      coalesce(sum(extract(epoch from (st.seg_end - st.seg_start))) filter (where st.status = 'idle'), 0)::bigint as idle_seconds,
      coalesce(sum(extract(epoch from (st.seg_end - st.seg_start))) filter (where st.status = 'in_call'), 0)::bigint as call_seconds
    from status_segments st
    join visible_operators o on o.id = st.operator_id
    where st.seg_end > st.seg_start
    group by o.unit_id
  ),
  unit_challenges as (
    select
      o.unit_id,
      count(*)::int as challenges_received,
      count(*) filter (where cl.answered_at is not null or cl.status = 'answered')::int as challenges_answered,
      count(*) filter (where cl.answer_result in ('correct', 'success', 'right', 'ok'))::int as challenges_correct
    from challenge_scope cl
    join visible_operators o on o.id = cl.operator_id
    group by o.unit_id
  ),
  condominium_rows as (
    select
      u.id as unit_id,
      u.name as unit_name,
      coalesce(us.active_operators, 0) as active_operators,
      coalesce(us.sessions, 0) as sessions,
      coalesce(us.online_seconds, 0) as online_seconds,
      coalesce(ust.idle_seconds, 0) as idle_seconds,
      coalesce(ust.call_seconds, 0) as call_seconds,
      coalesce(uc.challenges_answered, 0) as challenges_answered,
      coalesce(uc.challenges_received, 0) as challenges_received,
      coalesce(uc.challenges_correct, 0) as challenges_correct
    from (
      select distinct unit_id as id, unit_name as name
      from visible_operators
    ) u
    left join unit_sessions us on us.unit_id = u.id
    left join unit_status ust on ust.unit_id = u.id
    left join unit_challenges uc on uc.unit_id = u.id
  ),
  operator_sessions_agg as (
    select
      operator_id,
      count(*)::int as sessions,
      coalesce(sum(extract(epoch from (seg_end - seg_start)))::bigint, 0) as online_seconds,
      max(raw_end) as last_session_at
    from session_segments
    where seg_end > seg_start
    group by operator_id
  ),
  operator_status_agg as (
    select
      operator_id,
      coalesce(sum(extract(epoch from (seg_end - seg_start))) filter (where status = 'idle'), 0)::bigint as idle_seconds,
      coalesce(sum(extract(epoch from (seg_end - seg_start))) filter (where status = 'in_call'), 0)::bigint as call_seconds,
      max(seg_end) as last_status_at
    from status_segments
    where seg_end > seg_start
    group by operator_id
  ),
  operator_challenges as (
    select
      operator_id,
      count(*)::int as challenges_received,
      count(*) filter (where answered_at is not null or status = 'answered')::int as challenges_answered,
      count(*) filter (where answer_result in ('correct', 'success', 'right', 'ok'))::int as challenges_correct
    from challenge_scope
    group by operator_id
  ),
  ranking_all as (
    select
      o.id as operator_id,
      o.display_name as operator_name,
      o.unit_name,
      coalesce(os.sessions, 0) as sessions,
      coalesce(os.online_seconds, 0) as online_seconds,
      coalesce(ost.idle_seconds, 0) as idle_seconds,
      coalesce(ost.call_seconds, 0) as call_seconds,
      coalesce(oc.challenges_received, 0) as challenges_received,
      coalesce(oc.challenges_answered, 0) as challenges_answered,
      coalesce(oc.challenges_correct, 0) as challenges_correct,
      greatest(coalesce(os.last_session_at, '-infinity'::timestamptz), coalesce(ost.last_status_at, '-infinity'::timestamptz)) as last_event_at
    from visible_operators o
    left join operator_sessions_agg os on os.operator_id = o.id
    left join operator_status_agg ost on ost.operator_id = o.id
    left join operator_challenges oc on oc.operator_id = o.id
  ),
  ranking_count as (
    select count(*)::int as total from ranking_all
  ),
  ranking_page as (
    select *
    from ranking_all
    order by online_seconds desc, sessions desc, operator_name
    limit v_rank_page_size offset v_rank_offset
  ),
  music_source as (
    select
      false as available,
      'Nao existe log real de reproducao/interacao musical no schema atual; playlist_tracks representa biblioteca/importacao, nao playback.'::text as reason
  )
  select jsonb_build_object(
    'filters', jsonb_build_object(
      'start_at', v_start,
      'end_at', v_end,
      'unit_id', v_unit,
      'operator_id', v_operator,
      'shift', v_shift,
      'ranking_page', v_rank_page,
      'ranking_page_size', v_rank_page_size
    ),
    'filter_options', jsonb_build_object(
      'units', coalesce((
        select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name)
        from all_filter_units
      ), '[]'::jsonb),
      'operators', coalesce((
        select jsonb_agg(jsonb_build_object('id', id, 'display_name', display_name, 'unit_id', unit_id) order by display_name)
        from all_filter_operators
      ), '[]'::jsonb),
      'shifts', coalesce((
        select jsonb_agg(distinct jsonb_build_object('value', shift_kind, 'label',
          case shift_kind when 'day' then 'Diurno' when 'night' then 'Noturno' else 'Outro' end
        ))
        from operator_base
      ), '[]'::jsonb)
    ),
    'metrics', jsonb_build_object(
      'active_operators', coalesce((select active_operators from session_agg), 0),
      'total_sessions', coalesce((select total_sessions from session_agg), 0),
      'online_seconds', coalesce((select online_seconds from session_agg), 0),
      'idle_seconds', coalesce((select idle_seconds from status_duration), 0),
      'call_seconds', coalesce((select call_seconds from status_duration), 0),
      'challenge_response_rate', case
        when coalesce((select received from challenge_agg), 0) = 0 then null
        else round(((select answered from challenge_agg)::numeric / nullif((select received from challenge_agg), 0)) * 100, 1)
      end,
      'challenge_accuracy_rate', case
        when coalesce((select answered from challenge_agg), 0) = 0 then null
        else round(((select correct from challenge_agg)::numeric / nullif((select answered from challenge_agg), 0)) * 100, 1)
      end,
      'challenges_received', coalesce((select received from challenge_agg), 0),
      'challenges_answered', coalesce((select answered from challenge_agg), 0),
      'music_interactions', null,
      'music_interactions_available', (select available from music_source),
      'music_interactions_unavailable_reason', (select reason from music_source)
    ),
    'timeseries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'bucket_start', bucket_start,
        'sessions', sessions,
        'online_seconds', online_seconds,
        'idle_seconds', idle_seconds,
        'call_seconds', call_seconds
      ) order by bucket_start)
      from timeseries
    ), '[]'::jsonb),
    'condominiums', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_id', unit_id,
        'unit_name', unit_name,
        'active_operators', active_operators,
        'sessions', sessions,
        'online_seconds', online_seconds,
        'idle_seconds', idle_seconds,
        'call_seconds', call_seconds,
        'challenges_answered', challenges_answered,
        'challenges_received', challenges_received,
        'challenge_accuracy_rate', case when challenges_answered = 0 then null else round((challenges_correct::numeric / challenges_answered) * 100, 1) end
      ) order by unit_name)
      from condominium_rows
    ), '[]'::jsonb),
    'ranking', jsonb_build_object(
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'operator_id', operator_id,
          'operator_name', operator_name,
          'unit_name', unit_name,
          'sessions', sessions,
          'online_seconds', online_seconds,
          'idle_seconds', idle_seconds,
          'call_seconds', call_seconds,
          'challenges_received', challenges_received,
          'challenges_answered', challenges_answered,
          'challenge_response_rate', case when challenges_received = 0 then null else round((challenges_answered::numeric / challenges_received) * 100, 1) end,
          'challenge_accuracy_rate', case when challenges_answered = 0 then null else round((challenges_correct::numeric / challenges_answered) * 100, 1) end,
          'last_event_at', nullif(last_event_at, '-infinity'::timestamptz)
        ) order by online_seconds desc, sessions desc, operator_name)
        from ranking_page
      ), '[]'::jsonb),
      'total', (select total from ranking_count),
      'page', v_rank_page,
      'page_size', v_rank_page_size
    ),
    'status_breakdown', (select rows from status_json),
    'sources', jsonb_build_array(
      jsonb_build_object('key', 'sessions', 'label', 'Sessoes', 'available', true, 'tables', jsonb_build_array('operator_sessions')),
      jsonb_build_object('key', 'status_durations', 'label', 'Tempo por status', 'available', true, 'tables', jsonb_build_array('operator_status_history', 'operator_states')),
      jsonb_build_object('key', 'challenges', 'label', 'Desafios', 'available', true, 'tables', jsonb_build_array('challenge_logs', 'challenges')),
      jsonb_build_object('key', 'music_playback', 'label', 'Reproducao musical', 'available', false, 'tables', jsonb_build_array(), 'reason', (select reason from music_source))
    )
  )
  into v_payload;

  return v_payload;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_operator_attention_leaderboard(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_start timestamptz := coalesce(nullif(p_request->>'start_at', '')::timestamptz, date_trunc('day', now()));
  v_end timestamptz := coalesce(nullif(p_request->>'end_at', '')::timestamptz, now());
  v_unit uuid := nullif(p_request->>'unit_id', '')::uuid;
  v_operator uuid := nullif(p_request->>'operator_id', '')::uuid;
  v_shift text := coalesce(nullif(p_request->>'shift', ''), 'all');
  v_limit int := least(greatest(coalesce(nullif(p_request->>'ranking_page_size', '')::int, 5), 1), 50);
  v_reset timestamptz;
  v_payload jsonb;
begin
  perform private.require_admin_for_backend(null, v_unit);

  if v_shift not in ('all', 'day', 'night', 'other') then
    v_shift := 'all';
  end if;

  v_reset := private.statistics_reset_at();
  if v_reset is not null and v_reset > v_start then
    v_start := v_reset;
  end if;

  if v_end <= v_start then
    return jsonb_build_object('idle', '[]'::jsonb, 'blocked', '[]'::jsonb);
  end if;

  with visible_units as (
    select u.id, u.name, u.city, u.state, u.code
    from public.units u
    where u.active = true
      and (public.is_superadmin() or public.admin_can_manage_operator_unit(u.id))
      and (v_unit is null or u.id = v_unit)
  ),
  visible_operators as (
    select
      o.id,
      o.display_name,
      o.unit_id,
      u.name as unit_name,
      u.city as unit_city,
      u.state as unit_state,
      u.code as unit_code,
      case
        when s.id is null then 'other'
        when s.name ilike '%noturn%' then 'night'
        when s.name ilike '%diurn%' then 'day'
        when s.starts_at is not null and s.ends_at is not null and s.ends_at <= s.starts_at then 'night'
        when s.starts_at is not null and s.ends_at is not null then 'day'
        else 'other'
      end as shift_kind
    from public.operators o
    join visible_units u on u.id = o.unit_id
    left join public.shifts s on s.id = o.default_shift_id
    where o.active = true
      and (v_operator is null or o.id = v_operator)
  ),
  scoped_operators as (
    select * from visible_operators where v_shift = 'all' or shift_kind = v_shift
  ),
  last_status_before_period as (
    select distinct on (h.operator_id)
      h.operator_id, h.session_id, h.to_status, h.reason_code, h.occurred_at
    from public.operator_status_history h
    join scoped_operators o on o.id = h.operator_id
    where h.occurred_at < v_start
    order by h.operator_id, h.occurred_at desc
  ),
  status_points as (
    select operator_id, session_id, to_status, reason_code, occurred_at from last_status_before_period
    union all
    select h.operator_id, h.session_id, h.to_status, h.reason_code, h.occurred_at
    from public.operator_status_history h
    join scoped_operators o on o.id = h.operator_id
    where h.occurred_at >= v_start and h.occurred_at < v_end
  ),
  status_ordered as (
    select
      operator_id,
      to_status,
      reason_code,
      occurred_at,
      least(
        coalesce(lead(occurred_at) over (partition by operator_id order by occurred_at), v_end),
        now(),
        case when to_status = 'idle' then private.operator_session_effective_end(session_id) end
      ) as next_at
    from status_points
  ),
  idle_agg as (
    select
      operator_id,
      count(*) filter (where reason_code = 'challenge_expired')::int as idle_events,
      coalesce(sum(extract(epoch from (
        least(coalesce(next_at, v_end), v_end) - greatest(occurred_at, v_start)
      )))::bigint, 0) as idle_seconds,
      max(occurred_at) filter (where reason_code = 'challenge_expired') as last_idle_at
    from status_ordered
    where to_status = 'idle'
      and greatest(occurred_at, v_start) < least(coalesce(next_at, v_end), v_end)
    group by operator_id
  ),
  block_agg as (
    select
      b.operator_id,
      count(*)::int as block_count,
      coalesce(sum(extract(epoch from (
        least(coalesce(b.finished_at, b.revoked_at, b.blocked_until, v_end), v_end)
        - greatest(b.started_at, v_start)
      )))::bigint, 0) as blocked_seconds,
      max(b.started_at) as last_block_at
    from public.operator_blocks b
    join scoped_operators o on o.id = b.operator_id
    where b.started_at < v_end
      and coalesce(b.finished_at, b.revoked_at, b.blocked_until, v_end) > v_start
    group by b.operator_id
  ),
  operator_metrics as (
    select
      o.id as operator_id,
      o.display_name as operator_name,
      o.unit_id,
      o.unit_name,
      o.unit_city,
      o.unit_state,
      o.unit_code,
      coalesce(i.idle_events, 0) as idle_events,
      coalesce(i.idle_seconds, 0) as idle_seconds,
      i.last_idle_at,
      coalesce(b.block_count, 0) as block_count,
      coalesce(b.blocked_seconds, 0) as blocked_seconds,
      b.last_block_at
    from scoped_operators o
    left join idle_agg i on i.operator_id = o.id
    left join block_agg b on b.operator_id = o.id
  ),
  idle_top as (
    select * from operator_metrics
    where idle_seconds > 0
    order by idle_seconds desc, idle_events desc, operator_name
    limit v_limit
  ),
  blocked_top as (
    select * from operator_metrics
    where block_count > 0
    order by block_count desc, blocked_seconds desc, operator_name
    limit v_limit
  )
  select jsonb_build_object(
    'idle', coalesce((
      select jsonb_agg(jsonb_build_object(
        'operator_id', operator_id,
        'operator_name', operator_name,
        'unit_id', unit_id,
        'unit_name', unit_name,
        'unit_city', unit_city,
        'unit_state', unit_state,
        'unit_code', unit_code,
        'idle_events', idle_events,
        'idle_seconds', idle_seconds,
        'last_idle_at', last_idle_at,
        'block_count', block_count,
        'blocked_seconds', blocked_seconds,
        'last_block_at', last_block_at
      ) order by idle_seconds desc, idle_events desc, operator_name)
      from idle_top
    ), '[]'::jsonb),
    'blocked', coalesce((
      select jsonb_agg(jsonb_build_object(
        'operator_id', operator_id,
        'operator_name', operator_name,
        'unit_id', unit_id,
        'unit_name', unit_name,
        'unit_city', unit_city,
        'unit_state', unit_state,
        'unit_code', unit_code,
        'idle_events', idle_events,
        'idle_seconds', idle_seconds,
        'last_idle_at', last_idle_at,
        'block_count', block_count,
        'blocked_seconds', blocked_seconds,
        'last_block_at', last_block_at
      ) order by block_count desc, blocked_seconds desc, operator_name)
      from blocked_top
    ), '[]'::jsonb)
  ) into v_payload;

  return v_payload;
end;
$function$;

-- 4. Desafios -------------------------------------------------------------------
-- Ao pausar, o que estava apenas agendado é cancelado. Desafio já aberto na tela
-- do Operador continua até a resposta, para não sumir no meio.
create or replace function private.cancel_scheduled_on_challenge_pause()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.challenge_logs
     set status = 'expired',
         closed_at = coalesce(closed_at, pg_catalog.now()),
         revision = revision + 1,
         metadata = coalesce(metadata, '{}'::jsonb)
           || pg_catalog.jsonb_build_object('closed_reason', 'challenge_deactivated')
   where challenge_id = new.id
     and status = 'scheduled';
  return new;
end;
$$;

revoke all on function private.cancel_scheduled_on_challenge_pause()
  from public, anon, authenticated;

drop trigger if exists challenges_cancel_scheduled_on_pause on public.challenges;
create trigger challenges_cancel_scheduled_on_pause
  after update of status on public.challenges
  for each row
  when (old.status = 'active' and new.status <> 'active')
  execute function private.cancel_scheduled_on_challenge_pause();

-- Ativar, inativar, criar e editar desafio, e mudar regras, passam a ir para a Auditoria.
CREATE OR REPLACE FUNCTION public.admin_set_challenge_status(p_challenge_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_unit uuid;
  v_before text;
  v_admin public.admin_users%rowtype;
begin
  select unit_id, status
    into v_unit, v_before
  from public.challenges
  where id = p_challenge_id;

  if not found then
    raise exception 'desafio_nao_encontrado';
  end if;

  v_admin := private.require_admin_for_backend(
    array['superadmin', 'operations_manager', 'challenge_manager'],
    v_unit
  );

  if p_status not in ('draft', 'active', 'inactive', 'archived') then
    raise exception 'status_invalido';
  end if;

  update public.challenges
  set status = p_status,
      revision = revision + 1,
      updated_at = now()
  where id = p_challenge_id;

  if v_before is distinct from p_status then
    insert into public.admin_audit_logs(
      admin_user_id, action, entity_type, entity_id, before_data, after_data, occurred_at
    ) values (
      v_admin.id, 'challenge_status_changed', 'challenge', p_challenge_id,
      jsonb_build_object('status', v_before),
      jsonb_build_object('status', p_status),
      clock_timestamp()
    );
  end if;
end
$function$;

CREATE OR REPLACE FUNCTION public.admin_upsert_challenge(p_challenge jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid := nullif(p_challenge->>'id', '')::uuid;
  v_unit_id uuid := nullif(p_challenge->>'unit_id', '')::uuid;
  v_admin public.admin_users%rowtype;
  v_title text := nullif(btrim(p_challenge->>'title'), '');
  v_prompt text := nullif(btrim(p_challenge->>'prompt'), '');
  v_answer_definition jsonb := p_challenge->'answer_definition';
  v_options jsonb;
  v_correct text;
  v_before jsonb;
begin
  v_admin := private.require_admin_for_backend(
    array['superadmin', 'operations_manager', 'challenge_manager'],
    v_unit_id
  );

  if v_title is null then raise exception 'titulo_obrigatorio'; end if;
  if v_prompt is null then raise exception 'enunciado_obrigatorio'; end if;
  if jsonb_typeof(v_answer_definition->'alternatives') <> 'array'
     or jsonb_array_length(v_answer_definition->'alternatives') <> 4 then
    raise exception 'respostas_invalidas';
  end if;

  -- The current Admin still posts alternatives plus the A-D correct letter.
  -- Generate fixed ids in that semantic order, so editing text never changes
  -- the saved correct choice and no frontend contract needs to change now.
  v_correct := upper(coalesce(v_answer_definition->>'correct', ''));
  v_options := jsonb_build_array(
    jsonb_build_object('id', 'option_a', 'text', v_answer_definition->'alternatives'->>0),
    jsonb_build_object('id', 'option_b', 'text', v_answer_definition->'alternatives'->>1),
    jsonb_build_object('id', 'option_c', 'text', v_answer_definition->'alternatives'->>2),
    jsonb_build_object('id', 'option_d', 'text', v_answer_definition->'alternatives'->>3)
  );
  v_answer_definition := jsonb_build_object(
    'alternatives', v_answer_definition->'alternatives',
    'correct', v_correct,
    'options', v_options,
    'correct_option_id', 'option_' || lower(v_correct)
  );

  if not private.challenge_answer_definition_is_valid(v_answer_definition) then
    raise exception 'respostas_invalidas';
  end if;

  if v_id is null then
    insert into public.challenges(title, prompt, kind, answer_definition, status, unit_id, created_by)
    values(v_title, v_prompt, 'multiple_choice', v_answer_definition,
      coalesce(p_challenge->>'status', 'draft'), v_unit_id, v_admin.id)
    returning id into v_id;
  else
    select jsonb_build_object('title', title, 'status', status, 'unit_id', unit_id)
      into v_before
    from public.challenges
    where id = v_id;

    if v_before is null then raise exception 'desafio_nao_encontrado'; end if;

    update public.challenges
    set title = v_title,
        prompt = v_prompt,
        answer_definition = v_answer_definition,
        status = coalesce(p_challenge->>'status', status),
        unit_id = v_unit_id,
        block_seconds = null,
        revision = revision + 1,
        updated_at = now()
    where id = v_id;
  end if;

  insert into public.admin_audit_logs(
    admin_user_id, action, entity_type, entity_id, before_data, after_data, occurred_at
  )
  select
    v_admin.id,
    case when v_before is null then 'challenge_created' else 'challenge_updated' end,
    'challenge', v_id, v_before,
    jsonb_build_object('title', title, 'status', status, 'unit_id', unit_id),
    clock_timestamp()
  from public.challenges
  where id = v_id;

  return v_id;
end
$function$;

create or replace function private.audit_challenge_rules_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid;
begin
  select id into v_admin
  from public.admin_users
  where auth_user_id = auth.uid() and active
  limit 1;

  if v_admin is null then return new; end if;

  insert into public.admin_audit_logs(
    admin_user_id, action, entity_type, entity_id, before_data, after_data, occurred_at
  ) values (
    v_admin, 'challenge_rules_updated', 'challenge_rules', new.scope_id,
    case when tg_op = 'UPDATE' then old.value end, new.value, pg_catalog.clock_timestamp()
  );
  return new;
end;
$$;

revoke all on function private.audit_challenge_rules_change()
  from public, anon, authenticated;

drop trigger if exists system_settings_audit_challenge_rules on public.system_settings;
create trigger system_settings_audit_challenge_rules
  after insert or update of value on public.system_settings
  for each row
  when (new.key = 'challenge_rules')
  execute function private.audit_challenge_rules_change();

notify pgrst, 'reload schema';

commit;

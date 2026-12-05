-- Fix shift occurrence calculation across midnight and weekday boundaries.
-- The public signature is unchanged so existing app RPCs remain compatible.
CREATE OR REPLACE FUNCTION public._app_shift_info(p_shift_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
declare
  s public.shifts%rowtype;
  v_tz text;
  v_local timestamp;
  v_candidate_date date;
  v_candidate_start timestamp;
  v_candidate_end timestamp;
  v_next_start timestamp := null;
  v_next_end timestamp := null;
  v_end timestamptz := null;
  v_in boolean := false;
  v_period text;
  v_display text;
  v_offset integer;
begin
  if p_shift_id is null then
    return null;
  end if;

  select *
  into s
  from public.shifts
  where id = p_shift_id
    and active is true;

  if not found then
    return null;
  end if;

  v_tz := coalesce(nullif(s.timezone, ''), 'America/Sao_Paulo');
  v_local := pg_catalog.now() at time zone v_tz;

  -- Search yesterday as well as the next seven start dates. The yesterday
  -- candidate is what makes an overnight Monday shift remain Monday's
  -- occurrence after midnight on Tuesday.
  for v_offset in -1..7 loop
    v_candidate_date := v_local::date + v_offset;
    if extract(dow from v_candidate_date)::integer = any(s.days_of_week) then
      v_candidate_start := v_candidate_date + s.starts_at;
      v_candidate_end := v_candidate_date + s.ends_at;
      if s.ends_at <= s.starts_at then
        v_candidate_end := v_candidate_end + interval '1 day';
      end if;

      if v_local >= v_candidate_start and v_local <= v_candidate_end then
        v_in := true;
        v_next_start := v_candidate_start;
        v_next_end := v_candidate_end;
        exit;
      end if;

      if v_candidate_start > v_local
         and (v_next_start is null or v_candidate_start < v_next_start) then
        v_next_start := v_candidate_start;
        v_next_end := v_candidate_end;
      end if;
    end if;
  end loop;

  if v_next_end is not null then
    v_end := v_next_end at time zone v_tz;
  end if;

  if s.name ilike '%diurno%' then
    v_period := 'day';
  elsif s.name ilike '%noturno%' then
    v_period := 'night';
  elsif s.starts_at >= time '05:00' and s.starts_at < time '17:00' then
    v_period := 'day';
  else
    v_period := 'night';
  end if;

  v_display := pg_catalog.btrim(
    pg_catalog.regexp_replace(s.name, '^\s*(12x36|6x1)\s*', '', 'i')
  );
  if v_display is null or v_display = '' then
    v_display := case when v_period = 'day' then 'Diurno' else 'Noturno' end;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', s.id,
    'name', s.name,
    'display_name', v_display,
    'period', v_period,
    'ends_at', case
      when v_end is null then null
      else pg_catalog.to_char(
        v_end at time zone 'utc',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
      )
    end,
    'in_shift', v_in
  );
end;
$function$;

REVOKE ALL ON FUNCTION public._app_shift_info(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._app_shift_info(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public._app_shift_info(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

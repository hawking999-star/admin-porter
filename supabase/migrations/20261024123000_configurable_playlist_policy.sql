-- Global playlist policy with optional unit overrides. Business limits are
-- configurable; technical safety limits remain fixed at 400 tracks / 10 lists.

create or replace function private.playlist_policy_for_unit(p_unit_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_unit jsonb; v_global jsonb; v_value jsonb; v_principal int; v_secondary int;
begin
  if p_unit_id is not null then
    select value into v_unit from public.system_settings
    where active and key='playlist_policy' and scope_type='unit' and scope_id=p_unit_id
    order by revision desc,updated_at desc limit 1;
  end if;
  select value into v_global from public.system_settings
  where active and key='playlist_policy' and scope_type='global'
  order by revision desc,updated_at desc limit 1;
  v_value:=coalesce(v_unit,v_global,'{"principal_track_limit":220,"secondary_playlist_limit":2}'::jsonb);
  v_principal:=case when coalesce(v_value->>'principal_track_limit','') ~ '^[0-9]+$'
    then least(greatest((v_value->>'principal_track_limit')::int,1),400) else 220 end;
  v_secondary:=case when coalesce(v_value->>'secondary_playlist_limit','') ~ '^[0-9]+$'
    then least(greatest((v_value->>'secondary_playlist_limit')::int,0),10) else 2 end;
  return jsonb_build_object('principal_track_limit',v_principal,'secondary_playlist_limit',v_secondary,
    'source',case when v_unit is not null then 'unit' when v_global is not null then 'global' else 'default' end);
end $$;

create or replace function private.playlist_policy_for_operator(p_operator_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select private.playlist_policy_for_unit((select unit_id from public.operators where id=p_operator_id))
$$;
create or replace function private.principal_track_limit_for_operator(p_operator_id uuid)
returns integer language sql stable security definer set search_path='' as $$
  select (private.playlist_policy_for_operator(p_operator_id)->>'principal_track_limit')::int
$$;
create or replace function private.principal_track_limit_for_playlist(p_playlist_id uuid)
returns integer language sql stable security definer set search_path='' as $$
  select coalesce((private.playlist_policy_for_operator(p.created_by_operator_id)->>'principal_track_limit')::int,220)
  from public.playlists p where p.id=p_playlist_id
$$;
create or replace function private.secondary_playlist_limit_for_operator(p_operator_id uuid)
returns integer language sql stable security definer set search_path='' as $$
  select (private.playlist_policy_for_operator(p_operator_id)->>'secondary_playlist_limit')::int
$$;
revoke all on function private.playlist_policy_for_unit(uuid),private.playlist_policy_for_operator(uuid),
  private.principal_track_limit_for_operator(uuid),private.principal_track_limit_for_playlist(uuid),
  private.secondary_playlist_limit_for_operator(uuid) from public,anon,authenticated;

create or replace function public.admin_get_playlist_policy(p_unit_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_admin public.admin_users%rowtype; v_global jsonb; v_override jsonb;
begin
  v_admin:=private.require_admin_for_backend(array['superadmin','operations_manager'],p_unit_id);
  select value into v_global from public.system_settings where active and key='playlist_policy' and scope_type='global'
    order by revision desc,updated_at desc limit 1;
  if p_unit_id is not null then select value into v_override from public.system_settings
    where active and key='playlist_policy' and scope_type='unit' and scope_id=p_unit_id
    order by revision desc,updated_at desc limit 1; end if;
  return jsonb_build_object('unit_id',p_unit_id,'global_policy',coalesce(v_global,'{"principal_track_limit":220,"secondary_playlist_limit":2}'::jsonb),
    'unit_override',v_override,'effective_policy',private.playlist_policy_for_unit(p_unit_id),'can_edit',v_admin.role='superadmin');
end $$;

create or replace function public.admin_set_playlist_policy(p_unit_id uuid,p_principal_track_limit int,p_secondary_playlist_limit int)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_scope text:=case when p_unit_id is null then 'global' else 'unit' end; v_revision bigint;
begin
  perform private.require_admin_for_backend(array['superadmin'],p_unit_id);
  if p_principal_track_limit<1 or p_principal_track_limit>400 then raise exception 'principal_track_limit_out_of_range'; end if;
  if p_secondary_playlist_limit<0 or p_secondary_playlist_limit>10 then raise exception 'secondary_playlist_limit_out_of_range'; end if;
  perform pg_advisory_xact_lock(hashtext('playlist-policy:'||coalesce(p_unit_id::text,'global')));
  select coalesce(max(revision),0)+1 into v_revision from public.system_settings
    where key='playlist_policy' and scope_type=v_scope and scope_id is not distinct from p_unit_id;
  update public.system_settings set active=false,updated_at=now()
    where key='playlist_policy' and scope_type=v_scope and scope_id is not distinct from p_unit_id and active;
  insert into public.system_settings(scope_type,scope_id,key,value,revision,active)
  values(v_scope,p_unit_id,'playlist_policy',jsonb_build_object('principal_track_limit',p_principal_track_limit,
    'secondary_playlist_limit',p_secondary_playlist_limit),v_revision,true);
  return public.admin_get_playlist_policy(p_unit_id);
end $$;

create or replace function public.admin_clear_playlist_policy_override(p_unit_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_unit_id is null then raise exception 'unit_id_required'; end if;
  perform private.require_admin_for_backend(array['superadmin'],p_unit_id);
  perform pg_advisory_xact_lock(hashtext('playlist-policy:'||p_unit_id::text));
  update public.system_settings set active=false,updated_at=now()
    where key='playlist_policy' and scope_type='unit' and scope_id=p_unit_id and active;
  return public.admin_get_playlist_policy(p_unit_id);
end $$;

-- Patch the already versioned mutation functions in place. The assertions make
-- deployment fail loudly if a future migration changes the known definitions.
do $$
declare v_oid oid; v_definition text; v_changed text;
begin
  v_oid:='public.manage_operator_playlist_core_impl(jsonb)'::regprocedure;
  v_definition:=pg_get_functiondef(v_oid); v_changed:=v_definition;
  v_changed:=replace(v_changed,'v_secondary_count>=2','v_secondary_count>=private.secondary_playlist_limit_for_operator(v_op.id)');
  v_changed:=replace(v_changed,'''secondary_limit'',2','''secondary_limit'',private.secondary_playlist_limit_for_operator(v_op.id)');
  if v_changed=v_definition then raise exception 'playlist_policy_core_contract_changed'; end if;
  execute v_changed;

  v_oid:=to_regprocedure('private.manage_operator_playlist_share(jsonb)');
  if v_oid is not null then
    v_definition:=pg_get_functiondef(v_oid); v_changed:=v_definition;
    v_changed:=replace(v_changed,'v_secondary_count >= 2','v_secondary_count >= private.secondary_playlist_limit_for_operator(v_operator.id)');
    v_changed:=replace(v_changed,'''secondary_limit'', 2','''secondary_limit'', private.secondary_playlist_limit_for_operator(v_operator.id)');
    if v_changed=v_definition then raise exception 'playlist_policy_share_contract_changed'; end if;
    execute v_changed;
  end if;

  v_oid:='public.app_superadmin_copy_playlist(jsonb)'::regprocedure;
  v_definition:=pg_get_functiondef(v_oid); v_changed:=v_definition;
  v_changed:=replace(v_changed,'v_track_count > 220','v_track_count > 400');
  v_changed:=replace(v_changed,'limite de 220 músicas','limite técnico de 400 músicas');
  v_changed:=replace(v_changed,'v_secondary_count >= 2','v_secondary_count >= private.secondary_playlist_limit_for_operator(v_operator.id)');
  v_changed:=replace(v_changed,'''secondary_limit'', 2','''secondary_limit'', private.secondary_playlist_limit_for_operator(v_operator.id)');
  if v_changed=v_definition then raise exception 'playlist_policy_copy_contract_changed'; end if;
  execute v_changed;
end $$;

do $$
begin
  if to_regclass('private.playlist_share_codes') is not null then
    execute 'alter table private.playlist_share_codes drop constraint if exists playlist_share_codes_track_count_check';
    execute 'alter table private.playlist_share_codes add constraint playlist_share_codes_track_count_check check (track_count between 1 and 400)';
  end if;
end $$;

create or replace function public.get_my_playlists(p_request jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid();v_req text:=p_request->>'request_id';v_op public.operators%rowtype;
  v_rows jsonb;v_sec int;v_policy jsonb;v_principal int;v_secondary int;
begin
  select * into v_op from public.operators where auth_user_id=v_uid and active;
  if v_uid is null or not found then return public._app_envelope(v_req,false,null,jsonb_build_object('code','FORBIDDEN'),null); end if;
  v_policy:=private.playlist_policy_for_operator(v_op.id);v_principal:=(v_policy->>'principal_track_limit')::int;
  v_secondary:=(v_policy->>'secondary_playlist_limit')::int;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'type',p.type,'name',p.name,'status',p.status,
    'approval_status',p.approval_status,'revision',p.revision,'origin',p.origin,
    'capabilities',private.operator_playlist_capabilities(p.type,p.status)) order by p.type,p.created_at),'[]'::jsonb)
    into v_rows from public.playlists p where p.created_by_operator_id=v_op.id;
  select count(*) into v_sec from public.playlists where created_by_operator_id=v_op.id and type='secondary'
    and status<>'archived' and approval_status<>'rejected';
  return public._app_envelope(v_req,true,jsonb_build_object('playlists',v_rows,'capabilities',jsonb_build_object(
    'can_create_secondary',v_sec<v_secondary,'can_submit_principal',true,'can_share_principal',true,'can_redeem_playlist_share',true),
    'secondary_count',v_sec,'secondary_limit',v_secondary,'principal_track_limit',v_principal,'track_duration_limit_seconds',960),null,
    jsonb_build_object('secondary_count',v_sec,'secondary_limit',v_secondary,'principal_track_limit',v_principal,'track_duration_limit_seconds',960));
end $$;

revoke all on function public.admin_get_playlist_policy(uuid),public.admin_set_playlist_policy(uuid,int,int),
  public.admin_clear_playlist_policy_override(uuid) from public,anon;
grant execute on function public.admin_get_playlist_policy(uuid),public.admin_set_playlist_policy(uuid,int,int),
  public.admin_clear_playlist_policy_override(uuid) to authenticated;
notify pgrst,'reload schema';

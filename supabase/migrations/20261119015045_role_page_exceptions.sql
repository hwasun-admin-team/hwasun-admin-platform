-- Role menu exceptions are explicit page grants, independent of data/action
-- privileges and of the personal grants recorded by the earlier migrations.
begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

alter table public.portal_role_page_settings add column role_exceptions jsonb not null default '{}'::jsonb
  check (jsonb_typeof(role_exceptions)='object');
grant update(role_exceptions) on public.portal_role_page_settings to portal_foundation_executor;

do $session$ begin perform set_config('hwasun.migration_caller',current_user,true); end $session$;
set local role portal_foundation_executor;

create function portal_private.role_page_exception_choices_v4(p_config jsonb,p_role text)
returns text[] language sql immutable security invoker set search_path='' as $$
  select array(select jsonb_array_elements_text(p_config->p_role) order by 1);
$$;

create function portal_private.role_page_read_v4(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  snap jsonb; config jsonb; actor_role text; exceptions text[]:='{}'; policies jsonb; assignments jsonb;
begin
  -- The v3 reader locks this project and validates the caller, account status,
  -- operator appointment or approved instructor connection before any lookup.
  snap:=portal_private.role_page_read_v3(p_project,p_actor);
  select role_exceptions into config from public.portal_role_page_settings where project_id=p_project;
  actor_role:=snap->>'role';
  if portal_private.role_page_identity_v3(p_project,p_actor,actor_role) is not null then
    exceptions:=array(select page from unnest(portal_private.role_page_exception_choices_v4(config,actor_role)) page
                      where not ((snap->'mandatoryPages') ? page) order by page);
  end if;
  snap:=snap||jsonb_build_object('contractVersion','role-page-4','roleExceptionPages',exceptions,
    'allowedPages',array(select jsonb_array_elements_text(snap->'allowedPages') union select unnest(exceptions) order by 1),
    'personalPages',array(select page from jsonb_array_elements_text(snap->'personalPages') page where not(page=any(exceptions)) order by page));

  if (snap->>'canManage')::boolean then
    -- Older editors can continue to change the bounded selection. They cannot
    -- see or erase the new role grants. Always show the complete current choice
    -- to a v4 administrator, including after a legacy "restore defaults".
    select jsonb_agg(r||jsonb_build_object('roleExceptionPages',x.pages,'allowedPages',
      case when cardinality(x.pages)=0 then r->'allowedPages'
           else to_jsonb(array(select jsonb_array_elements_text(coalesce(nullif(r->'allowedPages','null'::jsonb),r->'defaultPages'))
                          union select unnest(x.pages) order by 1)) end) order by n)
    into policies from jsonb_array_elements(snap->'roles') with ordinality roles(r,n)
    cross join lateral (select portal_private.role_page_exception_choices_v4(config,r->>'role') pages) x;

    select coalesce(jsonb_agg(
      case when (a->>'canCustomize')::boolean then a||jsonb_build_object('extraPages',
        array(select page from jsonb_array_elements_text(a->'extraPages') page
              where not(page=any(portal_private.role_page_exception_choices_v4(config,a->>'role'))) order by page))
      else a end order by n),'[]'::jsonb)
    into assignments from jsonb_array_elements(snap->'assignments') with ordinality people(a,n);
    snap:=snap||jsonb_build_object('roles',policies,'assignments',assignments);
  end if;
  return snap;
end;
$$;

create function portal_private.role_page_save_personal_v4(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb,p_v4 boolean) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  prior public.portal_role_page_requests; account public.portal_access_accounts; settings public.portal_role_page_settings;
  target uuid; target_role text; identity text; version text; revision integer;
  eligible text[]; inherited text[]; selected text[]; explicit text[]; next_explicit text[]; bounded text[];
  receipt jsonb; prior_pages jsonb; prior_source text;
  exceptions text[]; retained text[]; merged text[];
  protocol text:=case when p_v4 then 'role-page-4' else 'role-page-3' end;
begin
  perform portal_private.role_page_lock(p_project,p_actor,true);
  if p_request is null or p_command->>'type' is distinct from 'savePersonPages' or octet_length(p_command::text)>32768 or
    not portal_private.ops_keys(p_command,array['type','userId','expectedAccountRevision','expectedRevision','extraPages']||
      case when p_command ? 'expectedOperatorVersion' then array['expectedOperatorVersion'] else '{}'::text[] end) or
    not coalesce(portal_private.ops_uuid(p_command->'userId') and portal_private.ops_integer(p_command->'expectedAccountRevision',0,1000000)
      and portal_private.ops_integer(p_command->'expectedRevision',0,2147483647),false)
    or jsonb_typeof(p_command->'extraPages') is distinct from 'array' or not portal_private.role_page_valid_pages(p_command->'extraPages') then
    raise exception using errcode='22023',message='invalid individual page selection';
  end if;
  select * into prior from public.portal_role_page_requests where id=p_request;
  if found then
    if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then
      raise exception using errcode='40001',message='role page request identity reused';
    end if;
    return prior.receipt||jsonb_build_object('contractVersion',protocol);
  end if;
  select * into settings from public.portal_role_page_settings where project_id=p_project for update;
  revision:=coalesce(settings.revision,0);
  if revision<>(p_command->>'expectedRevision')::integer then raise exception using errcode='40001',message='role page policy changed'; end if;
  if revision=2147483647 then raise exception using errcode='54000',message='role page revision limit'; end if;

  target:=(p_command->>'userId')::uuid;
  select * into account from public.portal_access_accounts where project_id=p_project and user_id=target for update;
  target_role:=portal_private.role_page_role(p_project,target);
  identity:=portal_private.role_page_identity_v3(p_project,target,target_role);
  if identity='operator' then
    version:=portal_private.role_page_operator_version_v2(p_project,target);
    if (p_command->>'expectedAccountRevision')::integer<>0 or version is null or version is distinct from p_command->>'expectedOperatorVersion' then
      raise exception using errcode='40001',message='operator appointment changed';
    end if;
    select pages,source into prior_pages,prior_source from public.portal_role_page_operator_extras where project_id=p_project and user_id=target;
  else
    if account.user_id is null or account.revision<>(p_command->>'expectedAccountRevision')::integer or p_command ? 'expectedOperatorVersion' then
      raise exception using errcode='40001',message='page assignment target changed';
    end if;
    if identity is null or account.status<>'active' then raise exception using errcode='23514',message='inactive page assignment target'; end if;
    select pages into prior_pages from public.portal_role_page_extras where project_id=p_project and user_id=target and identity_kind=identity;
  end if;
  eligible:=portal_private.role_page_eligible_v2(p_project,target,target_role);
  inherited:=portal_private.role_page_inherited_v3(portal_private.role_page_base_v2(settings.policies,target_role,settings.v2_policies,false),
    eligible,array['account','profile','help']||case when 'settings-access'=any(eligible) then array['settings-access'] else '{}'::text[] end);
  selected:=array(select p from jsonb_array_elements_text(p_command->'extraPages') p order by p);
  exceptions:=portal_private.role_page_exception_choices_v4(settings.role_exceptions,target_role);
  if selected && inherited or p_v4 and selected && exceptions then raise exception using errcode='23514',message='recovery and effective inherited pages are already included'; end if;

  prior_pages:=coalesce(prior_pages,'[]'::jsonb);
  bounded:=array(select p from jsonb_array_elements_text(prior_pages) p where p=any(eligible) and not (p=any(inherited)));
  explicit:=portal_private.role_page_explicit_v3(p_project,target,identity);
  -- Preserve previously personal choices which are currently inherited and
  -- therefore absent from this editor. A v3 editor can still explicitly clear
  -- personal choices it sees beyond its original role ceiling.
  retained:=array(select p from jsonb_array_elements_text(prior_pages) p where p=any(exceptions) and (p_v4 or p=any(inherited)));
  merged:=array(select unnest(selected) union select unnest(retained) order by 1);
  -- Historical, bounded choices do not become permanent exceptions because an
  -- unrelated checkbox was edited. Record and store the same resulting state.
  next_explicit:=array(select p from unnest(selected) p where p=any(explicit) or not(p=any(bounded))
                       union select p from unnest(retained) p where p=any(explicit) order by 1);
  perform portal_private.role_page_store_personal_v3(p_project,target,p_actor,identity,merged,next_explicit);
  revision:=revision+1;
  insert into public.portal_role_page_settings(project_id,policies,revision,updated_by) values(p_project,'{}'::jsonb,revision,p_actor)
    on conflict(project_id) do update set revision=excluded.revision,updated_by=p_actor,updated_at=statement_timestamp();
  receipt:=jsonb_build_object('contractVersion',protocol,'projectId',p_project,'actorId',p_actor,'requestId',p_request,
    'type','savePersonPages','userId',target,'role',target_role,'revision',revision);
  insert into public.portal_role_page_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,receipt);
  insert into public.portal_role_page_audit(project_id,request_id,revision,action,before_data,after_data,actor_id) values(
    p_project,p_request,revision,'savePersonPages',jsonb_strip_nulls(jsonb_build_object('userId',target,'extraPages',prior_pages,'explicitPages',explicit,'source',prior_source)),
    jsonb_build_object('userId',target,'extraPages',merged,'explicitPages',next_explicit),p_actor);
  return receipt;
exception when unique_violation then raise exception using errcode='40001',message='role page identity conflict';
end;
$$;

create or replace function portal_private.role_page_command_v3(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  if p_command->>'type'='savePersonPages' then
    return portal_private.role_page_save_personal_v4(p_project,p_actor,p_request,p_command,false);
  end if;
  return portal_private.role_page_apply_v2(p_project,p_actor,p_request,p_command,false)||jsonb_build_object('contractVersion','role-page-3');
end;
$$;

create function portal_private.role_page_command_v4(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  settings public.portal_role_page_settings; prior public.portal_role_page_requests;
  target_role text; request_type text:=p_command->>'type'; receipt jsonb;
  revision integer; configured jsonb; policies jsonb; versioned_roles text[];
  old_policy jsonb; old_role_choices text[]; new_role_choices text[]; selected text[];
begin
  if request_type='savePersonPages' then
    return portal_private.role_page_save_personal_v4(p_project,p_actor,p_request,p_command,true);
  end if;
  if request_type is distinct from 'saveRolePages' then
    return portal_private.role_page_command_v3(p_project,p_actor,p_request,p_command)||jsonb_build_object('contractVersion','role-page-4');
  end if;
  perform portal_private.role_page_lock(p_project,p_actor,true);
  if p_request is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>32768 then
    raise exception using errcode='22023',message='invalid page policy request';
  end if;
  select * into prior from public.portal_role_page_requests where id=p_request;
  if found then
    if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then
      raise exception using errcode='40001',message='role page request identity reused';
    end if;
    return prior.receipt||jsonb_build_object('contractVersion','role-page-4');
  end if;
  select * into settings from public.portal_role_page_settings where project_id=p_project for update;
  configured:=coalesce(settings.role_exceptions,'{}'::jsonb);
  if not portal_private.ops_keys(p_command,array['type','role','expectedRevision','allowedPages','roleExceptionPages'])
    or (p_command->>'role'=any(portal_private.role_page_roles_v2())) is not true
    or not coalesce(portal_private.ops_integer(p_command->'expectedRevision',0,2147483647),false)
    or not portal_private.role_page_valid_pages(p_command->'allowedPages')
    or jsonb_typeof(p_command->'roleExceptionPages') is distinct from 'array' or not portal_private.role_page_valid_pages(p_command->'roleExceptionPages') then
    raise exception using errcode='22023',message='invalid role page selection';
  end if;
  target_role:=p_command->>'role';
  new_role_choices:=array(select jsonb_array_elements_text(p_command->'roleExceptionPages') order by 1);
  selected:=array(select jsonb_array_elements_text(nullif(p_command->'allowedPages','null'::jsonb)) order by 1);
  if not (new_role_choices <@ selected) or new_role_choices && array['account','profile','help'] then
    raise exception using errcode='22023',message='role exceptions must be selected non-recovery pages';
  end if;
  revision:=coalesce(settings.revision,0);
  if revision<>(p_command->>'expectedRevision')::integer then raise exception using errcode='40001',message='role page policy changed'; end if;
  if revision=2147483647 then raise exception using errcode='54000',message='role page revision limit'; end if;
  policies:=coalesce(settings.policies,'{}'::jsonb);
  versioned_roles:=coalesce(settings.v2_policies,'{}'::text[]);
  old_policy:=portal_private.role_page_saved_v2(policies,target_role,versioned_roles);
  old_role_choices:=portal_private.role_page_exception_choices_v4(configured,target_role);
  if not (target_role=any(versioned_roles)) then versioned_roles:=array_append(versioned_roles,target_role); end if;
  if p_command->'allowedPages'='null'::jsonb then policies:=policies-target_role;
  else policies:=jsonb_set(policies,array[target_role],to_jsonb(selected)); end if;
  if cardinality(new_role_choices)=0 then configured:=configured-target_role;
  else configured:=jsonb_set(configured,array[target_role],to_jsonb(new_role_choices)); end if;

  revision:=revision+1;
  insert into public.portal_role_page_settings(project_id,policies,v2_policies,role_exceptions,revision,updated_by)
    values(p_project,policies,versioned_roles,configured,revision,p_actor)
    on conflict(project_id) do update set policies=excluded.policies,v2_policies=excluded.v2_policies,role_exceptions=excluded.role_exceptions,
      revision=excluded.revision,updated_by=p_actor,updated_at=statement_timestamp();
  receipt:=jsonb_build_object('contractVersion','role-page-4','projectId',p_project,'actorId',p_actor,'requestId',p_request,
    'type',request_type,'role',target_role,'revision',revision);
  insert into public.portal_role_page_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,receipt);
  insert into public.portal_role_page_audit(project_id,request_id,revision,action,before_data,after_data,actor_id) values(
    p_project,p_request,revision,request_type,jsonb_build_object('role',target_role,'allowedPages',old_policy,'roleExceptionPages',old_role_choices),
    jsonb_build_object('role',target_role,'allowedPages',policies->target_role,'roleExceptionPages',new_role_choices),p_actor);
  return receipt;
exception when unique_violation then raise exception using errcode='40001',message='role page identity conflict';
end;
$$;

create function public.portal_role_page_read_v4(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_read_v4(p_project_id,p_expected_actor_id);$$;
create function public.portal_role_page_command_v4(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_command_v4(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
do $grants$
declare f record; entry boolean;begin
  for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='portal_private' and p.proname in ('role_page_exception_choices_v4','role_page_save_personal_v4','role_page_read_v4','role_page_command_v4')
              or n.nspname='public' and p.proname in ('portal_role_page_read_v4','portal_role_page_command_v4') loop
    execute format('revoke all privileges on function %s from public, anon, authenticated, service_role',f.signature);
    entry:=f.proname in ('role_page_read_v4','role_page_command_v4','portal_role_page_read_v4','portal_role_page_command_v4');
    if entry then execute format('grant execute on function %s to authenticated',f.signature); end if;
    if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or
       has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then
      raise exception 'role page exception ACL postcondition failed';
    end if;
  end loop;
  execute format('set local role %I',current_setting('hwasun.migration_caller'));
end;
$grants$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

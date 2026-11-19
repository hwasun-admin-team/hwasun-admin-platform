-- Explicit role blocks control navigation. A block masks a role or personal
-- grant without transferring, deleting, or granting access to business records.
begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

alter table public.portal_role_page_settings add column blocked_pages jsonb not null default '{}'::jsonb
  check (jsonb_typeof(blocked_pages)='object');
grant update(blocked_pages) on public.portal_role_page_settings to portal_foundation_executor;
do $session$ begin perform set_config('hwasun.migration_caller',current_user,true); end $session$;
set local role portal_foundation_executor;

create function portal_private.role_page_without_blocks_v5(p_pages jsonb,p_blocks text[])
returns jsonb language sql immutable security invoker set search_path='' as $$
  select case when jsonb_typeof(p_pages)='array' then to_jsonb(array(
    select page from jsonb_array_elements_text(p_pages) with ordinality p(page,n)
    where not(page=any(p_blocks)) order by n
  )) else p_pages end;
$$;

-- A single public boundary filters the previous wire formats as well as v5.
-- Their internal implementations retain the inputs they require to calculate
-- role and individual provenance. No authenticated client can call them directly.
create function portal_private.role_page_read_v5(p_project uuid,p_actor uuid,p_version integer)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  snap jsonb; config jsonb; effective_role text; blocked text[]; roles jsonb; accounts jsonb;
begin
  case p_version
    when 1 then snap:=portal_private.role_page_read(p_project,p_actor);
    when 2 then snap:=portal_private.role_page_read_v2(p_project,p_actor);
    when 3 then snap:=portal_private.role_page_read_v3(p_project,p_actor);
    when 4,5 then snap:=portal_private.role_page_read_v4(p_project,p_actor);
    else raise exception using errcode='22023',message='unsupported page policy version';
  end case;
  -- All readers above verified the caller and took the institution lock.
  select coalesce(blocked_pages,'{}'::jsonb) into config from public.portal_role_page_settings where project_id=p_project;
  config:=coalesce(config,'{}'::jsonb);
  if p_version<5 and config='{}'::jsonb then return snap; end if;
  -- v1 uses a legacy alias for some roles. Resolve the true role when enforcing its deny.
  effective_role:=case when p_version=1 then portal_private.role_page_role(p_project,p_actor) else snap->>'role' end;
  blocked:=array(select page from unnest(portal_private.role_page_exception_choices_v4(config,effective_role)) page
                 where not ((snap->'mandatoryPages') ? page) order by page);
  snap:=jsonb_set(snap,'{allowedPages}',portal_private.role_page_without_blocks_v5(snap->'allowedPages',blocked));
  if p_version>=3 then snap:=jsonb_set(snap,'{personalPages}',portal_private.role_page_without_blocks_v5(snap->'personalPages',blocked)); end if;
  if p_version>=4 then snap:=jsonb_set(snap,'{roleExceptionPages}',portal_private.role_page_without_blocks_v5(snap->'roleExceptionPages',blocked)); end if;
  if p_version=5 then snap:=snap||jsonb_build_object('contractVersion','role-page-5','blockedPages',blocked); end if;

  if (snap->>'canManage')::boolean then
    select jsonb_agg(r||jsonb_build_object('allowedPages',portal_private.role_page_without_blocks_v5(r->'allowedPages',b.pages))
      ||case when p_version>=4 then jsonb_build_object('roleExceptionPages',portal_private.role_page_without_blocks_v5(r->'roleExceptionPages',b.pages)) else '{}'::jsonb end
      ||case when p_version=5 then jsonb_build_object('blockedPages',b.pages)
             when r ? 'defaultPages' then jsonb_build_object('defaultPages',portal_private.role_page_without_blocks_v5(r->'defaultPages',b.pages))
             else '{}'::jsonb end order by n)
      into roles from jsonb_array_elements(snap->'roles') with ordinality role_rows(r,n)
      cross join lateral (select portal_private.role_page_exception_choices_v4(config,r->>'role') pages) b;
    snap:=jsonb_set(snap,'{roles}',roles);
    if p_version>=2 and config<>'{}'::jsonb then
      select coalesce(jsonb_agg(jsonb_set(a,'{extraPages}',portal_private.role_page_without_blocks_v5(
          a->'extraPages',portal_private.role_page_exception_choices_v4(config,a->>'role'))) order by n),'[]'::jsonb)
        into accounts from jsonb_array_elements(snap->'assignments') with ordinality account_rows(a,n);
      snap:=jsonb_set(snap,'{assignments}',accounts);
    end if;
  end if;
  return snap;
end;
$$;

create function portal_private.role_page_save_role_v5(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  settings public.portal_role_page_settings; prior public.portal_role_page_requests;
  target_role text; request_type text:=p_command->>'type'; receipt jsonb; block_config jsonb; old_blocks text[]; new_blocks text[];
  revision integer; configured jsonb; policies jsonb; versioned_roles text[];
  old_policy jsonb; old_role_choices text[]; new_role_choices text[]; selected text[];
begin
  perform portal_private.role_page_lock(p_project,p_actor,true);
  if request_type is distinct from 'saveRolePages' or p_request is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>32768 then
    raise exception using errcode='22023',message='invalid page policy request';
  end if;
  select * into prior from public.portal_role_page_requests where id=p_request;
  if found then
    if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then
      raise exception using errcode='40001',message='role page request identity reused';
    end if;
    return prior.receipt||jsonb_build_object('contractVersion','role-page-5');
  end if;
  select * into settings from public.portal_role_page_settings where project_id=p_project for update;
  configured:=coalesce(settings.role_exceptions,'{}'::jsonb);
  if not portal_private.ops_keys(p_command,array['type','role','expectedRevision','allowedPages','roleExceptionPages','blockedPages'])
    or jsonb_typeof(p_command->'blockedPages') is distinct from 'array' or not portal_private.role_page_valid_pages(p_command->'blockedPages')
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
  new_blocks:=array(select jsonb_array_elements_text(p_command->'blockedPages') order by 1);
  if new_blocks && selected or new_blocks && array['account','profile','help','home'] then
    raise exception using errcode='23514',message='role blocks cannot include a selected or recovery page';
  end if;
  block_config:=coalesce(settings.blocked_pages,'{}'::jsonb);
  old_blocks:=portal_private.role_page_exception_choices_v4(block_config,target_role);
  if cardinality(new_blocks)=0 then block_config:=block_config-target_role;
  else block_config:=jsonb_set(block_config,array[target_role],to_jsonb(new_blocks));end if;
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
  insert into public.portal_role_page_settings(project_id,policies,v2_policies,role_exceptions,blocked_pages,revision,updated_by)
    values(p_project,policies,versioned_roles,configured,block_config,revision,p_actor)
    on conflict(project_id) do update set policies=excluded.policies,v2_policies=excluded.v2_policies,role_exceptions=excluded.role_exceptions,blocked_pages=excluded.blocked_pages,
      revision=excluded.revision,updated_by=p_actor,updated_at=statement_timestamp();
  receipt:=jsonb_build_object('contractVersion','role-page-5','projectId',p_project,'actorId',p_actor,'requestId',p_request,
    'type',request_type,'role',target_role,'revision',revision);
  insert into public.portal_role_page_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,receipt);
  insert into public.portal_role_page_audit(project_id,request_id,revision,action,before_data,after_data,actor_id) values(
    p_project,p_request,revision,request_type,jsonb_build_object('role',target_role,'allowedPages',old_policy,'roleExceptionPages',old_role_choices,'blockedPages',old_blocks),
    jsonb_build_object('role',target_role,'allowedPages',policies->target_role,'roleExceptionPages',new_role_choices,'blockedPages',new_blocks),p_actor);
  return receipt;
exception when unique_violation then raise exception using errcode='40001',message='role page identity conflict';
end;
$$;

create function portal_private.role_page_save_personal_v5(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb,p_version integer) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  prior public.portal_role_page_requests; account public.portal_access_accounts; settings public.portal_role_page_settings;
  target uuid; target_role text; identity text; version text; revision integer;
  eligible text[]; inherited text[]; selected text[]; explicit text[]; next_explicit text[]; bounded text[];
  receipt jsonb; prior_pages jsonb; prior_source text;
  exceptions text[]; retained text[]; merged text[];
  protocol text:='role-page-'||p_version::text; blocked text[]; base text[];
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
  blocked:=portal_private.role_page_exception_choices_v4(settings.blocked_pages,target_role);
  if selected && blocked then raise exception using errcode='23514',message='individual page is blocked by this role'; end if;
  if p_version=2 and not (selected <@ eligible) then
    raise exception using errcode='23514',message='personal pages must be available additions to this account';
  end if;
  if selected && inherited or p_version>=4 and selected && exceptions then raise exception using errcode='23514',message='recovery and effective inherited pages are already included'; end if;

  prior_pages:=coalesce(prior_pages,'[]'::jsonb);
  bounded:=array(select p from jsonb_array_elements_text(prior_pages) p where p=any(eligible) and not (p=any(inherited)));
  explicit:=portal_private.role_page_explicit_v3(p_project,target,identity);
  -- The editor cannot delete hidden grants. A v2 editor also cannot see
  -- previously explicit pages outside its legacy business ceiling.
  base:=portal_private.role_page_base_v2(settings.policies,target_role,settings.v2_policies,false);
  retained:=array(select p from jsonb_array_elements_text(prior_pages) p where p=any(blocked)
      or p=any(exceptions) and (p_version>=4 or p=any(inherited))
    union select p from unnest(explicit) p where p_version=2 and (not(p=any(eligible)) or p=any(base))
    order by 1);
  merged:=array(select unnest(selected) union select unnest(retained) order by 1);
  next_explicit:=array(select p from unnest(selected) p where p=any(explicit) or p_version>=3 and not(p=any(bounded))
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


create function portal_private.role_page_command_v5(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb,p_version integer)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  existing public.portal_role_page_requests; snap public.portal_role_page_settings; blocked text[]; receipt jsonb;
begin
  if p_version not between 1 and 5 or p_version is null then raise exception using errcode='22023',message='unsupported page policy version'; end if;
  if p_version=5 and p_command->>'type'='saveRolePages' then
    return portal_private.role_page_save_role_v5(p_project,p_actor,p_request,p_command);
  end if;
  if p_version>=2 and p_command->>'type'='savePersonPages' then
    return portal_private.role_page_save_personal_v5(p_project,p_actor,p_request,p_command,p_version);
  end if;
  if p_version<5 and p_command->>'type'='saveRolePages' then
    -- An older admin cannot set or clear the red block. Reject explicit
    -- attempts to grant a blocked page; preserve exact-request retries.
    perform portal_private.role_page_lock(p_project,p_actor,true);
    select * into existing from public.portal_role_page_requests where id=p_request;
    if not found then
      select * into snap from public.portal_role_page_settings where project_id=p_project;
      if coalesce(snap.revision,0)::text=p_command->>'expectedRevision' then
        blocked:=portal_private.role_page_exception_choices_v4(snap.blocked_pages,p_command->>'role');
        if cardinality(blocked)>0 and (p_command->'allowedPages') ?| blocked then
          raise exception using errcode='23514',message='page is blocked by this role';
        end if;
      end if;
    end if;
  end if;
  case p_version
    when 1 then return portal_private.role_page_command(p_project,p_actor,p_request,p_command);
    when 2 then return portal_private.role_page_command_v2(p_project,p_actor,p_request,p_command);
    when 3 then return portal_private.role_page_command_v3(p_project,p_actor,p_request,p_command);
    else receipt:=portal_private.role_page_command_v4(p_project,p_actor,p_request,p_command);
         return receipt||jsonb_build_object('contractVersion','role-page-'||p_version::text);
  end case;
end;
$$;

create or replace function public.portal_role_page_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_read_v5(p_project_id,p_expected_actor_id,1);$$;
create or replace function public.portal_role_page_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_command_v5(p_project_id,p_expected_actor_id,p_request_id,p_command,1);$$;
create or replace function public.portal_role_page_read_v2(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_read_v5(p_project_id,p_expected_actor_id,2);$$;
create or replace function public.portal_role_page_command_v2(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_command_v5(p_project_id,p_expected_actor_id,p_request_id,p_command,2);$$;
create or replace function public.portal_role_page_read_v3(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_read_v5(p_project_id,p_expected_actor_id,3);$$;
create or replace function public.portal_role_page_command_v3(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_command_v5(p_project_id,p_expected_actor_id,p_request_id,p_command,3);$$;
create or replace function public.portal_role_page_read_v4(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_read_v5(p_project_id,p_expected_actor_id,4);$$;
create or replace function public.portal_role_page_command_v4(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_command_v5(p_project_id,p_expected_actor_id,p_request_id,p_command,4);$$;
create or replace function public.portal_role_page_read_v5(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_read_v5(p_project_id,p_expected_actor_id,5);$$;
create or replace function public.portal_role_page_command_v5(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_command_v5(p_project_id,p_expected_actor_id,p_request_id,p_command,5);$$;

-- Only the guarded entry points can be invoked by an authenticated client.
do $grants$
declare f record; entry boolean;
begin
  for f in select p.oid,p.oid::regprocedure signature,n.nspname,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='portal_private' and p.proname in ('role_page_read','role_page_command','role_page_read_v2','role_page_command_v2',
      'role_page_read_v3','role_page_command_v3','role_page_read_v4','role_page_command_v4','role_page_without_blocks_v5',
      'role_page_read_v5','role_page_command_v5','role_page_save_personal_v5','role_page_save_role_v5'))
       or (n.nspname='public' and p.proname in ('portal_role_page_read_v5','portal_role_page_command_v5'))
  loop
    execute format('revoke all privileges on function %s from public,anon,authenticated,service_role',f.signature);
    entry:=f.proname in ('portal_role_page_read_v5','portal_role_page_command_v5','role_page_read_v5','role_page_command_v5');
    if entry then execute format('grant execute on function %s to authenticated',f.signature); end if;
    if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or
       has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then
      raise exception 'role page block ACL postcondition failed';
    end if;
  end loop;
  execute format('set local role %I',current_setting('hwasun.migration_caller'));
end;
$grants$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

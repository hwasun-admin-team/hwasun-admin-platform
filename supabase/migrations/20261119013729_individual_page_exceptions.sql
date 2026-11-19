-- Individual page exceptions are menu grants only. The account's data reads,
-- changes, approval actions and administrator capabilities remain independent.
begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

-- Existing v2 extras stay within their original ceiling. Only a page explicitly
-- added in the new editor receives an exception. Each row is attached to one
-- real institution account or operator appointment and follows its deletion.
create table public.portal_role_page_explicit_pages (
  project_id uuid not null, user_id uuid not null, account_id uuid, operator_id uuid,
  identity_kind text not null check(identity_kind in ('staff','instructor','volunteer','operator')),
  pages jsonb not null check(jsonb_typeof(pages)='array' and portal_private.role_page_valid_pages(pages)),
  updated_by uuid not null references auth.users(id), updated_at timestamptz not null default statement_timestamp(),
  primary key(project_id,user_id),
  check (case when identity_kind='operator' then operator_id is not null and operator_id=user_id and account_id is null
              else account_id is not null and account_id=user_id and operator_id is null end),
  foreign key(project_id,account_id) references public.portal_access_accounts(project_id,user_id) on delete cascade,
  foreign key(project_id,operator_id) references public.portal_foundation_operators(project_id,user_id) on delete cascade
);
create index role_page_explicit_account on public.portal_role_page_explicit_pages(project_id,account_id);
create index role_page_explicit_operator on public.portal_role_page_explicit_pages(project_id,operator_id);
create index role_page_explicit_updater on public.portal_role_page_explicit_pages(updated_by);
alter table public.portal_role_page_explicit_pages enable row level security;
revoke all on public.portal_role_page_explicit_pages from public,anon,authenticated,service_role;
grant select,insert,update(account_id,operator_id,identity_kind,pages,updated_by,updated_at),delete
  on public.portal_role_page_explicit_pages to portal_foundation_executor;
create policy role_page_executor on public.portal_role_page_explicit_pages to portal_foundation_executor using(true) with check(true);

do $session$ begin perform set_config('hwasun.migration_caller',current_user,true); end $session$;
set local role portal_foundation_executor;

create function portal_private.role_page_identity_v3(p_project uuid,p_user uuid,p_role text)
returns text language sql stable security invoker set search_path='' set row_security=on as $$
  select case
    when p_role is null then null
    when portal_private.role_page_is_operator(p_project,p_user) then 'operator'
    else (select case when p_role='volunteer' then 'volunteer' else kind end
          from public.portal_access_accounts where project_id=p_project and user_id=p_user and status='active') end;
$$;
create function portal_private.role_page_explicit_v3(p_project uuid,p_user uuid,p_identity text)
returns text[] language sql stable security invoker set search_path='' set row_security=on as $$
  select array(select jsonb_array_elements_text(pages) from public.portal_role_page_explicit_pages
               where project_id=p_project and user_id=p_user and identity_kind=p_identity);
$$;
create function portal_private.role_page_inherited_v3(p_role_pages text[],p_eligible text[],p_recovery text[])
returns text[] language sql immutable security invoker set search_path='' as $$
  select array(select p from unnest(p_role_pages) p where p=any(p_eligible) union select unnest(p_recovery));
$$;
create function portal_private.role_page_read_v3(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  snap jsonb; settings public.portal_role_page_settings; actor_role text; identity text;
  eligible text[]; inherited text[]; extra text[]; explicit text[]; personal text[]; rows jsonb;
begin
  -- v2 takes a shared institution lock, validates the actor and supplies the
  -- unchanged role policy, capabilities, recovery and active roster.
  snap:=portal_private.role_page_read_v2(p_project,p_actor);
  select * into settings from public.portal_role_page_settings where project_id=p_project;
  actor_role:=snap->>'role';
  identity:=portal_private.role_page_identity_v3(p_project,p_actor,actor_role);
  eligible:=portal_private.role_page_eligible_v2(p_project,p_actor,actor_role);
  inherited:=portal_private.role_page_inherited_v3(
    portal_private.role_page_base_v2(settings.policies,actor_role,settings.v2_policies,identity is null),
    eligible,array(select jsonb_array_elements_text(snap->'mandatoryPages')));
  if identity='operator' then
    extra:=array(select jsonb_array_elements_text(pages) from public.portal_role_page_operator_extras where project_id=p_project and user_id=p_actor);
  else
    extra:=array(select jsonb_array_elements_text(pages) from public.portal_role_page_extras
                 where project_id=p_project and user_id=p_actor and identity_kind=identity);
  end if;
  explicit:=portal_private.role_page_explicit_v3(p_project,p_actor,identity);
  personal:=array(select p from (
      select p from unnest(extra) p where p=any(eligible)
      union select p from unnest(explicit) p
    ) candidates where not(p=any(inherited)) order by p);
  snap:=snap||jsonb_build_object('contractVersion','role-page-3','personalPages',personal,
    'allowedPages',array(select jsonb_array_elements_text(snap->'allowedPages') union select unnest(personal) order by 1));

  if (snap->>'canManage')::boolean then
    with recipients as (
      select a,ordinal,(a->>'userId')::uuid target,
        portal_private.role_page_identity_v3(p_project,(a->>'userId')::uuid,a->>'role') identity_kind,
        portal_private.role_page_inherited_v3(portal_private.role_page_base_v2(settings.policies,a->>'role',settings.v2_policies,false),
          array(select jsonb_array_elements_text(a->'eligiblePages')),
          array['account','profile','help']||case when a->'eligiblePages' ? 'settings-access' then array['settings-access'] else '{}'::text[] end) inherited_pages
      from jsonb_array_elements(snap->'assignments') with ordinality people(a,ordinal)
    )
    select coalesce(jsonb_agg(a||jsonb_build_object('extraPages',array(
      select p from (select jsonb_array_elements_text(a->'extraPages') p union select unnest(portal_private.role_page_explicit_v3(p_project,target,identity_kind))) choices
      where not(p=any(inherited_pages)) order by p)) order by ordinal),'[]'::jsonb) into rows from recipients;
    snap:=snap||jsonb_build_object('assignments',rows);
  end if;
  return snap;
end;
$$;

-- The old tables continue to supply a capped view to v1/v2 clients. Keep the
-- mirror and the separate explicit choice in the same transaction as its audit.
create function portal_private.role_page_store_personal_v3(p_project uuid,p_user uuid,p_actor uuid,p_identity text,p_pages text[],p_explicit text[])
returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
begin
  if p_identity='operator' then
    if cardinality(p_pages)=0 then delete from public.portal_role_page_operator_extras where project_id=p_project and user_id=p_user;
    else
      insert into public.portal_role_page_operator_extras(project_id,user_id,pages,source,updated_by)
        values(p_project,p_user,to_jsonb(p_pages),'individual',p_actor)
        on conflict(project_id,user_id) do update set pages=excluded.pages,source='individual',updated_by=p_actor,updated_at=statement_timestamp();
    end if;
  else
    if cardinality(p_pages)=0 then delete from public.portal_role_page_extras where project_id=p_project and user_id=p_user;
    else
      insert into public.portal_role_page_extras(project_id,user_id,identity_kind,pages,updated_by)
        values(p_project,p_user,p_identity,to_jsonb(p_pages),p_actor)
        on conflict(project_id,user_id) do update set identity_kind=excluded.identity_kind,pages=excluded.pages,updated_by=p_actor,updated_at=statement_timestamp();
    end if;
  end if;

  if cardinality(p_explicit)=0 then delete from public.portal_role_page_explicit_pages where project_id=p_project and user_id=p_user;
  else
    insert into public.portal_role_page_explicit_pages(project_id,user_id,account_id,operator_id,identity_kind,pages,updated_by)
      values(p_project,p_user,case when p_identity<>'operator' then p_user end,case when p_identity='operator' then p_user end,
             p_identity,to_jsonb(p_explicit),p_actor)
      on conflict(project_id,user_id) do update set account_id=excluded.account_id,operator_id=excluded.operator_id,
        identity_kind=excluded.identity_kind,pages=excluded.pages,updated_by=p_actor,updated_at=statement_timestamp();
  end if;
end;
$$;

create function portal_private.role_page_command_v3(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  prior public.portal_role_page_requests; account public.portal_access_accounts; settings public.portal_role_page_settings;
  target uuid; target_role text; identity text; version text; revision integer;
  eligible text[]; inherited text[]; selected text[]; explicit text[]; next_explicit text[]; bounded text[];
  receipt jsonb; prior_pages jsonb; prior_source text;
begin
  if p_command->>'type' is distinct from 'savePersonPages' then
    return portal_private.role_page_apply_v2(p_project,p_actor,p_request,p_command,false)||jsonb_build_object('contractVersion','role-page-3');
  end if;
  perform portal_private.role_page_lock(p_project,p_actor,true);
  if p_request is null or octet_length(p_command::text)>32768 or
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
    return prior.receipt||jsonb_build_object('contractVersion','role-page-3');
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
  if selected && inherited then raise exception using errcode='23514',message='recovery and effective inherited pages are already included'; end if;

  prior_pages:=coalesce(prior_pages,'[]'::jsonb);
  bounded:=array(select p from jsonb_array_elements_text(prior_pages) p where p=any(eligible) and not (p=any(inherited)));
  explicit:=portal_private.role_page_explicit_v3(p_project,target,identity);
  -- An unrelated edit must not convert a historical, capped grant into
  -- permanent page-only access. Keep it capped until independently selected.
  next_explicit:=array(select p from unnest(selected) p where p=any(explicit) or not(p=any(bounded)) order by p);
  perform portal_private.role_page_store_personal_v3(p_project,target,p_actor,identity,selected,next_explicit);
  revision:=revision+1;
  insert into public.portal_role_page_settings(project_id,policies,revision,updated_by) values(p_project,'{}'::jsonb,revision,p_actor)
    on conflict(project_id) do update set revision=excluded.revision,updated_by=p_actor,updated_at=statement_timestamp();
  receipt:=jsonb_build_object('contractVersion','role-page-3','projectId',p_project,'actorId',p_actor,'requestId',p_request,
    'type','savePersonPages','userId',target,'role',target_role,'revision',revision);
  insert into public.portal_role_page_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,receipt);
  insert into public.portal_role_page_audit(project_id,request_id,revision,action,before_data,after_data,actor_id) values(
    p_project,p_request,revision,'savePersonPages',jsonb_strip_nulls(jsonb_build_object('userId',target,'extraPages',prior_pages,'explicitPages',explicit,'source',prior_source)),
    jsonb_build_object('userId',target,'extraPages',selected,'explicitPages',next_explicit),p_actor);
  return receipt;
exception when unique_violation then raise exception using errcode='40001',message='role page identity conflict';
end;
$$;

-- An old editor can remove a page it actually shows. It cannot erase a v3
-- exception hidden by its own ceiling. Replays must not reapply an older edit.
create or replace function portal_private.role_page_command_v2(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  replay boolean; receipt jsonb; target uuid; identity text; explicit text[]; selected text[]; kept text[]; mirrored text[];
  settings public.portal_role_page_settings; target_role text; eligible text[]; base text[];
begin
  if p_command->>'type' is distinct from 'savePersonPages' then
    return portal_private.role_page_apply_v2(p_project,p_actor,p_request,p_command,false);
  end if;
  perform portal_private.role_page_lock(p_project,p_actor,true);
  select exists(select 1 from public.portal_role_page_requests where id=p_request) into replay;
  receipt:=portal_private.role_page_apply_v2(p_project,p_actor,p_request,p_command,false);
  if replay then return receipt; end if;

  target:=(p_command->>'userId')::uuid;
  target_role:=receipt->>'role';
  identity:=portal_private.role_page_identity_v3(p_project,target,target_role);
  explicit:=portal_private.role_page_explicit_v3(p_project,target,identity);
  if cardinality(explicit)=0 then return receipt; end if;
  select * into settings from public.portal_role_page_settings where project_id=p_project;
  eligible:=portal_private.role_page_eligible_v2(p_project,target,target_role);
  base:=portal_private.role_page_base_v2(settings.policies,target_role,settings.v2_policies,false);
  selected:=array(select jsonb_array_elements_text(p_command->'extraPages'));
  kept:=array(select p from unnest(explicit) p where p=any(selected) or not(p=any(eligible)) or p=any(base)
              or (identity='operator' and p='settings-access') order by p);
  mirrored:=array(select unnest(selected) union select unnest(kept) order by 1);
  perform portal_private.role_page_store_personal_v3(p_project,target,p_actor,identity,mirrored,kept);
  return receipt;
end;
$$;

create function public.portal_role_page_read_v3(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_read_v3(p_project_id,p_expected_actor_id);$$;
create function public.portal_role_page_command_v3(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_command_v3(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;

do $grants$
declare f record; entry boolean;begin
  for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='portal_private' and p.proname in ('role_page_identity_v3','role_page_explicit_v3','role_page_inherited_v3',
                 'role_page_store_personal_v3','role_page_read_v3','role_page_command_v3')
              or n.nspname='public' and p.proname in ('portal_role_page_read_v3','portal_role_page_command_v3') loop
    execute format('revoke all privileges on function %s from public, anon, authenticated, service_role',f.signature);
    entry:=f.proname in ('role_page_read_v3','role_page_command_v3','portal_role_page_read_v3','portal_role_page_command_v3');
    if entry then execute format('grant execute on function %s to authenticated',f.signature); end if;
    if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute')
       or has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then
      raise exception 'role page exception ACL postcondition failed';
    end if;
  end loop;
  execute format('set local role %I',current_setting('hwasun.migration_caller'));
end;
$grants$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

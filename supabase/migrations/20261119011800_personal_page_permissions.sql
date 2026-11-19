-- Eight institution menu roles and explicit per-account additions. Page choices
-- never change a membership, signup approval, account kind or data permission.
begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create table public.portal_role_page_extras (
  project_id uuid not null, user_id uuid not null, identity_kind text not null check (identity_kind in ('staff','volunteer','instructor')),
  pages jsonb not null check (jsonb_typeof(pages)='array' and portal_private.role_page_valid_pages(pages)),
  updated_by uuid not null references auth.users(id), updated_at timestamptz not null default statement_timestamp(),
  primary key (project_id,user_id),
  foreign key (project_id,user_id) references public.portal_access_accounts(project_id,user_id) on delete cascade
);
create index role_page_extras_updater on public.portal_role_page_extras(updated_by);
alter table public.portal_role_page_extras enable row level security;
revoke all on public.portal_role_page_extras from public,anon,authenticated,service_role;
grant select,insert,update(identity_kind,pages,updated_by,updated_at),delete on public.portal_role_page_extras to portal_foundation_executor;
create policy role_page_executor on public.portal_role_page_extras to portal_foundation_executor using(true) with check(true);

-- Old editors could save hidden common pages as part of a blanket selection.
-- Only a v2 role edit can enable one of those formerly unreachable pages.
alter table public.portal_role_page_settings add column v2_policies text[] not null default '{}';
grant update(v2_policies) on public.portal_role_page_settings to portal_foundation_executor;

create table public.portal_role_page_operator_extras (
  project_id uuid not null,user_id uuid not null,
  pages jsonb not null check (jsonb_typeof(pages)='array' and portal_private.role_page_valid_pages(pages)),
  source text not null check (source in ('legacy_v1','individual')),
  updated_by uuid references auth.users(id),updated_at timestamptz not null default statement_timestamp(),
  check ((source='legacy_v1') = (updated_by is null)),
  primary key(project_id,user_id),
  foreign key(project_id,user_id) references public.portal_foundation_operators(project_id,user_id) on delete cascade
);
create index role_page_operator_extras_updater on public.portal_role_page_operator_extras(updated_by);
alter table public.portal_role_page_operator_extras enable row level security;
revoke all on public.portal_role_page_operator_extras from public,anon,authenticated,service_role;
grant select,insert,update(pages,source,updated_by,updated_at),delete on public.portal_role_page_operator_extras to portal_foundation_executor;
create policy role_page_executor on public.portal_role_page_operator_extras to portal_foundation_executor using(true) with check(true);

-- Capture only existing foundation grants under the migration owner's read scope.
-- This transaction-local ID list is discarded as soon as the migration commits.
create temporary table role_page_existing_operators on commit drop as
select f.project_id,f.user_id,(f.can_approve and m.role='coordinator') as manager
from public.portal_foundation_operators f join public.portal_memberships m using(project_id,user_id)
left join public.portal_role_page_settings ps using(project_id)
where m.role in ('coordinator','developer','reviewer') and jsonb_typeof(ps.policies->'operator') is distinct from 'array';
grant select on pg_temp.role_page_existing_operators to portal_foundation_executor;

alter table public.portal_role_page_assignments drop constraint portal_role_page_assignments_role_check;
alter table public.portal_role_page_assignments add check (role in ('operator','deputy','education-lead','education','admin','staff'));

-- Create/replace functions as their existing non-login, non-bypassrls owner.
do $session$ begin
  perform set_config('hwasun.migration_caller',current_user,true);
end $session$;
set local role portal_foundation_executor;

create function portal_private.role_page_roles_v2() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['operator','deputy','education-lead','education','admin','volunteer','staff','instructor'];
$$;
create or replace function portal_private.role_page_valid_policies(p_policies jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
begin
  if jsonb_typeof(p_policies) is distinct from 'object' then return false; end if;
  return not exists (
    select 1 from jsonb_each(p_policies) r
    where not (r.key=any(portal_private.role_page_roles_v2())) or not portal_private.role_page_valid_pages(r.value)
  );
end;
$$;

create function portal_private.role_page_defaults_v2(p_role text) returns text[]
language sql immutable security invoker set search_path='' as $$
  select case
    when p_role='operator' then array['dashboard-director','dashboard-staff','approvals-inbox','approvals-tracking','approvals-archive',
      'finance-overview','people-staff','people-leave','operations-meetings','operations-plans','operations-inventory',
      'evaluation-performance','settings-basics','settings-access']
    when p_role='deputy' then array['dashboard-staff','education-calendar','education-programs','operations-meetings']
    when p_role in ('education-lead','education') then array['dashboard-staff','education-calendar','education-programs','education-enrollments','education-students','people-instructors','education-journal','foundation-data']
    when p_role='admin' then array['dashboard-staff','operations-inventory','people-instructors','education-journal','foundation-data']
    when p_role='volunteer' then array['dashboard-staff','education-calendar','education-programs']
    when p_role='instructor' then array['dashboard-instructor','education-calendar','education-programs','education-enrollments','education-journal','foundation-data']
    when p_role='staff' then array['dashboard-staff']
    else '{}'::text[] end;
$$;
create function portal_private.role_page_new_common_v2() returns text[] language sql immutable security invoker set search_path='' as $$
  select array['operations-meetings','operations-plans','operations-meals','operations-safety','operations-volunteers',
               'documents-templates','documents-correspondence','documents-library','documents-records',
               'evaluation-performance','evaluation-feedback','evaluation-evidence','evaluation-reports'];
$$;
create function portal_private.role_page_saved_v2(p_policies jsonb,p_role text,p_upgraded text[]) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select case when jsonb_typeof(p_policies->p_role) is distinct from 'array' then null
    when p_role='operator' or p_role=any(p_upgraded) then p_policies->p_role
    else to_jsonb(array(select p from jsonb_array_elements_text(p_policies->p_role) p where not(p=any(portal_private.role_page_new_common_v2())) order by p))
  end;
$$;
create function portal_private.role_page_base_v2(p_policies jsonb,p_role text,p_upgraded text[],p_collaborator boolean)
returns text[] language sql immutable security invoker set search_path='' as $$
  select case
    when jsonb_typeof(p_policies->p_role)='array' then array(select jsonb_array_elements_text(portal_private.role_page_saved_v2(p_policies,p_role,p_upgraded)))
    when p_collaborator then array['roadmap','tasks','feedback','handoff','people-leave','travel','education-journal',
                                   'dashboard-staff','dashboard-director','dashboard-instructor']
    else portal_private.role_page_defaults_v2(p_role) end;
$$;

-- Read the real account once per target. A menu role called 원장 does not
-- confer an operator identity. Current data/action RPC checks still apply.
create function portal_private.role_page_eligible_v2(p_project uuid,p_user uuid,p_role text)
returns text[] language plpgsql stable security invoker set search_path='' set row_security=on as $$
declare
  account public.portal_access_accounts;
  operator_identity boolean := portal_private.role_page_is_operator(p_project,p_user);
  settings_access boolean;
  result text[];
begin
  if p_role is null then return '{}'; end if;
  if operator_identity then
    settings_access:=exists (
      select 1 from public.portal_memberships m join public.portal_foundation_operators f using(project_id,user_id)
      where m.project_id=p_project and m.user_id=p_user and m.role='coordinator' and f.can_approve
    );
    return array(select page from unnest(portal_private.role_page_catalog()) page where settings_access or page not like 'settings-%' order by page);
  end if;
  select * into account from public.portal_access_accounts where project_id=p_project and user_id=p_user and status='active';
  if account.user_id is null then
    return array['account','feedback','handoff','help','profile','roadmap','tasks','people-leave','travel','education-journal',
                 'dashboard-staff','dashboard-director','dashboard-instructor'];
  end if;
  select array(
    select page from unnest(portal_private.role_page_catalog()) page
    where page in ('account','profile','help')
      or page=case account.kind when 'instructor' then 'dashboard-instructor' else 'dashboard-staff' end
      or case
        when page in ('education-calendar','education-programs') then account.permissions->'programs'->>'read'='true'
        when page='education-enrollments' then account.permissions->'enrollments'->>'read'='true'
        when page in ('education-journal','foundation-data') then account.permissions->'documents'->>'read'='true'
        when account.kind='instructor' then false
        when page='education-students' then account.permissions->'learners'->>'read'='true'
        when page='people-instructors' then account.permissions->'instructors'->>'read'='true'
        when page='operations-inventory' then account.permissions->'inventory'->>'read'='true'
        when p_role<>'volunteer' and page=any(portal_private.role_page_new_common_v2()) then account.permissions->'documents'->>'read'='true'
        else false end
    order by page
  ) into result;
  return result;
end;
$$;

-- Use the original grant timestamp plus both row versions as a concurrency
-- token. Removing/recreating an appointment invalidates an open editor.
create function portal_private.role_page_operator_version_v2(p_project uuid,p_user uuid)
returns text language sql stable security invoker set search_path='' set row_security=on as $$
  select f.xmin::text||':'||m.xmin::text||':'||extract(epoch from f.created_at)::text from public.portal_foundation_operators f
    join public.portal_memberships m using(project_id,user_id) where f.project_id=p_project and f.user_id=p_user
      and m.role in ('coordinator','developer','reviewer');
$$;

-- Convert previously held, unrestricted operator routes to personal choices.
-- The three dashboard surfaces and admin recovery are controlled separately.
insert into public.portal_role_page_operator_extras(project_id,user_id,pages,source)
select f.project_id,f.user_id,to_jsonb(array(select page from unnest(portal_private.role_page_catalog()) page
  where not(page=any(portal_private.role_page_defaults_v2('operator'))) and page not in ('account','profile','help','dashboard-instructor')
    and (f.manager or page not like 'settings-%') order by page)), 'legacy_v1'
from pg_temp.role_page_existing_operators f where portal_private.access_verified(f.user_id);

create function portal_private.role_page_operator_label_v2(p_project uuid,p_user uuid) returns text
language plpgsql stable security invoker set search_path='' set row_security=on as $$
declare label text;begin
  if to_regclass('public.portal_operator_records') is not null then
    select nullif(trim(r.name),'') into label from public.portal_operator_records r
    where r.project_id=p_project and r.user_id=p_user and r.status='active';
  end if;
  if label is null then
    select portal_private.access_signup_profile(s.metadata)->>'name' into label
    from portal_private.access_signup_auth_profiles(p_user) s where s.verified;
  end if;
  return label;
end;
$$;

create function portal_private.role_page_read_v2(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  settings public.portal_role_page_settings;
  actor_role text;
  manage boolean;
  permitted text[];
  base text[];
  extra text[];
  recovery text[] := array['home','account','profile','help'];
  collaboration_only boolean;
  result jsonb;
begin
  perform portal_private.role_page_lock(p_project,p_actor,false);
  actor_role:=portal_private.role_page_role(p_project,p_actor);
  manage:=portal_private.access_admin(p_project);
  if manage then recovery:=array_append(recovery,'settings-access'); end if;
  select * into settings from public.portal_role_page_settings where project_id=p_project;
  permitted:=portal_private.role_page_eligible_v2(p_project,p_actor,actor_role);
  collaboration_only:=actor_role='staff' and not exists(select 1 from public.portal_access_accounts where project_id=p_project and user_id=p_actor);
  base:=portal_private.role_page_base_v2(settings.policies,actor_role,settings.v2_policies,collaboration_only);
  extra:=array(
    select jsonb_array_elements_text(e.pages) from public.portal_role_page_extras e
    join public.portal_access_accounts a on a.project_id=e.project_id and a.user_id=e.user_id and e.identity_kind=case when actor_role='volunteer' then 'volunteer' else a.kind end
    where e.project_id=p_project and e.user_id=p_actor and a.status='active'
  );
  if portal_private.role_page_is_operator(p_project,p_actor) then
    extra:=array(select jsonb_array_elements_text(e.pages) from public.portal_role_page_operator_extras e where e.project_id=p_project and e.user_id=p_actor);
  end if;
  result:=jsonb_build_object(
    'contractVersion','role-page-2','projectId',p_project,'actorId',p_actor,'role',actor_role,'canManage',manage,
    'revision',coalesce(settings.revision,0),'mandatoryPages',recovery,
    'legacyWorkspace',not coalesce(settings.policies ? actor_role,false)
      and not exists(select 1 from public.portal_access_accounts where project_id=p_project and user_id=p_actor)
      and exists(select 1 from public.portal_memberships m where m.project_id=p_project and m.user_id=p_actor and m.role in ('coordinator','developer','reviewer')),
    'allowedPages',array(select page from unnest(permitted) page where page=any(base||extra) order by page)
  );
  if manage then
    result:=result||jsonb_build_object(
      'roles',(select jsonb_agg(jsonb_build_object('role',role,'defaultPages',portal_private.role_page_defaults_v2(role),
        'allowedPages',portal_private.role_page_saved_v2(settings.policies,role,settings.v2_policies)) order by ordinal) from unnest(portal_private.role_page_roles_v2()) with ordinality r(role,ordinal)),
      'assignments',coalesce((
        with roster as materialized (
          select u.user_id, coalesce(nullif(trim(account.name),''),
            case when account.user_id is null and portal_private.role_page_is_operator(p_project,u.user_id) then portal_private.role_page_operator_label_v2(p_project,u.user_id) end,
            u.user_id::text) display_name,
            portal_private.role_page_role(p_project,u.user_id) effective_role, account.kind,
            coalesce(account.revision,0) revision, assigned.role assigned_role,
            coalesce(op_extra.pages,extra.pages) pages, extra.identity_kind, op_extra.source extras_source,
            portal_private.role_page_operator_version_v2(p_project,u.user_id) op_version
          from (select user_id from public.portal_access_accounts where project_id=p_project union
            select user_id from public.portal_memberships where project_id=p_project and role in ('coordinator','developer','reviewer')) u
          left join public.portal_access_accounts account on account.project_id=p_project and account.user_id=u.user_id and account.status='active'
          left join public.portal_role_page_assignments assigned on assigned.project_id=p_project and assigned.user_id=u.user_id
          left join public.portal_role_page_extras extra on extra.project_id=p_project and extra.user_id=u.user_id
          left join public.portal_role_page_operator_extras op_extra on op_extra.project_id=p_project and op_extra.user_id=u.user_id
        ), classified as materialized (
          select r.*, portal_private.role_page_eligible_v2(p_project,user_id,effective_role) eligible,
            portal_private.role_page_base_v2(settings.policies,effective_role,settings.v2_policies,kind is null and effective_role='staff') base_pages,
            (kind='staff' and effective_role not in ('volunteer','instructor')) is true can_assign
          from roster r where effective_role is not null
        )
        select jsonb_agg(jsonb_build_object(
          'userId',user_id,'displayName',display_name,'role',effective_role,'source',case when can_assign and assigned_role is not null then 'assigned' else 'default' end,
          'canAssign',can_assign,'canCustomize',kind is not null or op_version is not null,'accountRevision',revision,'eligiblePages',eligible,
          'extraPages',array(select p from jsonb_array_elements_text(pages) p where p=any(eligible) and not(p=any(base_pages))
                             and p not in ('account','profile','help') and (op_version is not null or identity_kind=case when effective_role='volunteer' then 'volunteer' else kind end)
                             and (p<>'settings-access' or op_version is null) order by p)
        ) || case when op_version is not null then jsonb_build_object('operatorVersion',op_version) else '{}'::jsonb end
          || case when extras_source='legacy_v1' then jsonb_build_object('extrasSource','legacy_v1') else '{}'::jsonb end order by display_name,user_id) from classified
      ),'[]'::jsonb)
    );
  end if;
  return result;
end;
$$;

create function portal_private.role_page_apply_v2(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb,p_legacy boolean) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  settings public.portal_role_page_settings;
  prior public.portal_role_page_requests;
  account public.portal_access_accounts;
  operation text;
  target uuid;
  page_role text;
  assigned text;
  current_revision integer;
  policies jsonb;
  before_value jsonb;
  after_value jsonb;
  receipt jsonb;
  new_pages jsonb;
  operator_version text;
  versioned_roles text[];
  base text[];
  eligible text[];
begin
  perform portal_private.role_page_lock(p_project,p_actor,true);
  if p_request is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>32768 then
    raise exception using errcode='22023',message='invalid role page command';
  end if;
  select * into prior from public.portal_role_page_requests where id=p_request;
  if found then
    if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then
      raise exception using errcode='40001',message='role page request identity reused';
    end if;
    return prior.receipt||jsonb_build_object('contractVersion','role-page-2');
  end if;
  if not coalesce(portal_private.ops_integer(p_command->'expectedRevision',0,2147483647),false) then
    raise exception using errcode='22023',message='role page revision required';
  end if;
  select * into settings from public.portal_role_page_settings where project_id=p_project for update;
  current_revision:=coalesce(settings.revision,0);
  if current_revision<>(p_command->>'expectedRevision')::integer then raise exception using errcode='40001',message='role page policy changed'; end if;
  if current_revision=2147483647 then raise exception using errcode='54000',message='role page revision limit'; end if;
  policies:=coalesce(settings.policies,'{}'::jsonb);
  versioned_roles:=coalesce(settings.v2_policies,'{}'::text[]);
  operation:=p_command->>'type';
  if operation='saveRolePages' then
    page_role:=p_command->>'role';
    if not portal_private.ops_keys(p_command,array['type','role','expectedRevision','allowedPages'])
       or (page_role=any(portal_private.role_page_roles_v2())) is not true
       or not portal_private.role_page_valid_pages(p_command->'allowedPages') then
      raise exception using errcode='22023',message='invalid role page selection';
    end if;
    before_value:=jsonb_build_object('role',page_role,'allowedPages',portal_private.role_page_saved_v2(policies,page_role,versioned_roles));
    if not (page_role=any(versioned_roles)) then versioned_roles:=array_append(versioned_roles,page_role); end if;
    if p_command->'allowedPages'='null'::jsonb then policies:=policies-page_role;
    elsif p_legacy and page_role<>'operator' then
      -- A cached v1 editor never displayed these routes as selectable. Keep
      -- individually selected v2 common pages and ignore implicit v1 checks.
      new_pages:=to_jsonb(array(
        select p from jsonb_array_elements_text(p_command->'allowedPages') p where not(p=any(portal_private.role_page_new_common_v2()))
        union select p from jsonb_array_elements_text(nullif(before_value->'allowedPages','null'::jsonb)) p where p=any(portal_private.role_page_new_common_v2())
        order by 1
      ));
      policies:=jsonb_set(policies,array[page_role],new_pages);
    else policies:=jsonb_set(policies,array[page_role],p_command->'allowedPages'); end if;
    after_value:=jsonb_build_object('role',page_role,'allowedPages',policies->page_role);
  elsif operation in ('assignPageRole','savePersonPages') then
    if not portal_private.ops_keys(p_command,array['type','userId','expectedRevision','expectedAccountRevision',
         case operation when 'assignPageRole' then 'role' else 'extraPages' end]
         ||case when operation='savePersonPages' and p_command ? 'expectedOperatorVersion' then array['expectedOperatorVersion'] else '{}'::text[] end)
       or not coalesce(portal_private.ops_uuid(p_command->'userId') and portal_private.ops_integer(p_command->'expectedAccountRevision',0,1000000),false) then
      raise exception using errcode='22023',message='invalid page assignment';
    end if;
    target:=(p_command->>'userId')::uuid;
    select * into account from public.portal_access_accounts where project_id=p_project and user_id=target for update;
    page_role:=portal_private.role_page_role(p_project,target);
    if account.user_id is null and operation='savePersonPages' then
      operator_version:=portal_private.role_page_operator_version_v2(p_project,target);
      if page_role is distinct from 'operator' or operator_version is null or (p_command->>'expectedAccountRevision')::integer<>0
         or operator_version is distinct from p_command->>'expectedOperatorVersion' then
        raise exception using errcode='40001',message='operator appointment changed';
      end if;
    elsif account.user_id is null or account.revision<>(p_command->>'expectedAccountRevision')::integer or p_command ? 'expectedOperatorVersion' then
      raise exception using errcode='40001',message='page assignment target changed';
    end if;
    if (account.user_id is not null and account.status<>'active') or page_role is null then raise exception using errcode='23514',message='inactive page assignment target'; end if;
    if operation='assignPageRole' then
      if p_command->'role'<>'null'::jsonb and (p_command->>'role' in ('operator','deputy','education-lead','education','admin','staff')) is not true then
        raise exception using errcode='22023',message='invalid staff page role';
      end if;
      if account.kind<>'staff' or page_role in ('instructor','volunteer') then
        raise exception using errcode='23514',message='fixed identity cannot receive a staff page role';
      end if;
      select role into assigned from public.portal_role_page_assignments where project_id=p_project and user_id=target;
      before_value:=jsonb_build_object('userId',target,'assignedRole',assigned,'effectiveRole',page_role);
      if p_command->'role'='null'::jsonb then
        delete from public.portal_role_page_assignments where project_id=p_project and user_id=target;
      else
        insert into public.portal_role_page_assignments(project_id,user_id,role,updated_by)
          values(p_project,target,p_command->>'role',p_actor)
          on conflict(project_id,user_id) do update set role=excluded.role,updated_by=p_actor,updated_at=statement_timestamp();
      end if;
      page_role:=portal_private.role_page_role(p_project,target);
      after_value:=jsonb_build_object('userId',target,'assignedRole',p_command->'role','effectiveRole',page_role);
    else
      new_pages:=p_command->'extraPages';
      if jsonb_typeof(new_pages) is distinct from 'array' or not portal_private.role_page_valid_pages(new_pages) then
        raise exception using errcode='22023',message='invalid personal page selection';
      end if;
      eligible:=portal_private.role_page_eligible_v2(p_project,target,page_role);
      base:=portal_private.role_page_base_v2(policies,page_role,versioned_roles,false);
      if exists(select 1 from jsonb_array_elements_text(new_pages) p
                where not(p=any(eligible)) or p=any(base) or p in ('account','profile','help') or (operator_version is not null and p='settings-access')) then
        raise exception using errcode='23514',message='personal pages must be available additions to this account';
      end if;
      if operator_version is not null then
        select jsonb_build_object('userId',target,'extraPages',pages,'source',source) into before_value
          from public.portal_role_page_operator_extras where project_id=p_project and user_id=target;
        if jsonb_array_length(new_pages)=0 then
          delete from public.portal_role_page_operator_extras where project_id=p_project and user_id=target;
        else
          insert into public.portal_role_page_operator_extras(project_id,user_id,pages,source,updated_by) values(p_project,target,new_pages,'individual',p_actor)
            on conflict(project_id,user_id) do update set pages=excluded.pages,source='individual',updated_by=p_actor,updated_at=statement_timestamp();
        end if;
      else
        select jsonb_build_object('userId',target,'extraPages',pages) into before_value
          from public.portal_role_page_extras where project_id=p_project and user_id=target;
        if jsonb_array_length(new_pages)=0 then
          delete from public.portal_role_page_extras where project_id=p_project and user_id=target;
        else
          insert into public.portal_role_page_extras(project_id,user_id,identity_kind,pages,updated_by)
            values(p_project,target,case when page_role='volunteer' then 'volunteer' else account.kind end,new_pages,p_actor)
            on conflict(project_id,user_id) do update set identity_kind=excluded.identity_kind,pages=excluded.pages,updated_by=p_actor,updated_at=statement_timestamp();
        end if;
      end if;
      before_value:=coalesce(before_value,jsonb_build_object('userId',target,'extraPages','[]'::jsonb));
      after_value:=jsonb_build_object('userId',target,'extraPages',new_pages);
    end if;
  else raise exception using errcode='22023',message='unknown role page command'; end if;
  current_revision:=current_revision+1;
  insert into public.portal_role_page_settings(project_id,policies,v2_policies,revision,updated_by) values(p_project,policies,versioned_roles,current_revision,p_actor)
    on conflict(project_id) do update set policies=excluded.policies,v2_policies=excluded.v2_policies,revision=excluded.revision,updated_by=p_actor,updated_at=statement_timestamp();
  receipt:=jsonb_build_object('contractVersion','role-page-2','projectId',p_project,'actorId',p_actor,'requestId',p_request,'type',operation,'role',page_role,'revision',current_revision);
  if target is not null then receipt:=receipt||jsonb_build_object('userId',target); end if;
  insert into public.portal_role_page_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,receipt);
  insert into public.portal_role_page_audit(project_id,request_id,revision,action,before_data,after_data,actor_id)
    values(p_project,p_request,current_revision,operation,before_value,after_value,p_actor);
  return receipt;
exception when unique_violation then raise exception using errcode='40001',message='role page identity conflict';
end;
$$;

create function portal_private.role_page_command_v2(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language sql volatile security definer set search_path='' set row_security=on as $$
  select portal_private.role_page_apply_v2(p_project,p_actor,p_request,p_command,false);
$$;

-- An already-open v1 client understands only six role names. It receives the
-- same effective route ceiling and a minimum selection in its older editor.
create function portal_private.role_page_legacy_role(p_role text,p_managed boolean) returns text
language sql immutable security invoker set search_path='' as $$
  select case when p_role='deputy' or (p_role='operator' and p_managed) then 'staff'
              when p_role='education-lead' then 'education' else p_role end;
$$;
create or replace function portal_private.role_page_read(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare snap jsonb; result jsonb;begin
  snap:=portal_private.role_page_read_v2(p_project,p_actor);
  result:=(snap-'roles'-'assignments'-'legacyWorkspace')||jsonb_build_object('contractVersion','role-page-1',
    'role',portal_private.role_page_legacy_role(snap->>'role',not portal_private.role_page_is_operator(p_project,p_actor)));
  if snap->'canManage'='true'::jsonb then
    result:=result||jsonb_build_object(
      'roles',(select jsonb_agg(jsonb_build_object('role',r->'role','allowedPages',coalesce(nullif(r->'allowedPages','null'::jsonb),r->'defaultPages')) order by n)
               from jsonb_array_elements(snap->'roles') with ordinality rows(r,n) where r->>'role'=any(portal_private.role_page_roles())),
      'assignments',coalesce((select jsonb_agg((r-'displayName'-'canCustomize'-'eligiblePages'-'extraPages'-'operatorVersion'-'extrasSource')
                            ||jsonb_build_object('role',portal_private.role_page_legacy_role(r->>'role',(r->>'canAssign')::boolean)) order by n)
                  from jsonb_array_elements(snap->'assignments') with ordinality rows(r,n)),'[]'::jsonb)
    );
  end if;
  return result;
end;
$$;
create or replace function portal_private.role_page_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare receipt jsonb;begin
  perform portal_private.role_page_lock(p_project,p_actor,true);
  if (p_command->>'type'='saveRolePages' and p_command->>'role'=any(portal_private.role_page_roles())
    or p_command->>'type'='assignPageRole' and (p_command->'role'='null'::jsonb or p_command->>'role' in ('education','admin','staff'))) is not true then
    raise exception using errcode='22023',message='invalid legacy role page command';
  end if;
  receipt:=portal_private.role_page_apply_v2(p_project,p_actor,p_request,p_command,true);
  return receipt||jsonb_build_object('contractVersion','role-page-1');
end;
$$;

create function public.portal_role_page_read_v2(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_read_v2(p_project_id,p_expected_actor_id);$$;
create function public.portal_role_page_command_v2(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_command_v2(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;

do $grants$
declare f record; entry boolean;begin
  for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='portal_private' and p.proname in ('role_page_roles_v2','role_page_defaults_v2','role_page_base_v2','role_page_eligible_v2',
                 'role_page_read_v2','role_page_command_v2','role_page_apply_v2','role_page_legacy_role','role_page_new_common_v2','role_page_saved_v2','role_page_operator_version_v2','role_page_operator_label_v2')
              or n.nspname='public' and p.proname in ('portal_role_page_read_v2','portal_role_page_command_v2') loop
    execute format('revoke all privileges on function %s from public, anon, authenticated, service_role',f.signature);
    entry:=f.proname in ('role_page_read_v2','role_page_command_v2','portal_role_page_read_v2','portal_role_page_command_v2');
    if entry then execute format('grant execute on function %s to authenticated',f.signature); end if;
    if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute')
       or has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then
      raise exception 'role page v2 ACL postcondition failed';
    end if;
  end loop;
  execute format('set local role %I',current_setting('hwasun.migration_caller'));
end;
$grants$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

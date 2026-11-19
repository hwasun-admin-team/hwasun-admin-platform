-- Institution-scoped menu policy. This never creates a membership, changes an
-- account permission, or replaces an existing data/action RPC authorization.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create function portal_private.role_page_roles() returns text[] language sql immutable security invoker set search_path='' as $$
 select array['operator','education','admin','staff','volunteer','instructor']::text[];
$$;
create function portal_private.role_page_catalog() returns text[] language sql immutable security invoker set search_path='' as $$
 select array['education-meals','education-recognition','account','dashboard-director','dashboard-staff','dashboard-instructor','approvals-compose','approvals-inbox','approvals-tracking','approvals-returned','approvals-archive','academic-schedule','monthly-planner','education-calendar','education-students','education-programs','education-enrollments','education-attendance','education-journal','education-support','finance-overview','finance-budgets','finance-expenditure','finance-ledger','finance-instructor-pay','finance-settlement','people-staff','people-instructors','people-teaching','people-leave','travel','operations-plans','operations-meals','operations-inventory','operations-safety','operations-volunteers','foundation-data','documents-templates','documents-correspondence','documents-library','documents-records','evaluation-performance','evaluation-feedback','evaluation-evidence','evaluation-reports','roadmap','tasks','feedback','handoff','settings-basics','settings-access','settings-policies','settings-audit','profile','notifications','help','operations-meetings']::text[];
$$;
create function portal_private.role_page_valid_pages(p_pages jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
begin
 if p_pages='null'::jsonb then return true;end if;
 if jsonb_typeof(p_pages) is distinct from 'array' then return false;end if;
 if jsonb_array_length(p_pages)>cardinality(portal_private.role_page_catalog()) then return false;end if;
 if exists(select 1 from jsonb_array_elements(p_pages) p where jsonb_typeof(p)<>'string' or not ((p#>>'{}')=any(portal_private.role_page_catalog())))
  or (select count(*) from jsonb_array_elements(p_pages))<>(select count(distinct p) from jsonb_array_elements(p_pages) p) then return false;end if;
 return true;
end;$$;
create function portal_private.role_page_valid_policies(p_policies jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare entry record;begin
 if jsonb_typeof(p_policies) is distinct from 'object' then return false;end if;
 for entry in select key,value from jsonb_each(p_policies) loop
  if not (entry.key=any(portal_private.role_page_roles())) or not portal_private.role_page_valid_pages(entry.value) then return false;end if;
 end loop;
 return true;
end;$$;
create table public.portal_role_page_settings (
 project_id uuid primary key references public.portal_projects(id),
 policies jsonb not null check(portal_private.role_page_valid_policies(policies)),
 revision integer not null check(revision between 1 and 2147483647),
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default statement_timestamp()
);
create index role_page_settings_updater on public.portal_role_page_settings(updated_by);
create table public.portal_role_page_assignments (
 project_id uuid not null,user_id uuid not null,
 role text not null check(role in ('education','admin','staff')),
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default statement_timestamp(),
 primary key(project_id,user_id),
 foreign key(project_id,user_id) references public.portal_access_accounts(project_id,user_id) on delete cascade
);
create index role_page_assignments_updater on public.portal_role_page_assignments(updated_by);
create table public.portal_role_page_requests (
 id uuid primary key,project_id uuid not null references public.portal_projects(id),actor_id uuid not null references auth.users(id),
 command jsonb not null,receipt jsonb not null,created_at timestamptz not null default statement_timestamp()
);
create index role_page_requests_project on public.portal_role_page_requests(project_id,created_at);
create index role_page_requests_actor on public.portal_role_page_requests(actor_id);
create table public.portal_role_page_audit (
 project_id uuid not null references public.portal_projects(id),
 request_id uuid not null unique references public.portal_role_page_requests(id),
 revision integer not null,action text not null,before_data jsonb not null,after_data jsonb not null,
 actor_id uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,revision)
);
create index role_page_audit_actor on public.portal_role_page_audit(actor_id);
do $$declare table_name text;begin foreach table_name in array array['settings','assignments','requests','audit'] loop
 execute format('alter table public.portal_role_page_%I enable row level security',table_name);
 execute format('revoke all on public.portal_role_page_%I from public,anon,authenticated,service_role',table_name);
 execute format('grant select,insert on public.portal_role_page_%I to portal_foundation_executor',table_name);
 execute format('create policy role_page_executor on public.portal_role_page_%I to portal_foundation_executor using(true) with check(true)',table_name);
end loop;end $$;
grant update(policies,revision,updated_by,updated_at) on public.portal_role_page_settings to portal_foundation_executor;
grant update(role,updated_by,updated_at),delete on public.portal_role_page_assignments to portal_foundation_executor;

create function portal_private.role_page_is_operator(p_project uuid,p_user uuid) returns boolean
language sql stable security invoker set search_path='' set row_security=on as $$
 select exists(select 1 from public.portal_memberships m join public.portal_foundation_operators f using(project_id,user_id)
  where m.project_id=p_project and m.user_id=p_user and m.role in ('coordinator','developer','reviewer'));
$$;
create function portal_private.role_page_role(p_project uuid,p_user uuid) returns text
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare account public.portal_access_accounts;assigned text;preset text;begin
 if not portal_private.access_verified(p_user) then return null;end if;
 if portal_private.role_page_is_operator(p_project,p_user) then return 'operator';end if;
 select * into account from public.portal_access_accounts where project_id=p_project and user_id=p_user;
 if account.user_id is not null then
  if account.status<>'active' then return null;end if;
  if account.kind='instructor' then
   if exists(select 1 from public.portal_people_records p where p.project_id=p_project and p.id=account.instructor_id and p.kind='instructor' and p.data->>'status'='active' and not portal_private.access_person_deleted(p.project_id,p.id)) then return 'instructor';end if;
   return null;
  end if;
  -- A program-read-only employee is not thereby a volunteer. Only an actual
  -- approved volunteer application establishes that fixed page identity.
  if exists(select 1 from public.portal_access_link_requests where project_id=p_project and user_id=p_user and status='approved' and signup_kind='volunteer') then return 'volunteer';end if;
  select role into assigned from public.portal_role_page_assignments where project_id=p_project and user_id=p_user;
  if assigned is not null then return assigned;end if;
  -- Exact current presets take precedence over an initial approval, so changing
  -- from education to administration does not retain the first page group.
  if account.permissions=portal_private.access_signup_permissions('education') then return 'education';end if;
  if account.permissions=portal_private.access_signup_permissions('admin') then return 'admin';end if;
  select a.data->>'preset' into preset from public.portal_access_audit a
   where a.project_id=p_project and a.entity='signupApproval' and a.data->>'applicantId'=p_user::text and a.data->>'signupKind'='staff' and a.data->>'preset' in ('education','admin')
   order by a.created_at desc,a.id,a.revision desc limit 1;
  return coalesce(preset,'staff');
 end if;
 -- Existing collaboration-only memberships retain their baseline. They are
 -- not promoted to a business operator or granted any data category here.
 if exists(select 1 from public.portal_memberships where project_id=p_project and user_id=p_user and role in ('coordinator','developer','reviewer')) then return 'staff';end if;
 return null;
end;$$;
create function portal_private.role_page_can_assign(p_project uuid,p_user uuid) returns boolean
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
begin
 return exists(select 1 from public.portal_access_accounts where project_id=p_project and user_id=p_user and kind='staff' and status='active')
  and coalesce(portal_private.role_page_role(p_project,p_user) in ('education','admin','staff'),false);
end;$$;
create function portal_private.role_page_lock(p_project uuid,p_actor uuid,p_write boolean) returns void
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare member_role text;begin
 if p_actor is null or p_actor is distinct from portal_private.foundation_actor() or not portal_private.access_verified(p_actor) then raise exception using errcode='42501',message='verified page policy actor required';end if;
 if portal_private.access_operator(p_project) or portal_private.access_managed_active(p_project) then
  perform portal_private.access_lock(p_project,p_write);
 else
  if p_project is null then raise exception using errcode='42501',message='page policy project required';end if;
  if p_write then perform pg_advisory_xact_lock(hashtextextended(p_project::text,0));else perform pg_advisory_xact_lock_shared(hashtextextended(p_project::text,0));end if;
  select role into member_role from public.portal_memberships where project_id=p_project and user_id=p_actor for share;
  if member_role is null or member_role not in ('coordinator','developer','reviewer') then raise exception using errcode='42501',message='active page policy membership required';end if;
 end if;
 if portal_private.role_page_role(p_project,p_actor) is null then raise exception using errcode='42501',message='active page policy account required';end if;
 if p_write and not portal_private.access_admin(p_project) then raise exception using errcode='42501',message='page policy administrator required';end if;
end;$$;
create function portal_private.role_page_cap(p_project uuid,p_user uuid,p_page text) returns boolean
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare account public.portal_access_accounts;category text;begin
 if p_page in ('home','account','profile','help') then return true;end if;
 if p_page like 'settings-%' then
  return exists(select 1 from public.portal_memberships m join public.portal_foundation_operators f using(project_id,user_id) where m.project_id=p_project and m.user_id=p_user and m.role='coordinator' and f.can_approve);
 end if;
 if portal_private.role_page_is_operator(p_project,p_user) then return true;end if;
 select * into account from public.portal_access_accounts where project_id=p_project and user_id=p_user and status='active';
 if account.user_id is null then return p_page in ('roadmap','tasks','feedback','handoff');end if;
 if p_page=(case account.kind when 'instructor' then 'dashboard-instructor' else 'dashboard-staff' end) then return true;end if;
 -- This is the current account-routing ceiling, not a new permission map.
 -- More specific data/assignment/document/HR RPCs keep their existing checks.
 category:=case p_page when 'education-calendar' then 'programs' when 'education-programs' then 'programs'
  when 'education-students' then 'learners' when 'education-enrollments' then 'enrollments'
  when 'people-instructors' then 'instructors' when 'operations-inventory' then 'inventory'
  when 'education-journal' then 'documents' when 'foundation-data' then 'documents' else null end;
 return category is not null and coalesce(account.permissions->category->>'read'='true',false)
  and (account.kind<>'instructor' or category in ('programs','enrollments','documents'));
end;$$;
create function portal_private.role_page_read(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare settings public.portal_role_page_settings;actor_role text;can_manage boolean;pages jsonb;result jsonb;mandatory jsonb;begin
 perform portal_private.role_page_lock(p_project,p_actor,false);
 actor_role:=portal_private.role_page_role(p_project,p_actor);can_manage:=portal_private.access_admin(p_project);
 select * into settings from public.portal_role_page_settings where project_id=p_project;
 mandatory:=jsonb_build_array('home','account','profile','help');
 if can_manage then mandatory:=mandatory||jsonb_build_array('settings-access');end if;
 pages:=coalesce(settings.policies->actor_role,'null'::jsonb);
 if pages<>'null'::jsonb then
  pages:=coalesce((select jsonb_agg(p.value order by p.n) from jsonb_array_elements(pages) with ordinality p(value,n) where portal_private.role_page_cap(p_project,p_actor,p.value#>>'{}')),'[]'::jsonb);
 end if;
 result:=jsonb_build_object('contractVersion','role-page-1','projectId',p_project,'actorId',p_actor,'role',actor_role,'canManage',can_manage,'revision',coalesce(settings.revision,0),'allowedPages',pages,'mandatoryPages',mandatory);
 if can_manage then
  result:=result||jsonb_build_object('roles',(select jsonb_agg(jsonb_build_object('role',role,'allowedPages',coalesce(settings.policies->role,'null'::jsonb)) order by n) from unnest(portal_private.role_page_roles()) with ordinality roles(role,n)),
   'assignments',coalesce((select jsonb_agg(jsonb_build_object('userId',u.user_id,'role',u.effective_role,'source',case when u.can_assign and a.user_id is not null then 'assigned' else 'default' end,'canAssign',u.can_assign,'accountRevision',u.account_revision) order by u.user_id) from (
    select targets.user_id,portal_private.role_page_role(p_project,targets.user_id) effective_role,portal_private.role_page_can_assign(p_project,targets.user_id) can_assign,coalesce(account.revision,0) account_revision
    from (select user_id from public.portal_access_accounts where project_id=p_project union select user_id from public.portal_memberships where project_id=p_project and role in ('coordinator','developer','reviewer')) targets
    left join public.portal_access_accounts account on account.project_id=p_project and account.user_id=targets.user_id
   ) u left join public.portal_role_page_assignments a on a.project_id=p_project and a.user_id=u.user_id where u.effective_role is not null),'[]'::jsonb));
 end if;
 return result;
end;$$;
create function portal_private.role_page_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare settings public.portal_role_page_settings;prior public.portal_role_page_requests;account public.portal_access_accounts;assignment public.portal_role_page_assignments;
 operation text;policy_role text;target uuid;revision integer;policies jsonb;before_value jsonb;after_value jsonb;receipt jsonb;
begin
 perform portal_private.role_page_lock(p_project,p_actor,true);
 if p_request is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>32768 then raise exception using errcode='22023',message='invalid role page command';end if;
 select * into prior from public.portal_role_page_requests where id=p_request;
 if found then
  if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then raise exception using errcode='40001',message='role page request identity reused';end if;
  return prior.receipt;
 end if;
 operation:=p_command->>'type';
 if not coalesce(portal_private.ops_integer(p_command->'expectedRevision',0,2147483647),false) then raise exception using errcode='22023',message='role page revision required';end if;
 select * into settings from public.portal_role_page_settings where project_id=p_project for update;
 revision:=coalesce(settings.revision,0);policies:=coalesce(settings.policies,'{}'::jsonb);
 if revision<>(p_command->>'expectedRevision')::integer then raise exception using errcode='40001',message='role page policy changed';end if;
 if revision=2147483647 then raise exception using errcode='54000',message='role page revision limit';end if;
 if operation='saveRolePages' then
  policy_role:=p_command->>'role';
  if not portal_private.ops_keys(p_command,array['type','role','expectedRevision','allowedPages']) or coalesce(not(policy_role=any(portal_private.role_page_roles())),true) or not portal_private.role_page_valid_pages(p_command->'allowedPages') then raise exception using errcode='22023',message='invalid role page selection';end if;
  before_value:=jsonb_build_object('role',policy_role,'allowedPages',coalesce(policies->policy_role,'null'::jsonb));
  if p_command->'allowedPages'='null'::jsonb then policies:=policies-policy_role;else policies:=jsonb_set(policies,array[policy_role],p_command->'allowedPages');end if;
  after_value:=jsonb_build_object('role',policy_role,'allowedPages',coalesce(policies->policy_role,'null'::jsonb));
 elsif operation='assignPageRole' then
  if not portal_private.ops_keys(p_command,array['type','userId','role','expectedRevision','expectedAccountRevision']) or not coalesce(portal_private.ops_uuid(p_command->'userId') and portal_private.ops_integer(p_command->'expectedAccountRevision',1,1000000),false)
   or not (p_command->'role'='null'::jsonb or coalesce(p_command->>'role' in ('education','admin','staff'),false)) then raise exception using errcode='22023',message='invalid staff page role assignment';end if;
  target:=(p_command->>'userId')::uuid;
  select * into account from public.portal_access_accounts where project_id=p_project and user_id=target for update;
  if account.user_id is null or account.revision<>(p_command->>'expectedAccountRevision')::integer then raise exception using errcode='40001',message='page role target account changed';end if;
  if not portal_private.role_page_can_assign(p_project,target) then raise exception using errcode='23514',message='fixed or inactive identity cannot receive a staff page role';end if;
  select * into assignment from public.portal_role_page_assignments where project_id=p_project and user_id=target;
  before_value:=jsonb_build_object('userId',target,'assignedRole',assignment.role,'effectiveRole',portal_private.role_page_role(p_project,target));
  if p_command->'role'='null'::jsonb then delete from public.portal_role_page_assignments where project_id=p_project and user_id=target;
  else
   insert into public.portal_role_page_assignments(project_id,user_id,role,updated_by) values(p_project,target,p_command->>'role',p_actor)
    on conflict(project_id,user_id) do update set role=excluded.role,updated_by=p_actor,updated_at=statement_timestamp();
  end if;
  policy_role:=portal_private.role_page_role(p_project,target);
  after_value:=jsonb_build_object('userId',target,'assignedRole',p_command->'role','effectiveRole',policy_role);
 else raise exception using errcode='22023',message='unknown role page command';end if;
 revision:=revision+1;
 insert into public.portal_role_page_settings(project_id,policies,revision,updated_by) values(p_project,policies,revision,p_actor)
  on conflict(project_id) do update set policies=excluded.policies,revision=excluded.revision,updated_by=p_actor,updated_at=statement_timestamp();
 receipt:=jsonb_build_object('contractVersion','role-page-1','projectId',p_project,'actorId',p_actor,'requestId',p_request,'type',operation,'role',policy_role,'revision',revision);
 if operation='assignPageRole' then receipt:=receipt||jsonb_build_object('userId',target);end if;
 insert into public.portal_role_page_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,receipt);
 insert into public.portal_role_page_audit(project_id,request_id,revision,action,before_data,after_data,actor_id) values(p_project,p_request,revision,operation,before_value,after_value,p_actor);
 return receipt;
 exception when unique_violation then raise exception using errcode='40001',message='role page identity conflict';
end;$$;
create function public.portal_role_page_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_read(p_project_id,p_expected_actor_id);$$;
create function public.portal_role_page_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.role_page_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
do $$declare f record;entry boolean;original_role text:=current_user;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,10)='role_page_') or (n.nspname='public' and p.proname in ('portal_role_page_read','portal_role_page_command')) loop execute format('alter function %s owner to portal_foundation_executor',f.signature);end loop;
 set local role portal_foundation_executor;
 for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,10)='role_page_') or (n.nspname='public' and p.proname in ('portal_role_page_read','portal_role_page_command')) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  entry:=f.proname in ('role_page_read','role_page_command','portal_role_page_read','portal_role_page_command');
  if entry then execute format('grant execute on function %s to authenticated',f.signature);end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'role page ACL postcondition failed';end if;
 end loop;
 execute format('set local role %I',original_role);
end $$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

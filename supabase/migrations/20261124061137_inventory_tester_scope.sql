begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema portal_private to portal_foundation_executor;

-- A tester scope is provisioned by the DB administrator, independently of HR
-- accounts and collaboration memberships. One login has one testing project.
create table portal_private.inventory_tester_projects (
  project_id uuid primary key references public.portal_projects(id) on delete cascade,
  label text not null check (length(btrim(label)) between 1 and 100)
);
create table portal_private.inventory_tester_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  project_id uuid not null references portal_private.inventory_tester_projects(project_id) on delete cascade,
  assigned_by name not null default session_user,
  assigned_at timestamptz not null default statement_timestamp()
);
create index inventory_tester_accounts_project on portal_private.inventory_tester_accounts(project_id);
alter table portal_private.inventory_tester_projects enable row level security;
alter table portal_private.inventory_tester_accounts enable row level security;
revoke all on portal_private.inventory_tester_projects, portal_private.inventory_tester_accounts
  from public, anon, authenticated, service_role, portal_foundation_executor;
grant select on portal_private.inventory_tester_projects, portal_private.inventory_tester_accounts to portal_foundation_executor;
create policy tester_scope_read on portal_private.inventory_tester_projects for select to portal_foundation_executor using (true);
create policy tester_scope_read on portal_private.inventory_tester_accounts for select to portal_foundation_executor using (true);

set local role portal_foundation_executor;

create function portal_private.inventory_tester(p_project uuid) returns boolean
language sql stable security invoker set search_path='' set row_security=on as $$
  select exists(select 1 from portal_private.inventory_tester_accounts t
     where t.user_id = portal_private.foundation_actor() and t.project_id = p_project)
     and portal_private.access_verified(portal_private.foundation_actor())
$$;

create function portal_private.inventory_actor_lock(p_project uuid,p_write boolean) returns void
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
begin
  if not exists(select 1 from portal_private.inventory_tester_accounts where user_id = portal_private.foundation_actor()) then
    perform portal_private.access_lock(p_project,p_write);
    return;
  end if;
  if not portal_private.inventory_tester(p_project) then
    raise exception using errcode='42501',message='inventory test project required';
  end if;
  if p_write then perform pg_advisory_xact_lock(hashtextextended(p_project::text,0));
  else perform pg_advisory_xact_lock_shared(hashtextextended(p_project::text,0)); end if;
  if not portal_private.inventory_tester(p_project) then
    raise exception using errcode='42501',message='inventory test access changed';
  end if;
end;
$$;

-- Install triggers as their table owner before transferring the guard functions
-- to their runtime owner. Managed migrators have no implicit EXECUTE on guards.
reset role;

-- Serialize competing grants for the same user even in different projects.
-- The project lock is also shared with in-flight inventory commands/revocation.
create function portal_private.inventory_tester_assignment_guard() returns trigger
language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  if tg_op='DELETE' then
    perform pg_advisory_xact_lock(hashtextextended(old.project_id::text,0));
    return old;
  end if;
  if tg_op='UPDATE' and (old.project_id,old.user_id) is distinct from (new.project_id,new.user_id) then
    raise exception using errcode='23514',message='revoke and reissue an inventory testing scope to change its principal';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.project_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,185512));
  if exists(select 1 from public.portal_memberships where user_id=new.user_id)
     or exists(select 1 from public.portal_access_accounts where user_id=new.user_id) then
    raise exception using errcode='23514',message='a managed account or collaborator cannot receive an inventory testing scope';
  end if;
  return new;
end;
$$;

create function portal_private.inventory_tester_membership_guard() returns trigger
language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.project_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,185512));
  if exists(select 1 from portal_private.inventory_tester_accounts where user_id=new.user_id)
     or exists(select 1 from portal_private.inventory_tester_projects where project_id=new.project_id) then
    raise exception using errcode='23514',message='inventory testers cannot receive managed or collaboration roles';
  end if;
  return new;
end;
$$;

create function portal_private.inventory_testing_project_guard() returns trigger
language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  if tg_table_name='inventory_tester_projects' and tg_op='UPDATE' and old.project_id is distinct from new.project_id then
    raise exception using errcode='23514',message='the identity of a registered project cannot change';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.project_id::text,0));
  if tg_table_name='inventory_tester_projects' then
    if exists(select 1 from public.portal_memberships where project_id=new.project_id)
       or exists(select 1 from public.portal_access_accounts where project_id=new.project_id)
       or exists(select 1 from public.portal_access_institutions where project_id=new.project_id) then
      raise exception using errcode='23514',message='an inventory testing project must be a separate project';
    end if;
  elsif exists(select 1 from portal_private.inventory_tester_projects where project_id=new.project_id) then
    raise exception using errcode='23514',message='a testing project cannot be registered as an institution';
  end if;
  return new;
end;
$$;

create trigger inventory_testing_project_guard before insert or update of project_id on portal_private.inventory_tester_projects
  for each row execute function portal_private.inventory_testing_project_guard();
create trigger inventory_testing_project_guard before insert or update of project_id on public.portal_access_institutions
  for each row execute function portal_private.inventory_testing_project_guard();
create trigger inventory_tester_assignment_guard before insert or update or delete on portal_private.inventory_tester_accounts
  for each row execute function portal_private.inventory_tester_assignment_guard();
create trigger inventory_tester_membership_guard before insert or update of project_id,user_id on public.portal_memberships
  for each row execute function portal_private.inventory_tester_membership_guard();
create trigger inventory_tester_membership_guard before insert or update of project_id,user_id on public.portal_access_accounts
  for each row execute function portal_private.inventory_tester_membership_guard();

alter function portal_private.inventory_testing_project_guard() owner to portal_foundation_executor;
alter function portal_private.inventory_tester_assignment_guard() owner to portal_foundation_executor;
alter function portal_private.inventory_tester_membership_guard() owner to portal_foundation_executor;

set local role portal_foundation_executor;

revoke all on function portal_private.inventory_tester(uuid), portal_private.inventory_actor_lock(uuid,boolean),
  portal_private.inventory_tester_assignment_guard(), portal_private.inventory_tester_membership_guard(),
  portal_private.inventory_testing_project_guard()
  from public, anon, authenticated, service_role;

-- Preserve the deployed, versioned readers and normal account behavior. Refuse
-- to install if a required authorization boundary no longer has this shape.
do $install$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('portal_private.access_can(uuid,text,text)'::regprocedure,
     'or exists(select 1 from public.portal_access_accounts',
     'or (p_category=''inventory'' and p_action in (''read'',''write'') and portal_private.inventory_tester(p_project)) or exists(select 1 from public.portal_access_accounts'),
    ('portal_private.inventory_can_read(uuid)'::regprocedure,
     'portal_private.access_operator(p_project) or portal_private.access_staff_active(p_project)',
     'portal_private.access_operator(p_project) or portal_private.access_staff_active(p_project) or portal_private.inventory_tester(p_project)'),
    ('portal_private.inventory_lock(uuid,uuid,boolean,boolean)'::regprocedure,
     'perform portal_private.access_lock(p_project,p_write);',
     'perform portal_private.inventory_actor_lock(p_project,p_write);'),
    ('portal_private.ops_read(uuid,uuid)'::regprocedure,
     'perform portal_private.access_lock(p_project_id,false);',
     'perform portal_private.inventory_actor_lock(p_project_id,false);'),
    ('portal_private.ops_read(uuid,uuid)'::regprocedure,
     'not portal_private.access_operator(p_project_id) and not portal_private.access_staff_active(p_project_id) then',
     'not portal_private.access_operator(p_project_id) and not portal_private.access_staff_active(p_project_id) and not portal_private.inventory_tester(p_project_id) then'),
    ('portal_private.ops_command(uuid,uuid,uuid,jsonb)'::regprocedure,
     'perform portal_private.access_lock(p_project_id,true);',
     'perform portal_private.inventory_actor_lock(p_project_id,true);'),
    ('portal_private.ops_apply(uuid,uuid,uuid,jsonb)'::regprocedure,
     'perform portal_private.access_lock(p_project_id,true);',
     $replacement$perform portal_private.inventory_actor_lock(p_project_id,true);
     if portal_private.inventory_tester(p_project_id) and
        (p_command->>'type' is distinct from 'save' or coalesce(p_command->>'entity','') not in ('item','purchase','movement')) then
       raise exception using errcode='42501',message='inventory test operation required';
     end if;$replacement$),
    ('portal_private.access_entry(uuid)'::regprocedure,
     ' select jsonb_build_object(''contractVersion'',''account-access-1'',''actorId'',actor,',
     $replacement$
 select jsonb_build_object('contractVersion','account-access-1','actorId',actor,
   'institutions','[]'::jsonb,'requests','[]'::jsonb,
   'projects',jsonb_build_array(jsonb_build_object('id',p.project_id,'label',p.label,'code','',
     'mode','staff','workScope','library-inventory','canManage',false,'accountRevision',1,'instructorId',null,
     'permissions',portal_private.access_none() || jsonb_build_object('inventory',jsonb_build_object('read',true,'write',true,'delete',false)))))
 into r from portal_private.inventory_tester_accounts t
 join portal_private.inventory_tester_projects p on p.project_id=t.project_id where t.user_id=actor;
 if found then return r; end if;
 select jsonb_build_object('contractVersion','account-access-1','actorId',actor,$replacement$),
    ('portal_private.role_page_read_v5(uuid,uuid,integer)'::regprocedure,
     '  case p_version',
     $replacement$
  if exists(select 1 from portal_private.inventory_tester_accounts where user_id=portal_private.foundation_actor()) then
    if p_actor is null or p_actor is distinct from portal_private.foundation_actor() or p_version is distinct from 5 then
      raise exception using errcode='42501',message='scoped inventory page policy required';
    end if;
    perform portal_private.inventory_actor_lock(p_project,false);
    return jsonb_build_object('contractVersion','role-page-5','actorId',p_actor,'projectId',p_project,
      'role','staff','workScope','library-inventory','revision',0,'legacyWorkspace',false,'canManage',false,
      'mandatoryPages',jsonb_build_array('home','account','profile','help'),'allowedPages',jsonb_build_array('operations-inventory'),
      'blockedPages','[]'::jsonb,'personalPages','[]'::jsonb,'roleExceptionPages','[]'::jsonb);
  end if;
  case p_version$replacement$),
    ('portal_private.access_signup_enqueue(uuid)'::regprocedure,
     'if p_user is null then return null;end if;',
     'if p_user is null or exists(select 1 from portal_private.inventory_tester_accounts where user_id=p_user) then return null;end if;'),
    ('portal_private.access_command(uuid,uuid,uuid,jsonb)'::regprocedure,
     ' op:=p_command->>''type'';',
     $replacement$
 if exists(select 1 from portal_private.inventory_tester_accounts where user_id=actor) then
   raise exception using errcode='42501',message='account role changes unavailable to inventory testers';
 end if;
 op:=p_command->>'type';$replacement$)
  ) as changes(target,anchor,replacement)
  loop
    definition:=pg_get_functiondef(change.target);
    if (length(definition)-length(replace(definition,change.anchor,'')))/length(change.anchor) <> 1 then
      raise exception 'inventory tester migration requires one matching authorization boundary on %', change.target;
    end if;
    execute replace(definition,change.anchor,change.replacement);
  end loop;
end;
$install$;
reset role;

create policy inventory_tester_records_read on public.portal_operations_records for select to portal_foundation_executor
  using (entity in ('item','purchase','movement') and portal_private.inventory_tester(project_id));
create policy inventory_tester_records_insert on public.portal_operations_records for insert to portal_foundation_executor
  with check (entity in ('item','purchase','movement') and updated_by=portal_private.foundation_actor()
      and portal_private.inventory_tester(project_id));
-- Some audited commands (e.g. setExpiry) update metadata without changing the
-- original ledger editor. The command records the current actor in its own audit.
create policy inventory_tester_records_update on public.portal_operations_records for update to portal_foundation_executor
  using (entity in ('item','purchase','movement') and portal_private.inventory_tester(project_id))
  with check (entity in ('item','purchase','movement') and portal_private.inventory_tester(project_id));
create policy inventory_tester_audit on public.portal_operations_audit to portal_foundation_executor
  using (entity in ('item','purchase','movement') and portal_private.inventory_tester(project_id))
  with check (entity in ('item','purchase','movement') and actor_id=portal_private.foundation_actor()
      and portal_private.inventory_tester(project_id));
create policy inventory_tester_requests on public.portal_operations_requests to portal_foundation_executor
  using (actor_id=portal_private.foundation_actor() and portal_private.inventory_tester(project_id))
  with check (actor_id=portal_private.foundation_actor() and portal_private.inventory_tester(project_id));

revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

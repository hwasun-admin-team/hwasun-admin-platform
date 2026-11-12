-- Checked account linking and scoped permissions. No accounts, grants or institutions are seeded.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
grant usage on schema auth to portal_foundation_executor;
grant select on public.portal_projects to portal_foundation_executor;
do $$begin if to_regprocedure('portal_private.has_role(uuid,text[])') is not null then grant execute on function portal_private.has_role(uuid,text[]) to portal_foundation_executor;end if;end $$;
grant select(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous) on auth.users to portal_foundation_executor;
create table public.portal_access_institutions(project_id uuid primary key references public.portal_projects(id),code text not null unique,label text not null,enabled boolean not null,revision integer not null check(revision between 1 and 1000000),updated_by uuid not null references auth.users(id),updated_at timestamptz not null default statement_timestamp());
create table public.portal_access_accounts(project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),name text not null,kind text not null check(kind in ('staff','instructor')),status text not null check(status in ('active','suspended','revoked')),instructor_id uuid,permissions jsonb not null,revision integer not null check(revision between 1 and 1000000),updated_by uuid not null references auth.users(id),updated_at timestamptz not null default statement_timestamp(),primary key(project_id,user_id),foreign key(project_id,instructor_id) references public.portal_people_records(project_id,id));
create unique index access_unique_instructor_account on public.portal_access_accounts(project_id,instructor_id) where instructor_id is not null and status<>'revoked';
create index access_accounts_user on public.portal_access_accounts(user_id,project_id);
create index access_accounts_updater on public.portal_access_accounts(updated_by);
create table public.portal_access_link_requests(id uuid primary key,project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),name text not null,phone text not null,status text not null check(status in ('pending','approved','rejected','cancelled')),revision integer not null check(revision between 1 and 1000000),reason text not null default '',created_at timestamptz not null default statement_timestamp(),updated_at timestamptz not null default statement_timestamp());
create unique index access_unique_pending_request on public.portal_access_link_requests(project_id,user_id) where status='pending';
create index access_link_requests_actor on public.portal_access_link_requests(user_id,created_at desc);
create index access_link_requests_project on public.portal_access_link_requests(project_id,created_at desc);
create table public.portal_access_commands(id uuid primary key,project_id uuid not null references public.portal_projects(id),actor_id uuid not null references auth.users(id),command jsonb not null,receipt jsonb not null,created_at timestamptz not null default statement_timestamp());
create index access_commands_project on public.portal_access_commands(project_id,created_at);
create index access_commands_actor on public.portal_access_commands(actor_id);
create table public.portal_access_audit(project_id uuid not null references public.portal_projects(id),entity text not null,id uuid not null,revision integer not null,data jsonb not null,actor_id uuid not null references auth.users(id),request_id uuid not null,created_at timestamptz not null default statement_timestamp(),primary key(project_id,entity,id,revision));
create index access_audit_actor on public.portal_access_audit(actor_id);
create index access_audit_request on public.portal_access_audit(request_id);
create index access_institutions_updater on public.portal_access_institutions(updated_by);
do $$declare t text;begin foreach t in array array['institutions','accounts','link_requests','commands','audit'] loop
 execute format('alter table public.portal_access_%I enable row level security',t);
 execute format('revoke all on public.portal_access_%I from public,anon,authenticated,service_role',t);
 execute format('grant select,insert on public.portal_access_%I to portal_foundation_executor',t);
 -- This non-login/non-bypass role is only reachable through checked, fixed SQL RPCs.
 execute format('create policy access_executor on public.portal_access_%I to portal_foundation_executor using(true) with check(true)',t);
end loop;end $$;
grant update(code,label,enabled,revision,updated_by,updated_at) on public.portal_access_institutions to portal_foundation_executor;
grant update(name,kind,status,instructor_id,permissions,revision,updated_by,updated_at) on public.portal_access_accounts to portal_foundation_executor;
grant update(status,reason,revision,updated_at) on public.portal_access_link_requests to portal_foundation_executor;
-- Internal identity checks must see the target's membership, not merely the caller's row.
create policy access_membership_executor_lookup on public.portal_memberships for select to portal_foundation_executor using(true);

create function portal_private.access_person_deleted(p_project uuid,p_person uuid) returns boolean language sql stable security invoker set search_path='' as $$select false;$$;
create function portal_private.access_name(p text) returns text language sql immutable security invoker set search_path='' as $$select lower(regexp_replace(normalize(trim(p),NFC),'[[:space:]]+',' ','g'));$$;
create function portal_private.access_phone(p text) returns text language sql immutable security invoker set search_path='' as $$select case when regexp_replace(trim(p),'[ .()-]','','g') ~ '^\+82[0-9]+$' then '0'||substring(regexp_replace(trim(p),'[ .()-]','','g') from 4) else regexp_replace(trim(p),'[ .()-]','','g') end;$$;
create function portal_private.access_verified(p_user uuid) returns boolean language sql stable security invoker set search_path='' set row_security=on as $$select exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null and deleted_at is null and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=statement_timestamp()));$$;
create function portal_private.access_operator(p_project uuid) returns boolean language sql stable security invoker set search_path='' set row_security=on as $$select exists(select 1 from public.portal_memberships m join public.portal_foundation_operators o on o.project_id=m.project_id and o.user_id=m.user_id where m.project_id=p_project and m.user_id=portal_private.foundation_actor() and m.role in ('coordinator','developer','reviewer'));$$;
create policy access_project_operator_lookup on public.portal_projects for select to portal_foundation_executor using(portal_private.access_operator(id));
create function portal_private.access_admin(p_project uuid) returns boolean language sql stable security invoker set search_path='' set row_security=on as $$select exists(select 1 from public.portal_memberships m join public.portal_foundation_operators o on o.project_id=m.project_id and o.user_id=m.user_id where m.project_id=p_project and m.user_id=portal_private.foundation_actor() and m.role='coordinator' and o.can_approve);$$;
create function portal_private.access_staff_active(p_project uuid) returns boolean language sql stable security invoker set search_path='' set row_security=on as $$select portal_private.access_verified(portal_private.foundation_actor()) and exists(select 1 from public.portal_access_accounts where project_id=p_project and user_id=portal_private.foundation_actor() and kind='staff' and status='active');$$;
create function portal_private.access_instructor_active(p_project uuid) returns boolean language sql stable security invoker set search_path='' set row_security=on as $$select portal_private.access_verified(portal_private.foundation_actor()) and exists(select 1 from public.portal_access_accounts a join public.portal_people_records p on p.project_id=a.project_id and p.id=a.instructor_id and p.kind='instructor' where a.project_id=p_project and a.user_id=portal_private.foundation_actor() and a.kind='instructor' and a.status='active' and p.data->>'status'='active' and not portal_private.access_person_deleted(p.project_id,p.id));$$;
create function portal_private.access_none() returns jsonb language sql immutable security invoker set search_path='' as $$select jsonb_object_agg(c,jsonb_build_object('read',false,'write',false,'delete',false)) from unnest(array['programs','learners','enrollments','instructors','inventory','documents']) c;$$;
create function portal_private.access_full() returns jsonb language sql immutable security invoker set search_path='' as $$select jsonb_object_agg(c,jsonb_build_object('read',true,'write',true,'delete',c in ('learners','instructors'))) from unnest(array['programs','learners','enrollments','instructors','inventory','documents']) c;$$;
create function portal_private.access_teacher_defaults() returns jsonb language sql immutable security invoker set search_path='' as $$select jsonb_object_agg(c,jsonb_build_object('read',c in ('programs','enrollments','documents'),'write',false,'delete',false)) from unnest(array['programs','learners','enrollments','instructors','inventory','documents']) c;$$;
create function portal_private.access_permissions(p_kind text,p jsonb) returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare c text;a text;v jsonb;begin
 if p_kind not in ('staff','instructor') or not portal_private.ops_keys(p,array['programs','learners','enrollments','instructors','inventory','documents']) then return false;end if;
 for c,v in select key,value from jsonb_each(p) loop
  if not portal_private.ops_keys(v,array['read','write','delete']) then return false;end if;
  foreach a in array array['read','write','delete'] loop if jsonb_typeof(v->a) is distinct from 'boolean' then return false;end if;end loop;
  if ((v->>'write')::boolean or (v->>'delete')::boolean) and not (v->>'read')::boolean then return false;end if;
  if c not in ('learners','instructors') and (v->>'delete')::boolean then return false;end if;
  if c='documents' and (v->>'write')::boolean then return false;end if;
  if p_kind='instructor' and ((v->>'write')::boolean or (v->>'delete')::boolean or (c not in ('programs','enrollments','documents') and (v->>'read')::boolean)) then return false;end if;
 end loop;
 if p_kind='staff' and ((p->'enrollments'->>'read')::boolean or (p->'enrollments'->>'write')::boolean) and (not (p->'programs'->>'read')::boolean or not (p->'learners'->>'read')::boolean) then return false;end if;
 return true;exception when others then return false;
end;$$;
create function portal_private.access_can(p_project uuid,p_category text,p_action text) returns boolean language sql stable security invoker set search_path='' set row_security=on as $$select p_category in ('programs','learners','enrollments','instructors','inventory','documents') and p_action in ('read','write','delete') and (portal_private.access_operator(p_project) or exists(select 1 from public.portal_access_accounts where project_id=p_project and user_id=portal_private.foundation_actor() and kind='staff' and status='active' and permissions->p_category->>p_action='true'));$$;
create function portal_private.access_lock(p_project uuid,p_write boolean) returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare m text;a public.portal_access_accounts;begin
 if p_project is null or not portal_private.access_verified(portal_private.foundation_actor()) then raise exception using errcode='42501',message='verified account required';end if;
 if portal_private.access_operator(p_project) then
  select role into m from public.portal_memberships where project_id=p_project and user_id=portal_private.foundation_actor() for share;
  perform 1 from public.portal_foundation_operators where project_id=p_project and user_id=portal_private.foundation_actor() for share;
  if not found or m not in ('coordinator','developer','reviewer') then raise exception using errcode='42501',message='operator access changed';end if;
  if p_write then perform pg_advisory_xact_lock(hashtextextended(p_project::text,0));else perform pg_advisory_xact_lock_shared(hashtextextended(p_project::text,0));end if;
 else
  if p_write then perform pg_advisory_xact_lock(hashtextextended(p_project::text,0));else perform pg_advisory_xact_lock_shared(hashtextextended(p_project::text,0));end if;
  select * into a from public.portal_access_accounts where project_id=p_project and user_id=portal_private.foundation_actor() for share;
  if a.user_id is null or a.status<>'active' or (a.kind='instructor' and not portal_private.access_instructor_active(p_project)) then raise exception using errcode='42501',message='linked active account required';end if;
 end if;
end;$$;
create function portal_private.access_managed_membership_guard() returns trigger language plpgsql security definer set search_path='' set row_security=on as $$begin perform pg_advisory_xact_lock(hashtextextended(new.project_id::text,0));if exists(select 1 from public.portal_access_accounts where project_id=new.project_id and user_id=new.user_id) then raise exception using errcode='23514',message='managed accounts cannot receive legacy membership';end if;return new;end;$$;
create trigger access_managed_membership_guard before insert or update of project_id,user_id on public.portal_memberships for each row execute function portal_private.access_managed_membership_guard();
create function portal_private.access_account_membership_guard() returns trigger language plpgsql security definer set search_path='' set row_security=on as $$begin perform pg_advisory_xact_lock(hashtextextended(new.project_id::text,0));if exists(select 1 from public.portal_memberships where project_id=new.project_id and user_id=new.user_id) then raise exception using errcode='23514',message='legacy members cannot become managed accounts';end if;return new;end;$$;
create trigger access_account_membership_guard before insert or update of project_id,user_id on public.portal_access_accounts for each row execute function portal_private.access_account_membership_guard();

create function portal_private.access_request_json(p public.portal_access_link_requests) returns jsonb language sql immutable security invoker set search_path='' as $$select jsonb_build_object('id',p.id,'projectId',p.project_id,'name',p.name,'phone',p.phone,'status',p.status,'revision',p.revision,'createdAt',p.created_at);$$;
create function portal_private.access_account_json(p public.portal_access_accounts) returns jsonb language sql stable security invoker set search_path='' set row_security=on as $$select jsonb_build_object('userId',p.user_id,'email',coalesce((select email from auth.users where id=p.user_id),''),'name',p.name,'kind',p.kind,'status',p.status,'instructorId',p.instructor_id,'revision',p.revision,'permissions',p.permissions);$$;
create function portal_private.access_candidates(p_project uuid,p_name text,p_phone text) returns uuid[] language sql stable security invoker set search_path='' set row_security=on as $$select coalesce(array_agg(id order by id),'{}'::uuid[]) from public.portal_people_records where project_id=p_project and kind='instructor' and data->>'status'='active' and not portal_private.access_person_deleted(project_id,id) and portal_private.access_name(data->>'name')=portal_private.access_name(p_name) and portal_private.access_phone(data->>'phone')=portal_private.access_phone(p_phone) and portal_private.access_phone(p_phone) ~ '^0[0-9]{8,10}$';$$;

create function portal_private.access_entry(p_expected_actor_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor uuid:=portal_private.foundation_actor();r jsonb;begin
 if actor is null or actor is distinct from p_expected_actor_id or not portal_private.access_verified(actor) then raise exception using errcode='42501',message='verified authenticated account required';end if;
 select jsonb_build_object('contractVersion','account-access-1','actorId',actor,
 'institutions',coalesce((select jsonb_agg(jsonb_build_object('projectId',project_id,'label',label,'code',code) order by label,project_id) from public.portal_access_institutions where enabled),'[]'::jsonb),
 'projects',coalesce((select jsonb_agg(j order by j->>'label',j->>'id') from (
  select jsonb_build_object('id',p.id,'label',coalesce(i.label,p.name),'code',coalesce(i.code,''),'canManage',portal_private.access_admin(p.id),'mode','operator','permissions',portal_private.access_full(),'accountRevision',0,'instructorId',null) j from public.portal_projects p left join public.portal_access_institutions i on i.project_id=p.id where portal_private.access_operator(p.id)
  union all select jsonb_build_object('id',a.project_id,'label',i.label,'code',i.code,'canManage',false,'mode',a.kind,'permissions',a.permissions,'accountRevision',a.revision,'instructorId',a.instructor_id) from public.portal_access_accounts a join public.portal_access_institutions i on i.project_id=a.project_id where a.user_id=actor and a.status='active' and (a.kind='staff' or portal_private.access_instructor_active(a.project_id))
 )v),'[]'::jsonb),
 'requests',coalesce((select jsonb_agg(portal_private.access_request_json(q) order by created_at desc,id) from public.portal_access_link_requests q where user_id=actor),'[]'::jsonb)) into r;
 return r;
end;$$;
create function portal_private.access_admin_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor uuid:=portal_private.foundation_actor();r jsonb;begin
 if actor is null or actor is distinct from p_expected_actor_id then raise exception using errcode='42501',message='account authentication changed';end if;
 perform portal_private.access_lock(p_project_id,false);
 if not portal_private.access_admin(p_project_id) then raise exception using errcode='42501',message='account administrator required';end if;
 select jsonb_build_object('contractVersion','account-access-1','projectId',p_project_id,
 'institution',(select jsonb_build_object('code',code,'label',label,'enabled',enabled,'revision',revision) from public.portal_access_institutions where project_id=p_project_id),
 'requests',coalesce((select jsonb_agg(portal_private.access_request_json(q)||jsonb_build_object('userId',q.user_id,'email',coalesce(u.email,''),'candidateIds',to_jsonb(portal_private.access_candidates(q.project_id,q.name,q.phone))) order by q.created_at desc,q.id) from public.portal_access_link_requests q left join auth.users u on u.id=q.user_id where q.project_id=p_project_id),'[]'::jsonb),
 'accounts',coalesce((select jsonb_agg(portal_private.access_account_json(a) order by a.name,a.user_id) from public.portal_access_accounts a where project_id=p_project_id),'[]'::jsonb),
 'instructors',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',data->>'name','phone',data->>'phone','revision',revision) order by data->>'name',id) from public.portal_people_records where project_id=p_project_id and kind='instructor' and data->>'status'='active' and not portal_private.access_person_deleted(project_id,id)),'[]'::jsonb)) into r;
 return r;
end;$$;

create function portal_private.access_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
 actor uuid:=portal_private.foundation_actor();project uuid:=p_project_id;op text;prior public.portal_access_commands;q public.portal_access_link_requests;account public.portal_access_accounts;institution public.portal_access_institutions;person public.portal_people_records;target uuid;doc uuid;expected integer;next_revision integer;body jsonb;receipt jsonb;candidates uuid[];normalized_phone text;
begin
 if actor is null or actor is distinct from p_expected_actor_id or p_request_id is null or not portal_private.access_verified(actor) then raise exception using errcode='42501',message='verified account required';end if;
 if jsonb_typeof(p_command) is distinct from 'object' or jsonb_typeof(p_command->'type') is distinct from 'string' or octet_length(p_command::text)>32768 then raise exception using errcode='22023',message='invalid account command';end if;
 op:=p_command->>'type';
 -- A self-service receipt remains readable by its original actor even when the
 -- institution code was changed or disabled after a lost acknowledgement.
 if op in ('requestLink','cancelRequest') then
  select * into prior from public.portal_access_commands where id=p_request_id;
  if found then
   if prior.actor_id<>actor or prior.command<>p_command or (project is not null and project<>prior.project_id) then raise exception using errcode='40001',message='account request identity reused';end if;
   return prior.receipt;
  end if;
 end if;
 if op='requestLink' then
  if not portal_private.ops_keys(p_command,array['type','institutionCode','name','phone']) or not coalesce(portal_private.ops_text(p_command->'institutionCode',40,true) and p_command->>'institutionCode' ~ '^[a-z][a-z0-9-]{1,39}$' and portal_private.ops_text(p_command->'name',120,true) and portal_private.ops_text(p_command->'phone',80,true),false) then raise exception using errcode='22023',message='invalid connection request';end if;
  select * into institution from public.portal_access_institutions where code=p_command->>'institutionCode' and enabled;
  if institution.project_id is null or (project is not null and project<>institution.project_id) then raise exception using errcode='42501',message='institution request unavailable';end if;
  project:=institution.project_id;
  perform pg_advisory_xact_lock(hashtextextended(project::text,0));
  if not exists(select 1 from public.portal_access_institutions where project_id=project and enabled and code=p_command->>'institutionCode') then raise exception using errcode='42501',message='institution request unavailable';end if;
  if exists(select 1 from public.portal_memberships where project_id=project and user_id=actor) then raise exception using errcode='23514',message='legacy members cannot request a managed account';end if;
 elsif op='cancelRequest' then
  if not portal_private.ops_keys(p_command,array['type','id','expectedRevision']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedRevision',1,999999),false) then raise exception using errcode='22023',message='invalid request cancellation';end if;
  select * into q from public.portal_access_link_requests where id=(p_command->>'id')::uuid and user_id=actor;
  if q.id is null or (project is not null and project<>q.project_id) then raise exception using errcode='42501',message='own connection request required';end if;
  project:=q.project_id;perform pg_advisory_xact_lock(hashtextextended(project::text,0));
 else
  if project is null then raise exception using errcode='42501',message='account project required';end if;
  perform portal_private.access_lock(project,true);
  if not portal_private.access_admin(project) then raise exception using errcode='42501',message='account administrator required';end if;
 end if;
 select * into prior from public.portal_access_commands where id=p_request_id;
 if found then
  if prior.project_id<>project or prior.actor_id<>actor or prior.command<>p_command then raise exception using errcode='40001',message='account request identity reused';end if;
  return prior.receipt;
 end if;
 if op='configureInstitution' then
  if not portal_private.ops_keys(p_command,array['type','expectedRevision','code','label','enabled']) or not coalesce(portal_private.ops_integer(p_command->'expectedRevision',0,999999) and portal_private.ops_text(p_command->'code',40,true) and p_command->>'code' ~ '^[a-z][a-z0-9-]{1,39}$' and portal_private.ops_text(p_command->'label',160,true) and jsonb_typeof(p_command->'enabled')='boolean',false) then raise exception using errcode='22023',message='invalid institution configuration';end if;
  expected:=(p_command->>'expectedRevision')::integer;doc:=project;
  select * into institution from public.portal_access_institutions where project_id=project for update;
  if (expected=0 and found) or (expected>0 and (not found or institution.revision<>expected)) then raise exception using errcode='40001',message='institution revision conflict';end if;
  if expected=0 then insert into public.portal_access_institutions(project_id,code,label,enabled,revision,updated_by) values(project,p_command->>'code',trim(p_command->>'label'),(p_command->>'enabled')::boolean,1,actor) returning * into institution;
  else update public.portal_access_institutions set code=p_command->>'code',label=trim(p_command->>'label'),enabled=(p_command->>'enabled')::boolean,revision=revision+1,updated_by=actor,updated_at=statement_timestamp() where project_id=project returning * into institution;end if;
  next_revision:=institution.revision;
  insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(project,'institution',project,next_revision,to_jsonb(institution),actor,p_request_id);
 elsif op='requestLink' then
  normalized_phone:=portal_private.access_phone(p_command->>'phone');
  if normalized_phone !~ '^0[0-9]{8,10}$' then raise exception using errcode='22023',message='full phone number required';end if;
  if (select count(*) from public.portal_access_link_requests where user_id=actor)>=1000 or (select count(*) from public.portal_access_link_requests where project_id=project)>=10000 then raise exception using errcode='54000',message='connection request limit';end if;
  select * into q from public.portal_access_link_requests where project_id=project and user_id=actor and status='pending' for update;
  if q.id is not null then
   if portal_private.access_name(q.name)<>portal_private.access_name(p_command->>'name') or portal_private.access_phone(q.phone)<>normalized_phone then raise exception using errcode='23514',message='cancel pending request before replacing identity';end if;
  else insert into public.portal_access_link_requests(id,project_id,user_id,name,phone,status,revision) values(gen_random_uuid(),project,actor,trim(p_command->>'name'),trim(p_command->>'phone'),'pending',1) returning * into q;
   insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(project,'linkRequest',q.id,q.revision,to_jsonb(q),actor,p_request_id);
  end if;
  doc:=q.id;next_revision:=q.revision;
 elsif op in ('cancelRequest','rejectLink','approveLink') then
  if op='cancelRequest' then doc:=(p_command->>'id')::uuid;
  else
   if not portal_private.ops_uuid(p_command->'requestId') then raise exception using errcode='22023',message='connection request identity required';end if;
   doc:=(p_command->>'requestId')::uuid;
  end if;
  if op='rejectLink' and (not portal_private.ops_keys(p_command,array['type','requestId','expectedRevision','reason']) or not coalesce(portal_private.ops_text(p_command->'reason',1000,true),false)) then raise exception using errcode='22023',message='invalid rejection';end if;
  if op='approveLink' and (not portal_private.ops_keys(p_command,array['type','requestId','expectedRevision','instructorId','expectedInstructorRevision','expectedAccountRevision']) or not coalesce(portal_private.ops_uuid(p_command->'instructorId') and portal_private.ops_integer(p_command->'expectedInstructorRevision',1,999999) and portal_private.ops_integer(p_command->'expectedAccountRevision',0,999999),false)) then raise exception using errcode='22023',message='invalid connection approval';end if;
  if not coalesce(portal_private.ops_integer(p_command->'expectedRevision',1,999999),false) then raise exception using errcode='22023',message='connection revision required';end if;
  expected:=(p_command->>'expectedRevision')::integer;
  select * into q from public.portal_access_link_requests where id=doc and project_id=project for update;
  if q.id is null or q.revision<>expected or q.status<>'pending' then raise exception using errcode='40001',message='connection request revision conflict';end if;
  if op='cancelRequest' and q.user_id<>actor then raise exception using errcode='42501',message='own connection request required';end if;
  if op='approveLink' then
   target:=q.user_id;
   if not portal_private.access_verified(target) or exists(select 1 from public.portal_memberships where project_id=project and user_id=target) then raise exception using errcode='42501',message='verified managed target required';end if;
   candidates:=portal_private.access_candidates(project,q.name,q.phone);
   if cardinality(candidates)<>1 or candidates[1]<>(p_command->>'instructorId')::uuid then raise exception using errcode='23514',message='one exact instructor candidate required';end if;
   select * into person from public.portal_people_records where project_id=project and id=candidates[1] and kind='instructor' for share;
   if person.revision<>(p_command->>'expectedInstructorRevision')::integer or person.data->>'status'<>'active' or portal_private.access_person_deleted(project,person.id) then raise exception using errcode='40001',message='instructor revision changed';end if;
   select * into account from public.portal_access_accounts where project_id=project and user_id=target for update;
   expected:=(p_command->>'expectedAccountRevision')::integer;
   if (expected=0 and found) or (expected>0 and (not found or account.revision<>expected)) then raise exception using errcode='40001',message='account revision conflict';end if;
   if expected=0 then
    if (select count(*) from public.portal_access_accounts where project_id=project)>=10000 then raise exception using errcode='54000',message='account directory limit';end if;
    insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values(project,target,q.name,'instructor','active',person.id,portal_private.access_teacher_defaults(),1,actor) returning * into account;
   else update public.portal_access_accounts set name=q.name,kind='instructor',status='active',instructor_id=person.id,permissions=portal_private.access_teacher_defaults(),revision=revision+1,updated_by=actor,updated_at=statement_timestamp() where project_id=project and user_id=target returning * into account;end if;
   insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(project,'account',target,account.revision,to_jsonb(account),actor,p_request_id);
  end if;
  update public.portal_access_link_requests set status=case op when 'approveLink' then 'approved' when 'rejectLink' then 'rejected' else 'cancelled' end,reason=case when op='rejectLink' then p_command->>'reason' else '' end,revision=revision+1,updated_at=statement_timestamp() where id=doc returning * into q;
  next_revision:=q.revision;
  insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(project,'linkRequest',doc,next_revision,to_jsonb(q),actor,p_request_id);
 elsif op in ('saveAccount','unlinkAccount') then
  if not coalesce(portal_private.ops_uuid(p_command->'userId') and portal_private.ops_integer(p_command->'expectedRevision',0,999999),false) then raise exception using errcode='22023',message='invalid account identity';end if;
  target:=(p_command->>'userId')::uuid;doc:=target;expected:=(p_command->>'expectedRevision')::integer;
  if not portal_private.access_verified(target) or exists(select 1 from public.portal_memberships where project_id=project and user_id=target) then raise exception using errcode='42501',message='verified managed target required';end if;
  select * into account from public.portal_access_accounts where project_id=project and user_id=target for update;
  if (expected=0 and found) or (expected>0 and (not found or account.revision<>expected)) then raise exception using errcode='40001',message='account revision conflict';end if;
  if op='unlinkAccount' then
   if not portal_private.ops_keys(p_command,array['type','userId','expectedRevision']) or account.user_id is null then raise exception using errcode='22023',message='existing account required';end if;
   update public.portal_access_accounts set status='revoked',instructor_id=null,permissions=portal_private.access_none(),revision=revision+1,updated_by=actor,updated_at=statement_timestamp() where project_id=project and user_id=target returning * into account;
  else
   if account.kind='instructor' and account.status='revoked' then raise exception using errcode='23514',message='revoked instructor requires a new connection request approval';end if;
   if not portal_private.ops_keys(p_command,array['type','userId','expectedRevision','name','kind','status','instructorId','permissions']) or not coalesce(portal_private.ops_text(p_command->'name',120,true) and p_command->>'kind' in ('staff','instructor') and p_command->>'status' in ('active','suspended') and (p_command->'instructorId'='null'::jsonb or portal_private.ops_uuid(p_command->'instructorId')),false) or not portal_private.access_permissions(p_command->>'kind',p_command->'permissions') then raise exception using errcode='22023',message='invalid account permissions';end if;
   if p_command->>'kind'='staff' and p_command->'instructorId'<>'null'::jsonb then raise exception using errcode='23514',message='staff account cannot carry instructor link';end if;
   if p_command->>'kind'='instructor' then
    if account.user_id is null or account.kind<>'instructor' or account.instructor_id is null or account.instructor_id is distinct from (p_command->>'instructorId')::uuid then raise exception using errcode='23514',message='instructor links require exact request approval';end if;
    if p_command->>'status'='active' and not exists(select 1 from public.portal_people_records where project_id=project and id=account.instructor_id and kind='instructor' and data->>'status'='active' and not portal_private.access_person_deleted(project_id,id)) then raise exception using errcode='23514',message='active instructor required';end if;
   end if;
   if expected=0 then
    if (select count(*) from public.portal_access_accounts where project_id=project)>=10000 then raise exception using errcode='54000',message='account directory limit';end if;
    insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values(project,target,trim(p_command->>'name'),p_command->>'kind',p_command->>'status',(p_command->>'instructorId')::uuid,p_command->'permissions',1,actor) returning * into account;
   else update public.portal_access_accounts set name=trim(p_command->>'name'),kind=p_command->>'kind',status=p_command->>'status',instructor_id=(p_command->>'instructorId')::uuid,permissions=p_command->'permissions',revision=revision+1,updated_by=actor,updated_at=statement_timestamp() where project_id=project and user_id=target returning * into account;end if;
  end if;
  next_revision:=account.revision;
  insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(project,'account',target,next_revision,to_jsonb(account),actor,p_request_id);
 else raise exception using errcode='22023',message='unknown account command';end if;
 receipt:=jsonb_build_object('contractVersion','account-access-1','requestId',p_request_id,'id',doc,'revision',next_revision);
 insert into public.portal_access_commands(id,project_id,actor_id,command,receipt) values(p_request_id,project,actor,p_command,receipt);
 return receipt;
 exception when unique_violation then raise exception using errcode='40001',message='account identity conflict';
end;$$;

create function portal_private.access_managed_active(p_project uuid) returns boolean language sql stable security invoker set search_path='' set row_security=on as $$select portal_private.access_verified(portal_private.foundation_actor()) and exists(select 1 from public.portal_access_accounts where project_id=p_project and user_id=portal_private.foundation_actor() and status='active');$$;
-- Internal table access is available to the one fixed executor. Checked public RPCs below
-- filter every returned category and explicitly authorize each mutation before dispatch.
do $$declare t text;begin
 foreach t in array array['records','requests','audit'] loop execute format('create policy access_managed_operations on public.portal_operations_%I to portal_foundation_executor using(portal_private.access_managed_active(project_id)) with check(portal_private.access_managed_active(project_id))',t);end loop;
 foreach t in array array['records','fields','assignments','requests','audit','imports'] loop execute format('create policy access_managed_people on public.portal_people_%I to portal_foundation_executor using(portal_private.access_managed_active(project_id)) with check(portal_private.access_managed_active(project_id))',t);end loop;
end $$;
do $account_rpc_upgrade$ declare original_role text:=current_user;begin
set local role portal_foundation_executor;
create or replace function portal_private.foundation_member(p_project uuid) returns boolean language sql stable security invoker set search_path='' as $$select portal_private.access_verified(portal_private.foundation_actor()) and (exists(select 1 from public.portal_memberships where project_id=p_project and user_id=portal_private.foundation_actor() and role in ('coordinator','developer','reviewer')) or portal_private.access_managed_active(p_project));$$;
create or replace function portal_private.foundation_read_metadata(p_project uuid,p_metadata jsonb) returns boolean language sql stable security invoker set search_path='' as $$
 select portal_private.foundation_member(p_project) and (
 portal_private.foundation_operator(p_project)
 or (portal_private.access_staff_active(p_project) and portal_private.access_can(p_project,'documents','read'))
 or (portal_private.access_instructor_active(p_project) and p_metadata->>'visibility'='teaching' and p_metadata->>'bundleId' in ('programs','learners','attendance')
  and exists(select 1 from public.portal_access_accounts a join public.portal_people_assignments l on l.project_id=a.project_id and l.instructor_id=a.instructor_id join public.portal_operations_records p on p.project_id=l.project_id and p.entity='program' and p.id=l.program_id where a.project_id=p_project and a.user_id=portal_private.foundation_actor() and a.permissions->'documents'->>'read'='true' and (p.data->>'active')::boolean and (p_metadata->>'programId'=p.id::text or p_metadata->>'programId'=p.data->>'sourceId')))
 or (not exists(select 1 from public.portal_access_accounts where project_id=p_project and user_id=portal_private.foundation_actor()) and p_metadata->>'visibility'='teaching' and p_metadata->>'bundleId' in ('programs','learners','attendance') and exists(select 1 from public.portal_foundation_teaching_assignments a where a.project_id=p_project and a.user_id=portal_private.foundation_actor() and a.program_id=p_metadata->>'programId'))
 );$$;
create or replace function portal_private.foundation_read(p_project_id uuid,p_expected_actor_id uuid,p_item_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare op boolean;begin
 if portal_private.foundation_actor() is null or portal_private.foundation_actor() is distinct from p_expected_actor_id or not portal_private.foundation_member(p_project_id) then raise exception using errcode='42501',message='foundation access required';end if;
 if portal_private.access_managed_active(p_project_id) then perform portal_private.access_lock(p_project_id,false);end if;
 if not exists(select 1 from public.portal_foundation_operators where project_id=p_project_id) then raise exception using errcode='P0002',message='foundation library not initialized';end if;
 op:=portal_private.foundation_operator(p_project_id);
 if not op and not (portal_private.access_staff_active(p_project_id) and portal_private.access_can(p_project_id,'documents','read')) and not (portal_private.access_instructor_active(p_project_id) and exists(select 1 from public.portal_access_accounts where project_id=p_project_id and user_id=portal_private.foundation_actor() and permissions->'documents'->>'read'='true')) and not exists(select 1 from public.portal_foundation_teaching_assignments where project_id=p_project_id and user_id=portal_private.foundation_actor()) then raise exception using errcode='42501',message='foundation assignment required';end if;
 if p_item_id is not null and not exists(select 1 from public.portal_foundation_items d where d.project_id=p_project_id and d.id=p_item_id and portal_private.foundation_can_read(d)) then raise exception using errcode='42501',message='foundation item unavailable';end if;
 return jsonb_build_object('contractVersion','foundation-library-1','projectId',p_project_id,'role',case when op then 'operator' else 'teacher' end,'canApprove',portal_private.foundation_approver(p_project_id),'items',coalesce((select jsonb_agg(portal_private.foundation_record(d) order by d.updated_at desc,d.id) from public.portal_foundation_items d where d.project_id=p_project_id and (p_item_id is null or d.id=p_item_id) and portal_private.foundation_can_read(d)),'[]'::jsonb),'versions',case when p_item_id is null then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'itemId',v.item_id,'version',v.version,'filename',v.filename,'mime',v.mime,'size',v.size,'sha256',v.sha256,'path',v.path,'metadata',v.metadata,'createdBy',v.created_by,'createdAt',v.created_at) order by v.version) from public.portal_foundation_versions v where v.project_id=p_project_id and v.item_id=p_item_id and portal_private.foundation_read_metadata(v.project_id,v.metadata)),'[]'::jsonb) end,'operators',case when op then coalesce((select jsonb_agg(jsonb_build_object('userId',user_id,'canApprove',can_approve,'grantedBy',granted_by,'createdAt',created_at) order by created_at,user_id) from public.portal_foundation_operators where project_id=p_project_id),'[]'::jsonb) else '[]'::jsonb end);
 end;$$;
create or replace function public.portal_foundation_read(p_project_id uuid,p_expected_actor_id uuid,p_item_id uuid default null) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.foundation_read(p_project_id,p_expected_actor_id,p_item_id);$$;

create function portal_private.access_learner_stub(p public.portal_operations_records) returns jsonb language sql immutable security invoker set search_path='' as $$select jsonb_build_object('id',p.id,'revision',p.revision,'data',jsonb_build_object('institutionNumber',p.data->>'institutionNumber','name',p.data->>'name','phone','','guardianName','','guardianPhone','','status',p.data->>'status','notes',''),'updatedAt',p.updated_at,'updatedBy',p.updated_by);$$;
create or replace function portal_private.ops_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a uuid:=portal_private.foundation_actor();r jsonb;pr boolean;lr boolean;er boolean;ir boolean;iw boolean;begin
 if a is null or a is distinct from p_expected_actor_id then raise exception using errcode='42501',message='operations authentication changed';end if;
 perform portal_private.access_lock(p_project_id,false);
 if not portal_private.access_operator(p_project_id) and not portal_private.access_staff_active(p_project_id) then raise exception using errcode='42501',message='staff operations access required';end if;
 pr:=portal_private.access_can(p_project_id,'programs','read');lr:=portal_private.access_can(p_project_id,'learners','read');er:=portal_private.access_can(p_project_id,'enrollments','read');ir:=portal_private.access_can(p_project_id,'inventory','read');iw:=portal_private.access_can(p_project_id,'inventory','write');
 if (select count(*) from public.portal_operations_records where project_id=p_project_id)>50000 then raise exception using errcode='54000',message='operations ledger exceeds snapshot limit';end if;
 select jsonb_build_object('contractVersion','operations-ledger-1','projectId',p_project_id,'role','operator',
 'programs',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.data->>'academicYear',t.data->>'semester',t.data->>'weekday',t.data->>'startTime',t.id) filter(where pr and t.entity='program'),'[]'::jsonb),
 'learners',coalesce(jsonb_agg(case when lr then portal_private.ops_record(t) else portal_private.access_learner_stub(t) end order by t.data->>'name',t.id) filter(where t.entity='learner' and (lr or (ir and (iw or exists(select 1 from public.portal_operations_records m where m.project_id=p_project_id and m.entity='movement' and m.data->>'learnerId'=t.id::text))))),'[]'::jsonb),
 'enrollments',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.updated_at,t.id) filter(where er and t.entity='enrollment'),'[]'::jsonb),
 'items',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.data->>'name',t.id) filter(where ir and t.entity='item'),'[]'::jsonb),
 'purchases',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.data->>'date' desc,t.id) filter(where ir and t.entity='purchase'),'[]'::jsonb),
 'movements',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.data->>'date' desc,t.id) filter(where ir and t.entity='movement'),'[]'::jsonb)) into r from public.portal_operations_records t where project_id=p_project_id;
 return r;
end;$$;

create function portal_private.ops_apply(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
 a uuid:=portal_private.foundation_actor();member_role text;prior public.portal_operations_requests;old public.portal_operations_records;
 entity_name text;doc uuid;expected integer;body jsonb;v jsonb;row_data public.portal_operations_records;receipt jsonb;count_imported integer:=0;program_row public.portal_operations_records;learner_row public.portal_operations_records;item_row public.portal_operations_records;source text;
begin
 if a is null or a is distinct from p_expected_actor_id or p_project_id is null or p_request_id is null then raise exception using errcode='42501',message='operations authentication changed';end if;
 perform portal_private.access_lock(p_project_id,true);
 if jsonb_typeof(p_command) is distinct from 'object' or jsonb_typeof(p_command->'type') is distinct from 'string' or octet_length(p_command::text)>1048576 then raise exception using errcode='22023',message='invalid operations command';end if;
 select * into prior from public.portal_operations_requests where id=p_request_id;
 if found then
  if prior.project_id<>p_project_id or prior.actor_id<>a or prior.command<>p_command then raise exception using errcode='40001',message='operations request identity reused';end if;
  return prior.receipt;
 end if;
 if p_command->>'type'='importPrograms' then
  if not portal_private.ops_keys(p_command,array['type','programs']) or jsonb_typeof(p_command->'programs') is distinct from 'array' then raise exception using errcode='22023',message='invalid program import';end if;
  if jsonb_array_length(p_command->'programs') not between 1 and 1000 then raise exception using errcode='22023',message='invalid program import size';end if;
  if (select count(*) from jsonb_array_elements(p_command->'programs'))<>(select count(distinct x->>'sourceId') from jsonb_array_elements(p_command->'programs') x) then raise exception using errcode='22023',message='duplicate program import source';end if;
  for body in select value from jsonb_array_elements(p_command->'programs') loop
   if not portal_private.ops_data('program',body) or body->'sourceId'='null'::jsonb then raise exception using errcode='22023',message='invalid source program';end if;
   if not exists(select 1 from public.portal_operations_records where project_id=p_project_id and entity='program' and data->>'sourceId'=body->>'sourceId') then
    insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by) values(p_project_id,'program',gen_random_uuid(),body,1,a) returning * into row_data;
    insert into public.portal_operations_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project_id,'program',row_data.id,1,body,a,p_request_id);
    count_imported:=count_imported+1;
   end if;
  end loop;
  receipt:=jsonb_build_object('contractVersion','operations-ledger-1','requestId',p_request_id,'id',null,'revision',null,'importedCount',count_imported);
 elsif p_command->>'type'='save' then
  if octet_length(p_command::text)>524288 or not portal_private.ops_keys(p_command,array['type','entity','id','expectedRevision','data']) or jsonb_typeof(p_command->'entity') is distinct from 'string' or not coalesce(portal_private.ops_integer(p_command->'expectedRevision',0,999999),false) or not coalesce(portal_private.ops_uuid(p_command->'id'),false) then raise exception using errcode='22023',message='invalid operations save';end if;
  entity_name:=p_command->>'entity';doc:=(p_command->>'id')::uuid;expected:=(p_command->>'expectedRevision')::integer;body:=p_command->'data';
  if not portal_private.ops_data(entity_name,body) then raise exception using errcode='22023',message='invalid operations data';end if;
  select * into old from public.portal_operations_records where project_id=p_project_id and entity=entity_name and id=doc for update;
  if (expected=0 and found) or (expected>0 and (not found or old.revision<>expected)) then raise exception using errcode='40001',message='operations revision conflict';end if;
  if entity_name='program' then
   if expected>0 and old.data->'sourceId' is distinct from body->'sourceId' then raise exception using errcode='23514',message='source identity is immutable';end if;
   if body->'capacity'<>'null'::jsonb and (select count(*) from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and data->>'programId'=doc::text and data->>'status'='active')>(body->>'capacity')::integer then raise exception using errcode='23514',message='program capacity below active enrollment';end if;
  elsif entity_name='learner' then
   if expected=0 then
    if body->>'institutionNumber'<>'' then raise exception using errcode='23514',message='new learner number is server assigned';end if;
    body:=jsonb_set(body,'{institutionNumber}',to_jsonb('HSL-'||replace(doc::text,'-','')));
   elsif old.data->>'institutionNumber' is distinct from body->>'institutionNumber' then raise exception using errcode='23514',message='learner number is immutable';end if;
  elsif entity_name='enrollment' then
   select * into program_row from public.portal_operations_records where project_id=p_project_id and entity='program' and id=(body->>'programId')::uuid;
   select * into learner_row from public.portal_operations_records where project_id=p_project_id and entity='learner' and id=(body->>'learnerId')::uuid;
   if program_row.id is null or learner_row.id is null then raise exception using errcode='23514',message='enrollment references unavailable';end if;
   if body->>'status' in ('active','waitlisted') and (not (program_row.data->>'active')::boolean or learner_row.data->>'status'<>'active') then raise exception using errcode='23514',message='inactive program or learner';end if;
   if body->>'status'='active' and exists(select 1 from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and id<>doc and data->>'programId'=body->>'programId' and data->>'learnerId'=body->>'learnerId' and data->>'status'='active') then raise exception using errcode='23514',message='duplicate active enrollment';end if;
   if body->>'status'='active' and program_row.data->'capacity'<>'null'::jsonb and (select count(*) from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and id<>doc and data->>'programId'=body->>'programId' and data->>'status'='active')>=(program_row.data->>'capacity')::integer then raise exception using errcode='23514',message='program capacity reached';end if;
  elsif entity_name='item' then
   if expected>0 and old.data->>'kind'<>body->>'kind' and exists(select 1 from public.portal_operations_records where project_id=p_project_id and entity='movement' and data->>'itemId'=doc::text) then raise exception using errcode='23514',message='item kind with movements is immutable';end if;
  elsif entity_name='purchase' then
   if body->'evidenceId'<>'null'::jsonb and not exists(select 1 from public.portal_foundation_items where project_id=p_project_id and id=(body->>'evidenceId')::uuid) then raise exception using errcode='23514',message='purchase evidence unavailable';end if;
   for v in select value from jsonb_array_elements(body->'lines') loop
    select * into item_row from public.portal_operations_records where project_id=p_project_id and entity='item' and id=(v->>'itemId')::uuid;
    if item_row.id is null then raise exception using errcode='23514',message='purchase item unavailable';end if;
   end loop;
  elsif entity_name='movement' then
   select * into item_row from public.portal_operations_records where project_id=p_project_id and entity='item' and id=(body->>'itemId')::uuid;
   if item_row.id is null or (body->>'kind'='issue' and not (item_row.data->>'active')::boolean) then raise exception using errcode='23514',message='movement item unavailable';end if;
   if body->'learnerId'<>'null'::jsonb and not exists(select 1 from public.portal_operations_records where project_id=p_project_id and entity='learner' and id=(body->>'learnerId')::uuid and (body->>'kind'<>'issue' or data->>'status'='active')) then raise exception using errcode='23514',message='movement learner unavailable';end if;
   if item_row.data->>'kind'='loan' and body->>'kind' in ('issue','return') and body->'learnerId'='null'::jsonb then raise exception using errcode='23514',message='loan learner required';end if;
  end if;
  if expected=0 then
   insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by) values(p_project_id,entity_name,doc,body,1,a) returning * into row_data;
  else
   update public.portal_operations_records set data=body,revision=revision+1,updated_at=statement_timestamp(),updated_by=a where project_id=p_project_id and entity=entity_name and id=doc returning * into row_data;
  end if;
  if entity_name in ('purchase','movement','item') and not portal_private.ops_stock_valid(p_project_id) then raise exception using errcode='23514',message='invalid stock or loan balance';end if;
  insert into public.portal_operations_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project_id,entity_name,doc,row_data.revision,body,a,p_request_id);
  receipt:=jsonb_build_object('contractVersion','operations-ledger-1','requestId',p_request_id,'id',doc,'revision',row_data.revision,'importedCount',0);
 else raise exception using errcode='22023',message='unknown operations command';end if;
 insert into public.portal_operations_requests(id,project_id,actor_id,command,receipt) values(p_request_id,p_project_id,a,p_command,receipt);
 return receipt;
 exception when unique_violation then raise exception using errcode='40001',message='operations identity conflict';
end;$$;


create or replace function portal_private.ops_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare category text;begin
 if portal_private.foundation_actor() is null or portal_private.foundation_actor() is distinct from p_expected_actor_id then raise exception using errcode='42501',message='operations authentication changed';end if;
 perform portal_private.access_lock(p_project_id,true);
 if p_command->>'type'='importPrograms' then category:='programs';
 elsif p_command->>'type'='save' then category:=case p_command->>'entity' when 'program' then 'programs' when 'learner' then 'learners' when 'enrollment' then 'enrollments' when 'item' then 'inventory' when 'purchase' then 'inventory' when 'movement' then 'inventory' end;
 else raise exception using errcode='22023',message='unknown operations command';end if;
 if category is null or not portal_private.access_can(p_project_id,category,'write') then raise exception using errcode='42501',message='category write permission required';end if;
 return portal_private.ops_apply(p_project_id,p_expected_actor_id,p_request_id,p_command);
end;$$;

create or replace function portal_private.people_save(p_project uuid,p_actor uuid,p_request uuid,p_id uuid,p_kind text,p_expected integer,p_base_expected integer,p_data jsonb,p_source jsonb default null) returns integer
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare old public.portal_people_records;b public.portal_operations_records;program_row public.portal_operations_records;linked record;next_revision integer;body jsonb;begin
 if p_id is null or p_kind not in ('instructor','learner') or p_expected is null or p_expected not between 0 and 999999 or not portal_private.people_data(p_project,p_kind,p_data) then raise exception using errcode='22023',message='invalid person data';end if;
 select * into old from public.portal_people_records where project_id=p_project and id=p_id for update;
 if (p_expected=0 and found) or (p_expected>0 and (not found or old.revision<>p_expected)) then raise exception using errcode='40001',message='person revision conflict';end if;
 if old.id is not null and old.kind<>p_kind then raise exception using errcode='23514',message='person kind is immutable';end if;
 if p_kind='instructor' and exists(select 1 from public.portal_operations_records where project_id=p_project and entity='learner' and id=p_id) then raise exception using errcode='23514',message='person identity already belongs to learner';end if;
 if p_kind='learner' then
  if p_base_expected is null or p_base_expected not between 0 and 999999 then raise exception using errcode='22023',message='learner base revision required';end if;
  select * into b from public.portal_operations_records where project_id=p_project and entity='learner' and id=p_id for update;
  if (p_base_expected=0 and found) or (p_base_expected>0 and (not found or b.revision<>p_base_expected)) then raise exception using errcode='40001',message='learner base revision conflict';end if;
  body:=jsonb_build_object('institutionNumber',coalesce(b.data->>'institutionNumber',''),'name',p_data->>'name','phone',p_data->>'phone','guardianName',p_data->>'guardianName','guardianPhone',p_data->>'guardianPhone','status',p_data->>'status','notes',p_data->>'notes');
  perform portal_private.ops_apply(p_project,p_actor,portal_private.people_child(p_request,'learner:'||p_id::text),jsonb_build_object('type','save','entity','learner','id',p_id,'expectedRevision',p_base_expected,'data',body));
 elsif p_base_expected is not null then raise exception using errcode='22023',message='instructor has no learner base revision';end if;
 if p_expected=0 then
  if (select count(*) from public.portal_people_records where project_id=p_project)+(select count(*) from public.portal_operations_records b0 where b0.project_id=p_project and b0.entity='learner' and b0.id<>p_id and not exists(select 1 from public.portal_people_records r where r.project_id=p_project and r.id=b0.id))>=10000 then raise exception using errcode='54000',message='people directory exceeds snapshot limit';end if;
  insert into public.portal_people_records(project_id,id,kind,data,source,revision,updated_by) values(p_project,p_id,p_kind,p_data,p_source,1,p_actor) returning revision into next_revision;
 else
  update public.portal_people_records set data=p_data,revision=revision+1,updated_by=p_actor,updated_at=statement_timestamp() where project_id=p_project and id=p_id returning revision into next_revision;
 end if;
 insert into public.portal_people_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project,p_kind,p_id,next_revision,p_data,p_actor,p_request);
 if p_kind='instructor' and old.id is not null and old.data->>'name' is distinct from p_data->>'name' then
  for linked in select program_id from public.portal_people_assignments where project_id=p_project and instructor_id=p_id loop
   select * into program_row from public.portal_operations_records where project_id=p_project and entity='program' and id=linked.program_id for update;
   if program_row.id is not null and program_row.data->>'instructorName'=old.data->>'name' then
    perform portal_private.ops_apply(p_project,p_actor,portal_private.people_child(p_request,'rename:'||program_row.id::text),jsonb_build_object('type','save','entity','program','id',program_row.id,'expectedRevision',program_row.revision,'data',jsonb_set(program_row.data,'{instructorName}',p_data->'name')));
   end if;
  end loop;
 end if;
 return next_revision;
end;$$;
create or replace function portal_private.people_assign(p_project uuid,p_actor uuid,p_request uuid,p_program uuid,p_instructor uuid,p_expected integer,p_program_expected integer,p_notes text) returns integer
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare a public.portal_people_assignments;p public.portal_operations_records;i public.portal_people_records;n integer;begin
 if p_program is null or p_expected is null or p_program_expected is null or p_expected not between 0 and 999999 or p_program_expected not between 1 and 999999 or not coalesce(portal_private.ops_text(to_jsonb(p_notes),1000),false) then raise exception using errcode='22023',message='invalid instructor assignment';end if;
 select * into p from public.portal_operations_records where project_id=p_project and entity='program' and id=p_program for update;
 if p.id is null or p.revision<>p_program_expected then raise exception using errcode='40001',message='program revision conflict';end if;
 if p_instructor is not null then
  select * into i from public.portal_people_records where project_id=p_project and id=p_instructor and kind='instructor';
  if i.id is null or i.data->>'status'<>'active' then raise exception using errcode='23514',message='active instructor required';end if;
 end if;
 select * into a from public.portal_people_assignments where project_id=p_project and program_id=p_program for update;
 if (p_expected=0 and found) or (p_expected>0 and (not found or a.revision<>p_expected)) then raise exception using errcode='40001',message='assignment revision conflict';end if;
 perform portal_private.ops_apply(p_project,p_actor,portal_private.people_child(p_request,'assign:'||p_program::text),jsonb_build_object('type','save','entity','program','id',p_program,'expectedRevision',p_program_expected,'data',jsonb_set(p.data,'{instructorName}',to_jsonb(coalesce(i.data->>'name','')))));
 if p_expected=0 then
  if (select count(*) from public.portal_people_assignments where project_id=p_project)>=1000 then raise exception using errcode='54000',message='assignment snapshot limit';end if;
  insert into public.portal_people_assignments(project_id,program_id,instructor_id,revision,notes,updated_by) values(p_project,p_program,p_instructor,1,p_notes,p_actor) returning revision into n;
 else update public.portal_people_assignments set instructor_id=p_instructor,revision=revision+1,notes=p_notes,updated_by=p_actor,updated_at=statement_timestamp() where project_id=p_project and program_id=p_program returning revision into n;end if;
 insert into public.portal_people_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project,'assignment',p_program,n,jsonb_build_object('programId',p_program,'instructorId',p_instructor,'revision',n,'notes',p_notes),p_actor,p_request);
 return n;
end;$$;



create or replace function portal_private.people_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
 a uuid:=portal_private.foundation_actor();member_role text;prior public.portal_people_requests;op text;doc uuid;kind text;expected integer;base_expected integer;n integer;
 body jsonb;f_old public.portal_people_fields;rec public.portal_people_records;program_row public.portal_operations_records;learner_row public.portal_operations_records;assignment public.portal_people_assignments;v jsonb;source_id text;source_revision bigint;summary jsonb;receipt jsonb;person_id uuid;
 imported integer:=0;skipped integer:=0;unresolved integer:=0;instructor_count integer:=0;learner_count integer:=0;assignment_count integer:=0;enrollment_count integer:=0;
begin
 if a is null or a is distinct from p_expected_actor_id or p_project_id is null or p_request_id is null then raise exception using errcode='42501',message='people authentication changed';end if;
 perform portal_private.access_lock(p_project_id,true);
 if p_command->>'type'='savePerson' and not portal_private.access_can(p_project_id,case p_command->>'kind' when 'instructor' then 'instructors' when 'learner' then 'learners' else '' end,'write') then raise exception using errcode='42501',message='person category write permission required';end if;
 if p_command->>'type'='saveField' and not portal_private.access_can(p_project_id,case p_command->'data'->>'kind' when 'instructor' then 'instructors' when 'learner' then 'learners' else '' end,'write') then raise exception using errcode='42501',message='field category write permission required';end if;
 if p_command->>'type'='assignInstructor' and (not portal_private.access_can(p_project_id,'programs','write') or not portal_private.access_can(p_project_id,'instructors','read')) then raise exception using errcode='42501',message='instructor assignment permissions required';end if;
 if p_command->>'type'='importPeople' then
  if jsonb_typeof(p_command->'payload'->'people') is distinct from 'array' or jsonb_typeof(p_command->'payload'->'assignments') is distinct from 'array' or jsonb_typeof(p_command->'payload'->'enrollments') is distinct from 'array' then raise exception using errcode='22023',message='invalid import arrays';end if;
  if exists(select 1 from jsonb_array_elements(p_command->'payload'->'people') imported(value) where not portal_private.access_can(p_project_id,case imported.value->>'kind' when 'instructor' then 'instructors' when 'learner' then 'learners' else '' end,'write')) then raise exception using errcode='42501',message='import person category permission required';end if;
  if jsonb_array_length(p_command->'payload'->'assignments')>0 and (not portal_private.access_can(p_project_id,'programs','write') or not portal_private.access_can(p_project_id,'instructors','read')) then raise exception using errcode='42501',message='import assignment permissions required';end if;
  if jsonb_array_length(p_command->'payload'->'enrollments')>0 and not portal_private.access_can(p_project_id,'enrollments','write') then raise exception using errcode='42501',message='import enrollment permission required';end if;
 end if;
 if jsonb_typeof(p_command) is distinct from 'object' or jsonb_typeof(p_command->'type') is distinct from 'string' or octet_length(p_command::text)>1048576 then raise exception using errcode='22023',message='invalid people command';end if;
 select * into prior from public.portal_people_requests where id=p_request_id;
 if found then
  if prior.project_id<>p_project_id or prior.actor_id<>a or prior.command<>p_command then raise exception using errcode='40001',message='people request identity reused';end if;
  return prior.receipt;
 end if;
 op:=p_command->>'type';
 if op='savePerson' then
  if not portal_private.ops_keys(p_command,array['type','id','kind','expectedRevision','expectedBaseRevision','data']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedRevision',0,999999) and p_command->>'kind' in ('instructor','learner') and (p_command->'expectedBaseRevision'='null'::jsonb or portal_private.ops_integer(p_command->'expectedBaseRevision',0,999999)),false) then raise exception using errcode='22023',message='invalid person save';end if;
  doc:=(p_command->>'id')::uuid;kind:=p_command->>'kind';expected:=(p_command->>'expectedRevision')::integer;base_expected:=(p_command->>'expectedBaseRevision')::integer;
  if kind='instructor' then
   select * into rec from public.portal_people_records where project_id=p_project_id and id=doc;
   if rec.id is not null and rec.data->>'name' is distinct from p_command->'data'->>'name' then
    select count(*) into unresolved from public.portal_people_assignments l left join public.portal_operations_records b on b.project_id=l.project_id and b.entity='program' and b.id=l.program_id where l.project_id=p_project_id and l.instructor_id=doc and (b.id is null or b.data->>'instructorName' is distinct from rec.data->>'name');
   end if;
  end if;
  n:=portal_private.people_save(p_project_id,a,p_request_id,doc,kind,expected,base_expected,p_command->'data');
 elsif op='saveField' then
  if not portal_private.ops_keys(p_command,array['type','id','expectedRevision','data']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedRevision',0,999999),false) or not portal_private.people_field(p_command->'data') then raise exception using errcode='22023',message='invalid field definition';end if;
  doc:=(p_command->>'id')::uuid;expected:=(p_command->>'expectedRevision')::integer;body:=p_command->'data';
  select * into f_old from public.portal_people_fields where project_id=p_project_id and id=doc for update;
  if (expected=0 and found) or (expected>0 and (not found or f_old.revision<>expected)) then raise exception using errcode='40001',message='field revision conflict';end if;
  if f_old.id is not null and f_old.data->>'kind'<>body->>'kind' then raise exception using errcode='23514',message='field kind is immutable';end if;
  if exists(select 1 from public.portal_people_records where project_id=p_project_id and data->'extraValues'?doc::text and not coalesce(portal_private.people_value(body,data->'extraValues'->doc::text),false)) then raise exception using errcode='23514',message='field change incompatible with saved values';end if;
  if expected=0 then
   if (select count(*) from public.portal_people_fields where project_id=p_project_id)>=500 then raise exception using errcode='54000',message='field snapshot limit';end if;
   insert into public.portal_people_fields(project_id,id,data,revision,updated_by) values(p_project_id,doc,body,1,a) returning revision into n;
  else update public.portal_people_fields set data=body,revision=revision+1,updated_by=a,updated_at=statement_timestamp() where project_id=p_project_id and id=doc returning revision into n;end if;
  insert into public.portal_people_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project_id,'field',doc,n,body,a,p_request_id);
 elsif op='assignInstructor' then
  if not portal_private.ops_keys(p_command,array['type','programId','instructorId','expectedRevision','expectedProgramRevision','notes']) or not coalesce(portal_private.ops_uuid(p_command->'programId') and (p_command->'instructorId'='null'::jsonb or portal_private.ops_uuid(p_command->'instructorId')) and portal_private.ops_integer(p_command->'expectedRevision',0,999999) and portal_private.ops_integer(p_command->'expectedProgramRevision',1,999999) and portal_private.ops_text(p_command->'notes',1000),false) then raise exception using errcode='22023',message='invalid assignment save';end if;
  doc:=(p_command->>'programId')::uuid;
  n:=portal_private.people_assign(p_project_id,a,p_request_id,doc,(p_command->>'instructorId')::uuid,(p_command->>'expectedRevision')::integer,(p_command->>'expectedProgramRevision')::integer,p_command->>'notes');
 elsif op='importPeople' then
  body:=p_command->'payload';
  if not portal_private.ops_keys(p_command,array['type','payload']) or not portal_private.ops_keys(body,array['system','sourceRevision','extractedAt','people','assignments','enrollments']) or not coalesce(body->>'system'='hamkke-baeum-platform' and portal_private.ops_integer(body->'sourceRevision',1,9007199254740991) and portal_private.people_stamp(body->'extractedAt'),false) then raise exception using errcode='22023',message='invalid people import';end if;
  if jsonb_typeof(body->'people') is distinct from 'array' or jsonb_typeof(body->'assignments') is distinct from 'array' or jsonb_typeof(body->'enrollments') is distinct from 'array' then raise exception using errcode='22023',message='invalid import arrays';end if;
  if jsonb_array_length(body->'people') not between 1 and 500 or jsonb_array_length(body->'assignments')>1000 or jsonb_array_length(body->'enrollments')>1000 then raise exception using errcode='22023',message='import size limit';end if;
  if (select count(*) from jsonb_array_elements(body->'people'))<>(select count(distinct jsonb_build_array(e.value->>'kind',e.value->>'sourceId')) from jsonb_array_elements(body->'people') e) then raise exception using errcode='22023',message='duplicate source people';end if;
  if (select count(*) from jsonb_array_elements(body->'assignments'))<>(select count(distinct e.value->>'sourceProgramId') from jsonb_array_elements(body->'assignments') e) or (select count(*) from jsonb_array_elements(body->'enrollments'))<>(select count(distinct jsonb_build_array(e.value->>'sourceProgramId',e.value->>'sourceLearnerId')) from jsonb_array_elements(body->'enrollments') e) then raise exception using errcode='22023',message='duplicate import links';end if;
  source_revision:=(body->>'sourceRevision')::bigint;
  for v in select value from jsonb_array_elements(body->'people') loop
   if not portal_private.ops_keys(v,array['sourceId','kind','data','maskedPhone']) or not coalesce(portal_private.ops_text(v->'sourceId',160,true) and v->>'kind' in ('instructor','learner') and portal_private.ops_text(v->'maskedPhone',80),false) or not portal_private.people_data(p_project_id,v->>'kind',v->'data') then raise exception using errcode='22023',message='invalid imported person';end if;
   if v->'data'->>'phone' ~ '[*•●]' then raise exception using errcode='22023',message='masked phone must remain source metadata';end if;
   if v->'data'->'extraValues'<>'{}'::jsonb then raise exception using errcode='22023',message='source import cannot set local custom fields';end if;
   select * into rec from public.portal_people_records r where r.project_id=p_project_id and r.kind=v->>'kind' and source->>'system'='hamkke-baeum-platform' and source->>'id'=v->>'sourceId';
   if rec.id is not null then skipped:=skipped+1;continue;end if;
   person_id:=gen_random_uuid();
   perform portal_private.people_save(p_project_id,a,p_request_id,person_id,v->>'kind',0,case when v->>'kind'='learner' then 0 else null end,v->'data',jsonb_build_object('system','hamkke-baeum-platform','id',v->>'sourceId','revision',source_revision,'maskedPhone',v->>'maskedPhone','importedAt',statement_timestamp()));
   imported:=imported+1;
   if v->>'kind'='instructor' then instructor_count:=instructor_count+1;else learner_count:=learner_count+1;end if;
  end loop;
  for v in select value from jsonb_array_elements(body->'assignments') loop
   if not portal_private.ops_keys(v,array['sourceProgramId','sourceInstructorId']) or not coalesce(portal_private.ops_text(v->'sourceProgramId',160,true) and portal_private.ops_text(v->'sourceInstructorId',160,true),false) then raise exception using errcode='22023',message='invalid source assignment';end if;
   select * into rec from public.portal_people_records r where r.project_id=p_project_id and r.kind='instructor' and source->>'system'='hamkke-baeum-platform' and source->>'id'=v->>'sourceInstructorId';
   select * into program_row from public.portal_operations_records where project_id=p_project_id and entity='program' and data->>'sourceId'=v->>'sourceProgramId';
   if rec.id is null or program_row.id is null or rec.data->>'status'<>'active' then unresolved:=unresolved+1;continue;end if;
   select * into assignment from public.portal_people_assignments where project_id=p_project_id and program_id=program_row.id;
   if assignment.program_id is not null then
    if assignment.instructor_id is distinct from rec.id then unresolved:=unresolved+1;end if;
    continue;
   end if;
   if coalesce(program_row.data->>'instructorName','')<>'' then unresolved:=unresolved+1;continue;end if;
   perform portal_private.people_assign(p_project_id,a,p_request_id,program_row.id,rec.id,0,program_row.revision,'');
   assignment_count:=assignment_count+1;
  end loop;
  for v in select value from jsonb_array_elements(body->'enrollments') loop
   if not portal_private.ops_keys(v,array['sourceProgramId','sourceLearnerId']) or not coalesce(portal_private.ops_text(v->'sourceProgramId',160,true) and portal_private.ops_text(v->'sourceLearnerId',160,true),false) then raise exception using errcode='22023',message='invalid source enrollment';end if;
   select * into rec from public.portal_people_records r where r.project_id=p_project_id and r.kind='learner' and source->>'system'='hamkke-baeum-platform' and source->>'id'=v->>'sourceLearnerId';
   select * into program_row from public.portal_operations_records where project_id=p_project_id and entity='program' and data->>'sourceId'=v->>'sourceProgramId';
   if rec.id is null or program_row.id is null then unresolved:=unresolved+1;continue;end if;
   select * into learner_row from public.portal_operations_records where project_id=p_project_id and entity='learner' and id=rec.id;
   if learner_row.id is null or learner_row.data->>'status'<>'active' or not (program_row.data->>'active')::boolean then unresolved:=unresolved+1;continue;end if;
   if exists(select 1 from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and data->>'programId'=program_row.id::text and data->>'learnerId'=rec.id::text) then continue;end if;
   if program_row.data->'capacity'<>'null'::jsonb and (select count(*) from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and data->>'programId'=program_row.id::text and data->>'status'='active')>=(program_row.data->>'capacity')::integer then unresolved:=unresolved+1;continue;end if;
   person_id:=gen_random_uuid();
   perform portal_private.ops_apply(p_project_id,a,portal_private.people_child(p_request_id,'enrollment:'||person_id::text),jsonb_build_object('type','save','entity','enrollment','id',person_id,'expectedRevision',0,'data',jsonb_build_object('programId',program_row.id,'learnerId',rec.id,'assignedFrom','','assignedTo','','status','active','notes','')));
   enrollment_count:=enrollment_count+1;
  end loop;
  summary:=jsonb_build_object('requestId',p_request_id,'sourceRevision',source_revision,'importedAt',statement_timestamp(),'instructors',instructor_count,'learners',learner_count,'skipped',skipped,'assignments',assignment_count,'enrollments',enrollment_count,'unresolved',unresolved);
  insert into public.portal_people_imports(project_id,request_id,source_revision,summary) values(p_project_id,p_request_id,source_revision,summary);
  doc:=null;n:=null;
 else raise exception using errcode='22023',message='unknown people command';end if;
 receipt:=jsonb_build_object('contractVersion','people-directory-1','requestId',p_request_id,'id',doc,'revision',n,'imported',imported,'skipped',skipped,'unresolved',unresolved);
 insert into public.portal_people_requests(id,project_id,actor_id,command,receipt) values(p_request_id,p_project_id,a,p_command,receipt);
 return receipt;
 exception when unique_violation then raise exception using errcode='40001',message='people identity conflict';
end;$$;


create or replace function portal_private.people_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a uuid:=portal_private.foundation_actor();member_role text;r jsonb;begin
 if a is null or a is distinct from p_expected_actor_id then raise exception using errcode='42501',message='people authentication changed';end if;
 perform portal_private.access_lock(p_project_id,false);
 if not portal_private.access_operator(p_project_id) and not portal_private.access_staff_active(p_project_id) then raise exception using errcode='42501',message='staff directory access required';end if;
 if (select count(*) from public.portal_people_records where project_id=p_project_id)+(select count(*) from public.portal_operations_records b where b.project_id=p_project_id and b.entity='learner' and portal_private.access_can(p_project_id,'learners','read') and not exists(select 1 from public.portal_people_records p where p.project_id=p_project_id and p.id=b.id))>10000 then raise exception using errcode='54000',message='people snapshot limit';end if;
 select jsonb_build_object('contractVersion','people-directory-1','projectId',p_project_id,
 'people',coalesce((select jsonb_agg(v order by v->'data'->>'name',v->>'id') from (
  select portal_private.people_person(p,b) v from public.portal_people_records p left join public.portal_operations_records b on b.project_id=p.project_id and p.kind='learner' and b.entity='learner' and b.id=p.id where p.project_id=p_project_id and portal_private.access_can(p_project_id,case p.kind when 'instructor' then 'instructors' else 'learners' end,'read')
  union all select portal_private.people_person(null::public.portal_people_records,b) from public.portal_operations_records b where b.project_id=p_project_id and b.entity='learner' and portal_private.access_can(p_project_id,'learners','read') and not exists(select 1 from public.portal_people_records p where p.project_id=p_project_id and p.id=b.id)
 ) x),'[]'::jsonb),
 'fields',coalesce((select jsonb_agg(jsonb_build_object('id',id,'revision',revision,'data',data) order by data->>'kind',data->>'label',id) from public.portal_people_fields where project_id=p_project_id and portal_private.access_can(p_project_id,case data->>'kind' when 'instructor' then 'instructors' else 'learners' end,'read')),'[]'::jsonb),
 'assignments',coalesce((select jsonb_agg(jsonb_build_object('programId',program_id,'instructorId',instructor_id,'revision',revision,'notes',notes) order by program_id) from public.portal_people_assignments where project_id=p_project_id and portal_private.access_can(p_project_id,'instructors','read') and portal_private.access_can(p_project_id,'programs','read')),'[]'::jsonb),
 'imports',coalesce((select jsonb_agg(summary order by created_at desc,request_id) from(select summary,created_at,request_id from public.portal_people_imports where project_id=p_project_id and portal_private.access_can(p_project_id,'instructors','read') and portal_private.access_can(p_project_id,'learners','read') order by created_at desc,request_id limit 100)s),'[]'::jsonb)) into r;
 return r;
end;$$;


create function portal_private.access_teacher_programs(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor uuid:=portal_private.foundation_actor();account public.portal_access_accounts;person public.portal_people_records;r jsonb;begin
 if actor is null or actor is distinct from p_expected_actor_id then raise exception using errcode='42501',message='teacher authentication changed';end if;
 perform portal_private.access_lock(p_project_id,false);
 select * into account from public.portal_access_accounts where project_id=p_project_id and user_id=actor and kind='instructor' and status='active';
 if account.user_id is null or not portal_private.access_instructor_active(p_project_id) or account.permissions->'programs'->>'read'<>'true' then raise exception using errcode='42501',message='approved instructor programme access required';end if;
 select * into person from public.portal_people_records where project_id=p_project_id and id=account.instructor_id and kind='instructor';
 select jsonb_build_object('contractVersion','teacher-programs-1','projectId',p_project_id,'instructorId',person.id,'instructorName',person.data->>'name',
 'programs',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'revision',p.revision,'data',p.data,'learners',case when account.permissions->'enrollments'->>'read'='true' then coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'institutionNumber',l.data->>'institutionNumber','name',l.data->>'name','status',l.data->>'status','enrollmentStatus',e.data->>'status') order by l.data->>'name',l.id,e.id) from (select distinct on (e0.data->>'learnerId') e0.* from public.portal_operations_records e0 where e0.project_id=p_project_id and e0.entity='enrollment' and e0.data->>'programId'=p.id::text and e0.data->>'status' in ('active','waitlisted') order by e0.data->>'learnerId',case e0.data->>'status' when 'active' then 0 else 1 end,e0.updated_at desc,e0.id) e join public.portal_operations_records l on l.project_id=e.project_id and l.entity='learner' and l.id=(e.data->>'learnerId')::uuid where l.data->>'status'='active' and not portal_private.access_person_deleted(l.project_id,l.id)),'[]'::jsonb) else '[]'::jsonb end) order by p.data->>'weekday',p.data->>'startTime',p.id) from public.portal_people_assignments a join public.portal_operations_records p on p.project_id=a.project_id and p.entity='program' and p.id=a.program_id where a.project_id=p_project_id and a.instructor_id=person.id and (p.data->>'active')::boolean),'[]'::jsonb)) into r;
 return r;
end;$$;
create function public.portal_account_entry(p_expected_actor_id uuid) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.access_entry(p_expected_actor_id);$$;
create function public.portal_account_admin(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.access_admin_read(p_project_id,p_expected_actor_id);$$;
create function public.portal_account_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.access_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
create function public.portal_teacher_programs(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.access_teacher_programs(p_project_id,p_expected_actor_id);$$;
execute format('set local role %I',original_role);
end $account_rpc_upgrade$;
-- Preserve legacy public entrypoint OIDs and grants. New internal helpers are never
-- executable by authenticated clients; public wrappers call only checked entrypoints.
do $$declare f record;entry boolean;original_role text:=current_user;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and (left(p.proname,7)='access_' or p.proname='ops_apply')) or (n.nspname='public' and p.proname in ('portal_account_entry','portal_account_admin','portal_account_command','portal_teacher_programs')) loop execute format('alter function %s owner to portal_foundation_executor',f.signature);end loop;
 set local role portal_foundation_executor;
 for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and (left(p.proname,7)='access_' or p.proname='ops_apply')) or (n.nspname='public' and p.proname in ('portal_account_entry','portal_account_admin','portal_account_command','portal_teacher_programs')) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  entry:=f.proname in ('access_entry','access_admin_read','access_command','access_teacher_programs','portal_account_entry','portal_account_admin','portal_account_command','portal_teacher_programs');
  if entry then execute format('grant execute on function %s to authenticated',f.signature);end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'account function ACL postcondition failed';end if;
 end loop;
 execute format('set local role %I',original_role);
end $$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

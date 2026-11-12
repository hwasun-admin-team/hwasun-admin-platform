-- Recoverable directory deletion. Actual person rows are never seeded or removed here.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create table public.portal_people_lifecycle (
 project_id uuid not null references public.portal_projects(id),id uuid not null,
 kind text not null check(kind in ('instructor','learner')),revision integer not null check(revision between 1 and 1000000),
 deleted boolean not null,previous_status text not null check(previous_status in ('active','inactive')),
 reason text not null check(length(trim(reason)) between 1 and 1000),
 changed_by uuid not null references auth.users(id),changed_at timestamptz not null default statement_timestamp(),
 primary key(project_id,id)
);
create index people_lifecycle_actor on public.portal_people_lifecycle(changed_by);
create table public.portal_people_lifecycle_requests (
 id uuid primary key,project_id uuid not null references public.portal_projects(id),actor_id uuid not null references auth.users(id),
 command jsonb not null,receipt jsonb not null,created_at timestamptz not null default statement_timestamp()
);
create index people_lifecycle_requests_project on public.portal_people_lifecycle_requests(project_id,created_at);
create index people_lifecycle_requests_actor on public.portal_people_lifecycle_requests(actor_id);
create table public.portal_people_lifecycle_audit (
 project_id uuid not null references public.portal_projects(id),id uuid not null,revision integer not null,
 data jsonb not null,actor_id uuid not null references auth.users(id),
 request_id uuid not null references public.portal_people_lifecycle_requests(id) deferrable initially deferred,
 created_at timestamptz not null default statement_timestamp(),primary key(project_id,id,revision)
);
create index people_lifecycle_audit_actor on public.portal_people_lifecycle_audit(actor_id);
create index people_lifecycle_audit_request on public.portal_people_lifecycle_audit(request_id);
do $$declare table_name text;begin
 foreach table_name in array array['portal_people_lifecycle','portal_people_lifecycle_requests','portal_people_lifecycle_audit'] loop
  execute format('alter table public.%I enable row level security',table_name);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',table_name);
  execute format('grant select,insert on public.%I to portal_foundation_executor',table_name);
  -- Only checked private routines can run as this NOLOGIN/NOBYPASSRLS role.
  -- Calling access_can here would recurse through access_person_deleted.
  execute format('create policy lifecycle_executor on public.%I to portal_foundation_executor using(true) with check(true)',table_name);
 end loop;
end $$;
grant update(kind,revision,deleted,previous_status,reason,changed_by,changed_at) on public.portal_people_lifecycle to portal_foundation_executor;

do $$declare original_role text:=current_user;begin
 set local role portal_foundation_executor;
 execute $ddl$create or replace function portal_private.access_person_deleted(p_project uuid,p_person uuid)
 returns boolean language sql stable security invoker set search_path='' set row_security=on as
 'select exists(select 1 from public.portal_people_lifecycle where project_id=p_project and id=p_person and deleted)';$ddl$;
 execute format('set local role %I',original_role);
end $$;

-- Old clients cannot edit or reactivate a deleted directory record. Lifecycle
-- transitions use ordinary row changes before setting / after clearing the flag.
create function portal_private.lifecycle_people_guard() returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
 if portal_private.access_person_deleted(new.project_id,new.id) then
  raise exception using errcode='23514',message='deleted person requires explicit restore';
 end if;
 return new;
end;$$;
create trigger people_lifecycle_guard before insert or update on public.portal_people_records for each row execute function portal_private.lifecycle_people_guard();
create function portal_private.lifecycle_operations_guard() returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
 if new.entity='learner' and portal_private.access_person_deleted(new.project_id,new.id) then
  raise exception using errcode='23514',message='deleted learner requires explicit restore';
 elsif new.entity='enrollment' and new.data->>'status' in ('active','waitlisted') and portal_private.access_person_deleted(new.project_id,(new.data->>'learnerId')::uuid) then
  raise exception using errcode='23514',message='deleted learner cannot receive enrollment';
 elsif new.entity='movement' and new.data->>'kind'='issue' and new.data->>'learnerId' is not null and portal_private.access_person_deleted(new.project_id,(new.data->>'learnerId')::uuid) then
  raise exception using errcode='23514',message='deleted learner cannot receive goods';
 end if;
 return new;
end;$$;
create trigger operations_people_lifecycle_guard before insert or update on public.portal_operations_records for each row execute function portal_private.lifecycle_operations_guard();
create function portal_private.lifecycle_assignment_guard() returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
 if new.instructor_id is not null and portal_private.access_person_deleted(new.project_id,new.instructor_id) then
  raise exception using errcode='23514',message='deleted instructor cannot receive assignment';
 end if;
 return new;
end;$$;
create trigger assignment_people_lifecycle_guard before insert or update on public.portal_people_assignments for each row execute function portal_private.lifecycle_assignment_guard();

create function portal_private.lifecycle_record(p public.portal_people_lifecycle) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',p.id,'kind',p.kind,'revision',p.revision,'deleted',p.deleted,'previousStatus',p.previous_status,'reason',p.reason,'changedBy',p.changed_by,'changedAt',p.changed_at);
$$;
create function portal_private.lifecycle_lock(p_project uuid,p_actor uuid,p_write boolean) returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
begin
 if p_project is null or p_actor is null or p_actor is distinct from portal_private.foundation_actor() then raise exception using errcode='42501',message='lifecycle authentication changed';end if;
 -- The account boundary verifies confirmed/non-banned Auth users and preserves
 -- legacy membership -> project versus managed project -> account lock order.
 perform portal_private.access_lock(p_project,p_write);
end;$$;

-- A checked delete permission may end dependent enrollment without granting the
-- caller general write permission. These private helpers preserve normal Ops and
-- People audit/receipt formats; they are never granted to API roles.
create function portal_private.lifecycle_ops_save(p_project uuid,p_actor uuid,p_parent uuid,p_old public.portal_operations_records,p_data jsonb)
 returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare child uuid:=portal_private.people_child(p_parent,'lifecycle-ops:'||p_old.entity||':'||p_old.id::text);body jsonb;receipt jsonb;next_revision integer;begin
 if p_old.id is null or p_old.project_id<>p_project or p_old.entity not in ('learner','enrollment') or not portal_private.ops_data(p_old.entity,p_data) then raise exception using errcode='22023',message='invalid lifecycle dependent record';end if;
 update public.portal_operations_records set data=p_data,revision=revision+1,updated_by=p_actor,updated_at=statement_timestamp() where project_id=p_project and entity=p_old.entity and id=p_old.id and revision=p_old.revision returning revision into next_revision;
 if next_revision is null then raise exception using errcode='40001',message='lifecycle dependent revision changed';end if;
 body:=jsonb_build_object('type','save','entity',p_old.entity,'id',p_old.id,'expectedRevision',p_old.revision,'data',p_data);
 receipt:=jsonb_build_object('contractVersion','operations-ledger-1','requestId',child,'id',p_old.id,'revision',next_revision,'importedCount',0);
 insert into public.portal_operations_requests(id,project_id,actor_id,command,receipt) values(child,p_project,p_actor,body,receipt);
 insert into public.portal_operations_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project,p_old.entity,p_old.id,next_revision,p_data,p_actor,child);
end;$$;
create function portal_private.lifecycle_people_save(p_project uuid,p_actor uuid,p_parent uuid,p_id uuid,p_kind text,p_expected integer,p_base_expected integer,p_data jsonb)
 returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare child uuid:=portal_private.people_child(p_parent,'lifecycle-person:'||p_id::text);body jsonb;receipt jsonb;next_revision integer;begin
 if not portal_private.people_data(p_project,p_kind,p_data) then raise exception using errcode='22023',message='invalid lifecycle person data';end if;
 if p_expected=0 then
  insert into public.portal_people_records(project_id,id,kind,data,source,revision,updated_by) values(p_project,p_id,p_kind,p_data,null,1,p_actor) returning revision into next_revision;
 else
  update public.portal_people_records set data=p_data,revision=revision+1,updated_by=p_actor,updated_at=statement_timestamp() where project_id=p_project and id=p_id and kind=p_kind and revision=p_expected returning revision into next_revision;
 end if;
 if next_revision is null then raise exception using errcode='40001',message='lifecycle person revision changed';end if;
 body:=jsonb_build_object('type','savePerson','id',p_id,'kind',p_kind,'expectedRevision',p_expected,'expectedBaseRevision',p_base_expected,'data',p_data);
 receipt:=jsonb_build_object('contractVersion','people-directory-1','requestId',child,'id',p_id,'revision',next_revision,'imported',0,'skipped',0,'unresolved',0);
 insert into public.portal_people_requests(id,project_id,actor_id,command,receipt) values(child,p_project,p_actor,body,receipt);
 insert into public.portal_people_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project,p_kind,p_id,next_revision,p_data,p_actor,child);
end;$$;

create function portal_private.lifecycle_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare can_instructors boolean;can_learners boolean;begin
 perform portal_private.lifecycle_lock(p_project_id,p_expected_actor_id,false);
 can_instructors:=portal_private.access_can(p_project_id,'instructors','read');can_learners:=portal_private.access_can(p_project_id,'learners','read');
 if not(can_instructors or can_learners) then raise exception using errcode='42501',message='lifecycle directory access required';end if;
 if (select count(*) from public.portal_people_lifecycle where project_id=p_project_id)>10000 then raise exception using errcode='54000',message='lifecycle snapshot limit';end if;
 return jsonb_build_object('contractVersion','people-lifecycle-1','projectId',p_project_id,'records',coalesce((select jsonb_agg(portal_private.lifecycle_record(l) order by l.kind,l.id) from public.portal_people_lifecycle l where l.project_id=p_project_id and ((l.kind='instructor' and can_instructors) or (l.kind='learner' and can_learners))),'[]'::jsonb));
end;$$;
create function portal_private.lifecycle_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a uuid:=portal_private.foundation_actor();prior public.portal_people_lifecycle_requests;life public.portal_people_lifecycle;p public.portal_people_records;b public.portal_operations_records;e public.portal_operations_records;acc public.portal_access_accounts;
 op text;doc uuid;person_kind text;expected integer;person_expected integer;base_expected integer;body jsonb;previous text;next_revision integer;ended integer:=0;revoked integer:=0;receipt jsonb;next_life public.portal_people_lifecycle;
begin
 if p_request_id is null then raise exception using errcode='42501',message='lifecycle request identity required';end if;
 perform portal_private.lifecycle_lock(p_project_id,p_expected_actor_id,true);
 if not portal_private.ops_keys(p_command,array['type','id','kind','expectedRevision','expectedPersonRevision','expectedBaseRevision','reason']) or octet_length(p_command::text)>16384 or not coalesce(p_command->>'type' in ('delete','restore') and portal_private.ops_uuid(p_command->'id') and p_command->>'kind' in ('instructor','learner') and portal_private.ops_integer(p_command->'expectedRevision',0,999999) and portal_private.ops_integer(p_command->'expectedPersonRevision',0,999999) and portal_private.ops_text(p_command->'reason',1000,true),false) then raise exception using errcode='22023',message='invalid lifecycle command';end if;
 op:=p_command->>'type';doc:=(p_command->>'id')::uuid;person_kind:=p_command->>'kind';expected:=(p_command->>'expectedRevision')::integer;person_expected:=(p_command->>'expectedPersonRevision')::integer;
 if (person_kind='learner' and not coalesce(portal_private.ops_integer(p_command->'expectedBaseRevision',1,999999),false)) or (person_kind='instructor' and p_command->'expectedBaseRevision' is distinct from 'null'::jsonb) then raise exception using errcode='22023',message='invalid lifecycle base revision';end if;
 base_expected:=(p_command->>'expectedBaseRevision')::integer;
 if not portal_private.access_can(p_project_id,case person_kind when 'instructor' then 'instructors' else 'learners' end,'delete') then raise exception using errcode='42501',message='directory delete permission required';end if;
 select * into prior from public.portal_people_lifecycle_requests where id=p_request_id;
 if prior.id is not null then
  if prior.project_id<>p_project_id or prior.actor_id<>a or prior.command<>p_command then raise exception using errcode='40001',message='lifecycle request identity reused';end if;
  return prior.receipt;
 end if;
 select * into p from public.portal_people_records where project_id=p_project_id and id=doc for update;
 if person_kind='learner' then select * into b from public.portal_operations_records where project_id=p_project_id and entity='learner' and id=doc for update;end if;
 if (p.id is null and (person_kind<>'learner' or b.id is null or person_expected<>0)) or (p.id is not null and (p.kind<>person_kind or p.revision<>person_expected)) or (person_kind='learner' and (b.id is null or b.revision<>base_expected)) then raise exception using errcode='40001',message='lifecycle person or base revision conflict';end if;
 select * into life from public.portal_people_lifecycle where project_id=p_project_id and id=doc for update;
 if (expected=0 and life.id is not null) or (expected>0 and (life.id is null or life.revision<>expected)) or (life.id is not null and life.kind<>person_kind) then raise exception using errcode='40001',message='lifecycle state revision conflict';end if;
 if (op='delete' and coalesce(life.deleted,false)) or (op='restore' and not coalesce(life.deleted,false)) then raise exception using errcode='40001',message='lifecycle transition already changed';end if;
 body:=coalesce(p.data,portal_private.people_empty());
 if person_kind='learner' then body:=body||jsonb_build_object('name',b.data->>'name','phone',b.data->>'phone','guardianName',b.data->>'guardianName','guardianPhone',b.data->>'guardianPhone','status',b.data->>'status','notes',b.data->>'notes');end if;
 previous:=case when op='delete' then body->>'status' else life.previous_status end;
 next_revision:=coalesce(life.revision,0)+1;
 if op='restore' then
  -- Restore clears the flag inside this same transaction before guarded writes.
  update public.portal_people_lifecycle set deleted=false,revision=next_revision,reason=p_command->>'reason',changed_by=a,changed_at=statement_timestamp() where project_id=p_project_id and id=doc;
 end if;
 body:=jsonb_set(body,'{status}',to_jsonb(case when op='delete' then 'inactive'::text else previous end));
 perform portal_private.lifecycle_people_save(p_project_id,a,p_request_id,doc,person_kind,person_expected,base_expected,body);
 if person_kind='learner' then
  perform portal_private.lifecycle_ops_save(p_project_id,a,p_request_id,b,jsonb_set(b.data,'{status}',to_jsonb(case when op='delete' then 'inactive'::text else previous end)));
  if op='delete' then
   for e in select * from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and data->>'learnerId'=doc::text and data->>'status' in ('active','waitlisted') order by id for update loop
    perform portal_private.lifecycle_ops_save(p_project_id,a,p_request_id,e,jsonb_set(e.data,'{status}','"withdrawn"'::jsonb));ended:=ended+1;
   end loop;
  end if;
 elsif op='delete' then
  for acc in select * from public.portal_access_accounts where project_id=p_project_id and instructor_id=doc and status<>'revoked' order by user_id for update loop
   update public.portal_access_accounts set status='revoked',revision=revision+1,updated_by=a,updated_at=statement_timestamp() where project_id=p_project_id and user_id=acc.user_id returning * into acc;
   insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project_id,'account',acc.user_id,acc.revision,to_jsonb(acc),a,p_request_id);revoked:=revoked+1;
  end loop;
 end if;
 if op='delete' then
  if expected=0 then
   if (select count(*) from public.portal_people_lifecycle where project_id=p_project_id)>=10000 then raise exception using errcode='54000',message='lifecycle snapshot limit';end if;
   insert into public.portal_people_lifecycle(project_id,id,kind,revision,deleted,previous_status,reason,changed_by) values(p_project_id,doc,person_kind,next_revision,true,previous,p_command->>'reason',a);
  else update public.portal_people_lifecycle set deleted=true,revision=next_revision,previous_status=previous,reason=p_command->>'reason',changed_by=a,changed_at=statement_timestamp() where project_id=p_project_id and id=doc;end if;
 end if;
 select * into next_life from public.portal_people_lifecycle where project_id=p_project_id and id=doc;
 receipt:=jsonb_build_object('contractVersion','people-lifecycle-1','requestId',p_request_id,'id',doc,'revision',next_revision,'endedEnrollments',ended,'revokedAccounts',revoked);
 insert into public.portal_people_lifecycle_requests(id,project_id,actor_id,command,receipt) values(p_request_id,p_project_id,a,p_command,receipt);
 insert into public.portal_people_lifecycle_audit(project_id,id,revision,data,actor_id,request_id) values(p_project_id,doc,next_revision,portal_private.lifecycle_record(next_life),a,p_request_id);
 return receipt;
 exception when unique_violation then raise exception using errcode='40001',message='lifecycle identity conflict';
end;$$;
create function public.portal_people_lifecycle_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.lifecycle_read(p_project_id,p_expected_actor_id);$$;
create function public.portal_people_lifecycle_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.lifecycle_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
do $$declare f record;entry boolean;original_role text:=current_user;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,10)='lifecycle_') or (n.nspname='public' and p.proname in ('portal_people_lifecycle_read','portal_people_lifecycle_command')) loop execute format('alter function %s owner to portal_foundation_executor',f.signature);end loop;
 set local role portal_foundation_executor;
 for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,10)='lifecycle_') or (n.nspname='public' and p.proname in ('portal_people_lifecycle_read','portal_people_lifecycle_command')) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  entry:=f.proname in ('lifecycle_read','lifecycle_command','portal_people_lifecycle_read','portal_people_lifecycle_command');
  if entry then execute format('grant execute on function %s to authenticated',f.signature);end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'lifecycle function ACL postcondition failed';end if;
 end loop;
 execute format('set local role %I',original_role);
end $$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

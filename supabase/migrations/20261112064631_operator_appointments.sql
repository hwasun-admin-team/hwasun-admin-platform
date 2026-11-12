-- Institution-wide operator appointments. No identities or grants are seeded.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create table public.portal_operator_records(
 project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),
 name text not null check(length(name) between 1 and 120),status text not null check(status in ('active','revoked')),
 revision integer not null check(revision between 1 and 1000000),source_account jsonb,
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default statement_timestamp(),primary key(project_id,user_id));
create index operator_records_user on public.portal_operator_records(user_id,project_id);
create index operator_records_updater on public.portal_operator_records(updated_by);
create table public.portal_operator_commands(
 project_id uuid not null references public.portal_projects(id),id uuid not null,actor_id uuid not null references auth.users(id),
 command jsonb not null,receipt jsonb not null,created_at timestamptz not null default statement_timestamp(),primary key(project_id,id));
create index operator_commands_actor on public.portal_operator_commands(actor_id);
create table public.portal_operator_audit(
 project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),revision integer not null,
 actor_id uuid not null references auth.users(id),request_id uuid not null,data jsonb not null,created_at timestamptz not null default statement_timestamp(),primary key(project_id,user_id,revision));
create index operator_audit_actor on public.portal_operator_audit(actor_id);
create index operator_audit_request on public.portal_operator_audit(project_id,request_id);
do $$declare t text;begin foreach t in array array['records','commands','audit'] loop
 execute format('alter table public.portal_operator_%I enable row level security',t);
 execute format('revoke all on public.portal_operator_%I from public,anon,authenticated,service_role',t);
 execute format('grant select,insert on public.portal_operator_%I to portal_foundation_executor',t);
 execute format('create policy operator_executor on public.portal_operator_%I to portal_foundation_executor using(true) with check(true)',t);
end loop;end $$;
grant update(name,status,revision,source_account,updated_by,updated_at) on public.portal_operator_records to portal_foundation_executor;
grant insert,delete,update(role) on public.portal_memberships to portal_foundation_executor;
create policy operator_membership_mutation on public.portal_memberships to portal_foundation_executor using(true) with check(true);
grant delete on public.portal_access_accounts,public.portal_foundation_operators,public.portal_hr_roles to portal_foundation_executor;
create policy operator_foundation_lookup on public.portal_foundation_operators for select to portal_foundation_executor using(true);
grant select,insert,delete,update(enabled) on public.portal_leave_managers to portal_foundation_executor;
create policy operator_leave_manager_mutation on public.portal_leave_managers to portal_foundation_executor using(true) with check(true);
grant select on public.portal_leave_approvers to portal_foundation_executor;
create policy operator_leave_approver_lookup on public.portal_leave_approvers for select to portal_foundation_executor using(true);

-- Employment history belongs to the person/project, rather than to a current
-- authorization row. Removing membership must not delete or strand this history.
do $$declare c record;begin
 for c in select conname from pg_constraint where contype='f' and conrelid='public.portal_hr_profiles'::regclass and confrelid='public.portal_memberships'::regclass loop
  execute format('alter table public.portal_hr_profiles drop constraint %I',c.conname);
 end loop;
 alter table public.portal_hr_profiles add constraint operator_hr_profile_project_history foreign key(project_id) references public.portal_projects(id);
 alter table public.portal_hr_profiles add constraint operator_hr_profile_user_history foreign key(user_id) references auth.users(id);
 -- These rows already have independent Auth/project FKs. Preserve inactive
 -- signer configuration; active named duties must be reassigned before revoke.
 for c in select conname from pg_constraint where contype='f' and conrelid='public.portal_leave_approvers'::regclass and confrelid='public.portal_memberships'::regclass loop
  execute format('alter table public.portal_leave_approvers drop constraint %I',c.conname);
 end loop;
end $$;

create function portal_private.operator_pair(p_project uuid,p_user uuid) returns boolean
language sql stable security invoker set search_path='' set row_security=on as $$
 select exists(select 1 from public.portal_memberships m join public.portal_foundation_operators f using(project_id,user_id) where m.project_id=p_project and m.user_id=p_user and m.role='coordinator' and f.can_approve);
$$;
create function portal_private.operator_effective(p_project uuid,p_user uuid) returns boolean
language sql stable security invoker set search_path='' set row_security=on as $$
 select portal_private.access_verified(p_user) and portal_private.operator_pair(p_project,p_user);
$$;
create function portal_private.operator_reason(p jsonb) returns boolean language sql immutable security invoker set search_path='' as $$select jsonb_typeof(p)='string' and length(btrim(p#>>'{}')) between 1 and 1000;$$;
create function portal_private.operator_revision(p jsonb) returns boolean language sql immutable security invoker set search_path='' as $$select jsonb_typeof(p)='number' and (p#>>'{}') ~ '^(0|[1-9][0-9]{0,6})$' and (p#>>'{}')::numeric<=1000000;$$;
create function portal_private.operator_transition(p_project uuid,p_user uuid,p_status text) returns boolean language sql volatile security invoker set search_path='' set row_security=on as $$
 select exists(select 1 from public.portal_operator_records where project_id=p_project and user_id=p_user and status=p_status and xmin=((pg_current_xact_id()::text::numeric % 4294967296)::text)::xid);
$$;
create function portal_private.operator_account_floor(p_project uuid,p_user uuid,p_source jsonb) returns integer language sql stable security invoker set search_path='' set row_security=on as $$
 select greatest(coalesce((p_source->>'revision')::integer,0),coalesce((select max(revision) from public.portal_access_audit where project_id=p_project and entity='account' and id=p_user),0));
$$;

-- The older enrollment helper parsed auth.users at runtime. Reuse the already
-- bound, narrow Auth lookup rather than widening Auth namespace privileges.
do $operator_enrollment$declare original_role text:=current_user;begin
 set local role portal_foundation_executor;
 create or replace function portal_private.foundation_enroll_member(p_project uuid,p_target uuid,p_role text) returns void
 language plpgsql volatile security invoker set search_path='' set row_security=on as $body$
 begin
  if p_target is null or p_role is null or p_role not in ('developer','reviewer') or not portal_private.access_verified(p_target) then raise exception using errcode='42501',message='verified target account required';end if;
  if portal_private.foundation_enrollment_authority(p_project) then
   begin insert into public.portal_memberships(project_id,user_id,role) values(p_project,p_target,p_role);exception when unique_violation then null;end;
  end if;
 end;$body$;
 execute format('set local role %I',original_role);
end $operator_enrollment$;

-- Protect the same invariant when an older foundation API or a privileged
-- maintenance operation changes the underlying rows. No client table DML added.
create function portal_private.operator_last_guard() returns trigger language plpgsql security definer set search_path='' set row_security=on as $$
begin
 if tg_table_name='portal_memberships' then
  if old.role<>'coordinator' then return case when tg_op='DELETE' then old else new end;end if;
  if tg_op='UPDATE' and new.project_id=old.project_id and new.user_id=old.user_id and new.role='coordinator' then return new;end if;
 else
  if not old.can_approve then return case when tg_op='DELETE' then old else new end;end if;
  if tg_op='UPDATE' and new.project_id=old.project_id and new.user_id=old.user_id and new.can_approve then return new;end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(old.project_id::text,0));
 if portal_private.operator_pair(old.project_id,old.user_id) then
 if portal_private.access_verified(old.user_id) and not exists(
  select 1 from public.portal_memberships m join public.portal_foundation_operators f using(project_id,user_id)
  where m.project_id=old.project_id and m.user_id<>old.user_id and m.role='coordinator' and f.can_approve and portal_private.access_verified(m.user_id)
 ) then raise exception using errcode='23514',message='last verified full operator must remain';end if;
 -- Only the checked atomic revocation can prepare this protected transition.
 -- Older per-module APIs must not leave a hidden half-operator behind.
 if not portal_private.operator_transition(old.project_id,old.user_id,'revoked') then raise exception using errcode='23514',message='use operator administration to revoke full authority atomically';end if;
 end if;
 return case when tg_op='DELETE' then old else new end;
end;$$;
create trigger operator_last_membership_guard before update of project_id,user_id,role or delete on public.portal_memberships for each row execute function portal_private.operator_last_guard();
create trigger operator_last_foundation_guard before update of project_id,user_id,can_approve or delete on public.portal_foundation_operators for each row execute function portal_private.operator_last_guard();

create function portal_private.operator_gain_guard() returns trigger language plpgsql security definer set search_path='' set row_security=on as $$
declare gaining boolean;begin
 if tg_table_name='portal_memberships' then
  gaining:=new.role='coordinator' and exists(select 1 from public.portal_foundation_operators where project_id=new.project_id and user_id=new.user_id and can_approve);
  if tg_op='UPDATE' and old.role='coordinator' and old.project_id=new.project_id and old.user_id=new.user_id then return new;end if;
 else
  gaining:=new.can_approve and exists(select 1 from public.portal_memberships where project_id=new.project_id and user_id=new.user_id and role='coordinator');
  if tg_op='UPDATE' and old.can_approve and old.project_id=new.project_id and old.user_id=new.user_id then return new;end if;
  -- Preserve the original empty-project bootstrap, which only appoints the
  -- verified coordinator calling it and grants no identity/signature duties.
  if gaining and new.user_id=portal_private.foundation_actor() and portal_private.access_verified(new.user_id) and not exists(select 1 from public.portal_foundation_operators where project_id=new.project_id) then return new;end if;
 end if;
 if gaining and not portal_private.operator_transition(new.project_id,new.user_id,'active') then raise exception using errcode='23514',message='use operator administration to appoint full authority atomically';end if;
 return new;
end;$$;
create trigger operator_membership_gain_guard before insert or update of project_id,user_id,role on public.portal_memberships for each row execute function portal_private.operator_gain_guard();
create trigger operator_foundation_gain_guard before insert or update of project_id,user_id,can_approve on public.portal_foundation_operators for each row execute function portal_private.operator_gain_guard();

create function portal_private.operator_institution_role_guard() returns trigger language plpgsql security definer set search_path='' set row_security=on as $$
declare p uuid;u uuid;valid boolean;begin
 if tg_op='DELETE' then p:=old.project_id;u:=old.user_id;valid:=false;
 else
  if tg_op='UPDATE' and (new.project_id<>old.project_id or new.user_id<>old.user_id) and portal_private.operator_pair(old.project_id,old.user_id) then raise exception using errcode='23514',message='change full operator authority from operator administration';end if;
  p:=new.project_id;u:=new.user_id;
  if tg_table_name='portal_hr_roles' then valid:=new.hr and new.admin;else valid:=new.enabled;end if;
 end if;
 if not valid and portal_private.operator_pair(p,u) then raise exception using errcode='23514',message='full operator institutional rights must remain until operator revocation';end if;
 return case when tg_op='DELETE' then old else new end;
end;$$;
create trigger operator_hr_role_guard before insert or update or delete on public.portal_hr_roles for each row execute function portal_private.operator_institution_role_guard();
create trigger operator_leave_manager_guard before insert or update or delete on public.portal_leave_managers for each row execute function portal_private.operator_institution_role_guard();

-- Repointing the history FK must not loosen the existing live staff-registration
-- rule in the legacy HR API.
create function portal_private.operator_hr_profile_membership_guard() returns trigger language plpgsql security definer set search_path='' set row_security=on as $$begin
 if not exists(select 1 from public.portal_memberships where project_id=new.project_id and user_id=new.user_id and role in ('coordinator','developer','reviewer')) then raise exception using errcode='23514',message='active HR profile registration requires project membership';end if;
 return new;
end;$$;
create trigger operator_hr_profile_membership_guard before insert or update of project_id,user_id on public.portal_hr_profiles for each row execute function portal_private.operator_hr_profile_membership_guard();

create function portal_private.operator_admin_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor uuid:=portal_private.foundation_actor();begin
 if actor is null or actor is distinct from p_expected_actor_id or not portal_private.operator_effective(p_project_id,actor) then raise exception using errcode='42501',message='verified full operator required';end if;
 perform portal_private.access_lock(p_project_id,false);
 if not portal_private.operator_effective(p_project_id,actor) then raise exception using errcode='42501',message='operator authority changed';end if;
 return jsonb_build_object('contractVersion','operator-admin-1','projectId',p_project_id,
 'operators',coalesce((select jsonb_agg(jsonb_build_object('userId',m.user_id,'email',coalesce(portal_private.access_auth_lookup(m.user_id)->>'email',''),'name',left(coalesce(r.name,nullif(portal_private.access_auth_lookup(m.user_id)->>'email',''),m.user_id::text),120),'revision',coalesce(r.revision,0)) order by m.user_id)
  from public.portal_memberships m left join public.portal_operator_records r using(project_id,user_id) where m.project_id=p_project_id and portal_private.operator_effective(m.project_id,m.user_id)),'[]'::jsonb),
 'candidates',coalesce((select jsonb_agg(candidate order by candidate->>'name',candidate->>'userId') from (
  select jsonb_build_object('userId',a.user_id,'email',coalesce(portal_private.access_auth_lookup(a.user_id)->>'email',''),'name',a.name,'kind',a.kind,'status',a.status,'revision',a.revision,'operatorRevision',coalesce(r.revision,0),'source','managed') candidate
  from public.portal_access_accounts a left join public.portal_operator_records r using(project_id,user_id) where a.project_id=p_project_id and a.kind='staff' and a.status='active' and portal_private.access_verified(a.user_id)
  union all select jsonb_build_object('userId',m.user_id,'email',coalesce(portal_private.access_auth_lookup(m.user_id)->>'email',''),'name',left(coalesce(r.name,nullif(portal_private.access_auth_lookup(m.user_id)->>'email',''),m.user_id::text),120),'kind','staff','status','active','revision',0,'operatorRevision',coalesce(r.revision,0),'source','legacy')
  from public.portal_memberships m left join public.portal_operator_records r using(project_id,user_id) where m.project_id=p_project_id and m.role in ('coordinator','developer','reviewer') and portal_private.access_verified(m.user_id) and not portal_private.operator_effective(m.project_id,m.user_id) and not exists(select 1 from public.portal_access_accounts a where a.project_id=m.project_id and a.user_id=m.user_id)
 ) candidates),'[]'::jsonb));
end;$$;

create function portal_private.operator_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor uuid:=portal_private.foundation_actor();typ text;target uuid;previous public.portal_operator_commands;entry public.portal_operator_records;account public.portal_access_accounts;next_revision integer;display_name text;receipt jsonb;before_record jsonb;institution_before jsonb;cancelled_requests jsonb;source_record jsonb;legacy_role text;restore_revision integer;begin
 if actor is null or actor is distinct from p_expected_actor_id or not portal_private.access_verified(actor) then raise exception using errcode='42501',message='verified authenticated account required';end if;
 if p_project_id is null or p_request_id is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>6000 then raise exception using errcode='22023',message='invalid operator command';end if;
 select * into previous from public.portal_operator_commands where project_id=p_project_id and id=p_request_id;
 if found then
  if previous.actor_id<>actor or previous.command<>p_command then raise exception using errcode='40001',message='operator request identity reused';end if;
  return previous.receipt;
 end if;
 if not portal_private.operator_effective(p_project_id,actor) then raise exception using errcode='42501',message='full operator required';end if;
 typ:=p_command->>'type';
 if typ='appointOperator' then
  if not portal_private.ops_keys(p_command,array['type','userId','expectedAccountRevision','expectedOperatorRevision','reason']) or not portal_private.operator_reason(p_command->'reason') or not portal_private.operator_revision(p_command->'expectedAccountRevision') or not portal_private.operator_revision(p_command->'expectedOperatorRevision') then raise exception using errcode='22023',message='invalid operator appointment';end if;
 elsif typ='revokeOperator' then
  if not portal_private.ops_keys(p_command,array['type','userId','expectedRevision','reason']) or not portal_private.operator_reason(p_command->'reason') or not portal_private.operator_revision(p_command->'expectedRevision') then raise exception using errcode='22023',message='invalid operator revocation';end if;
 else raise exception using errcode='22023',message='unsupported operator command';end if;
 begin target:=(p_command->>'userId')::uuid;exception when others then raise exception using errcode='22023',message='invalid operator identity';end;
 if target is null then raise exception using errcode='22023',message='operator identity required';end if;

 -- Existing leave commands take their advisory before membership SHARE. Other
 -- legacy APIs take an actor membership row lock before 0/12. Lock all member
 -- rows first, in stable order and with FK-compatible NO KEY UPDATE, so they can
 -- finish before the authority transition takes 0/12. No client locks widened.
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,194857));
 perform 1 from public.portal_memberships where project_id=p_project_id order by user_id for no key update;
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,0));
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,12));
 if not portal_private.access_verified(actor) then raise exception using errcode='42501',message='verified authenticated account required';end if;
 select * into previous from public.portal_operator_commands where project_id=p_project_id and id=p_request_id;
 if found then
  if previous.actor_id<>actor or previous.command<>p_command then raise exception using errcode='40001',message='operator request identity reused';end if;
  return previous.receipt;
 end if;
 if not portal_private.operator_effective(p_project_id,actor) then raise exception using errcode='42501',message='operator authority changed';end if;
 select * into entry from public.portal_operator_records where project_id=p_project_id and user_id=target for update;
 before_record:=case when found then to_jsonb(entry) else null end;
 if coalesce(entry.revision,0)>=1000000 then raise exception using errcode='54000',message='operator revision exhausted';end if;
 next_revision:=coalesce(entry.revision,0)+1;
 if typ='appointOperator' then
  if coalesce(entry.revision,0)<>(p_command->>'expectedOperatorRevision')::integer then raise exception using errcode='40001',message='operator appointment changed';end if;
  select * into account from public.portal_access_accounts where project_id=p_project_id and user_id=target for update;
  if not portal_private.access_verified(target) then raise exception using errcode='23514',message='verified appointment target required';end if;
  if (p_command->>'expectedAccountRevision')::integer=0 then
   select role into legacy_role from public.portal_memberships where project_id=p_project_id and user_id=target;
   if account.user_id is not null then raise exception using errcode='40001',message='appointment source changed';end if;
   if legacy_role is null or legacy_role not in ('coordinator','developer','reviewer') or portal_private.operator_effective(p_project_id,target) then raise exception using errcode='23514',message='verified eligible legacy membership required';end if;
   source_record:=jsonb_build_object('legacyRole',legacy_role);
   display_name:=left(coalesce(entry.name,nullif(portal_private.access_auth_lookup(target)->>'email',''),target::text),120);
  else
   if account.user_id is null or account.kind<>'staff' or account.status<>'active' then raise exception using errcode='23514',message='verified active staff account required';end if;
   if account.revision<>(p_command->>'expectedAccountRevision')::integer then raise exception using errcode='40001',message='staff account changed';end if;
   if exists(select 1 from public.portal_memberships where project_id=p_project_id and user_id=target) then raise exception using errcode='23514',message='target already has legacy membership';end if;
   source_record:=to_jsonb(account);display_name:=account.name;
  end if;
  if portal_private.operator_account_floor(p_project_id,target,source_record)>=1000000 or coalesce(entry.revision,0)>=999999 then raise exception using errcode='54000',message='appointment must reserve a revocation revision';end if;
  insert into public.portal_operator_records(project_id,user_id,name,status,revision,source_account,updated_by) values(p_project_id,target,display_name,'active',next_revision,source_record,actor)
   on conflict(project_id,user_id) do update set name=excluded.name,status=excluded.status,revision=excluded.revision,source_account=excluded.source_account,updated_by=excluded.updated_by,updated_at=statement_timestamp();
  if account.user_id is not null then delete from public.portal_access_accounts where project_id=p_project_id and user_id=target;end if;
  insert into public.portal_memberships(project_id,user_id,role) values(p_project_id,target,'coordinator') on conflict(project_id,user_id) do update set role='coordinator';
  insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values(p_project_id,target,true,actor) on conflict(project_id,user_id) do update set can_approve=true;
  select jsonb_build_object('hr',coalesce((select jsonb_agg(to_jsonb(h)) from public.portal_hr_roles h where h.project_id=p_project_id),'[]'::jsonb),'leaveManagers',coalesce((select jsonb_agg(to_jsonb(l)) from public.portal_leave_managers l where l.project_id=p_project_id),'[]'::jsonb)) into institution_before;
  -- All pre-existing full operators had the empty-workspace bootstrap ability.
  -- Materialize that same institution authority alongside the new appointment,
  -- rather than letting the first inserted manager lock the original owner out.
  insert into public.portal_hr_roles(project_id,user_id,hr,admin)
   select m.project_id,m.user_id,true,true from public.portal_memberships m where m.project_id=p_project_id and portal_private.operator_effective(m.project_id,m.user_id)
   on conflict(project_id,user_id) do update set hr=true,admin=true;
  insert into public.portal_leave_managers(project_id,user_id,enabled,granted_by)
   select m.project_id,m.user_id,true,actor from public.portal_memberships m where m.project_id=p_project_id and portal_private.operator_effective(m.project_id,m.user_id)
   on conflict(project_id,user_id) do update set enabled=true;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'revision',revision)),'[]'::jsonb) into cancelled_requests from public.portal_access_link_requests where project_id=p_project_id and user_id=target and status='pending';
  update public.portal_access_link_requests set status='cancelled',reason='전체관리자 임명으로 명부 연결 신청을 종료했습니다.',revision=revision+1,updated_at=statement_timestamp() where project_id=p_project_id and user_id=target and status='pending';
 else
  if coalesce(entry.revision,0)<>(p_command->>'expectedRevision')::integer then raise exception using errcode='40001',message='operator state changed';end if;
  if not portal_private.operator_effective(p_project_id,target) then raise exception using errcode='23514',message='current full operator target required';end if;
  if exists(select 1 from public.portal_leave_approvers where project_id=p_project_id and user_id=target and enabled) then raise exception using errcode='23514',message='reassign active named approver duties before revoking operator';end if;
  if not exists(select 1 from public.portal_memberships m where m.project_id=p_project_id and m.user_id<>target and portal_private.operator_effective(m.project_id,m.user_id)) then raise exception using errcode='23514',message='last verified full operator must remain';end if;
  restore_revision:=portal_private.operator_account_floor(p_project_id,target,entry.source_account)+1;
  if restore_revision>1000000 then raise exception using errcode='54000',message='staff restoration revision exhausted';end if;
  display_name:=left(coalesce(entry.name,nullif(portal_private.access_auth_lookup(target)->>'email',''),target::text),120);
  insert into public.portal_operator_records(project_id,user_id,name,status,revision,source_account,updated_by) values(p_project_id,target,display_name,'revoked',next_revision,null,actor)
   on conflict(project_id,user_id) do update set name=excluded.name,status=excluded.status,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=statement_timestamp();
  delete from public.portal_foundation_operators where project_id=p_project_id and user_id=target;
  delete from public.portal_hr_roles where project_id=p_project_id and user_id=target;
  delete from public.portal_leave_managers where project_id=p_project_id and user_id=target;
  delete from public.portal_memberships where project_id=p_project_id and user_id=target;
  insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values(p_project_id,target,display_name,'staff','active',null,portal_private.access_none(),restore_revision,actor);
 end if;
 receipt:=jsonb_build_object('contractVersion','operator-admin-1','projectId',p_project_id,'requestId',p_request_id,'userId',target,'revision',next_revision,'type',typ,'status',case when typ='appointOperator' then 'active' else 'revoked' end);
 insert into public.portal_operator_audit(project_id,user_id,revision,actor_id,request_id,data) values(p_project_id,target,next_revision,actor,p_request_id,jsonb_build_object('command',p_command,'before',before_record,'sourceAccount',source_record,'institutionBefore',institution_before,'cancelledLinkRequests',cancelled_requests,'receipt',receipt));
 insert into public.portal_operator_commands(project_id,id,actor_id,command,receipt) values(p_project_id,p_request_id,actor,p_command,receipt);
 return receipt;
end;$$;

create function public.portal_operator_admin(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql volatile security invoker set search_path='' set statement_timeout='30s' as $$select portal_private.operator_admin_read(p_project_id,p_expected_actor_id);$$;
create function public.portal_operator_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' set statement_timeout='30s' as $$select portal_private.operator_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;

do $operator_acl$declare original_role text:=current_user;f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and p.proname like 'operator_%' or n.nspname='public' and p.proname in ('portal_operator_admin','portal_operator_command') loop
  execute format('alter function %s owner to portal_foundation_executor',f.signature);
 end loop;
 set local role portal_foundation_executor;
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and p.proname like 'operator_%' or n.nspname='public' and p.proname in ('portal_operator_admin','portal_operator_command') loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
 end loop;
 grant execute on function public.portal_operator_admin(uuid,uuid),public.portal_operator_command(uuid,uuid,uuid,jsonb),portal_private.operator_admin_read(uuid,uuid),portal_private.operator_command(uuid,uuid,uuid,jsonb) to authenticated;
 execute format('set local role %I',original_role);
end $operator_acl$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

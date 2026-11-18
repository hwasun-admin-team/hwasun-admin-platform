-- Verified email creates only an application, never membership or permissions.
-- Old exact account readers stay available to tabs opened before this release.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
-- Column-only Auth access; do not widen the managed auth namespace ACL.
grant select(raw_user_meta_data) on auth.users to portal_foundation_executor;
alter table public.portal_access_link_requests
 add column signup_kind text not null default 'instructor' check(signup_kind in ('instructor','staff','volunteer')),
 add column request_source text not null default 'manual' check(request_source in ('manual','verified_signup'));

create function portal_private.access_signup_trim(p_value text) returns text
language sql immutable security invoker set search_path='' as $$
 select btrim(p_value,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
$$;
create function portal_private.access_signup_text(p_value jsonb,p_maximum integer) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare units integer;begin
 if not coalesce(portal_private.ops_text(p_value,p_maximum,true),false) or (p_value#>>'{}') ~ '[\x00-\x1f\x7f-\x9f]' then return false;end if;
 select coalesce(sum(case when ascii(c)>65535 then 2 else 1 end),0) into units from regexp_split_to_table(p_value#>>'{}','') c;
 return units<=p_maximum and portal_private.access_signup_trim(p_value#>>'{}')<>'';
end;$$;
create function portal_private.access_signup_profile(p_metadata jsonb) returns jsonb
language plpgsql immutable security invoker set search_path='' as $$
declare profile jsonb:=p_metadata->'onboarding_profile';name text;phone text;code text;begin
 if jsonb_typeof(profile) is distinct from 'object' or octet_length(profile::text)>32768 or profile->'schemaVersion' is distinct from '1'::jsonb
  or jsonb_typeof(profile->'name') is distinct from 'string' or jsonb_typeof(profile->'phone') is distinct from 'string'
  or coalesce(profile->>'kind' not in ('instructor','staff','volunteer'),true) then return null;end if;
 name:=portal_private.access_signup_trim(profile->>'name');phone:=portal_private.access_signup_trim(profile->>'phone');
 if not coalesce(portal_private.access_signup_text(to_jsonb(name),120) and portal_private.access_signup_text(to_jsonb(phone),80),false) then return null;end if;
 if phone !~ '^[0-9+ .()-]+$' then return null;end if;
 phone:=portal_private.access_phone(phone);
 if phone !~ '^0[0-9]{8,10}$' then return null;end if;
 -- An explicitly present but invalid hint is not a missing hint. It must
 -- never fall back to some other institution or the viewing administrator.
 if jsonb_typeof(profile->'institutionCode')='string' and length(profile->>'institutionCode')<=40 and profile->>'institutionCode' ~ '^[a-z][a-z0-9-]{1,39}$' then code:=profile->>'institutionCode';end if;
 return jsonb_build_object('name',name,'phone',phone,'kind',profile->>'kind','hasHint',profile?'institutionCode','institutionCode',code);
end;$$;
-- Definition-time binding follows access_auth_lookup: the executor has only
-- named Auth columns, and still does not need namespace USAGE at runtime.
create function portal_private.access_signup_auth_profiles(p_user uuid default null)
returns table(user_id uuid,metadata jsonb,verified boolean)
language sql volatile security invoker set search_path='' set row_security=on
begin atomic
 select id,raw_user_meta_data,email_confirmed_at is not null and deleted_at is null and not coalesce(is_anonymous,false)
  and (banned_until is null or banned_until<=statement_timestamp()) and coalesce(email,'')<>''
 from auth.users where p_user is null or id=p_user;
end;
create function portal_private.access_signup_enqueue(p_user uuid) returns uuid
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare auth_row record;profile jsonb;institution public.portal_access_institutions;q public.portal_access_link_requests;request_id uuid;receipt jsonb;begin
 if p_user is null then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user::text,185511));
 select * into auth_row from portal_private.access_signup_auth_profiles(p_user);
 if not found or not coalesce(auth_row.verified,false) then return null;end if;
 profile:=portal_private.access_signup_profile(auth_row.metadata);
 if profile is null then return null;end if;
 -- Any existing disposition wins, including another project's explicit
 -- application, rejection, cancellation, suspended account or prior approval.
 if exists(select 1 from public.portal_memberships where user_id=p_user)
  or exists(select 1 from public.portal_access_accounts where user_id=p_user)
  or exists(select 1 from public.portal_access_link_requests where user_id=p_user) then return null;end if;
 if (profile->>'hasHint')::boolean then
  if profile->>'institutionCode' is null then return null;end if;
  select * into institution from public.portal_access_institutions where enabled and code=profile->>'institutionCode';
 else
  if (select count(*) from public.portal_access_institutions where enabled)<>1 then return null;end if;
  select * into institution from public.portal_access_institutions where enabled;
 end if;
 if institution.project_id is null then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended(institution.project_id::text,0));
 if not exists(select 1 from public.portal_access_institutions where project_id=institution.project_id and enabled and code=institution.code)
  or (not (profile->>'hasHint')::boolean and (select count(*) from public.portal_access_institutions where enabled)<>1) then return null;end if;
 -- Recheck after the project lock against concurrent explicit requests or grants.
 if exists(select 1 from public.portal_memberships where user_id=p_user)
  or exists(select 1 from public.portal_access_accounts where user_id=p_user)
  or exists(select 1 from public.portal_access_link_requests where user_id=p_user)
  or (select count(*) from public.portal_access_link_requests where project_id=institution.project_id)>=10000 then return null;end if;
 insert into public.portal_access_link_requests(id,project_id,user_id,name,phone,status,revision,signup_kind,request_source)
  values(gen_random_uuid(),institution.project_id,p_user,profile->>'name',profile->>'phone','pending',1,profile->>'kind','verified_signup') returning * into q;
 request_id:=gen_random_uuid();
 receipt:=jsonb_build_object('contractVersion','account-access-1','requestId',request_id,'id',q.id,'revision',1);
 insert into public.portal_access_commands(id,project_id,actor_id,command,receipt) values(request_id,q.project_id,p_user,jsonb_build_object('type','verifiedSignup','requestId',q.id,'signupKind',q.signup_kind),receipt);
 insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(q.project_id,'linkRequest',q.id,1,to_jsonb(q),p_user,request_id);
 return q.id;
end;$$;
create function portal_private.access_signup_auth_changed() returns trigger
language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
 if tg_table_schema<>'auth' or tg_table_name<>'users' then raise exception 'unexpected verified signup trigger source';end if;
 begin
  perform portal_private.access_signup_enqueue(new.id);
 exception when others then
  -- A queue outage must not roll back a successful email verification. The
  -- actor-verified opt-in entry retries it; no contact details go into logs.
  raise log 'verified signup queue retry required (SQLSTATE %)',sqlstate;
 end;
 return new;
end;$$;
create trigger access_verified_signup_queue after insert or update of email_confirmed_at,raw_user_meta_data on auth.users
 for each row when(new.email_confirmed_at is not null) execute function portal_private.access_signup_auth_changed();

create function portal_private.access_signup_permissions(p_preset text) returns jsonb
language plpgsql immutable security invoker set search_path='' as $$
declare permissions jsonb:=portal_private.access_none();category text;begin
 if p_preset='education' then
  foreach category in array array['programs','learners','enrollments'] loop permissions:=jsonb_set(permissions,array[category],jsonb_build_object('read',true,'write',true,'delete',false));end loop;
  permissions:=jsonb_set(jsonb_set(permissions,'{instructors,read}','true'),'{documents,read}','true');
 elsif p_preset='admin' then
  permissions:=jsonb_set(permissions,'{inventory}',jsonb_build_object('read',true,'write',true,'delete',false));
  permissions:=jsonb_set(jsonb_set(permissions,'{instructors,read}','true'),'{documents,read}','true');
 elsif p_preset='volunteer' then permissions:=jsonb_set(permissions,'{programs,read}','true');
 else raise exception using errcode='22023',message='explicit signup permission preset required';end if;
 return permissions;
end;$$;
-- Preserve kind/source even for a legacy approval entrypoint, which previously
-- assumed every request was an instructor request. A failed guard rolls back
-- that entrypoint's account write as well as its request status change.
create function portal_private.access_signup_request_guard() returns trigger
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare account public.portal_access_accounts;begin
 if new.signup_kind<>old.signup_kind or new.request_source<>old.request_source then raise exception using errcode='23514',message='signup application purpose is immutable';end if;
 if old.status='pending' and new.status='approved' then
  if not exists(select 1 from public.portal_access_institutions where project_id=new.project_id and enabled) then raise exception using errcode='42501',message='enabled signup institution required';end if;
  if old.signup_kind<>'instructor' then
   select * into account from public.portal_access_accounts where project_id=new.project_id and user_id=new.user_id;
   if account.user_id is null or account.kind<>'staff' or account.status<>'active' then raise exception using errcode='23514',message='signup kind requires its explicit approval workflow';end if;
   if old.signup_kind='volunteer' and account.permissions<>portal_private.access_signup_permissions('volunteer') then raise exception using errcode='23514',message='volunteer approval is limited to program reading';end if;
  end if;
 end if;
 return new;
end;$$;
create trigger access_signup_request_guard before update on public.portal_access_link_requests
 for each row execute function portal_private.access_signup_request_guard();
create function portal_private.access_signup_entry(p_expected_actor_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor uuid:=portal_private.foundation_actor();result jsonb;begin
 if actor is null or actor is distinct from p_expected_actor_id or not portal_private.access_verified(actor) then raise exception using errcode='42501',message='verified authenticated account required';end if;
 perform portal_private.access_signup_enqueue(actor);
 result:=portal_private.access_entry(actor);
 return jsonb_set(result,'{requests}',coalesce((select jsonb_agg(r.value||jsonb_build_object('signupKind',q.signup_kind,'source',q.request_source) order by r.n)
  from jsonb_array_elements(result->'requests') with ordinality r(value,n) join public.portal_access_link_requests q on q.id=(r.value->>'id')::uuid and q.user_id=actor),'[]'::jsonb));
end;$$;
create function portal_private.access_signup_admin(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb;begin
 result:=portal_private.access_admin_read(p_project,p_actor);
 return jsonb_set(result,'{requests}',coalesce((select jsonb_agg(r.value||jsonb_build_object('signupKind',q.signup_kind,'source',q.request_source,'candidateIds',case when q.signup_kind='instructor' then r.value->'candidateIds' else '[]'::jsonb end) order by r.n)
  from jsonb_array_elements(result->'requests') with ordinality r(value,n) join public.portal_access_link_requests q on q.id=(r.value->>'id')::uuid and q.project_id=p_project),'[]'::jsonb));
end;$$;
create function portal_private.access_signup_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor uuid:=portal_private.foundation_actor();project uuid:=p_project_id;operation text;prior public.portal_access_commands;
 institution public.portal_access_institutions;q public.portal_access_link_requests;account public.portal_access_accounts;
 profile jsonb;preset text;child jsonb;result jsonb;receipt jsonb;child_request uuid;
begin
 operation:=p_command->>'type';
 if operation not in ('requestSignup','approveSignup','rejectSignup') or operation is null then return portal_private.access_command(p_project_id,p_expected_actor_id,p_request_id,p_command);end if;
 if actor is null or actor is distinct from p_expected_actor_id or p_request_id is null or not portal_private.access_verified(actor) then raise exception using errcode='42501',message='verified account required';end if;
 if jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>32768 then raise exception using errcode='22023',message='invalid signup command';end if;
 if operation='requestSignup' then
  select * into prior from public.portal_access_commands where id=p_request_id;
  if found then
   if prior.actor_id<>actor or prior.command<>p_command or (project is not null and project<>prior.project_id) then raise exception using errcode='40001',message='account request identity reused';end if;
   return prior.receipt;
  end if;
  if not portal_private.ops_keys(p_command,array['type','institutionCode','name','phone','kind']) or not coalesce(portal_private.ops_text(p_command->'institutionCode',40,true),false) or p_command->>'institutionCode' !~ '^[a-z][a-z0-9-]{1,39}$' then raise exception using errcode='22023',message='invalid signup request';end if;
  profile:=portal_private.access_signup_profile(jsonb_build_object('onboarding_profile',jsonb_build_object('schemaVersion',1,'name',p_command->'name','phone',p_command->'phone','kind',p_command->'kind')));
  if profile is null then raise exception using errcode='22023',message='valid signup name phone and kind required';end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,185511));
  select * into institution from public.portal_access_institutions where enabled and code=p_command->>'institutionCode';
  if institution.project_id is null or (project is not null and project<>institution.project_id) then raise exception using errcode='42501',message='institution request unavailable';end if;
  project:=institution.project_id;perform pg_advisory_xact_lock(hashtextextended(project::text,0));
  if not exists(select 1 from public.portal_access_institutions where project_id=project and enabled and code=p_command->>'institutionCode') then raise exception using errcode='42501',message='institution request unavailable';end if;
  if exists(select 1 from public.portal_memberships where project_id=project and user_id=actor) then raise exception using errcode='23514',message='legacy members cannot request a managed account';end if;
  if profile->>'kind'<>'instructor' and exists(select 1 from public.portal_access_accounts where project_id=project and user_id=actor) then raise exception using errcode='23514',message='existing account requires its existing administrator workflow';end if;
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
 if operation='requestSignup' then
  if (select count(*) from public.portal_access_link_requests where user_id=actor)>=1000 or (select count(*) from public.portal_access_link_requests where project_id=project)>=10000 then raise exception using errcode='54000',message='connection request limit';end if;
  select * into q from public.portal_access_link_requests where project_id=project and user_id=actor and status='pending' for update;
  if found then
   if q.signup_kind<>profile->>'kind' or portal_private.access_name(q.name)<>portal_private.access_name(profile->>'name') or portal_private.access_phone(q.phone)<>profile->>'phone' then raise exception using errcode='23514',message='cancel pending request before replacing identity or purpose';end if;
  else
   insert into public.portal_access_link_requests(id,project_id,user_id,name,phone,status,revision,signup_kind,request_source)
    values(gen_random_uuid(),project,actor,profile->>'name',profile->>'phone','pending',1,profile->>'kind','manual') returning * into q;
   insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(project,'linkRequest',q.id,1,to_jsonb(q),actor,p_request_id);
  end if;
 else
  if not coalesce(portal_private.ops_uuid(p_command->'requestId') and portal_private.ops_integer(p_command->'expectedRevision',1,999999),false) then raise exception using errcode='22023',message='signup request identity and revision required';end if;
  select * into q from public.portal_access_link_requests where project_id=project and id=(p_command->>'requestId')::uuid for update;
  if q.id is null or q.status<>'pending' or q.revision<>(p_command->>'expectedRevision')::integer then raise exception using errcode='40001',message='signup application changed';end if;
  if operation='rejectSignup' then
   if not portal_private.ops_keys(p_command,array['type','requestId','expectedRevision','reason']) or not coalesce(portal_private.ops_text(p_command->'reason',1000,true),false) then raise exception using errcode='22023',message='signup rejection reason required';end if;
   child_request:=md5('signup-rejection:'||p_request_id::text)::uuid;
   child:=portal_private.access_command(project,actor,child_request,p_command||jsonb_build_object('type','rejectLink'));
   select * into q from public.portal_access_link_requests where id=q.id;
  else
   if not portal_private.ops_keys(p_command,array['type','requestId','expectedRevision','preset','instructorId','expectedInstructorRevision','expectedAccountRevision']) or not coalesce(portal_private.ops_integer(p_command->'expectedAccountRevision',0,999999),false) then raise exception using errcode='22023',message='invalid signup approval';end if;
   if not portal_private.access_verified(q.user_id) or not exists(select 1 from public.portal_access_institutions where project_id=project and enabled) then raise exception using errcode='42501',message='verified applicant and enabled institution required';end if;
   preset:=p_command->>'preset';
   if (q.signup_kind='staff' and coalesce(preset not in ('education','admin'),true)) or (q.signup_kind='volunteer' and preset is distinct from 'volunteer') or (q.signup_kind='instructor' and preset is distinct from 'instructor') then raise exception using errcode='23514',message='explicit preset must match the signup purpose';end if;
   child_request:=md5('signup-approval:'||p_request_id::text)::uuid;
   if q.signup_kind='instructor' then
    child:=portal_private.access_command(project,actor,child_request,jsonb_build_object('type','approveLink','requestId',q.id,'expectedRevision',q.revision,'instructorId',p_command->'instructorId','expectedInstructorRevision',p_command->'expectedInstructorRevision','expectedAccountRevision',p_command->'expectedAccountRevision'));
    select * into q from public.portal_access_link_requests where id=q.id;
   else
    if p_command->'instructorId' is distinct from 'null'::jsonb or p_command->'expectedInstructorRevision' is distinct from 'null'::jsonb then raise exception using errcode='23514',message='non-instructor signup cannot link an instructor';end if;
    -- This workflow approves new applicants, never replaces a concurrent grant,
    -- suspended account or previously approved account's existing permissions.
    if p_command->'expectedAccountRevision'<>'0'::jsonb or exists(select 1 from public.portal_access_accounts where project_id=project and user_id=q.user_id) then raise exception using errcode='40001',message='existing account changed; use its administrator workflow';end if;
    child:=portal_private.access_command(project,actor,child_request,jsonb_build_object('type','saveAccount','userId',q.user_id,'expectedRevision',0,'name',q.name,'kind','staff','status','active','instructorId',null,'permissions',portal_private.access_signup_permissions(preset)));
    update public.portal_access_link_requests set status='approved',reason='',revision=revision+1,updated_at=statement_timestamp() where id=q.id returning * into q;
    insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(project,'linkRequest',q.id,q.revision,to_jsonb(q),actor,p_request_id);
   end if;
   insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(project,'signupApproval',q.id,q.revision,jsonb_build_object('signupKind',q.signup_kind,'preset',preset,'accountKind',case when q.signup_kind='instructor' then 'instructor' else 'staff' end,'applicantId',q.user_id),actor,p_request_id);
  end if;
 end if;
 receipt:=jsonb_build_object('contractVersion','account-access-1','requestId',p_request_id,'id',q.id,'revision',q.revision);
 insert into public.portal_access_commands(id,project_id,actor_id,command,receipt) values(p_request_id,project,actor,p_command,receipt);
 return receipt;
 exception when unique_violation then raise exception using errcode='40001',message='signup identity conflict';
end;$$;

create function public.portal_account_entry(p_expected_actor_id uuid,p_include_signups boolean) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$begin
 if p_include_signups is null then raise exception using errcode='22023',message='signup projection must be explicit';end if;
 if p_include_signups then return portal_private.access_signup_entry(p_expected_actor_id);end if;
 return portal_private.access_entry(p_expected_actor_id);
end;$$;
create function public.portal_account_admin(p_project_id uuid,p_expected_actor_id uuid,p_include_signups boolean) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$begin
 if p_include_signups is null then raise exception using errcode='22023',message='signup projection must be explicit';end if;
 if p_include_signups then return portal_private.access_signup_admin(p_project_id,p_expected_actor_id);end if;
 return portal_private.access_admin_read(p_project_id,p_expected_actor_id);
end;$$;
do $migration$declare f record;entry boolean;original_role text:=current_user;auth_acl aclitem[];source record;begin
 select nspacl into auth_acl from pg_namespace where nspname='auth';
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,14)='access_signup_') or p.oid in ('public.portal_account_entry(uuid,boolean)'::regprocedure,'public.portal_account_admin(uuid,uuid,boolean)'::regprocedure) loop execute format('alter function %s owner to portal_foundation_executor',f.signature);end loop;
 set local role portal_foundation_executor;
 execute $definition$create or replace function public.portal_account_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $body$select portal_private.access_signup_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$body$;$definition$;
 for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,14)='access_signup_') or p.oid in ('public.portal_account_entry(uuid,boolean)'::regprocedure,'public.portal_account_admin(uuid,uuid,boolean)'::regprocedure,'public.portal_account_command(uuid,uuid,uuid,jsonb)'::regprocedure) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  entry:=f.proname in ('access_signup_entry','access_signup_admin','access_signup_command','portal_account_entry','portal_account_admin','portal_account_command');
  if entry then execute format('grant execute on function %s to authenticated',f.signature);end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'verified signup function ACL postcondition failed';end if;
 end loop;
 -- Backfill only valid verified signup profiles, with exactly the same routing
 -- and disposition safeguards as future Auth confirmations. No role is seeded.
 for source in select user_id from portal_private.access_signup_auth_profiles() where verified order by user_id loop perform portal_private.access_signup_enqueue(source.user_id);end loop;
 execute format('set local role %I',original_role);
 if (select nspacl from pg_namespace where nspname='auth') is distinct from auth_acl then raise exception 'verified signup must not change the Auth namespace ACL';end if;
end;$migration$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

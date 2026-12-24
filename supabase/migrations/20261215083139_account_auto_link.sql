-- The signup queue stores the original application; the client cannot supply
-- names, phone numbers, directory IDs, roles, institutions or permission bits.
begin;
select set_config('auto_link.migrator',current_user,true);
create role portal_signup_matcher nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant portal_signup_matcher,portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema portal_private to portal_signup_matcher,portal_foundation_executor;
grant usage on schema public to portal_signup_matcher;
grant create on schema public to portal_foundation_executor;

-- No broader pre-approval visibility for the shared portal executor. Isolate
-- directory matching under a separate read-only role with no public entrypoint.
grant select(project_id,id,kind,data,revision) on public.portal_people_records to portal_signup_matcher;
grant select(project_id,id,deleted) on public.portal_people_lifecycle to portal_signup_matcher;
grant select(project_id,id,data,revision,account_user_id,archived_at) on public.portal_staff_directory_records to portal_signup_matcher;
create policy signup_instructor_match on public.portal_people_records for select to portal_signup_matcher
  using(kind='instructor' and data->>'status'='active');
create policy signup_deleted_instructor on public.portal_people_lifecycle for select to portal_signup_matcher
  using(kind='instructor' and deleted);
create policy signup_staff_match on public.portal_staff_directory_records for select to portal_signup_matcher
  using(archived_at is null and data->>'status'='active');

-- Auth phone confirmation, when present, is independent of the self-declared
-- signup phone. Bind Auth columns at definition time, as in access_auth_lookup.
grant select(phone,phone_confirmed_at) on auth.users to portal_foundation_executor;
create function portal_private.auto_link_phone(p_user uuid) returns text
language sql stable security invoker set search_path='' set row_security=on
begin atomic
  select case when phone ~ '^82[1-9][0-9]{7,9}$' then '+'||phone else phone end
  from auth.users where id=p_user and phone_confirmed_at is not null;
end;
alter function portal_private.auto_link_phone(uuid) owner to portal_foundation_executor;
set local role portal_foundation_executor;
revoke all on function portal_private.auto_link_phone(uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.foundation_actor(),portal_private.access_name(text),portal_private.access_phone(text)
  to portal_signup_matcher;

set local role portal_signup_matcher;
create function portal_private.auto_link_candidate(
  p_actor uuid,p_project uuid,p_kind text,p_name text,p_phone text,p_email text,p_confirmed_phone text
) returns table(roster_id uuid,roster_revision integer)
language sql stable security definer set search_path='' set row_security=on as $$
  with roster as (
    select 'instructor' as kind,r.id,r.revision,r.data,
      coalesce(r.data->>'engagementType','')<>'internal'
      and coalesce(nullif(r.data->>'startDate','')<=today.local_day,true)
      and coalesce(nullif(r.data->>'endDate','')>=today.local_day,true) as eligible
    from public.portal_people_records r
    cross join (select to_char(statement_timestamp() at time zone 'Asia/Seoul','YYYY-MM-DD') as local_day) today
    where r.project_id=p_project and r.kind='instructor' and r.data->>'status'='active'
      and not exists(select 1 from public.portal_people_lifecycle d where d.project_id=r.project_id and d.id=r.id and d.deleted)
    union all
    select 'staff',s.id,s.revision,s.data,
      s.account_user_id is null and coalesce(nullif(s.data->>'hireDate','')<=to_char(statement_timestamp() at time zone 'Asia/Seoul','YYYY-MM-DD'),true)
    from public.portal_staff_directory_records s
    where s.project_id=p_project and s.archived_at is null and s.data->>'status'='active'
  ), contacts as (
    select id,revision,kind,eligible,
      portal_private.access_name(data->>'name') as roster_name,
      portal_private.access_phone(data->>'phone') as roster_phone,
      lower(nullif(btrim(data->>'email'),'')) as roster_email
    from roster
  ), matches as (
    select *,count(*) over() as match_count from contacts
    where roster_name=portal_private.access_name(p_name) and roster_phone=p_phone
  )
  select id,revision from matches
  where p_actor=portal_private.foundation_actor() and match_count=1 and kind=p_kind and eligible
    -- A shared contact does not establish control of a unique identity.
    and ((roster_email=lower(p_email) and (select count(*) from contacts where roster_email=lower(p_email))=1)
      or (p_confirmed_phone=p_phone and (select count(*) from contacts where roster_phone=p_phone)=1));
$$;
revoke all on function portal_private.auto_link_candidate(uuid,uuid,text,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.auto_link_candidate(uuid,uuid,text,text,text,text,text) to portal_foundation_executor;

set local role portal_foundation_executor;
create function portal_private.account_auto_link(p_expected_actor_id uuid,p_confirmation text) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor uuid:=portal_private.foundation_actor();
  waiting constant jsonb:='{"status":"waiting"}';
  project uuid;
  application public.portal_access_link_requests;
  identity_row jsonb;
  verified_phone text;
  candidate record;
  confirmation text;
  account public.portal_access_accounts;
  command_id uuid:=gen_random_uuid();
  receipt jsonb;
begin
  if actor is null or actor is distinct from p_expected_actor_id or not portal_private.access_verified(actor) then
    raise exception using errcode='42501',message='verified signup account required';
  end if;
  -- Same lock order as signup, account grants, roster edits and tester grants.
  perform pg_advisory_xact_lock(hashtextextended(actor::text,185511));
  select q.project_id into project from public.portal_access_link_requests q
    join public.portal_access_institutions i on i.project_id=q.project_id
    where q.user_id=actor and q.request_source='verified_signup' and q.status='pending'
      and q.signup_kind in ('staff','instructor') and i.enabled and i.code='hwasun';
  if project is null then return waiting; end if;
  perform pg_advisory_xact_lock(hashtextextended(project::text,0));
  perform pg_advisory_xact_lock(hashtextextended(project::text,136));
  perform pg_advisory_xact_lock(hashtextextended(actor::text,185512));
  select * into application from public.portal_access_link_requests q
    where q.user_id=actor and q.project_id=project and q.request_source='verified_signup'
      and q.status='pending' and q.revision=1 and q.signup_kind in ('staff','instructor') for update;
  if not found or application.phone !~ '^0[0-9]{8,10}$'
    or not exists(select 1 from public.portal_access_institutions where project_id=project and enabled and code='hwasun')
    or exists(select 1 from public.portal_access_link_requests where user_id=actor and id<>application.id)
    or exists(select 1 from public.portal_memberships where user_id=actor)
    or exists(select 1 from public.portal_access_accounts where user_id=actor)
    or exists(select 1 from public.portal_operator_records where user_id=actor)
    or exists(select 1 from portal_private.inventory_tester_accounts where user_id=actor)
    or (select count(*) from public.portal_access_accounts where project_id=project)>=10000 then
    return waiting;
  end if;

  identity_row:=portal_private.access_auth_lookup(actor);
  if identity_row->>'verified' is distinct from 'true' or coalesce(btrim(identity_row->>'email'),'')='' then
    return waiting;
  end if;
  verified_phone:=portal_private.access_phone(portal_private.auto_link_phone(actor));
  select * into candidate from portal_private.auto_link_candidate(actor,project,application.signup_kind,
    application.name,application.phone,identity_row->>'email',verified_phone);
  if not found or exists(select 1 from public.portal_access_accounts
      where project_id=project and instructor_id=candidate.roster_id)
    or exists(select 1 from public.portal_access_audit h where h.project_id=project and (
      (h.entity='account' and (h.id=actor or h.data->>'instructor_id'=candidate.roster_id::text))
      or (h.entity='signupApproval' and h.data->>'rosterId'=candidate.roster_id::text))) then
    return waiting;
  end if;

  -- Bind the confirmation to this actor, signup and exact directory version.
  -- Confirmation is never sufficient on its own: every guard runs again.
  confirmation:=encode(sha256(convert_to(jsonb_build_array(actor,project,application.id,application.revision,
    application.signup_kind,candidate.roster_id,candidate.roster_revision,identity_row->>'email',verified_phone)::text,'UTF8')),'hex');
  if p_confirmation is null then
    return jsonb_build_object('status','match','kind',application.signup_kind,'name',application.name,'confirmation',confirmation);
  end if;
  if p_confirmation<>confirmation then return waiting; end if;

  -- Instructor reads stay scoped to assigned programs. A staff match activates
  -- the staff baseline only. HR links and team/data grants remain separate.
  insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
    values(project,actor,application.name,application.signup_kind,'active',
      case when application.signup_kind='instructor' then candidate.roster_id end,
      case when application.signup_kind='instructor' then portal_private.access_teacher_defaults() else portal_private.access_none() end,
      1,actor) returning * into account;
  update public.portal_access_link_requests set status='approved',revision=revision+1,updated_at=statement_timestamp()
    where id=application.id returning * into application;
  receipt:=jsonb_build_object('status','linked','projectId',project);
  insert into public.portal_access_commands(id,project_id,actor_id,command,receipt)
    values(command_id,project,actor,jsonb_build_object('type','autoLink','requestId',application.id),receipt);
  insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values
    (project,'account',actor,account.revision,to_jsonb(account),actor,command_id),
    (project,'linkRequest',application.id,application.revision,to_jsonb(application),actor,command_id),
    (project,'signupApproval',application.id,application.revision,jsonb_build_object(
      'signupKind',application.signup_kind,'preset',application.signup_kind,'accountKind',account.kind,'applicantId',actor,
      'method','autoLink','rosterId',candidate.roster_id,'rosterRevision',candidate.roster_revision),actor,command_id);
  return receipt;
exception when unique_violation then return waiting;
end;
$$;

create function public.portal_account_auto_link(p_expected_actor_id uuid,p_confirmation text default null) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select portal_private.account_auto_link(p_expected_actor_id,p_confirmation);
$$;
revoke all on function portal_private.account_auto_link(uuid,text),public.portal_account_auto_link(uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.account_auto_link(uuid,text),public.portal_account_auto_link(uuid,text) to authenticated;
do $$ begin execute format('set local role %I',current_setting('auto_link.migrator')); end; $$;
revoke create on schema public,portal_private from portal_foundation_executor;
revoke create on schema portal_private from portal_signup_matcher;
grant portal_signup_matcher,portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

-- Journal duty is independent of operator powers. An administrator must
-- explicitly authorize the linked pair, then assign individual instructors
-- through the existing revision-checked RPC. No new public mutation endpoint.
begin;
create table portal_private.journal_operator_duties (
  project_id uuid not null,
  staff_id uuid not null,
  user_id uuid not null,
  granted_at timestamptz not null default statement_timestamp(),
  primary key(project_id,user_id),
  unique(project_id,staff_id),
  foreign key(project_id,staff_id) references public.portal_staff_directory_records(project_id,id) on delete cascade,
  foreign key(project_id,user_id) references public.portal_foundation_operators(project_id,user_id) on delete cascade
);
alter table portal_private.journal_operator_duties enable row level security;
revoke all on portal_private.journal_operator_duties from public,anon,authenticated,service_role;
grant select(project_id,staff_id,user_id) on portal_private.journal_operator_duties to portal_signup_matcher;
create policy journal_duty_match on portal_private.journal_operator_duties
  for select to portal_signup_matcher using (true);

-- Keep HR columns behind the existing restricted matcher. A stale, archived,
-- or re-linked staff record must not route work to a previous account.
do $enter$
declare membership record;
begin
  select set_option into membership from pg_auth_members where roleid='portal_signup_matcher'::regrole
    and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('journalmatcher.membership',case when membership.set_option then 'retain'
    when membership.set_option is false then 'restore' else 'absent' end,true);
  if membership.set_option is null then
    grant portal_signup_matcher to current_user with inherit false,set true;
  elsif not membership.set_option then
    grant portal_signup_matcher to current_user with set true;
  end if;
  if not has_schema_privilege('portal_signup_matcher','portal_private','create') then
    perform set_config('journalmatcher.revoke_create','yes',true);
    grant create on schema portal_private to portal_signup_matcher;
  end if;
end;
$enter$;
set local role portal_signup_matcher;
create function portal_private.journal_lead_link(p_project uuid)
returns table(id uuid,name text)
language sql stable security definer set search_path='' set row_security=on as $$
  select a.user_id,btrim(d.data->>'name')
  from portal_private.journal_operator_duties a
  join public.portal_staff_directory_records d
    on d.project_id=a.project_id and d.id=a.staff_id and d.account_user_id=a.user_id
  where a.project_id=p_project and d.archived_at is null and d.data->>'status'='active'
    and btrim(d.data->>'position')='교육팀장' and nullif(btrim(d.data->>'name'),'') is not null;
$$;
revoke all on function portal_private.journal_lead_link(uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.journal_lead_link(uuid) to portal_foundation_executor;
reset role;
do $leave$
begin
  if current_setting('journalmatcher.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_signup_matcher;
  end if;
  if current_setting('journalmatcher.membership')='absent' then
    revoke portal_signup_matcher from current_user;
  elsif current_setting('journalmatcher.membership')='restore' then
    grant portal_signup_matcher to current_user with set false;
  end if;
end;
$leave$;

do $enter$
declare membership record;
begin
  select set_option into membership from pg_auth_members where roleid='portal_foundation_executor'::regrole
    and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('journal.membership',case when membership.set_option then 'retain'
    when membership.set_option is false then 'restore' else 'absent' end,true);
  if membership.set_option is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not membership.set_option then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('journal.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;
-- The label below describes this duty in the picker only. Account permissions,
-- including the operator's review and approval scope, are left intact.
create function portal_private.journal_operator_candidates(p_project uuid)
returns table(id uuid,name text,role text)
language sql volatile security invoker set search_path='' set row_security=on as $$
  select d.id,d.name,'education-lead'::text
  from portal_private.journal_lead_link(p_project) d
  join public.portal_operator_records o on o.project_id=p_project and o.user_id=d.id and o.status='active'
  left join public.portal_role_page_settings s on s.project_id=p_project
  left join public.portal_role_page_operator_extras e on e.project_id=p_project and e.user_id=d.id
  where portal_private.operator_effective(p_project,d.id)
    and portal_private.role_page_role(p_project,d.id)='operator'
    and not ('education-journal'=any(portal_private.role_page_exception_choices_v4(s.blocked_pages,'operator')))
    and (e.pages ? 'education-journal'
      or 'education-journal'=any(portal_private.role_page_base_v2(s.policies,'operator',s.v2_policies,false))
      or 'education-journal'=any(portal_private.role_page_exception_choices_v4(s.role_exceptions,'operator'))
      or 'education-journal'=any(portal_private.role_page_explicit_v3(p_project,d.id,'operator')));
$$;
revoke all on function portal_private.journal_operator_candidates(uuid) from public,anon,authenticated,service_role;

create or replace function portal_private.journal_manager_candidates(p_project uuid)
returns table(id uuid,name text,role text)
language sql volatile security invoker set search_path='' set row_security=on as $$
  with staff as materialized (
    select a.user_id,a.name,a.personal_pages_only,portal_private.role_page_role(p_project,a.user_id) as staff_role
    from public.portal_access_accounts a
    where a.project_id=p_project and a.status='active' and a.kind='staff'
      and a.permissions->'programs'->>'read'='true' and a.permissions->'documents'->>'read'='true'
      and (a.permissions->'programs'->>'write'='true' or a.permissions->'documents'->>'write'='true')
  )
  select a.user_id,a.name,a.staff_role
  from staff a
  left join public.portal_role_page_settings s on s.project_id=p_project
  left join public.portal_role_page_extras e on e.project_id=p_project and e.user_id=a.user_id and e.identity_kind='staff'
  where a.staff_role in ('education-lead','education','admin','staff')
    and not ('education-journal'=any(portal_private.role_page_exception_choices_v4(s.blocked_pages,a.staff_role)))
    and (e.pages ? 'education-journal' or (not a.personal_pages_only and (
      'education-journal'=any(portal_private.role_page_base_v2(s.policies,a.staff_role,s.v2_policies,false))
      or 'education-journal'=any(portal_private.role_page_exception_choices_v4(s.role_exceptions,a.staff_role))
      or 'education-journal'=any(portal_private.role_page_explicit_v3(p_project,a.user_id,'staff'))
    )))
  union all
  select o.id,o.name,o.role from portal_private.journal_operator_candidates(p_project) o;
$$;

create or replace function portal_private.journal_scope(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare
  policy jsonb;
  teacher uuid;
  manager boolean:=false;
  approver boolean:=false;
  reviewer boolean:=false;
  assigned jsonb:='[]'::jsonb;
begin
  if p_project is null or p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode='42501',message='journal_actor';
  end if;
  -- Takes the shared institution lock and verifies active identity.
  policy:=portal_private.role_page_read_v5(p_project,p_actor,5);
  if policy ? 'workScope' or (policy->'allowedPages' ? 'education-journal') is not true then
    raise exception using errcode='42501',message='journal_page';
  end if;
  if policy->>'role'='instructor' and portal_private.access_instructor_active(p_project) then
    select instructor_id into teacher from public.portal_access_accounts
      where project_id=p_project and user_id=p_actor and kind='instructor' and status='active'
        and permissions->'programs'->>'read'='true' and permissions->'documents'->>'read'='true';
  elsif policy->>'role' in ('operator','deputy','education-lead','education','admin','staff') then
    approver:=portal_private.access_admin(p_project) is true and not exists (
      select from public.portal_operator_records where project_id=p_project and user_id=p_actor and status='revoked');
    manager:=(approver or portal_private.access_staff_active(p_project))
      and portal_private.access_can(p_project,'programs','read')
      and portal_private.access_can(p_project,'documents','read')
      and (portal_private.access_can(p_project,'programs','write')
           or portal_private.access_can(p_project,'documents','write'));
    reviewer:=approver or policy->>'role' in ('deputy','education-lead');
  end if;
  if teacher is null and manager is not true then
    raise exception using errcode='42501',message='journal_access';
  end if;
  -- Review rights alone never subscribe a supervisor. Revalidate the
  -- operator's eligibility on every read, including after a role change.
  if manager and (policy->>'role' in ('education-lead','education','admin','staff')
      or (approver and policy->>'role'='operator' and exists(
        select from portal_private.journal_operator_candidates(p_project) c where c.id=p_actor))) then
    select coalesce(jsonb_agg(a.instructor_id),'[]'::jsonb) into assigned
    from portal_private.journal_manager_current(p_project) a
    where a.manager_id=p_actor;
  end if;
  return jsonb_build_object('projectId',p_project,'actorId',p_actor,'instructorId',teacher,
    'canManage',manager,'canReview',reviewer or jsonb_array_length(assigned)>0,'canApprove',approver,
    'canAssignManagers',manager and reviewer and portal_private.access_can(p_project,'instructors','read'),
    'reviewAll',reviewer,'assignedInstructors',assigned);
end;
$$;

reset role;
do $leave$
begin
  if current_setting('journal.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('journal.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('journal.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

notify pgrst,'reload schema';
commit;

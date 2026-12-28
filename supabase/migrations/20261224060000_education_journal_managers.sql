-- One current manager per instructor. Every change, including an explicit
-- unassignment, advances the same append-only history. A staff account can be
-- deleted on promotion, so its historical UUID is not a live account FK.
begin;

create table portal_private.journal_manager_assignments (
  project_id uuid not null,
  instructor_id uuid not null,
  revision integer not null check(revision>0),
  manager_id uuid,
  assigned_by uuid not null,
  assigned_at timestamptz not null default statement_timestamp(),
  primary key(project_id,instructor_id,revision),
  foreign key(project_id,instructor_id) references public.portal_people_records(project_id,id)
);
alter table portal_private.journal_manager_assignments enable row level security;
revoke all on portal_private.journal_manager_assignments from public,anon,authenticated,service_role;
grant select,insert on portal_private.journal_manager_assignments to portal_foundation_executor;
create policy journal_manager_read on portal_private.journal_manager_assignments
  for select to portal_foundation_executor using (
    portal_private.access_operator(project_id) or portal_private.access_staff_active(project_id));
create policy journal_manager_write on portal_private.journal_manager_assignments
  for insert to portal_foundation_executor with check (
    assigned_by=portal_private.foundation_actor() and
    (portal_private.access_operator(project_id) or portal_private.access_staff_active(project_id)));

-- As in journal_workflow, own private RPCs with the restricted executor and
-- restore the migrator's original membership, including any SET FALSE.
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

-- Filter by recipient only AFTER selecting the latest change. Otherwise a
-- former manager could continue receiving notifications after reassignment.
create function portal_private.journal_manager_current(p_project uuid)
returns table(instructor_id uuid,manager_id uuid,revision integer)
language sql stable security invoker set search_path='' set row_security=on as $$
  select distinct on (a.instructor_id) a.instructor_id,a.manager_id,a.revision
  from portal_private.journal_manager_assignments a
  where a.project_id=p_project
  order by a.instructor_id,a.revision desc;
$$;

-- Evaluate the same menu and category gates for staff candidates without
-- calling actor-bound RPCs on their behalf. The candidate list never grants
-- page access, even to a deputy or staff account with an operator menu role.
create function portal_private.journal_manager_candidates(p_project uuid)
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
    )));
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
  -- Only a currently eligible staff member can act on a stored assignment.
  -- A supervisor retains existing review powers but receives no broadcast.
  if manager and policy->>'role' in ('education-lead','education','admin','staff') then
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

-- Internal scope keys are never taken from a client or included in a snapshot.
create function portal_private.journal_can_review(p_scope jsonb,p_instructor uuid)
returns boolean language sql immutable security invoker set search_path='' as $$
  select (p_scope->>'reviewAll'='true' or (p_scope->'assignedInstructors') ? p_instructor::text) is true;
$$;

create or replace function portal_private.journal_result(p_scope jsonb)
returns jsonb language sql volatile security invoker set search_path='' set row_security=on as $$
  with courses as materialized (
    select p.*,portal_private.journal_plan(p.program_data->>'notes') as plan
      from portal_private.journal_programs((p_scope->>'projectId')::uuid,(p_scope->>'instructorId')::uuid) p
  ), assignments as materialized (
    select a.* from portal_private.journal_manager_current((p_scope->>'projectId')::uuid) a
    where p_scope->>'canManage'='true' and portal_private.access_can((p_scope->>'projectId')::uuid,'instructors','read')
  ), candidates as materialized (
    select m.* from portal_private.journal_manager_candidates((p_scope->>'projectId')::uuid) m
    where p_scope->>'canAssignManagers'='true' or exists(select from assignments a where a.manager_id is not null)
  )
  select (p_scope-'reviewAll'-'assignedInstructors')||jsonb_build_object(
    'managers',case when p_scope->>'canAssignManagers'='true' then coalesce((
      select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'role',m.role) order by m.name,m.id)
      from candidates m),'[]'::jsonb) else '[]'::jsonb end,
    'programs',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.program_id,'instructorId',c.instructor_id,'assignmentRevision',c.assignment_revision,
      'revision',c.program_revision,'instructorName',c.instructor_name,'canWrite',c.instructor_id is not null,
      'assignedToMe',coalesce((p_scope->'assignedInstructors') ? c.instructor_id::text,false),
      'data',c.program_data||jsonb_build_object('instructorName',c.instructor_name,
        'notes',coalesce('학기 계획 강의 수: '||c.plan||'강','')),
      'attendanceByDate',coalesce((
        select jsonb_object_agg(s.session_date::text,
          (select count(*) from jsonb_each_text(s.marks) m where m.value='present'))
        from public.portal_attendance_sessions s where s.project_id=(p_scope->>'projectId')::uuid
          and s.program_id=c.program_id and s.confirmed
          and (c.program_data->'sessionDates' ? s.session_date::text or exists(
            select from portal_private.journal_lessons j where j.project_id=s.project_id and j.program_id=s.program_id
              and j.instructor_id=c.instructor_id and j.session_date=s.session_date))
      ),'{}'::jsonb)) order by c.program_data->>'weekday',c.program_data->>'startTime',c.program_id)
      from courses c),'[]'::jsonb),
    'journals',coalesce((select jsonb_agg(jsonb_build_object(
      'programId',j.program_id,'instructorId',j.instructor_id,'session',j.lesson,
      'sessionDate',j.session_date,'submittedByStaff',j.submitted_by_staff,
      'revision',j.revision,'status',j.status,'topic',j.topic,'content',j.content,'notes',j.notes,
      'photos',j.photos,'reason',j.reason,'updatedAt',j.updated_at,'submittedAt',j.submitted_at,
      'reviewedAt',j.reviewed_at,'approvedAt',j.approved_at,
      'canReview',portal_private.journal_can_review(p_scope,j.instructor_id) and j.saved_by<>(p_scope->>'actorId')::uuid
        and j.submitted_by is distinct from (p_scope->>'actorId')::uuid,
      'canApprove',p_scope->>'canApprove'='true' and j.saved_by<>(p_scope->>'actorId')::uuid
        and j.submitted_by is distinct from (p_scope->>'actorId')::uuid)
      order by j.program_id,j.lesson)
      from portal_private.journal_lessons j join courses c using(program_id,instructor_id)
      where j.project_id=(p_scope->>'projectId')::uuid),'[]'::jsonb),
    'instructors',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',i.data->>'name','linked',exists(
        select from public.portal_access_accounts a where a.project_id=i.project_id
        and a.instructor_id=i.id and a.kind='instructor' and a.status='active'))
      ||case when p_scope->>'canManage'='true' then jsonb_build_object(
        'managerId',m.id,'managerName',m.name,'managerRevision',coalesce(a.revision,0),
        'managerUnavailable',a.manager_id is not null and m.id is null) else '{}'::jsonb end
      order by i.data->>'name',i.id)
      from public.portal_people_records i
      left join assignments a on a.instructor_id=i.id
      left join candidates m on m.id=a.manager_id
      where i.project_id=(p_scope->>'projectId')::uuid
      and i.kind='instructor' and i.data->>'status'='active' and not portal_private.access_person_deleted(i.project_id,i.id)
      and (i.id=(p_scope->>'instructorId')::uuid or
        (p_scope->>'canManage'='true' and portal_private.access_can(i.project_id,'instructors','read')))),'[]'::jsonb));
$$;

-- Keep the full validation, replay, attachment and optimistic concurrency
-- checks in the existing writer. Fail closed if its review gate has changed.
do $review$
declare
  body text:=pg_get_functiondef('portal_private.journal_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor text:=$old$if scope->>'canReview'<>'true' or (action='approve' and scope->>'canApprove'<>'true')$old$;
begin
  if cardinality(string_to_array(body,anchor))<>2 then
    raise exception 'unexpected education journal review gate';
  end if;
  execute replace(body,anchor,
    $new$if not portal_private.journal_can_review(scope,course.instructor_id)
        or (action='approve' and scope->>'canApprove'<>'true')$new$);
end;
$review$;

create or replace function portal_private.journal_notifications(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  scope jsonb:=portal_private.journal_scope(p_project,p_actor);
  teacher uuid:=(scope->>'instructorId')::uuid;
  items jsonb;
begin
  select jsonb_agg(jsonb_build_object(
    'programId',j.program_id,'instructorId',j.instructor_id,'session',j.lesson,
    'title',c.program_data->>'title','instructorName',c.instructor_name,
    'status',j.status,'at',case when j.status='returned' then j.returned_at else j.submitted_at end
  ) order by case when j.status='returned' then j.returned_at else j.submitted_at end desc nulls last,j.program_id,j.lesson)
  into items
  from portal_private.journal_lessons j
  join portal_private.journal_programs(p_project,teacher) c using(program_id,instructor_id)
  where j.project_id=p_project and (
    (j.status='submitted' and scope->>'canManage'='true' and (scope->'assignedInstructors') ? j.instructor_id::text
      and j.saved_by<>p_actor and j.submitted_by is distinct from p_actor)
    or (j.status='returned' and j.instructor_id=teacher)
  );
  return jsonb_build_object('projectId',p_project,'actorId',p_actor,'items',coalesce(items,'[]'::jsonb));
end;
$$;
create function portal_private.journal_assign_manager(
  p_project uuid,p_actor uuid,p_instructor uuid,p_manager uuid,p_expected_revision integer
) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  scope jsonb;
  old_manager uuid;
  old_revision integer;
begin
  if p_project is null or p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode='42501',message='journal_actor';
  end if;
  -- Take the exclusive project lock first, before any shared journal scope
  -- lock. This also serializes first assignments and concurrent review actions.
  perform portal_private.access_lock(p_project,true);
  scope:=portal_private.journal_scope(p_project,p_actor);
  if scope->>'canAssignManagers' is distinct from 'true' then
    raise exception using errcode='42501',message='journal_assignment_denied';
  end if;
  if p_expected_revision is null or p_expected_revision<0 then
    raise exception using errcode='22023',message='journal_assignment_revision';
  end if;
  if not exists(
    select from public.portal_people_records i where i.project_id=p_project and i.id=p_instructor
      and i.kind='instructor' and i.data->>'status'='active'
      and not portal_private.access_person_deleted(i.project_id,i.id)
  ) then
    raise exception using errcode='42501',message='journal_assignment_instructor';
  end if;
  select a.manager_id,a.revision into old_manager,old_revision
  from portal_private.journal_manager_current(p_project) a where a.instructor_id=p_instructor;
  if p_expected_revision<>coalesce(old_revision,0) then
    raise exception using errcode='40001',message='journal_assignment_changed';
  end if;
  if p_manager is not null and not exists(
    select from portal_private.journal_manager_candidates(p_project) m where m.id=p_manager
  ) then
    raise exception using errcode='42501',message='journal_assignment_manager';
  end if;
  if p_manager is distinct from old_manager then
    begin
      insert into portal_private.journal_manager_assignments
        (project_id,instructor_id,revision,manager_id,assigned_by)
        values(p_project,p_instructor,p_expected_revision+1,p_manager,p_actor);
    exception when unique_violation then
      raise exception using errcode='40001',message='journal_assignment_changed';
    end;
  end if;
  return portal_private.journal_result(portal_private.journal_scope(p_project,p_actor));
end;
$$;

revoke all on function portal_private.journal_manager_current(uuid),
  portal_private.journal_manager_candidates(uuid),portal_private.journal_can_review(jsonb,uuid),
  portal_private.journal_assign_manager(uuid,uuid,uuid,uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.journal_assign_manager(uuid,uuid,uuid,uuid,integer) to authenticated;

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

create function public.portal_journal_assign_manager(
  p_project_id uuid,p_expected_actor_id uuid,p_instructor_id uuid,p_manager_id uuid,p_expected_revision integer
) returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.journal_assign_manager(
    p_project_id,p_expected_actor_id,p_instructor_id,p_manager_id,p_expected_revision);
$$;
revoke all on function public.portal_journal_assign_manager(uuid,uuid,uuid,uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.portal_journal_assign_manager(uuid,uuid,uuid,uuid,integer) to authenticated;

notify pgrst,'reload schema';
commit;

-- Read-only reporting for leadership. A summary must not grant lesson,
-- attachment, assignment, attendance, or review access.
begin;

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

create function portal_private.journal_overview(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  policy jsonb;
  result jsonb;
begin
  if p_project is null or p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode='42501',message='journal_actor';
  end if;
  policy:=portal_private.role_page_read_v5(p_project,p_actor,5);
  if policy ? 'workScope' or (policy->'blockedPages' ? 'education-journal')
      or not coalesce(
        (policy->>'role'='operator' and policy->>'canManage'='true' and portal_private.access_admin(p_project)
          and not exists(select from public.portal_operator_records
            where project_id=p_project and user_id=p_actor and status='revoked'))
        or (policy->>'role'='deputy' and portal_private.access_staff_active(p_project)
          and exists(select from public.portal_access_accounts a
            where a.project_id=p_project and a.user_id=p_actor and a.kind='staff' and a.status='active'
              and (not a.personal_pages_only or policy->'allowedPages' ? 'education-journal'))), false) then
    raise exception using errcode='42501',message='journal_overview';
  end if;

  -- Build a separate projection. Do not read the full journal and strip
  -- private fields later: future editor fields must stay private by default.
  with courses as materialized (
    select p.program_id,p.instructor_id,p.instructor_name,p.program_data,
      portal_private.journal_plan(p.program_data->>'notes') as plan
    from portal_private.journal_programs(p_project,null) p
  ), teachers as (
    select distinct instructor_id,instructor_name from courses where instructor_id is not null
  )
  select jsonb_build_object(
    'projectId',p_project,'actorId',p_actor,'overviewOnly',true,
    'canManage',false,'canReview',false,'canApprove',false,'canAssignManagers',false,
    'instructors',coalesce((select jsonb_agg(jsonb_build_object(
      'id',t.instructor_id,'name',t.instructor_name,'managerName',m.name) order by t.instructor_id)
      from teachers t
      left join portal_private.journal_manager_current(p_project) a using(instructor_id)
      left join portal_private.journal_manager_candidates(p_project) m on m.id=a.manager_id
    ),'[]'::jsonb),
    'programs',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.program_id,'instructorId',c.instructor_id,'instructorName',c.instructor_name,'canWrite',false,
      'data',jsonb_build_object('title',c.program_data->>'title','academicYear',c.program_data->'academicYear',
        'semester',c.program_data->'semester','weekday',c.program_data->'weekday',
        'startTime',c.program_data->'startTime','sessionDates',c.program_data->'sessionDates',
        'notes',coalesce('학기 계획 강의 수: '||c.plan||'강',''))) order by c.program_id)
      from courses c),'[]'::jsonb),
    'journals',coalesce((select jsonb_agg(jsonb_build_object(
      'programId',j.program_id,'instructorId',j.instructor_id,'session',j.lesson,'sessionDate',j.session_date,
      'status',j.status,'submittedAt',j.submitted_at,'submittedByStaff',j.submitted_by_staff)
      order by j.program_id,j.lesson)
      from portal_private.journal_lessons j join courses c using(program_id,instructor_id)
      where j.project_id=p_project),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function portal_private.journal_overview(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.journal_overview(uuid,uuid) to authenticated;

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

create function public.portal_journal_overview(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.journal_overview(p_project_id,p_expected_actor_id);
$$;
revoke all on function public.portal_journal_overview(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.portal_journal_overview(uuid,uuid) to authenticated;

notify pgrst,'reload schema';
commit;

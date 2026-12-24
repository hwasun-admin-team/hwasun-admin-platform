begin;

-- Only the existing workflow executor may read underlying calendar tables.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('calendar_progress.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('calendar_progress.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- The overdue rail needs the same graph as staff_map_overview_mode but only
-- stage/DOT completion. Avoid evidence rollups, file metadata and board layout.
create function portal_private.staff_calendar_progress(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $progress$
declare actor record; result jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  with assignment_scopes as materialized (
    select a.assignee_id,a.shared_team from (
      select distinct assignee_id,shared_team from portal_private.staff_duty_tasks
      where project_id=p_project and deleted_at is null
    ) a where portal_private.staff_workflow_visible(p_project,a.assignee_id,a.shared_team,p_actor,actor.team,actor.can_manage)
  ), tasks as materialized (
    select t.id,t.completed_at,t.completed_subtasks
    from portal_private.staff_duty_tasks t
    left join assignment_scopes a on a.assignee_id=t.assignee_id and a.shared_team is not distinct from t.shared_team
    where t.project_id=p_project and t.deleted_at is null
      and (a.assignee_id is not null or portal_private.staff_duty_is_coassignee(p_project,t.id,p_actor))
  ), cases as materialized (
    select c.id,c.status,t.completed_at
    from portal_private.staff_workflow_cases c join tasks t on t.id=c.id where c.project_id=p_project
  ), stage_lists as (
    select s.case_id,jsonb_agg(jsonb_build_object(
      'key',s.step_key,'status',s.status,'dots',coalesce((
        select jsonb_agg(jsonb_build_object('key',d.item->>'key','done',d.item->'done') order by d.pos)
        from jsonb_array_elements(s.timeline->'subtasks') with ordinality d(item,pos)
      ),'[]'::jsonb)
    ) order by s.position) items
    from portal_private.staff_workflow_steps s join cases c on c.id=s.case_id
    where s.project_id=p_project group by s.case_id
  )
  select jsonb_build_object(
    'cases',coalesce((
      select jsonb_agg(jsonb_build_object('id',c.id,'status',c.status,'workCompletedAt',c.completed_at,
        'stages',coalesce(s.items,'[]'::jsonb)) order by c.id)
      from cases c left join stage_lists s on s.case_id=c.id
    ),'[]'::jsonb),
    'links',coalesce((
      -- Both ends must be visible. A whole band need not have a workflow of
      -- its own. Preserve the stored occurrence even for older whole links.
      select jsonb_agg(jsonb_build_object(
        'caseId',l.case_id,'stepKey',l.step_key,'occurrenceOn',l.occurrence_on,
        'completedAt',case when l.child_index is null then to_jsonb(source.completed_at) else (
          select done->'completedAt' from jsonb_array_elements(source.completed_subtasks) done
          where (done->>'index')::integer=l.child_index
        ) end
      ) order by l.id)
      from portal_private.staff_workflow_dot_links l join cases c on c.id=l.case_id
      join tasks source on source.id=l.duty_id where l.project_id=p_project
    ),'[]'::jsonb)
  ) into result;
  return result;
end;
$progress$;
revoke all on function portal_private.staff_calendar_progress(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_calendar_progress(uuid,uuid) to authenticated;

reset role;
do $leave$
begin
  if current_setting('calendar_progress.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('calendar_progress.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('calendar_progress.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_staff_calendar_progress_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $rpc$
  select portal_private.staff_calendar_progress(p_project_id,p_expected_actor_id);
$rpc$;
revoke all on function public.portal_staff_calendar_progress_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_calendar_progress_v1(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;

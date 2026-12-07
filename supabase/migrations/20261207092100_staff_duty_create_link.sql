begin;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Match dutyCalendarInterval for a top-level task, including its undated fallback.
-- Checklist children have a separate child_index and cannot be whole-band links.
create function portal_private.staff_calendar_band(t portal_private.staff_duty_tasks)
returns boolean language sql immutable security invoker set search_path='' as $$
  select case when t.due_on is null and t.calendar->>'startOn' is null
    then coalesce(t.calendar->>'importance','normal')<>'low'
    else t.shared_team is not null or (coalesce(t.calendar->>'importance','normal')<>'low' and not (
      coalesce(t.calendar->>'importance','normal')='normal' and coalesce((t.calendar->>'recurring')::boolean,false)
      and coalesce((t.calendar->>'startOn')::date,t.due_on)=coalesce(t.due_on,(t.calendar->>'startOn')::date))) end;
$$;

-- The whole-band edge stays attached to the task when its calendar dates
-- change or a timeline is added later. Keep the existing case, cycle,
-- source-visibility, child and occurrence checks in the shared link command.
do $plain_band$
declare
  body text:=pg_get_functiondef('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor text:=$old$if not exists(select from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,source.id)) then
        raise exception using errcode='22023',message='staff_workflow_invalid_dot';$old$;
begin
  if cardinality(string_to_array(body,anchor))<>2 then
    raise exception 'Unexpected whole-band source validation';
  end if;
  execute replace(body,anchor,$new$if not portal_private.staff_calendar_band(source) and not exists(
        select from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,source.id)) then
        raise exception using errcode='22023',message='staff_workflow_invalid_dot';$new$);
  -- A band is visible through the existing source duty join even before it
  -- acquires a workflow. Preserve the stored relationship in both map versions.
  body:=pg_get_functiondef('portal_private.staff_map_overview_mode(uuid,uuid,boolean)'::regprocedure);
  anchor:='c_source.id is not null and l.whole_case whole_case';
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected whole-band map projection'; end if;
  execute replace(body,anchor,'l.whole_case');
end;
$plain_band$;

create function portal_private.staff_duty_create_link(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb,p_workflow boolean)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  task jsonb := case when p_workflow then p_command->'task' else p_command end;
  target jsonb := task->'linkToStage';
  target_case uuid;
  scope record;
  clean_command jsonb;
  original jsonb;
  source portal_private.staff_duty_tasks;
  receipt portal_private.staff_workflow_flow_receipts;
  fingerprint bytea := sha256(convert_to(jsonb_build_array('calendar-create-link',p_workflow,p_command)::text,'UTF8'));
begin
  -- Existing commands share the institution lock with authorization, target
  -- timeline changes, concurrent registrations and request replays.
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_workflow is null or p_command->>'op' is distinct from 'create'
    or task->>'op' is distinct from 'create' or jsonb_typeof(target) is distinct from 'object'
    or not portal_private.ops_keys(target,array['caseId','stepKey','expectedRevision','kind'])
    or portal_private.ops_uuid(target->'caseId') is not true or portal_private.ops_text(target->'stepKey',64,true) is not true
    or (target->>'kind' in ('band','dot')) is not true
    or portal_private.ops_integer(target->'expectedRevision',1,2147483647) is not true then
    raise exception using errcode='22023',message='staff_duty_stage_link_changed';
  end if;
  target_case := (target->>'caseId')::uuid;
  clean_command := case when p_workflow then jsonb_set(p_command,'{task}',task-'linkToStage') else task-'linkToStage' end;
  select r.* into receipt from portal_private.staff_workflow_flow_receipts r
    where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
  if found then
    if fingerprint<>receipt.command_hash then
      raise exception using errcode='40001',message='staff_workflow_request_conflict';
    end if;
  elsif exists(select from portal_private.staff_duty_requests r where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request)) then
    -- An already completed, ordinary creation cannot gain a link by replaying
    -- its receipt with a different intent.
    raise exception using errcode='40001',message='staff_workflow_request_conflict';
  end if;

  begin
    select * into strict scope from portal_private.staff_workflow_scope(p_project,p_actor,target_case,receipt.request_id is null);
    if receipt.request_id is null and (scope.revision<>(target->>'expectedRevision')::integer or not exists(
      select from portal_private.staff_workflow_steps s join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(s.project_id,s.case_id)
      where (s.project_id,s.case_id,s.step_key)=(p_project,target_case,target->>'stepKey')
        and t.deleted_at is null and s.status not in ('skipped','not_applicable')
    )) then
      raise exception using errcode='40001',message='staff_duty_stage_link_changed';
    end if;
  exception when insufficient_privilege or invalid_parameter_value then
    raise exception using errcode='22023',message='staff_duty_stage_link_changed';
  end;

  -- Keep template, assignee/co-assignee, reference-file and audit behavior at
  -- the normal calendar entry points, including source access checks on replay.
  if p_workflow then
    original := public.portal_staff_workflow_command_v1(p_project,p_actor,p_request,clean_command);
  else
    original := public.portal_staff_duty_command_v1(p_project,p_actor,p_request,clean_command);
  end if;
  if receipt.request_id is not null then return original; end if;
  select t.* into strict source from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(p_project,(original->>'id')::uuid);
  if (target->>'kind'='band')<>portal_private.staff_calendar_band(source) then
    raise exception using errcode='22023',message='staff_duty_stage_link_changed';
  end if;
  perform portal_private.staff_workflow_flow_command(p_project,p_actor,gen_random_uuid(),jsonb_build_object(
    'op','link','caseId',target_case,'stepKey',target->>'stepKey','dutyId',source.id,'childIndex',null,
    'occurrenceOn',case when target->>'kind'='dot' then coalesce(source.due_on,(source.calendar->>'startOn')::date) end,
    'wholeCase',target->>'kind'='band','sourceRevision',source.revision));
  insert into portal_private.staff_workflow_flow_receipts(project_id,actor_id,request_id,command_hash,result_id)
    values(p_project,p_actor,p_request,fingerprint,source.id);
  return original;
end;
$$;

create function public.portal_staff_duty_create_link_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb,p_workflow boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_duty_create_link(p_project_id,p_expected_actor_id,p_request_id,p_command,p_workflow);
$$;
revoke all on function portal_private.staff_calendar_band(portal_private.staff_duty_tasks),
  portal_private.staff_duty_create_link(uuid,uuid,uuid,jsonb,boolean),
  public.portal_staff_duty_create_link_v1(uuid,uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_create_link(uuid,uuid,uuid,jsonb,boolean),
  public.portal_staff_duty_create_link_v1(uuid,uuid,uuid,jsonb,boolean) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

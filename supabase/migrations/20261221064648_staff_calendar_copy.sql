begin;

-- The receipt is also the private origin pointer. Never cache a title, file,
-- conversation or outcome here. The original remains the authority on access.
create table portal_private.staff_calendar_copies (
  project_id uuid not null,
  actor_id uuid not null,
  request_id uuid not null,
  case_id uuid not null,
  source_case_id uuid not null check (source_case_id <> case_id),
  command_hash bytea not null,
  result jsonb not null,
  primary key (project_id,actor_id,request_id),
  unique (project_id,case_id),
  foreign key (project_id,case_id) references portal_private.staff_workflow_cases(project_id,id) on delete cascade,
  foreign key (project_id,source_case_id) references portal_private.staff_workflow_cases(project_id,id) on delete cascade
);
create index staff_calendar_copies_origin on portal_private.staff_calendar_copies(project_id,source_case_id);
alter table portal_private.staff_calendar_copies enable row level security;
revoke all on portal_private.staff_calendar_copies from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_calendar_copies to portal_foundation_executor;
create policy calendar_copies_read on portal_private.staff_calendar_copies for select to portal_foundation_executor
  using (actor_id=(select portal_private.foundation_actor()));
create policy calendar_copies_write on portal_private.staff_calendar_copies for insert to portal_foundation_executor
  with check (actor_id=(select portal_private.foundation_actor()));

-- Keep the existing non-login, RLS-constrained workflow executor. Preserve
-- membership options for environments where this role has already been set up.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('calendar_copy.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('calendar_copy.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

create function portal_private.staff_calendar_origin(p_project uuid,p_actor uuid,p_case uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; origin uuid;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  select c.source_case_id into origin from portal_private.staff_calendar_copies c
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(c.project_id,c.case_id)
    join portal_private.staff_duty_tasks s on (s.project_id,s.id)=(c.project_id,c.source_case_id)
    where (c.project_id,c.actor_id,c.case_id)=(p_project,p_actor,p_case)
      and s.deleted_at is null and t.deleted_at is null
      and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
      and portal_private.staff_duty_visible_for(p_project,s.id,s.assignee_id,s.shared_team,p_actor,actor.team,actor.can_manage);
  return jsonb_build_object('sourceId',origin);
end;
$$;

create function portal_private.staff_calendar_copy(p_project uuid,p_actor uuid,p_request uuid,
  p_source uuid,p_revision integer,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  prior portal_private.staff_calendar_copies;
  fingerprint bytea;
  source_revision integer;
  task jsonb:=cmd->'task';
  saved jsonb;
  target uuid;
  placement record;
  refs jsonb:='[]'::jsonb;
begin
  -- Acquire the same project write lock as assignment, edits and recalls.
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_source is null or p_revision is null or p_revision<1 or p_request is null
    or cmd->>'op' is distinct from 'create' or cmd->>'mode' is distinct from 'new'
    or cmd->'sourceCaseId' is distinct from 'null'::jsonb or cmd ? 'dotPlans'
    or task->>'op' is distinct from 'create' or task->>'visibility' is distinct from 'private'
    or task->>'assigneeId' is distinct from p_actor::text or task ?| array['linkToStage','coAssigneeIds','boardSource'] then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  fingerprint:=sha256(convert_to(jsonb_build_array(p_source,p_revision,cmd)::text,'UTF8'));
  select * into prior from portal_private.staff_calendar_copies
    where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if prior.command_hash<>fingerprint then
      raise exception using errcode='40001',message='staff_workflow_request_conflict';
    end if;
    perform portal_private.staff_workflow_scope(p_project,p_actor,prior.case_id,false);
    return prior.result;
  end if;
  -- Do not retrofit a successful standalone creation with references.
  if exists(select from portal_private.staff_duty_requests where (project_id,actor_id,request_id)=(p_project,p_actor,p_request))
    or exists(select from portal_private.staff_workflow_events where (project_id,actor_id,request_id)=(p_project,p_actor,p_request)) then
    raise exception using errcode='40001',message='staff_workflow_request_conflict';
  end if;
  select revision into strict source_revision from portal_private.staff_workflow_scope(p_project,p_actor,p_source,false);
  if not exists(select from portal_private.staff_duty_tasks
      where (project_id,id)=(p_project,p_source) and deleted_at is null) then
    raise exception using errcode='42501',message='staff_workflow_unavailable';
  end if;
  if source_revision<>p_revision then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  saved:=public.portal_staff_workflow_command_v1(p_project,p_actor,p_request,cmd);
  target:=(saved->>'id')::uuid;

  -- Read through file-level RLS, following older placements directly to
  -- their originals. Only material on retained step and DOT keys belongs in
  -- the new plan. A help upload isn't submitted until the reply is sent.
  for placement in
    with candidates as (
      select f.step_key,f.dot_key,f.case_id source_id,f.id file_id
        from portal_private.staff_workflow_files f
        where (f.project_id,f.case_id)=(p_project,p_source) and f.step_key is not null
      union
      select l.step_key,l.dot_key,l.source_case_id,l.file_id
        from portal_private.staff_workflow_material_links l where (l.project_id,l.case_id)=(p_project,p_source)
      union
      select r.step_key,null::text,r.source_case_id,r.file_id
        from portal_private.staff_workflow_stage_references r where (r.project_id,r.case_id)=(p_project,p_source)
      union
      -- Calendar links become independent DOTs. Copy only files explicitly
      -- selected in the original link and visible in this actor's flow.
      select l->>'stepKey','linked_'||(l->>'id'),(l->>'sourceCaseId')::uuid,(m->>'id')::uuid
        from jsonb_array_elements(public.portal_staff_workflow_flow_v1(p_project,p_actor,p_source,null)->'links') l
        cross join lateral jsonb_array_elements(l->'files') m
        where l->>'wholeCase'='false' and m->>'kind'='material'
    )
    select a.* from candidates a
      join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(p_project,a.source_id,a.file_id)
      join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p_project,a.source_id)
      join portal_private.staff_workflow_steps dst on (dst.project_id,dst.case_id,dst.step_key)=(p_project,target,a.step_key)
      where f.kind='material' and f.committed_at is not null and t.deleted_at is null
        and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
        and (f.help_request_id is null or exists(select from portal_private.staff_workflow_stage_help h
          where (h.project_id,h.case_id,h.id)=(f.project_id,f.case_id,f.help_request_id)
            and h.answered_at is not null and h.state in ('answered','resolved')))
        and (a.dot_key is null or exists(select from jsonb_array_elements(dst.timeline->'subtasks') d where d->>'key'=a.dot_key))
  loop
    if placement.dot_key is not null then
      perform public.portal_staff_workflow_link_material_v1(p_project,p_actor,target,
        placement.step_key,placement.dot_key,placement.source_id,placement.file_id);
    else
      refs:=refs||jsonb_build_object('stepKey',placement.step_key,'sourceCaseId',placement.source_id,'fileId',placement.file_id);
      if jsonb_array_length(refs)=100 then
        perform public.portal_staff_workflow_stage_references_v1(p_project,p_actor,target,gen_random_uuid(),
          jsonb_build_object('op','link','files',refs));
        refs:='[]'::jsonb;
      end if;
    end if;
  end loop;
  if jsonb_array_length(refs)>0 then
    perform public.portal_staff_workflow_stage_references_v1(p_project,p_actor,target,gen_random_uuid(),
      jsonb_build_object('op','link','files',refs));
  end if;
  insert into portal_private.staff_calendar_copies(project_id,actor_id,request_id,case_id,source_case_id,command_hash,result)
    values(p_project,p_actor,p_request,target,p_source,fingerprint,saved);
  return saved;
end;
$$;

revoke all on function portal_private.staff_calendar_origin(uuid,uuid,uuid),
  portal_private.staff_calendar_copy(uuid,uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_calendar_origin(uuid,uuid,uuid),
  portal_private.staff_calendar_copy(uuid,uuid,uuid,uuid,integer,jsonb) to authenticated;
reset role;
do $leave$
begin
  if current_setting('calendar_copy.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('calendar_copy.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('calendar_copy.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_staff_calendar_origin_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_calendar_origin(p_project_id,p_expected_actor_id,p_case_id);
$$;
create function public.portal_staff_calendar_copy_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,
  p_source_id uuid,p_source_revision integer,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_calendar_copy(p_project_id,p_expected_actor_id,p_request_id,p_source_id,p_source_revision,p_command);
$$;
revoke all on function public.portal_staff_calendar_origin_v1(uuid,uuid,uuid),
  public.portal_staff_calendar_copy_v1(uuid,uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_calendar_origin_v1(uuid,uuid,uuid),
  public.portal_staff_calendar_copy_v1(uuid,uuid,uuid,uuid,integer,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

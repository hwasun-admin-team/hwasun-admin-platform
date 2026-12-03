begin;

-- A collaborator refers to one institution's existing duty (and its same-ID
-- workflow). The primary remains the accountable owner, including on old cases.
create table portal_private.staff_duty_coassignees (
  project_id uuid not null,
  duty_id uuid not null,
  user_id uuid not null references auth.users(id),
  display_name text not null,
  primary key (project_id,duty_id,user_id),
  foreign key (project_id,duty_id) references portal_private.staff_duty_tasks(project_id,id)
);
create index staff_duty_coassignees_member on portal_private.staff_duty_coassignees(project_id,user_id,duty_id);
alter table portal_private.staff_duty_coassignees enable row level security;
revoke all on portal_private.staff_duty_coassignees from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_duty_coassignees to portal_foundation_executor;
create policy staff_duty_coassignee_read on portal_private.staff_duty_coassignees
  for select to portal_foundation_executor using (true);
create policy staff_duty_coassignee_create on portal_private.staff_duty_coassignees
  for insert to portal_foundation_executor with check (exists (
    select from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(staff_duty_coassignees.project_id,staff_duty_coassignees.duty_id)
      and t.assigned_by=portal_private.foundation_actor() and t.assignee_id<>staff_duty_coassignees.user_id
  ));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_duty_is_coassignee(p_project uuid,p_duty uuid,p_actor uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select from portal_private.staff_duty_coassignees a where (a.project_id,a.duty_id,a.user_id)=(p_project,p_duty,p_actor));
$$;
create function portal_private.staff_duty_participants(p_project uuid,p_duty uuid,p_primary uuid,p_actor uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'coAssignees',coalesce(jsonb_agg(jsonb_build_object('id',a.user_id,'name',a.display_name) order by a.display_name,a.user_id),'[]'),
    'assignmentRole',case when p_primary=p_actor then 'primary' when bool_or(a.user_id=p_actor) then 'coassignee' else 'viewer' end
  ) from portal_private.staff_duty_coassignees a where (a.project_id,a.duty_id)=(p_project,p_duty);
$$;
create function portal_private.staff_duty_visible_for(
  p_project uuid,p_duty uuid,p_assignee uuid,p_shared_team text,p_actor uuid,p_team text,p_manager boolean
) returns boolean language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_visible(p_project,p_assignee,p_shared_team,p_actor,p_team,p_manager)
    or portal_private.staff_duty_is_coassignee(p_project,p_duty,p_actor);
$$;

-- Canonicalize only the new, optional set. Unchanged V93 request payloads keep
-- their existing receipts and semantically identical selections replay once.
create function portal_private.staff_duty_normalize_assignees(task jsonb)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare ids jsonb;
begin
  if not (task ? 'coAssigneeIds') then return task; end if;
  if jsonb_typeof(task->'coAssigneeIds') is distinct from 'array' then
    raise exception using errcode='22023',message='staff_duty_invalid_coassignees';
  end if;
  if exists(select from jsonb_array_elements(task->'coAssigneeIds') u where portal_private.ops_uuid(u) is not true) then
    raise exception using errcode='22023',message='staff_duty_invalid_coassignees';
  end if;
  select jsonb_agg(id order by id) into ids from (
    select distinct u::uuid id from jsonb_array_elements_text(task->'coAssigneeIds') u where lower(u)<>lower(task->>'assigneeId')
  ) chosen;
  return (task-'coAssigneeIds') || case when ids is null then '{}'::jsonb else jsonb_build_object('coAssigneeIds',ids) end;
end;
$$;

-- The existing workflow command authenticates the institution, acquires its
-- write lock, checks receipts and dispatches this single-field operation.
-- Do not give a collaborator the generic timeline or case write capability.
create function portal_private.staff_workflow_set_dot_done(
  p_project uuid,p_actor uuid,p_name text,p_request uuid,cmd jsonb,fingerprint bytea
) returns jsonb language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare
  target uuid;
  stage_key text:=cmd->>'stepKey';
  dot_key text:=cmd->>'dotKey';
  current_case portal_private.staff_workflow_cases;
  stage portal_private.staff_workflow_steps;
  dot jsonb;
  dot_position integer;
  before_ jsonb;
  after_ jsonb;
  next_revision integer;
  recorded timestamptz:=statement_timestamp();
begin
  if not portal_private.ops_keys(cmd,array['op','id','expectedRevision','stepKey','dotKey','done'])
    or portal_private.ops_uuid(cmd->'id') is not true
    or portal_private.ops_integer(cmd->'expectedRevision',1,2147483646) is not true
    or jsonb_typeof(cmd->'stepKey') is distinct from 'string' or stage_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
    or jsonb_typeof(cmd->'dotKey') is distinct from 'string' or dot_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
    or jsonb_typeof(cmd->'done') is distinct from 'boolean' then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  target:=(cmd->>'id')::uuid;
  select c.* into current_case from portal_private.staff_workflow_cases c
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(c.project_id,c.id)
    where (c.project_id,c.id)=(p_project,target) and t.deleted_at is null
      and (t.assignee_id=p_actor or portal_private.staff_duty_is_coassignee(p_project,target,p_actor))
    for update of c;
  if not found then raise exception using errcode='42501',message='staff_workflow_assignee_required'; end if;
  if current_case.status<>'open' then raise exception using errcode='22023',message='staff_workflow_case_closed'; end if;
  if current_case.revision<>(cmd->>'expectedRevision')::numeric::integer then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  if exists(select from portal_private.staff_duty_requests r where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request)) then
    raise exception using errcode='40001',message='staff_workflow_request_conflict';
  end if;
  select * into stage from portal_private.staff_workflow_steps s where (s.project_id,s.case_id,s.step_key)=(p_project,target,stage_key);
  if not found then raise exception using errcode='22023',message='staff_workflow_invalid_steps'; end if;
  if stage.status not in ('pending','active','waiting') then
    raise exception using errcode='22023',message='staff_workflow_invalid_step_status';
  end if;
  select entry,(position-1)::integer into dot,dot_position
    from jsonb_array_elements(stage.timeline->'subtasks') with ordinality x(entry,position) where entry->>'key'=dot_key;
  if not found then raise exception using errcode='22023',message='staff_workflow_invalid_steps'; end if;
  if dot->'done'=cmd->'done' then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
  before_:=stage.timeline||jsonb_build_object('title',stage.title,'position',stage.position,'requirement',stage.requirement);
  stage.timeline:=jsonb_set(stage.timeline,array['subtasks',dot_position::text,'done'],cmd->'done',false);
  after_:=before_||stage.timeline;
  update portal_private.staff_workflow_steps set timeline=stage.timeline where (project_id,case_id,step_key)=(p_project,target,stage_key);
  next_revision:=current_case.revision+1;
  update portal_private.staff_workflow_cases set revision=next_revision,updated_at=recorded where (project_id,id)=(p_project,target);
  insert into portal_private.staff_workflow_events(
    project_id,case_id,actor_id,actor_name,request_id,command_hash,action,note,revision,recorded_at,timeline_change
  ) values (p_project,target,p_actor,p_name,p_request,fingerprint,'editTimeline',
    (case when cmd->'done'='true'::jsonb then '점 업무 완료' else '점 업무 완료 취소' end)||' · '||(dot->>'title'),
    next_revision,recorded,jsonb_build_object('action','update','stepKey',stage_key,'dotKey',dot_key,'before',before_,'after',after_));
  return jsonb_build_object('id',target,'revision',next_revision);
end;
$$;

-- Keep every write inside the normal project-locked duty/workflow command.
-- The guarded substitutions preserve unrelated deployed command extensions.
do $creation$
declare edit record; definition text;
begin
  for edit in select * from (values
    ('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)',
     $a$  calendar_settings jsonb;$a$,
     $b$  calendar_settings jsonb;
  participants jsonb;$b$),
    ('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)',
     $a$    if not portal_private.ops_keys(p_command,array['op','title','assigneeId','dueOn','visibility'] ||$a$,
     $b$    p_command:=portal_private.staff_duty_normalize_assignees(p_command);
    if not portal_private.ops_keys(p_command,array['op','title','assigneeId','dueOn','visibility'] ||
      case when p_command ? 'coAssigneeIds' then array['coAssigneeIds'] else array[]::text[] end ||$b$),
    ('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)',
     $a$    select * into target from portal_private.staff_duty_people(p_project,assignee);$a$,
     $b$    if p_command ? 'coAssigneeIds' then
      select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name)),'[]') into participants
        from portal_private.staff_duty_people(p_project) p
        join jsonb_array_elements_text(p_command->'coAssigneeIds') chosen(id) on p.id=chosen.id::uuid
        where actor.can_manage or p.id=p_actor or p.team=actor.team;
      if jsonb_array_length(participants)<>jsonb_array_length(p_command->'coAssigneeIds') then
        raise exception using errcode='42501',message='staff_duty_coassignee_unavailable';
      end if;
    end if;
    select * into target from portal_private.staff_duty_people(p_project,assignee);$b$),
    ('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)',
     $a$        changed := portal_private.staff_duty_write_date_presence(linked_task,null,quick_date,true)$a$,
     $b$        if p_command ? 'coAssigneeIds' and p_command->'coAssigneeIds' is distinct from (
          select jsonb_agg(a.user_id order by a.user_id) from portal_private.staff_duty_coassignees a
            where (a.project_id,a.duty_id)=(p_project,linked_task.id)
        ) then raise exception using errcode='40001',message='staff_duty_coassignees_conflict'; end if;
        changed := portal_private.staff_duty_write_date_presence(linked_task,null,quick_date,true)$b$),
    ('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)',
     $a$    ) returning id into task_id;$a$,
     $b$    ) returning id into task_id;
    if participants is not null then
      insert into portal_private.staff_duty_coassignees(project_id,duty_id,user_id,display_name)
        select p_project,task_id,p.id,p.name from jsonb_to_recordset(participants) p(id uuid,name text);
    end if;$b$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
     $a$operation not in ('create','step','approveSkip','finish','setExpenditure')$a$,
     $b$operation not in ('create','step','approveSkip','finish','setExpenditure','setDotDone')$b$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
     $a$  if operation = 'create' then
    if not portal_private.ops_keys(p_command,$a$,
     $b$  if operation='setDotDone' then
    return portal_private.staff_workflow_set_dot_done(p_project,p_actor,actor.name,p_request,p_command,fingerprint);
  end if;
  if operation = 'create' then
    if not portal_private.ops_keys(p_command,$b$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
     $a$  fingerprint := sha256(convert_to(p_command::text,'UTF8'));$a$,
     $b$  if operation='create' and task ? 'coAssigneeIds' then
    task:=portal_private.staff_duty_normalize_assignees(task);
    p_command:=jsonb_set(p_command,'{task}',task);
  end if;
  fingerprint := sha256(convert_to(p_command::text,'UTF8'));$b$),
    ('portal_private.staff_workflow_from_procedure(uuid,uuid,uuid,jsonb)',
     $a$  if p_request is null or not portal_private.ops_keys(p_command,$a$,
     $b$  if task ? 'coAssigneeIds' then
    task:=portal_private.staff_duty_normalize_assignees(task);
    p_command:=jsonb_set(p_command,'{task}',task);
    fingerprint:=sha256(convert_to(p_command::text,'UTF8'));
  end if;
  if p_request is null or not portal_private.ops_keys(p_command,$b$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
     $a$      if assigned_to <> p_actor or task->>'visibility' = 'team' then$a$,
     $b$      if exists(select from jsonb_array_elements_text(task->'coAssigneeIds') ids(id)
        where not exists(select from portal_private.staff_duty_people(p_project) p where p.id=ids.id::uuid
          and portal_private.staff_duty_visible_for(p_project,source_id,source_actor,source_team,p.id,p.team,false))) then
        raise exception using errcode='22023',message='staff_workflow_source_unavailable';
      end if;
      if assigned_to <> p_actor or task->>'visibility' = 'team' then$b$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
     $a$assigned_to <> p_actor and not portal_private.staff_workflow_visible(
              p_project,source_actor,source_team,assigned_to,assigned_team,false)$a$,
     $b$assigned_to <> p_actor and not portal_private.staff_duty_visible_for(
              p_project,source_id,source_actor,source_team,assigned_to,assigned_team,false)$b$)
  ) x(signature,anchor,replacement)
  loop
    definition:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(definition,edit.anchor))<>2 then raise exception 'Unexpected % at %',edit.signature,left(edit.anchor,100); end if;
    execute replace(definition,edit.anchor,edit.replacement);
  end loop;
end;
$creation$;

do $reads$
declare edit record; definition text;
begin
  for edit in select * from (values
    ('portal_private.staff_duty_list(uuid,uuid,text)',
     $a$    select coalesce(jsonb_agg(to_jsonb(p) order by p.name,p.id),'[]'::jsonb)
      into assignees from portal_private.staff_duty_people(p_project) p;
  end if;$a$,
     $b$  end if;
  select coalesce(jsonb_agg(to_jsonb(p) order by p.name,p.id),'[]'::jsonb)
    into assignees from portal_private.staff_duty_people(p_project) p
    where actor.can_manage or p.id=p_actor or p.team=actor.team;$b$),
    ('portal_private.staff_duty_list(uuid,uuid,text)',
     'p_view = ''institution'' or t.assignee_id = p_actor',
     'p_view = ''institution'' or t.assignee_id = p_actor or portal_private.staff_duty_is_coassignee(p_project,t.id,p_actor)'),
    ('portal_private.staff_duty_list(uuid,uuid,text)',
     $a$jsonb_agg(jsonb_build_object(
    'id',t.id,$a$,
     $b$jsonb_agg(portal_private.staff_duty_participants(p_project,t.id,t.assignee_id,p_actor) || jsonb_build_object(
    'id',t.id,$b$),
    ('portal_private.staff_workflow_summary(portal_private.staff_workflow_cases,portal_private.staff_duty_tasks,uuid,text,boolean)',
     $a$select jsonb_build_object(
    'id',c.id,$a$,
     $b$select portal_private.staff_duty_participants(c.project_id,t.id,t.assignee_id,p_actor) || jsonb_build_object(
    'id',c.id,$b$),
    ('portal_private.staff_workflow_summary(portal_private.staff_workflow_cases,portal_private.staff_duty_tasks,uuid,text,boolean)',
     'staff_workflow_visible(c.project_id,s.assignee_id', 'staff_duty_visible_for(c.project_id,s.id,s.assignee_id'),
    ('portal_private.staff_workflow_scope(uuid,uuid,uuid,boolean)',
     'staff_workflow_visible(p_project,task_actor', 'staff_duty_visible_for(p_project,p_case,task_actor'),
    ('portal_private.staff_workflow_list(uuid,uuid)',
     'staff_workflow_visible(p_project,t.assignee_id', 'staff_duty_visible_for(p_project,t.id,t.assignee_id'),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
     'staff_workflow_visible(p_project,t.assignee_id', 'staff_duty_visible_for(p_project,t.id,t.assignee_id'),
    ('portal_private.staff_workflow_file_list(uuid,uuid,uuid)',
     'staff_workflow_visible(p_project,t.assignee_id', 'staff_duty_visible_for(p_project,t.id,t.assignee_id'),
    ('portal_private.staff_material_library(uuid,uuid,text,text,text,integer,text)',
     'staff_workflow_visible(p_project,t.assignee_id', 'staff_duty_visible_for(p_project,t.id,t.assignee_id'),
    ('portal_private.staff_workflow_flow(uuid,uuid,uuid,uuid)',
     'staff_workflow_visible(p_project,source.assignee_id', 'staff_duty_visible_for(p_project,source.id,source.assignee_id'),
    ('portal_private.staff_workflow_flow(uuid,uuid,uuid,uuid)',
     'staff_workflow_visible(p_project,parent.assignee_id', 'staff_duty_visible_for(p_project,parent.id,parent.assignee_id'),
    ('portal_private.staff_stage_help_list(uuid,uuid,uuid,uuid)',
     'staff_workflow_visible(p_project,t.assignee_id', 'staff_duty_visible_for(p_project,t.id,t.assignee_id'),
    ('portal_private.staff_map_overview(uuid,uuid)',
     'from portal_private.staff_duty_tasks t join assignment_scopes a',
     'from portal_private.staff_duty_tasks t left join assignment_scopes a'),
    ('portal_private.staff_map_overview(uuid,uuid)',
     $a$    where t.project_id=p_project and t.deleted_at is null
  ), cases as materialized ($a$,
     $b$    where t.project_id=p_project and t.deleted_at is null
      and (a.assignee_id is not null or portal_private.staff_duty_is_coassignee(p_project,t.id,p_actor))
  ), cases as materialized ($b$),
    ('portal_private.staff_map_overview(uuid,uuid)',
     $a$jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'section'$a$,
     $b$jsonb_agg(portal_private.staff_duty_participants(p_project,c.id,c.assignee_id,p_actor) || jsonb_build_object('id',c.id,'title',c.title,'section'$b$),
    ('portal_private.staff_map_evidence(uuid,uuid,uuid,integer)',
     'staff_workflow_visible(p_project,t.assignee_id', 'staff_duty_visible_for(p_project,t.id,t.assignee_id')
  ) x(signature,anchor,replacement)
  loop
    definition:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(definition,edit.anchor))<>2 then raise exception 'Unexpected % at %',edit.signature,left(edit.anchor,100); end if;
    execute replace(definition,edit.anchor,edit.replacement);
  end loop;
end;
$reads$;

revoke all on function portal_private.staff_duty_is_coassignee(uuid,uuid,uuid),
  portal_private.staff_duty_participants(uuid,uuid,uuid,uuid),portal_private.staff_duty_visible_for(uuid,uuid,uuid,text,uuid,text,boolean),
  portal_private.staff_duty_normalize_assignees(jsonb),portal_private.staff_workflow_set_dot_done(uuid,uuid,text,uuid,jsonb,bytea)
  from public,anon,authenticated,service_role;
reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

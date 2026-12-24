begin;

-- Keep edits on the existing, authenticated editDetails command. The task
-- update policy already checks both the old and new primary (or an admin).
grant update (assignee_id, assignee_name) on portal_private.staff_duty_tasks to portal_foundation_executor;
grant delete on portal_private.staff_duty_coassignees to portal_foundation_executor;
create policy staff_duty_coassignee_remove on portal_private.staff_duty_coassignees
  for delete to portal_foundation_executor using (exists (
    select from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(staff_duty_coassignees.project_id,staff_duty_coassignees.duty_id)
      and t.deleted_at is null and t.completed_at is null
      and (t.assignee_id=portal_private.foundation_actor() or portal_private.access_admin(t.project_id))
  ));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

do $integrate$
declare
  body text:=pg_get_functiondef('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)'::regprocedure);
  edit record;
begin
  for edit in select * from (values
    ($a$  pin_category boolean := false;$a$,
     $b$  pin_category boolean := false;
  assigning boolean;
  next_primary uuid;
  next_name text;
  old_ids jsonb;
  old_peers jsonb;
  new_peers jsonb;$b$),
    ($a$patch - array['title','section','workType','dueOn','visibility','metadata','calendar','schedule']$a$,
     $b$patch - array['title','section','workType','dueOn','visibility','metadata','calendar','schedule',
       'assigneeId','coAssigneeIds','expectedCoAssigneeIds','expectedShareTeam']$b$),

    -- Actor, idempotency and revision checks have already run at this point.
    ($a$  next_team := task.shared_team;$a$,
     $b$  next_team := task.shared_team;
  next_primary:=task.assignee_id;
  next_name:=task.assignee_name;
  assigning:=patch ?| array['assigneeId','coAssigneeIds','expectedCoAssigneeIds','expectedShareTeam'];
  if assigning then
    if child_index is not null or portal_private.ops_uuid(patch->'assigneeId') is not true
       or jsonb_typeof(patch->'coAssigneeIds') is distinct from 'array'
       or jsonb_typeof(patch->'expectedCoAssigneeIds') is distinct from 'array' then
      raise exception using errcode='22023',message='staff_duty_invalid_coassignees';
    end if;
    if task.completed_at is not null or exists (
      select from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,task.id) and c.status='closed'
    ) then raise exception using errcode='22023',message='staff_duty_already_completed'; end if;

    next_primary:=(patch->>'assigneeId')::uuid;
    if next_primary<>task.assignee_id then
      if not actor.can_manage then
        raise exception using errcode='42501',message='staff_duty_task_unavailable';
      end if;
      select p.name into next_name from portal_private.staff_duty_people(p_project,next_primary) p;
      if not found then raise exception using errcode='22023',message='staff_duty_assignee_unavailable'; end if;
      -- Sharing with a new owner's team must be explicitly confirmed.
      next_team:=null;
    end if;

    -- Whole-duty sharing can add participants without bumping task.revision.
    -- Compare the original set under the same institution write lock.
    select coalesce(jsonb_agg(a.user_id order by a.user_id),'[]'),
           coalesce(jsonb_agg(jsonb_build_object('id',a.user_id,'name',a.display_name) order by a.user_id),'[]')
      into old_ids,old_peers from portal_private.staff_duty_coassignees a
      where (a.project_id,a.duty_id)=(p_project,task.id);
    if patch->'expectedCoAssigneeIds' is distinct from old_ids then
      raise exception using errcode='40001',message='staff_duty_revision_conflict';
    end if;
    if exists(select from jsonb_array_elements(patch->'coAssigneeIds') u where portal_private.ops_uuid(u) is not true) then
      raise exception using errcode='22023',message='staff_duty_invalid_coassignees';
    end if;
    -- Keep existing participants, including staff outside the editor's team.
    -- Only new members must match the same eligibility rule as registration.
    select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',coalesce(a.display_name,p.name)) order by s.id),'[]')
      into new_peers
      from (select distinct u::uuid id from jsonb_array_elements_text(patch->'coAssigneeIds') u) s
      left join portal_private.staff_duty_coassignees a
        on (a.project_id,a.duty_id,a.user_id)=(p_project,task.id,s.id)
      left join portal_private.staff_duty_people(p_project) p on p.id=s.id and (actor.can_manage or p.team=actor.team)
      where s.id<>next_primary and (a.user_id is not null or p.id is not null);
    if jsonb_array_length(new_peers)<>jsonb_array_length(patch->'coAssigneeIds') then
      raise exception using errcode='22023',message='staff_duty_coassignee_unavailable';
    end if;
  end if;$b$),
    ($a$select p.team into next_team from portal_private.staff_duty_people(p_project,task.assignee_id) p;$a$,
     $b$select p.team into next_team from portal_private.staff_duty_people(p_project,next_primary) p;
        if next_primary<>task.assignee_id and next_team is distinct from patch->>'expectedShareTeam' then
          raise exception using errcode='22023',message='staff_duty_team_unavailable';
        end if;$b$),
    ($a$  changed := before_value is distinct from after_value;$a$,
     $b$  if assigning then
    before_value:=before_value||jsonb_build_object('assigneeId',task.assignee_id,'assigneeName',task.assignee_name,'coAssignees',old_peers);
    after_value:=after_value||jsonb_build_object('assigneeId',next_primary,'assigneeName',next_name,'coAssignees',new_peers);
  end if;
  changed := before_value is distinct from after_value;$b$),
    ($a$set title=next_title,due_on=next_due,shared_team=next_team$a$,
     $b$set assignee_id=next_primary,assignee_name=next_name,title=next_title,due_on=next_due,shared_team=next_team$b$),
    ($a$  insert into portal_private.staff_duty_requests$a$,
     $b$  if assigning and old_peers is distinct from new_peers then
    -- Preserve attribution and notifications for every unchanged participant.
    delete from portal_private.staff_duty_coassignees a
      where (a.project_id,a.duty_id)=(p_project,task.id)
        and not exists(select from jsonb_array_elements(new_peers) u where (u->>'id')::uuid=a.user_id);
    insert into portal_private.staff_duty_coassignees(project_id,duty_id,user_id,display_name)
      select p_project,task.id,(u->>'id')::uuid,u->>'name' from jsonb_array_elements(new_peers) u
      where not (old_ids ? (u->>'id'));
  end if;
  insert into portal_private.staff_duty_requests$b$)
  ) edits(anchor,replacement) loop
    if cardinality(string_to_array(body,edit.anchor))<>2 then
      raise exception 'Unexpected staff duty editor dependency: %', edit.anchor;
    end if;
    body:=replace(body,edit.anchor,edit.replacement);
  end loop;
  execute body;
end;
$integrate$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

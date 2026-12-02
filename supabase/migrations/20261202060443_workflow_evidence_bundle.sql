begin;

-- A returned package and its original file references remain immutable.
alter table portal_private.staff_workflow_handoffs
  add column file_scope text not null default 'stage' check (file_scope in ('stage','case')),
  add column replaces_id uuid,
  add foreign key (project_id,replaces_id) references portal_private.staff_workflow_handoffs(project_id,id);
create unique index staff_workflow_one_handoff_replacement
  on portal_private.staff_workflow_handoffs(project_id,replaces_id) where replaces_id is not null;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Extend the existing locked, idempotent command. Old clients use its original single-stage scope.
do $migration$
declare
  definition text := pg_get_functiondef('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  fields constant text := $old$cmd-'fileIds',array['op','caseId','stepKey','recipientId','note']$old$;
  send constant text := $old$    insert into portal_private.staff_workflow_handoffs(project_id,case_id,case_title,step_key,step_title,sender_id,sender_name,recipient_id,recipient_name,note)
      values(p_project,target,parent.title,step,stage.title,p_actor,actor.name,recipient.id,recipient.name,note_) returning id into result_id;$old$;
  file_allowed constant text := $old$((f.case_id=target and f.step_key=step) or ((actor.can_manage or t.assignee_id=p_actor) and exists(
            select from portal_private.staff_workflow_dot_links l where (l.project_id,l.case_id,l.step_key,l.duty_id)=(p_project,target,step,f.case_id)
              and f.id=any(l.file_ids))))$old$;
begin
  if cardinality(string_to_array(definition,fields))<>2 or cardinality(string_to_array(definition,send))<>2
    or cardinality(string_to_array(definition,file_allowed))<>2 then raise exception 'Unexpected workflow handoff implementation'; end if;
  definition := replace(definition,fields,$new$cmd-array['fileIds','fileScope','replacesId'],array['op','caseId','stepKey','recipientId','note']$new$);
  definition := replace(definition,send,$new$
    if (cmd ? 'fileScope' and ((cmd->>'fileScope') in ('case','stage')) is not true) or
      (cmd->>'fileScope'='case' and coalesce(cardinality(ids),0)=0) then
      raise exception using errcode='22023',message='staff_workflow_invalid_files';
    end if;
    if cmd ? 'replacesId' then
      if portal_private.ops_uuid(cmd->'replacesId') is not true then
        raise exception using errcode='22023',message='staff_workflow_invalid_command';
      end if;
      if not exists(select from portal_private.staff_workflow_handoffs prior where
        (prior.project_id,prior.case_id,prior.step_key,prior.sender_id,prior.recipient_id,prior.state,prior.id)=
        (p_project,target,step,p_actor,recipient.id,'returned',(cmd->>'replacesId')::uuid)) then
        raise exception using errcode='42501',message='staff_workflow_handoff_unavailable';
      end if;
      if exists(select from portal_private.staff_workflow_handoffs next where
        (next.project_id,next.replaces_id)=(p_project,(cmd->>'replacesId')::uuid)) then
        raise exception using errcode='40001',message='staff_workflow_handoff_answered';
      end if;
    end if;
    insert into portal_private.staff_workflow_handoffs(project_id,case_id,case_title,step_key,step_title,sender_id,sender_name,recipient_id,recipient_name,note,file_scope,replaces_id)
      values(p_project,target,parent.title,step,stage.title,p_actor,actor.name,recipient.id,recipient.name,note_,
        coalesce(cmd->>'fileScope','stage'),(cmd->>'replacesId')::uuid) returning id into result_id;$new$);
  definition := replace(definition,file_allowed,$new$((f.case_id=target and (f.step_key=step or cmd->>'fileScope'='case'))
            or ((actor.can_manage or t.assignee_id=p_actor) and exists(
              select from portal_private.staff_workflow_dot_links l
              where (l.project_id,l.case_id,l.duty_id)=(p_project,target,f.case_id)
                and (l.step_key=step or cmd->>'fileScope'='case') and f.id=any(l.file_ids))))$new$);
  execute definition;
end;
$migration$;

do $migration$
declare
  definition text := pg_get_functiondef('portal_private.staff_workflow_flow(uuid,uuid,uuid,uuid)'::regprocedure);
  fields constant text := $old$'note',h.note,'state',h.state,$old$;
begin
  if cardinality(string_to_array(definition,fields))<>2 then raise exception 'Unexpected workflow handoff projection'; end if;
  execute replace(definition,fields,$new$'fileScope',h.file_scope,'replacesId',h.replaces_id,'note',h.note,'state',h.state,$new$);
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

begin;

-- Null preserves the distinction between a legacy/unclassified case and an
-- explicit decision that an activity incurs no expenditure.
alter table portal_private.staff_workflow_cases add column expenditure boolean;
grant update (expenditure) on portal_private.staff_workflow_cases to portal_foundation_executor;
alter table portal_private.staff_workflow_events
  drop constraint staff_workflow_events_action_check,
  add constraint staff_workflow_events_action_check check (action in ('create','step','approveSkip','finish','editTimeline','setExpenditure'));

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Reuse the existing authenticated actor, case locks, revision checks, audit
-- trail, and replay receipts, including changes made to them by older migrations.
do $migration$
declare edit record; definition text;
begin
  for edit in select * from (values
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
      $a$operation not in ('create','step','approveSkip','finish')$a$,
      $b$operation not in ('create','step','approveSkip','finish','setExpenditure')$b$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
      $a$(operation <> 'approveSkip' and not scope.can_edit)$a$,
      $b$(operation <> 'approveSkip' and not scope.can_edit and not (operation='setExpenditure' and scope.can_manage))$b$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
      $a$    if operation = 'finish' then$a$,
      $b$    if operation = 'setExpenditure' then
      if not portal_private.ops_keys(p_command,array['op','id','expectedRevision','expenditure'])
          or jsonb_typeof(p_command->'expenditure') not in ('boolean','null') then
        raise exception using errcode='22023',message='staff_workflow_invalid_command';
      end if;
      if exists(select from portal_private.staff_purchase_executions x where
          (x.project_id,x.case_id)=(p_project,target) and x.state<>'cancelled') then
        raise exception using errcode='22023',message='staff_workflow_purchase_expenditure';
      end if;
      note_text := case p_command->>'expenditure' when 'true' then '지출 있음' when 'false' then '지출 없음' else '지출 여부 미지정' end;
      update portal_private.staff_workflow_cases set expenditure=(p_command->>'expenditure')::boolean,revision=new_revision,updated_at=recorded
        where (project_id,id)=(p_project,target);
    elsif operation = 'finish' then$b$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
      $a$    insert into portal_private.staff_workflow_steps (project_id,case_id,step_key,position,title,requirement,timeline)$a$,
      $b$    if source_id is not null then
      update portal_private.staff_workflow_cases c set expenditure=case
        when exists(select from portal_private.staff_purchase_executions x where (x.project_id,x.case_id)=(p_project,source_id)
          and x.state<>'cancelled') then true else original.expenditure end
        from portal_private.staff_workflow_cases original where (c.project_id,c.id)=(p_project,target)
        and (original.project_id,original.id)=(p_project,source_id);
    end if;
    insert into portal_private.staff_workflow_steps (project_id,case_id,step_key,position,title,requirement,timeline)$b$),
    ('portal_private.staff_workflow_summary(portal_private.staff_workflow_cases,portal_private.staff_duty_tasks,uuid,text,boolean)',
      $a$'templateSection',c.template_section));$a$,
      $b$'templateSection',c.template_section))
    || case when exists(select from portal_private.staff_purchase_executions x where (x.project_id,x.case_id)=(c.project_id,c.id)
       and x.state<>'cancelled') then jsonb_build_object('expenditure',true,'purchaseLinked',true)
       else jsonb_build_object('expenditure',c.expenditure) end;$b$),
    ('portal_private.staff_workflow_flow(uuid,uuid,uuid,uuid)',
      $a$'hasWorkflow',sc.id is not null$a$,
      $b$'assigneeName',source.assignee_name,'completedByName',case when l.child_index is null then source.completed_by_name
        else (select e->>'completedByName' from jsonb_array_elements(source.completed_subtasks) e where (e->>'index')::integer=l.child_index) end,
      'hasWorkflow',sc.id is not null$b$),
    ('portal_private.staff_workflow_get(uuid,uuid,uuid)',
      $a$'previousStatus',e.previous_status,$a$,
      $b$'completedDots',(select jsonb_agg(d->>'key') from jsonb_array_elements(e.timeline_change->'after'->'subtasks') d
        where d->>'done'='true' and not exists(select from jsonb_array_elements(e.timeline_change->'before'->'subtasks') b
          where b->>'key'=d->>'key' and b->>'done'='true')),
      'previousStatus',e.previous_status,$b$)
  ) edits(signature,anchor,replacement)
  loop
    definition := pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(definition,edit.anchor))<>2 then
      raise exception 'Unexpected workflow definition for %',edit.signature;
    end if;
    execute replace(definition,edit.anchor,edit.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

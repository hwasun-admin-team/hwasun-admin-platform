begin;

-- A dated occurrence can override the timeline DOT without changing other dates.
-- SQL NULL inherits; JSON false explicitly suppresses expenditure.
create function portal_private.staff_dot_expense_override_valid(expense jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select expense='false'::jsonb or (
    jsonb_typeof(expense)='object' and portal_private.staff_workflow_timeline_valid(
      jsonb_build_object('subtasks',jsonb_build_array(jsonb_build_object(
        'key','occurrence','title','Occurrence','important',false,'done',false,'expense',expense))),true)
  );
$$;

revoke all on function portal_private.staff_dot_expense_override_valid(jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_dot_expense_override_valid(jsonb) to portal_foundation_executor;

alter table portal_private.staff_workflow_dot_plans add column expense_override jsonb;
alter table portal_private.staff_workflow_dot_plans add constraint staff_workflow_dot_occurrence_expense_check
  check (expense_override is null or (
    occurrence_on is not null and portal_private.staff_dot_expense_override_valid(expense_override) is true));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Keep the existing actor checks, receipts, scope projection and transaction.
do $migration$
declare
  change record;
  body text;
begin
  for change in select * from (values
    ('portal_private.staff_workflow_preserve_dot_hints(jsonb,jsonb)',
     $old$'recurrence', prior.dot->'recurrence', 'expense', prior.dot->'expense')) || current.dot$old$,
     $new$'recurrence', prior.dot->'recurrence')) ||
       case when prior.dot ? 'expense' then jsonb_build_object('expense',prior.dot->'expense') else '{}'::jsonb end ||
       current.dot$new$),
    ('portal_private.staff_workflow_get(uuid,uuid,uuid)',
     $old$) || jsonb_strip_nulls(jsonb_build_object('hint',s.hint) || s.timeline) order by s.position$old$,
     $new$) || jsonb_strip_nulls(jsonb_build_object('hint',s.hint) || (s.timeline-'subtasks')) ||
       case when jsonb_typeof(s.timeline->'subtasks')='array'
         then jsonb_build_object('subtasks',s.timeline->'subtasks') else '{}'::jsonb end order by s.position$new$),
    ('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)',
     $old$'dotTitle',dot.val->>'title','expense',dot.val->'expense',$old$,
     $new$'dotTitle',dot.val->>'title',
      'expense',case when p.expense_override='false'::jsonb then null
        else coalesce(p.expense_override,dot.val->'expense') end,
      'expenseSuppressed',case when p.expense_override is null then coalesce(dot.val->'expense'='null'::jsonb,false)
        else p.expense_override='false'::jsonb end,
      'expenseOverride',p.expense_override,$new$),
    ('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)',
     $old$not portal_private.ops_keys(cmd,required_keys)$old$,
     $new$not portal_private.ops_keys(cmd,required_keys ||
      case when op='save' and cmd ? 'expenseOverride' then array['expenseOverride'] else array[]::text[] end)$new$),
    ('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)',
     $old$    who:=(cmd->>'assigneeId')::uuid;$old$,
     $new$    if cmd ? 'expenseOverride' and (occurrence is null or (
      cmd->'expenseOverride'<>'null'::jsonb and
      portal_private.staff_dot_expense_override_valid(cmd->'expenseOverride') is not true)) then
      raise exception using errcode='22023',message='staff_dot_occurrence_expense_invalid';
    end if;
    who:=(cmd->>'assigneeId')::uuid;$new$),
    ('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)',
     $old$      insert into portal_private.staff_workflow_dot_plans(project_id,case_id,step_key,dot_key,occurrence_on,start_on,due_on,assignee_id,note,shared_file_ids)
        values(p_project,target,step_,dot_,occurrence,first_day,last_day,who,btrim(cmd->>'note'),selected) returning * into plan;$old$,
     $new$      insert into portal_private.staff_workflow_dot_plans(project_id,case_id,step_key,dot_key,occurrence_on,start_on,due_on,assignee_id,note,shared_file_ids,expense_override)
        values(p_project,target,step_,dot_,occurrence,first_day,last_day,who,btrim(cmd->>'note'),selected,
          nullif(cmd->'expenseOverride','null'::jsonb)) returning * into plan;$new$),
    ('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)',
     $old$        assignee_id=who,note=btrim(cmd->>'note'),shared_file_ids=selected,revision=p.revision+1 where (p.project_id,p.id)=(p_project,plan.id);$old$,
     $new$        assignee_id=who,note=btrim(cmd->>'note'),shared_file_ids=selected,
        expense_override=case when cmd ? 'expenseOverride' then nullif(cmd->'expenseOverride','null'::jsonb) else p.expense_override end,
        revision=p.revision+1 where (p.project_id,p.id,p.revision)=(p_project,plan.id,plan.revision);
      if not found then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;$new$)
  ) edits(signature,anchor,replacement) loop
    body:=pg_get_functiondef(change.signature::regprocedure);
    if cardinality(string_to_array(body,change.anchor))<>2 then
      raise exception 'Unexpected workflow DOT occurrence expense dependency: %',change.signature;
    end if;
    execute replace(body,change.anchor,change.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

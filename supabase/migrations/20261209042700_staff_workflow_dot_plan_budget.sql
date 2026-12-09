begin;

-- SQL NULL inherits the base DOT plan, then the parent duty for older registrations.
-- Store planning choices only. No amount, memo, or purchase execution is written.
alter table portal_private.staff_workflow_dot_plans add column budget jsonb;

create function portal_private.staff_dot_plan_budget_valid(budget jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select case when jsonb_typeof(budget) is distinct from 'object' then false else (
    portal_private.ops_keys(budget,array['expenditure','budgetSource','paymentMethod'])
    and portal_private.staff_duty_metadata_valid(
      jsonb_build_object('leadTeam',null,'amount',null,'memo','') || budget)
    and (budget->'expenditure'='false'::jsonb or
      (budget->'expenditure'='true'::jsonb and budget->'budgetSource'<>'null'::jsonb and budget->'paymentMethod'<>'null'::jsonb))
  ) is true end;
$$;

revoke all on function portal_private.staff_dot_plan_budget_valid(jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_dot_plan_budget_valid(jsonb) to portal_foundation_executor;
alter table portal_private.staff_workflow_dot_plans add constraint staff_workflow_dot_plan_budget_check
  check (budget is null or portal_private.staff_dot_plan_budget_valid(budget));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Extend the current commands so authorization, optimistic revision and receipts remain atomic.
do $migration$
declare change record; body text;
begin
  for change in select * from (values
    ('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)',
     $old$'metadata',portal_private.staff_duty_metadata(t)-'memo'-'amount',$old$,
     $new$'budget',p.budget,
      'metadata',(portal_private.staff_duty_metadata(t)-'memo'-'amount') || coalesce(p.budget,baseline.budget,'{}'::jsonb),$new$),
    ('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)',
     $old$    join lateral jsonb_array_elements(s.timeline->'subtasks') dot(val) on dot.val->>'key'=p.dot_key$old$,
     $new$    join lateral jsonb_array_elements(s.timeline->'subtasks') dot(val) on dot.val->>'key'=p.dot_key
    left join portal_private.staff_workflow_dot_plans baseline
      on p.occurrence_on is not null and baseline.occurrence_on is null
      and (baseline.project_id,baseline.case_id,baseline.step_key,baseline.dot_key)=(p.project_id,p.case_id,p.step_key,p.dot_key)$new$),
    ('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)',
     $old$  if p_request is null or required_keys is null or not portal_private.ops_keys(cmd,required_keys)$old$,
     $new$  if p_request is null or required_keys is null or not portal_private.ops_keys(cmd,required_keys ||
    case when op='save' and cmd ? 'budget' then array['budget'] else array[]::text[] end)$new$),
    ('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)',
     $old$  if op='save' then
    if portal_private.ops_uuid(cmd->'caseId')$old$,
     $new$  if op='save' then
    if cmd ? 'budget' and cmd->'budget'<>'null'::jsonb and not portal_private.staff_dot_plan_budget_valid(cmd->'budget') then
      raise exception using errcode='22023',message='staff_dot_plan_budget_invalid';
    end if;
    if portal_private.ops_uuid(cmd->'caseId')$new$),
    ('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)',
     $old$      insert into portal_private.staff_workflow_dot_plans(project_id,case_id,step_key,dot_key,occurrence_on,start_on,due_on,assignee_id,note,shared_file_ids)
        values(p_project,target,step_,dot_,occurrence,first_day,last_day,who,btrim(cmd->>'note'),selected) returning * into plan;$old$,
     $new$      insert into portal_private.staff_workflow_dot_plans(project_id,case_id,step_key,dot_key,occurrence_on,start_on,due_on,assignee_id,note,shared_file_ids,budget)
        values(p_project,target,step_,dot_,occurrence,first_day,last_day,who,btrim(cmd->>'note'),selected,nullif(cmd->'budget','null'::jsonb)) returning * into plan;$new$),
    ('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)',
     $old$        assignee_id=who,note=btrim(cmd->>'note'),shared_file_ids=selected,revision=p.revision+1 where (p.project_id,p.id)=(p_project,plan.id);$old$,
     $new$        assignee_id=who,note=btrim(cmd->>'note'),shared_file_ids=selected,
        budget=case when cmd ? 'budget' then nullif(cmd->'budget','null'::jsonb) else p.budget end,
        revision=p.revision+1 where (p.project_id,p.id)=(p_project,plan.id);$new$),
    ('portal_private.staff_workflow_create_with_dot_plans(uuid,uuid,uuid,jsonb)',
     $old$portal_private.ops_keys(entry,array['stepKey','dotKey','occurrenceOn','startOn','dueOn','assigneeId','note'])$old$,
     $new$portal_private.ops_keys(entry,array['stepKey','dotKey','occurrenceOn','startOn','dueOn','assigneeId','note'] ||
       case when entry ? 'budget' then array['budget'] else array[]::text[] end)$new$)
  ) changes(target, anchor, replacement) loop
    body := pg_get_functiondef(change.target::regprocedure);
    if cardinality(string_to_array(body,change.anchor))<>2 then raise exception 'Unexpected definition of %',change.target; end if;
    execute replace(body,change.anchor,change.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

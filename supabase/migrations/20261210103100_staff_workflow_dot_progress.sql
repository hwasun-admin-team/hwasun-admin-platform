begin;

-- Retain the stage's prior status only for automatic completion. Earlier
-- records and explicitly completed stages have no marker and stay unchanged.
alter table portal_private.staff_workflow_steps
  add column dot_completion_origin jsonb,
  add check (dot_completion_origin is null or status = 'done');
grant update (dot_completion_origin) on portal_private.staff_workflow_steps to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
grant trigger on portal_private.staff_workflow_steps to portal_foundation_executor;
set local role portal_foundation_executor;

-- Order and presentation edits do not change checklist completion.
create function portal_private.staff_workflow_dot_flags(dots jsonb)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select coalesce(jsonb_object_agg(d->>'key',d->'done'),'{}')
  from jsonb_array_elements(case when jsonb_typeof(dots)='array' then dots else '[]' end) d
  where d->>'key' is not null;
$$;

create function portal_private.staff_workflow_progress_for_dots()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare
  dots jsonb := portal_private.staff_workflow_dot_flags(new.timeline->'subtasks');
  all_done boolean;
begin
  if tg_op='UPDATE' and dots=portal_private.staff_workflow_dot_flags(old.timeline->'subtasks') then
    return new;
  end if;
  if new.status in ('skipped','not_applicable')
    or (new.status='done' and new.dot_completion_origin is null)
    or not exists (
      select from portal_private.staff_workflow_cases c
      join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(c.project_id,c.id)
      where (c.project_id,c.id)=(new.project_id,new.case_id)
        and c.status='open' and t.deleted_at is null and t.completed_at is null
    ) then return new; end if;

  all_done := dots<>'{}' and not exists (
    select from jsonb_each(dots) d where d.value is distinct from 'true'::jsonb
  );
  if not all_done and new.dot_completion_origin is not null then
    new.status := new.dot_completion_origin->>'status';
    new.follow_up_on := (new.dot_completion_origin->>'followUpOn')::date;
    new.dot_completion_origin := null;
  elsif all_done and new.status<>'done' then
    new.dot_completion_origin := jsonb_build_object('status',new.status,'followUpOn',new.follow_up_on);
    new.status := 'done';
    new.follow_up_on := null;
  end if;
  return new;
end;
$$;

-- Earlier clients saved individual completions without changing the stage.
-- Read those rows as done when no later explicit stage choice supersedes
-- the checklist result. Authenticated finish seals the same visible state.
create function portal_private.staff_workflow_effective_step_status(stage portal_private.staff_workflow_steps)
returns text language plpgsql stable security invoker set search_path='' set row_security=on as $$
declare
  dots jsonb := portal_private.staff_workflow_dot_flags(stage.timeline->'subtasks');
  latest_action text;
begin
  if stage.status in ('done','not_applicable','skipped') or dots='{}'
    or exists(select from jsonb_each(dots) d where d.value is distinct from 'true'::jsonb)
    or not exists(select from portal_private.staff_workflow_cases c
      where (c.project_id,c.id)=(stage.project_id,stage.case_id) and c.status='open')
  then return stage.status; end if;

  select e.action into latest_action
  from portal_private.staff_workflow_events e
  where (e.project_id,e.case_id)=(stage.project_id,stage.case_id) and (
    (e.action='step' and e.step_key=stage.step_key)
    or (e.action='editTimeline' and (
      (e.timeline_change->>'stepKey'=stage.step_key and
        portal_private.staff_workflow_dot_flags(e.timeline_change#>'{before,subtasks}')
        <> portal_private.staff_workflow_dot_flags(e.timeline_change#>'{after,subtasks}'))
      or (e.timeline_change->>'action'='moveDot'
        and e.timeline_change->>'stepKey'<>e.timeline_change->>'toStepKey'
        and stage.step_key in (e.timeline_change->>'stepKey',e.timeline_change->>'toStepKey'))
    ))
  ) order by e.revision desc limit 1;
  return case when latest_action='step' then stage.status else 'done' end;
end;
$$;
revoke all on function portal_private.staff_workflow_progress_for_dots(),
  portal_private.staff_workflow_dot_flags(jsonb),
  portal_private.staff_workflow_effective_step_status(portal_private.staff_workflow_steps)
  from public,anon,authenticated,service_role;

-- This runs only with the existing, locked writes to the saved checklist.
-- Per-date completion updates a DOT plan row and never changes a shared stage.
do $progress$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('portal_private.staff_workflow_get(uuid,uuid,uuid)',
      $old$'status',s.status,'note',s.note,'followUpOn',s.follow_up_on$old$,
      $new$'status',effective.status,'note',s.note,'followUpOn',case when effective.status='waiting' then s.follow_up_on end,
          'dotAutoCompleted',case when s.dot_completion_origin is not null or (effective.status='done' and s.status<>'done') then true end$new$),
    ('portal_private.staff_workflow_get(uuid,uuid,uuid)',
      $old$from portal_private.staff_workflow_steps s where s.project_id = p_project and s.case_id = p_case$old$,
      $new$from portal_private.staff_workflow_steps s
          cross join lateral (select portal_private.staff_workflow_effective_step_status(s) as status) effective
          where s.project_id = p_project and s.case_id = p_case$new$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
      $old$set status = new_status,note = note_text,follow_up_on = follow_up$old$,
      $new$set status = new_status,note = note_text,follow_up_on = follow_up,dot_completion_origin = null$new$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
      $old$if exists (select from portal_private.staff_workflow_steps s where s.project_id = p_project and s.case_id = target
        and (s.status = 'waiting' or (s.requirement = 'required' and s.status not in ('done','skipped')))) then$old$,
      $new$if exists (select from portal_private.staff_workflow_steps s
        cross join lateral (select portal_private.staff_workflow_effective_step_status(s) as status) effective
        where s.project_id = p_project and s.case_id = target
        and (effective.status = 'waiting' or (s.requirement = 'required' and effective.status not in ('done','skipped')))) then$new$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
      $old$    note_text := p_command->>'outcome';$old$,
      $new$    update portal_private.staff_workflow_steps s set status='done',follow_up_on=null
      where (s.project_id,s.case_id)=(p_project,target) and s.status<>'done'
        and portal_private.staff_workflow_effective_step_status(s)='done';
    note_text := p_command->>'outcome';$new$),
    ('portal_private.staff_workflow_set_dot_done(uuid,uuid,text,uuid,jsonb,bytea)',
      $old$if stage.status not in ('pending','active','waiting') then$old$,
      $new$if stage.status not in ('pending','active','waiting') and not (
    stage.status='done' and stage.dot_completion_origin is not null and exists (
      select from portal_private.staff_duty_tasks t
      where (t.project_id,t.id)=(p_project,target) and t.completed_at is null and t.deleted_at is null
    )
  ) then$new$)
  ) as edits(signature,anchor,replacement)
  loop
    definition := replace(pg_get_functiondef(patch.signature::regprocedure), E'\r\n', E'\n');
    if cardinality(string_to_array(definition,patch.anchor))<>2 then
      raise exception 'Unexpected workflow DOT progress dependency: %', patch.signature;
    end if;
    execute replace(definition,patch.anchor,patch.replacement);
  end loop;
end;
$progress$;

create trigger staff_workflow_progress_for_dots
  before insert or update of timeline on portal_private.staff_workflow_steps
  for each row execute function portal_private.staff_workflow_progress_for_dots();

reset role;
revoke trigger on portal_private.staff_workflow_steps from portal_foundation_executor;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

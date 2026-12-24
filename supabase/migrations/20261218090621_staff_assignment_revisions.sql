begin;

-- A change to a calendar or inbox is a reason to re-read the authorized
-- projection. It is not a new result, reminder, read receipt or popup.
-- Existing commands already run under the executor and project lock.
create function portal_private.staff_assignment_revision()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare
  project_ uuid := coalesce(new.project_id,old.project_id);
  actor_ uuid := portal_private.foundation_actor();
  duty_ uuid;
  direct_ uuid[] := '{}';
  owner_ uuid;
  old_owner_ uuid;
  team_ text;
  old_team_ text;
  viewers_ uuid[];
begin
  if tg_table_name='staff_duty_tasks' then
    duty_:=new.id;
    owner_:=new.assignee_id;
    team_:=new.shared_team;
    if tg_op='UPDATE' then
      old_owner_:=old.assignee_id;
      old_team_:=old.shared_team;
      -- Parent dates, title and availability also affect jointly assigned
      -- work and the calendar of a helper with a private DOT assignment.
      select array(
        select c.user_id from portal_private.staff_duty_coassignees c
          where (c.project_id,c.duty_id)=(project_,duty_)
        union all
        select p.assignee_id from portal_private.staff_workflow_dot_plans p
          where (p.project_id,p.case_id)=(project_,duty_) and p.assignee_id is not null
      ) into direct_;
      if old.deleted_at is distinct from new.deleted_at then
        -- Deleting or restoring the parent hides or reveals its requests.
        direct_:=direct_ || array(
          select who.id from portal_private.staff_workflow_stage_help h
          cross join lateral (values (h.sender_id),(h.recipient_id)) who(id)
          where (h.project_id,h.case_id)=(project_,duty_)
          union all
          select who.id from portal_private.staff_workflow_handoffs h
          cross join lateral (values (h.sender_id),(h.recipient_id)) who(id)
          where (h.project_id,h.case_id)=(project_,duty_)
        );
      end if;
    end if;
  elsif tg_table_name='staff_duty_coassignees' then
    duty_:=coalesce(new.duty_id,old.duty_id);
    direct_:=array[coalesce(new.user_id,old.user_id)];
    select t.assignee_id into owner_ from portal_private.staff_duty_tasks t
      where (t.project_id,t.id)=(project_,duty_) and t.deleted_at is null;
  elsif tg_table_name='staff_workflow_handoffs' then
    -- Stage sharing is an incoming handoff, not a stage help request.
    direct_:=array[new.recipient_id];
  elsif tg_table_name='staff_workflow_dot_plans' then
    duty_:=new.case_id;
    if tg_op='UPDATE' and old.completed_at is distinct from new.completed_at then
      -- An owner checking a helper's DOT can remove work from their inbox,
      -- but must never be reported as a submission by that helper.
      direct_:=array[new.assignee_id];
    else
      -- Existing staff_dot_result_change already wakes BOTH the previous
      -- and next helper on a reassignment, cancellation or deletion.
      if tg_op='INSERT' or old.assignee_id is not distinct from new.assignee_id then
        direct_:=array[new.assignee_id];
      end if;
      select t.assignee_id into owner_ from portal_private.staff_duty_tasks t
        where (t.project_id,t.id)=(project_,duty_) and t.deleted_at is null;
      direct_:=direct_ || array(
        select m.user_id from public.portal_memberships m where m.project_id=project_
          and m.user_id in (old.result_requested_by,new.result_requested_by) and m.role='coordinator'
      );
    end if;
  end if;

  -- The author already refreshes locally. Most single-person changes end
  -- here, without expanding a directory or passing any content to Realtime.
  direct_:=array_remove(direct_||array[owner_,old_owner_],null);
  if actor_ is not null then direct_:=array_remove(direct_,actor_); end if;
  if team_ is null and old_team_ is null then
    if cardinality(direct_)=0 then return null; end if;
    select array(
      select p.id from (select distinct unnest(direct_) id) d
      cross join lateral portal_private.staff_duty_people(project_,d.id) p
    ) into viewers_;
  else
    -- Match the team branch of staff_duty_list('mine') before AND after
    -- the edit. The old team must drop withdrawn work. A calendar color,
    -- an inactive employee or unrelated administrator confers no access.
    with enabled as materialized (select id,team from portal_private.staff_duty_people(project_))
    select array(
      select p.id from enabled p where p.id is distinct from actor_ and (
        p.id=any(direct_)
        or (p.team=team_ and exists(select from enabled o where (o.id,o.team)=(owner_,team_)))
        or (p.team=old_team_ and exists(select from enabled o where (o.id,o.team)=(old_owner_,old_team_)))
      )
    ) into viewers_;
  end if;
  if cardinality(viewers_)>0 then
    -- A single command can add a handoff and several DOTs, or replace
    -- the primary and joint roles together. One committed revision is
    -- sufficient. Compare only the version created in this transaction,
    -- never persist an xid or suppress a subsequent transaction's signal.
    perform portal_private.staff_result_notify(project_,variadic array(
      select id from unnest(viewers_) as v(id) where not exists (
        select from public.portal_staff_result_revisions r
        where (r.project_id,r.actor_id)=(project_,v.id) and r.xmin=pg_current_xact_id()::xid
      )
    ));
  end if;
  return null;
end;
$$;
revoke all on function portal_private.staff_assignment_revision() from public,anon,authenticated,service_role;

-- PostgreSQL runs AFTER triggers in name order. Let existing staff_reminder_*
-- and staff_result_* handlers wake their recipients before filling any gaps.
create trigger staff_visibility_task_insert after insert on portal_private.staff_duty_tasks
  for each row when (new.deleted_at is null) execute function portal_private.staff_assignment_revision();
create trigger staff_visibility_task_change after update on portal_private.staff_duty_tasks
  for each row when (old.deleted_at is distinct from new.deleted_at or (new.deleted_at is null and
    (old.assignee_id,old.shared_team,old.title,old.due_on,old.calendar,old.date_presence,old.structure,old.completed_subtasks,old.completed_at)
      is distinct from
    (new.assignee_id,new.shared_team,new.title,new.due_on,new.calendar,new.date_presence,new.structure,new.completed_subtasks,new.completed_at)))
  execute function portal_private.staff_assignment_revision();
create trigger staff_visibility_participant after insert or delete on portal_private.staff_duty_coassignees
  for each row execute function portal_private.staff_assignment_revision();
create trigger staff_visibility_handoff after insert on portal_private.staff_workflow_handoffs
  for each row when (new.state='sent') execute function portal_private.staff_assignment_revision();
create trigger staff_visibility_dot_insert after insert on portal_private.staff_workflow_dot_plans
  for each row when (new.assignee_id is not null) execute function portal_private.staff_assignment_revision();
create trigger staff_visibility_dot_change after update on portal_private.staff_workflow_dot_plans
  for each row when ((old.assignee_id is not null or new.assignee_id is not null) and
    (old.assignee_id,old.start_on,old.due_on,old.step_key,old.dot_key,old.note,old.shared_file_ids,old.completed_at)
      is distinct from
    (new.assignee_id,new.start_on,new.due_on,new.step_key,new.dot_key,new.note,new.shared_file_ids,new.completed_at))
  execute function portal_private.staff_assignment_revision();

commit;

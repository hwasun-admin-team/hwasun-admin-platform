begin;

-- A plan is a particular assignment or occurrence. Its dates, replies and
-- revision do not tell us when it was checked. Leave historical rows alone.
alter table portal_private.staff_workflow_dot_plans add column completed_at timestamptz;

create function portal_private.staff_dot_occurrence_completion_time()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  new.completed_at := case when new.occurrence_done then statement_timestamp() end;
  return new;
end;
$$;
revoke all on function portal_private.staff_dot_occurrence_completion_time() from public,anon,authenticated,service_role;
create trigger staff_dot_occurrence_completion_time
  before update of occurrence_done on portal_private.staff_workflow_dot_plans
  for each row when (new.occurrence_on is not null and old.occurrence_done is distinct from new.occurrence_done)
  execute function portal_private.staff_dot_occurrence_completion_time();

-- Non-dated checks live on the step. A status-only update can change the
-- timeline in a BEFORE trigger. Read the final flags and leave revision,
-- assignment, stage ownership of the check and all alert triggers alone.
create function portal_private.staff_dot_timeline_completion_time()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  update portal_private.staff_workflow_dot_plans p
    set completed_at=case when cur.value='true'::jsonb then statement_timestamp() end
    from jsonb_each(portal_private.staff_workflow_dot_flags(old.timeline->'subtasks')) prev
    join jsonb_each(portal_private.staff_workflow_dot_flags(new.timeline->'subtasks')) cur on cur.key=prev.key
    where (p.project_id,p.case_id,p.step_key)=(new.project_id,new.case_id,new.step_key)
      and p.occurrence_on is null and p.dot_key=cur.key
      and (prev.value='true'::jsonb)<>(cur.value='true'::jsonb);
  return null;
end;
$$;
revoke all on function portal_private.staff_dot_timeline_completion_time() from public,anon,authenticated,service_role;
create trigger staff_dot_timeline_completion_time after update on portal_private.staff_workflow_steps
  for each row when (old.timeline->'subtasks' is distinct from new.timeline->'subtasks')
  execute function portal_private.staff_dot_timeline_completion_time();

-- Patch the existing projection as its owner and restore any temporary grants.
do $enter$
declare
  may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('dot_completion.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('dot_completion.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- Older assigned DOTs sometimes have an exact completion event. Only consult
-- that event for an active check and its current assignee, never an answer,
-- attachment or other occurrence. A calendar-only viewer sees no timestamp.
do $projection$
declare
  body text:=pg_get_functiondef('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure);
  checked constant text:=$expr$case when p.occurrence_on is null then coalesce((dot.val->>'done')::boolean,false) else p.occurrence_done end$expr$;
  anchor constant text:='''done'',' || checked;
begin
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected DOT plan reader'; end if;
  execute replace(body,anchor,anchor || $new$,
      'completedAt',case when rights.party and ($new$ || checked || $new$) then
        coalesce(p.completed_at,(
          select max(e.occurred_at) from portal_private.staff_result_events e
          where (e.project_id,e.source,e.object_id,e.duty_id,e.event_kind,e.person_id)
            =(p.project_id,'dot',p.id,p.case_id,'completion',p.assignee_id)
        ))
      end$new$);
end;
$projection$;

reset role;
do $leave$
begin
  if current_setting('dot_completion.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('dot_completion.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('dot_completion.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
notify pgrst,'reload schema';
commit;

begin;

-- Replace the command under its original non-login owner. Restore both the
-- schema privilege and the prior membership settings within this transaction.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('cooperation_guard.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('cooperation_guard.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- Both saving a different assignee and canceling clear the current response.
-- Check the dated occurrence independently from the base timeline. Keep the
-- existing actor lock, revision check, permission scope and write receipt.
do $guard$
declare
  body text:=pg_get_functiondef('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)'::regprocedure);
  rights constant text:=$old$if task.id is null or not (manager or coalesce(plan.assignee_id=p_actor,false))$old$;
  revision constant text:=$old$if coalesce(plan.revision,0)<>(cmd->>'expectedRevision')::integer then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;$old$;
begin
  if cardinality(string_to_array(body,rights))<>2 or cardinality(string_to_array(body,revision))<>2
      or position('staff_dot_plan_has_result' in body)>0 then
    raise exception 'Unexpected staff_dot_plan_change definition';
  end if;

  -- After self-cancellation a recipient no longer has access. A retry of the
  -- exact acknowledged operation returns only its known ID, even if someone
  -- else has since been assigned. Never re-run it on the new assignment.
  body:=replace(body,rights,$retry$if op='cancel' and task.id is not null and exists(
    select from portal_private.staff_workflow_flow_receipts r
    where (r.project_id,r.actor_id,r.request_id,r.result_id)=(p_project,p_actor,p_request,plan.id)
      and r.command_hash=fingerprint
  ) then return jsonb_build_object('id',plan.id); end if;
  $retry$||rights);

  execute replace(body,revision,revision||$check$
  if (op='cancel' or (op='save' and plan.assignee_id is distinct from (cmd->>'assigneeId')::uuid)) and (
    (case when occurrence is null then coalesce((dot->>'done')::boolean,false) else coalesce(plan.occurrence_done,false) end)
    or coalesce(plan.response,'')<>''
    or exists(select from portal_private.staff_workflow_files f
      where (f.project_id,f.case_id,f.dot_plan_id,f.dot_plan_recipient)=(p_project,target,plan.id,plan.assignee_id)
        and f.committed_at is not null)
  ) then
    raise exception using errcode='22023',message='staff_dot_plan_has_result';
  end if;
$check$);
end;
$guard$;
reset role;

-- The timeline editor, including removal of a whole stage, can otherwise
-- delete a plan without using the assignment command. An explicit release
-- must come first. Do not affect archived parent cleanup or unassigned rows.
create function portal_private.staff_assigned_dot_before_delete() returns trigger
language plpgsql security invoker set search_path='' as $protect$
begin
  if exists(select from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(old.project_id,old.case_id) and t.deleted_at is null) then
    raise exception using errcode='22023',message='staff_dot_plan_assigned';
  end if;
  return old;
end;
$protect$;
revoke all on function portal_private.staff_assigned_dot_before_delete() from public,anon,authenticated,service_role;
create trigger staff_assigned_dot_before_delete before delete on portal_private.staff_workflow_dot_plans
  for each row when (old.assignee_id is not null) execute function portal_private.staff_assigned_dot_before_delete();

do $leave$
begin
  if current_setting('cooperation_guard.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('cooperation_guard.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('cooperation_guard.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
commit;

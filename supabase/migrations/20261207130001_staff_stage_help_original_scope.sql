begin;

-- A DOT assignment's private originals remain governed by that assignment.
-- Stage help cannot promise a file that its recipient cannot read in Storage.
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_stage_help_validate_originals(p_project uuid,p_case uuid,p_step text,p_dot text,p_ids jsonb)
returns uuid[] language plpgsql stable security invoker set search_path='' set row_security=on as $$
declare ids uuid[];
begin
  ids:=portal_private.staff_help_validate_shared_files(p_project,p_case,p_step,p_dot,p_ids);
  if exists(select from portal_private.staff_workflow_files f where (f.project_id,f.case_id)=(p_project,p_case)
    and f.dot_plan_id is not null and f.id=any(ids)) then
    raise exception using errcode='22023',message='staff_help_invalid_files';
  end if;
  return ids;
end;
$$;
revoke all on function portal_private.staff_stage_help_validate_originals(uuid,uuid,text,text,jsonb) from public,anon,authenticated,service_role;

do $projections$
declare
  cmd text:=pg_get_functiondef('portal_private.staff_stage_help_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  validation text:='portal_private.staff_help_validate_shared_files(p_project,';
  file_json text:=pg_get_functiondef('portal_private.staff_workflow_file_json(portal_private.staff_workflow_files)'::regprocedure);
  field text:='''uploaderName'',f.uploader_name)';
begin
  if cardinality(string_to_array(cmd,validation))<>2 or cardinality(string_to_array(file_json,field))<>2 then
    raise exception 'Unexpected workflow original projection'; end if;
  execute replace(cmd,validation,'portal_private.staff_stage_help_validate_originals(p_project,');
  execute replace(file_json,field,'''uploaderName'',f.uploader_name,''stageHelpShareable'',f.dot_plan_id is null)');
end;
$projections$;

create or replace view portal_private.staff_help_shared_originals with (security_invoker=true) as
select h.project_id,h.id as help_id,h.case_id,h.recipient_id,f.id as file_id
  from portal_private.staff_workflow_stage_help h
  join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(h.project_id,h.case_id) and c.status='open'
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(h.project_id,h.case_id) and t.deleted_at is null
  join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.step_key)=(h.project_id,h.case_id,h.step_key)
    and f.id=any(h.shared_file_ids) and f.kind='material' and f.committed_at is not null and f.dot_plan_id is null
    and (h.dot_key is null or h.dot_key=f.dot_key)
  where h.state in ('requested','answered');

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

begin;

-- Existing requests did not delegate any of the sender's originals. A new
-- request records the exact files the sender saw and agreed to share.
alter table portal_private.staff_workflow_stage_help add column shared_file_ids uuid[] not null default '{}';

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_help_validate_shared_files(p_project uuid,p_case uuid,p_step text,p_dot text,p_ids jsonb)
returns uuid[] language plpgsql stable security invoker set search_path='' set row_security=on as $$
declare
  selected_ids uuid[];
begin
  if p_ids is null then return '{}'; end if;
  if jsonb_typeof(p_ids)<>'array' then
    raise exception using errcode='22023',message='staff_help_invalid_files';
  end if;
  if exists(select from jsonb_array_elements(p_ids) e where portal_private.ops_uuid(e) is not true) then
    raise exception using errcode='22023',message='staff_help_invalid_files';
  end if;
  select coalesce(array_agg(f.id order by f.id),'{}') into selected_ids
    from portal_private.staff_workflow_files f
    where (f.project_id,f.case_id,f.step_key)=(p_project,p_case,p_step)
      and f.kind='material' and f.committed_at is not null and (p_dot is null or f.dot_key=p_dot)
      and f.id in (select e::uuid from jsonb_array_elements_text(p_ids) e);
  -- Count the input, so duplicate, stale and out-of-scope IDs all fail
  -- atomically without revealing whether any particular original exists.
  if cardinality(selected_ids)<>jsonb_array_length(p_ids) then
    raise exception using errcode='22023',message='staff_help_invalid_files';
  end if;
  return selected_ids;
end;
$$;

-- Only original submissions in this stage can be read through the grant.
-- Moving a file out, closing the case or resolving the request ends access.
-- Links to other cases and final evidence have no representation here.
create view portal_private.staff_help_shared_originals with (security_invoker=true) as
select h.project_id,h.id as help_id,h.case_id,h.recipient_id,f.id as file_id
  from portal_private.staff_workflow_stage_help h
  join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(h.project_id,h.case_id) and c.status='open'
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(h.project_id,h.case_id) and t.deleted_at is null
  join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.step_key)=(h.project_id,h.case_id,h.step_key)
    and f.id=any(h.shared_file_ids) and f.kind='material' and f.committed_at is not null
    and (h.dot_key is null or h.dot_key=f.dot_key)
  where h.state in ('requested','answered');

create function portal_private.staff_stage_help_detail(p_project uuid,p_actor uuid,p_help uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  rows_ jsonb;
  sources jsonb := '[]';
begin
  if p_help is null then raise exception using errcode='22023',message='staff_help_invalid'; end if;
  -- Includes the ordinary requester/recipient checks, active account check
  -- and scoped case-read flags for this exact help request.
  rows_ := portal_private.staff_stage_help_list(p_project,p_actor,null,p_help);
  if (rows_->0->>'canOpenCase')::boolean or rows_->0->>'recipientId'=p_actor::text then
    select coalesce(jsonb_agg(portal_private.staff_workflow_file_json(f) || jsonb_strip_nulls(jsonb_build_object('dotTitle',(
        select d->>'title' from jsonb_array_elements(s.timeline->'subtasks') d where d->>'key'=f.dot_key
      ))) order by f.committed_at,f.id),'[]') into sources
      from portal_private.staff_help_shared_originals g
      join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(g.project_id,g.case_id,g.file_id)
      join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(f.project_id,f.case_id,f.step_key)
      where (g.project_id,g.help_id)=(p_project,p_help);
  end if;
  return jsonb_set(rows_,'{0,sharedFiles}',sources);
end;
$$;
create or replace function public.portal_staff_workflow_help_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid default null,p_help_id uuid default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select case when p_help_id is not null and p_case_id is null
    then portal_private.staff_stage_help_detail(p_project_id,p_expected_actor_id,p_help_id)
    else portal_private.staff_stage_help_list(p_project_id,p_expected_actor_id,p_case_id,p_help_id) end;
$$;

-- Keep the existing authorization, request fingerprint, account lookup and
-- transaction locks for help creation. The unmodified command still takes
-- part in its fingerprint, including the exact file selection.
do $integrate$
declare
  cmd text:=pg_get_functiondef('portal_private.staff_stage_help_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  storage_gate text:=pg_get_functiondef('portal_private.staff_workflow_object_allowed(text,text,boolean)'::regprocedure);
  keys_anchor text:='ops_keys(cmd-''dotKey''-''material'',array[';
  fields_anchor text:='recipient_name,note,requested_material)';
  values_anchor text:='person.name,note_,btrim(cmd->>''material''))';
  read_anchor text:='  select * into strict scope from portal_private.staff_workflow_scope(f.project_id,actor,f.case_id,false);';
begin
  if cardinality(string_to_array(cmd,keys_anchor))<>2 or cardinality(string_to_array(cmd,fields_anchor))<>2
    or cardinality(string_to_array(cmd,values_anchor))<>2 or cardinality(string_to_array(storage_gate,read_anchor))<>2 then
    raise exception 'Unexpected stage help or workflow storage definition';
  end if;
  cmd:=replace(cmd,keys_anchor,'ops_keys(cmd-''dotKey''-''material''-''sharedFileIds'',array[');
  cmd:=replace(cmd,fields_anchor,'recipient_name,note,requested_material,shared_file_ids)');
  execute replace(cmd,values_anchor,$insert$person.name,note_,btrim(cmd->>'material'),
        portal_private.staff_help_validate_shared_files(p_project,(cmd->>'caseId')::uuid,cmd->>'stepKey',dot_,cmd->'sharedFileIds'))$insert$);

  execute replace(storage_gate,read_anchor,$allow$  if not p_insert and f.committed_at is not null and exists(
    select from portal_private.staff_help_shared_originals g
    where (g.project_id,g.case_id,g.file_id,g.recipient_id)=(f.project_id,f.case_id,f.id,actor)
  ) and exists(select from portal_private.staff_duty_people(f.project_id,actor)) then return true; end if;
$allow$||read_anchor);
end;
$integrate$;
revoke all on portal_private.staff_help_shared_originals from public,anon,authenticated,service_role;
revoke all on function portal_private.staff_help_validate_shared_files(uuid,uuid,text,text,jsonb),
  portal_private.staff_stage_help_detail(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_stage_help_detail(uuid,uuid,uuid) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

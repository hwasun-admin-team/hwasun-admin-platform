begin;

-- Keep the storage path, file id, checksum and links immutable.
grant update(filename) on portal_private.staff_workflow_files to portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_dot_name_editable(f portal_private.staff_workflow_files,p_actor uuid,p_manage boolean)
returns boolean language sql stable security invoker set search_path='' as $$
  select f.kind='material' and f.committed_at is not null and f.dot_key is not null
    and f.help_request_id is null and f.dot_plan_id is null
    and portal_private.staff_evidence_manager(f.project_id,f.evidence_owner)
    and exists (
      select from portal_private.staff_duty_tasks t
      join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(t.project_id,t.id)
      join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(c.project_id,c.id,f.step_key)
      where (t.project_id,t.id)=(f.project_id,f.case_id)
        and (t.assignee_id=p_actor or p_manage) and t.deleted_at is null and t.completed_at is null
        and c.status='open' and exists (
          select from jsonb_array_elements(s.timeline->'subtasks') d where d->>'key'=f.dot_key
        )
    );
$$;

-- Only advertise editing on the case's original entries. Links and copies
-- projected by the other list branches must remain read-only.
do $patch$
declare
  def text:=pg_get_functiondef('portal_private.staff_workflow_file_list(uuid,uuid,uuid)'::regprocedure);
  anchor text:='select portal_private.staff_workflow_file_json(f) item,f.committed_at observed,f.id';
begin
  if cardinality(string_to_array(def,anchor))<>2 then raise exception 'unexpected workflow file list'; end if;
  execute replace(def,anchor,$replacement$select portal_private.staff_workflow_file_json(f)
      ||jsonb_build_object('canRename',portal_private.staff_dot_name_editable(f,p_actor,actor.can_manage))
      item,f.committed_at observed,f.id$replacement$);
end;
$patch$;

create function portal_private.staff_workflow_dot_file_rename(
  p_project uuid,p_actor uuid,p_case uuid,p_file uuid,p_step text,p_dot text,p_expected text,p_name text)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  previous text;
  next_name text:=btrim(p_name);
  ext text:=substring(next_name from '[.][[:alnum:]]+$');
begin
  select * into strict actor from portal_private.staff_workflow_scope(p_project,p_actor,p_case,true);
  select f.filename into previous from portal_private.staff_workflow_files f
    where (f.project_id,f.case_id,f.id,f.step_key,f.dot_key)=(p_project,p_case,p_file,p_step,p_dot)
      and portal_private.staff_dot_name_editable(f,p_actor,actor.can_manage)
    for update;
  if not found then raise exception using errcode='42501',message='staff_dot_file_unavailable'; end if;
  if ext is null or lower(ext) is distinct from lower(substring(previous from '[.][[:alnum:]]+$'))
    or length(next_name)>200 or next_name ~ '[/\\[:cntrl:]]'
    or left(next_name,length(next_name)-length(ext)) !~ '[^.[:space:]]' then
    raise exception using errcode='22023',message='staff_dot_file_invalid_name';
  end if;
  if previous=next_name then return true; end if;
  if previous is distinct from p_expected then
    raise exception using errcode='40001',message='staff_dot_file_name_changed';
  end if;
  update portal_private.staff_workflow_files set filename=next_name
    where (project_id,case_id,id)=(p_project,p_case,p_file);
  return found;
end;
$$;

create function public.portal_staff_workflow_dot_file_rename_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_file_id uuid,
  p_step_key text,p_dot_key text,p_expected_name text,p_name text)
returns boolean language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_dot_file_rename(
    p_project_id,p_expected_actor_id,p_case_id,p_file_id,p_step_key,p_dot_key,p_expected_name,p_name);
$$;
revoke all on function portal_private.staff_dot_name_editable(portal_private.staff_workflow_files,uuid,boolean),
  portal_private.staff_workflow_dot_file_rename(uuid,uuid,uuid,uuid,text,text,text,text),
  public.portal_staff_workflow_dot_file_rename_v1(uuid,uuid,uuid,uuid,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_dot_file_rename(uuid,uuid,uuid,uuid,text,text,text,text),
  public.portal_staff_workflow_dot_file_rename_v1(uuid,uuid,uuid,uuid,text,text,text,text) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

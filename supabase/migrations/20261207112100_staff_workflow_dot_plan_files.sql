begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- A plan identifies one occurrence of one DOT. Reading the original never
-- grants case visibility, and a replacement assignee does not inherit files.
create function portal_private.staff_dot_file_allowed(f portal_private.staff_workflow_files, actor uuid, writing boolean)
returns boolean language sql stable security invoker set search_path='' as $$
  select actor is not null and actor=portal_private.foundation_actor()
    and exists(select from portal_private.staff_duty_people(f.project_id,actor))
    and exists (
      select from portal_private.staff_workflow_dot_plans p
      join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p.project_id,p.case_id) and t.deleted_at is null
      join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(p.project_id,p.case_id)
      join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(p.project_id,p.case_id,p.step_key)
      where (p.project_id,p.case_id,p.step_key,p.dot_key)=(f.project_id,f.case_id,f.step_key,f.dot_key)
        and exists(select from jsonb_array_elements(s.timeline->'subtasks') d where d->>'key'=p.dot_key)
        and (
          (p.id=f.dot_plan_id and (t.assignee_id=actor or portal_private.access_admin(p.project_id)
            or (p.assignee_id=actor and f.dot_plan_recipient=actor))
            and (not writing or (f.uploader=actor and p.assignee_id is not distinct from f.dot_plan_recipient
              and c.status='open' and t.completed_at is null and not (s.requirement='required' and s.status='skipped'))))
          or (not writing and p.assignee_id=actor and f.id=any(p.shared_file_ids)
            and f.kind='material' and f.committed_at is not null)
        )
    );
$$;

create function portal_private.staff_dot_file_prepare(p_project uuid,p_actor uuid,p_case uuid,p_plan uuid,p_id uuid,
  p_kind text,p_step text,p_dot text,p_name text,p_mime text,p_size integer,p_sha text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor_info record; plan portal_private.staff_workflow_dot_plans; f portal_private.staff_workflow_files;
begin
  select * into strict actor_info from portal_private.staff_duty_actor(p_project,p_actor,true);
  select * into plan from portal_private.staff_workflow_dot_plans
    where (project_id,case_id,id,step_key,dot_key)=(p_project,p_case,p_plan,p_step,p_dot);
  if not found or p_kind is distinct from 'material' or p_id is null then
    raise insufficient_privilege using message='staff_dot_plan_unavailable';
  end if;
  f.project_id:=p_project; f.case_id:=p_case; f.id:=p_id; f.step_key:=p_step; f.dot_key:=p_dot;
  f.dot_plan_id:=p_plan; f.dot_plan_recipient:=plan.assignee_id; f.uploader:=p_actor;
  if not portal_private.staff_dot_file_allowed(f,p_actor,false) then
    raise insufficient_privilege using message='staff_dot_plan_unavailable';
  end if;
  select * into f from portal_private.staff_workflow_files where (project_id,case_id,id)=(p_project,p_case,p_id);
  if found then
    if (f.dot_plan_id,f.uploader,f.step_key,f.dot_key) is distinct from (p_plan,p_actor,p_step,p_dot)
      or not portal_private.staff_dot_file_allowed(f,p_actor,f.committed_at is null) then
      raise insufficient_privilege using message='staff_dot_plan_unavailable';
    end if;
    if (f.filename,f.mime,f.size_bytes,f.sha256) is distinct from (p_name,p_mime,p_size,p_sha) then
      raise exception using errcode='22023',message='staff_workflow_file_request_mismatch';
    end if;
  else
    f.project_id:=p_project; f.case_id:=p_case; f.id:=p_id; f.step_key:=p_step; f.dot_key:=p_dot;
    f.dot_plan_id:=p_plan; f.dot_plan_recipient:=plan.assignee_id; f.uploader:=p_actor;
    if not portal_private.staff_dot_file_allowed(f,p_actor,true) then
      raise insufficient_privilege using message='staff_dot_plan_unavailable';
    end if;
    insert into portal_private.staff_workflow_files(project_id,case_id,id,dot_plan_id,dot_plan_recipient,step_key,dot_key,
      kind,filename,mime,size_bytes,sha256,uploader,uploader_name)
      values(p_project,p_case,p_id,p_plan,plan.assignee_id,p_step,p_dot,'material',p_name,p_mime,p_size,p_sha,p_actor,actor_info.name)
      returning * into f;
  end if;
  return jsonb_build_object('path',f.object_path,'file',case when f.committed_at is not null then portal_private.staff_workflow_file_json(f) end);
end;
$$;
create function public.portal_staff_workflow_dot_plan_file_prepare_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_plan_id uuid,p_file_id uuid,
  p_kind text,p_step_key text,p_dot_key text,p_name text,p_mime text,p_size integer,p_sha256 text)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_dot_file_prepare(p_project_id,p_expected_actor_id,p_case_id,p_plan_id,p_file_id,p_kind,p_step_key,p_dot_key,p_name,p_mime,p_size,p_sha256);
$$;

do $integrate$
declare
  gate text:=pg_get_functiondef('portal_private.staff_workflow_object_allowed(text,text,boolean)'::regprocedure);
  commit_scope text:=pg_get_functiondef('portal_private.staff_workflow_file_commit_scope(uuid,uuid,uuid,uuid,boolean)'::regprocedure);
  gate_at constant text:='  if p_insert and f.committed_at is not null then return false; end if;';
  commit_at constant text:='  if f.help_request_id is not null then';
begin
  if cardinality(string_to_array(gate,gate_at))<>2 or cardinality(string_to_array(commit_scope,commit_at))<>2 then
    raise exception 'Unexpected workflow file permission definition';
  end if;
  -- Storage retries must also see an uncommitted original previously placed by its current uploader.
  execute replace(gate,gate_at,gate_at||$gate$
  if f.dot_plan_id is not null then
    perform portal_private.access_lock(f.project_id,f.committed_at is null);
    return portal_private.staff_dot_file_allowed(f,actor,f.committed_at is null);
  end if;
  if not p_insert and f.committed_at is not null and f.dot_key is not null
     and portal_private.staff_dot_file_allowed(f,actor,false) then return true; end if;
$gate$);
  execute replace(commit_scope,commit_at,$scope$  if f.dot_plan_id is not null then
    select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,p_write);
    if f.uploader<>p_actor or not portal_private.staff_dot_file_allowed(f,p_actor,p_write) then
      raise insufficient_privilege using message='staff_dot_plan_unavailable';
    end if;
    return query select actor.name::text,actor.can_manage,true,c.status,c.revision from portal_private.staff_workflow_cases c
      where (c.project_id,c.id)=(p_project,p_case);
    return;
  end if;
$scope$||commit_at);
end;
$integrate$;

revoke all on function portal_private.staff_dot_file_allowed(portal_private.staff_workflow_files,uuid,boolean),
  portal_private.staff_dot_file_prepare(uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text),
  public.portal_staff_workflow_dot_plan_file_prepare_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_dot_file_prepare(uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text),
  public.portal_staff_workflow_dot_plan_file_prepare_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text) to authenticated;
reset role;

-- Apply the same rule to file metadata queried by the archive, material library and timeline.
create policy workflow_dot_file_metadata_scope on portal_private.staff_workflow_files as restrictive for select to portal_foundation_executor
  using(dot_plan_id is null or portal_private.staff_dot_file_allowed(staff_workflow_files,portal_private.foundation_actor(),false));
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

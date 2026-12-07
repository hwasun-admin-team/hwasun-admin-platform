begin;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- The history picker pages the selected case's actual originals. The normal
-- classification catalog can also include other cases and reused references.
do $originals$
declare
  body text:=pg_get_functiondef('portal_private.staff_map_file_rows(uuid,uuid,jsonb,uuid,uuid)'::regprocedure);
  target_filter text:='not refs_only and domain_ is not null and';
  source_filter text:='where (p_source is null or u.source_id=p_source) and (p_file is null or u.file_id=p_file)';
begin
  if cardinality(string_to_array(body,target_filter))<>2 or cardinality(string_to_array(body,source_filter))<>2 then
    raise exception 'Unexpected map file source filter';
  end if;
  body:=replace(body,target_filter,$filter$not (ctx ? 'originalsOnly') and $filter$||target_filter);
  execute replace(body,source_filter,source_filter||$filter$
      and (not (ctx ? 'originalsOnly') or
        (ctx->'originalsOnly'='true'::jsonb and u.source_id=focus_ and u.kind='submitted'))$filter$);
end;
$originals$;

create function portal_private.staff_duty_add_reference_files(p_project uuid,p_actor uuid,p_request uuid,p_duty uuid,p_files jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  closed boolean;
  refs jsonb;
  fingerprint bytea;
  receipt portal_private.staff_workflow_flow_receipts;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  select t.completed_at is not null or coalesce(c.status='closed',false) into closed
    from portal_private.staff_duty_tasks t left join portal_private.staff_workflow_cases c
      on (c.project_id,c.id)=(t.project_id,t.id)
    where (t.project_id,t.id)=(p_project,p_duty) and t.deleted_at is null and (t.assignee_id=p_actor or actor.can_manage);
  if not found then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
  if closed then raise exception using errcode='22023',message='staff_workflow_case_closed'; end if;
  if p_request is null or jsonb_typeof(p_files) is distinct from 'array' then
    raise exception using errcode='22023',message='staff_workflow_invalid_files';
  end if;
  if jsonb_array_length(p_files)>100 or exists(select from jsonb_array_elements(p_files) f where f->>'sourceCaseId'=p_duty::text) then
    raise exception using errcode='22023',message='staff_workflow_invalid_files';
  end if;

  select coalesce(jsonb_agg(distinct f order by f),'[]'::jsonb) into refs from jsonb_array_elements(p_files) f;
  fingerprint:=sha256(convert_to(jsonb_build_array('add-duty-reference-files',p_duty,refs)::text,'UTF8'));
  select r.* into receipt from portal_private.staff_workflow_flow_receipts r
    where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
  if found and receipt.command_hash<>fingerprint then
    raise exception using errcode='40001',message='staff_workflow_request_conflict';
  end if;
  -- Recheck the source and its final-file grants even when replaying a receipt.
  -- The existing selector inserts only missing links and validates the full set
  -- atomically. No attachment, prior selection or Storage permission changes.
  perform portal_private.staff_duty_select_files(p_project,p_actor,p_duty,refs);
  if receipt.request_id is null then
    insert into portal_private.staff_workflow_flow_receipts(project_id,actor_id,request_id,command_hash,result_id)
      values(p_project,p_actor,p_request,fingerprint,p_duty);
  end if;
  return jsonb_build_object('id',p_duty);
end;
$$;

create function public.portal_staff_duty_add_reference_files_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_duty_id uuid,p_files jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_duty_add_reference_files(p_project_id,p_expected_actor_id,p_request_id,p_duty_id,p_files);
$$;
revoke all on function portal_private.staff_duty_add_reference_files(uuid,uuid,uuid,uuid,jsonb),
  public.portal_staff_duty_add_reference_files_v1(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_add_reference_files(uuid,uuid,uuid,uuid,jsonb),
  public.portal_staff_duty_add_reference_files_v1(uuid,uuid,uuid,uuid,jsonb) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

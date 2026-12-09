begin;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Called by the canonical timeline edit, after its lock, receipt, authorization
-- and revision checks. Both snapshots describe the actual target stage.
create function portal_private.staff_workflow_apply_reuse_materials(
  p_project uuid,p_actor uuid,p_case uuid,p_step text,p_before jsonb,p_after jsonb,p_reuse jsonb
) returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare
  dot_key_ text := p_reuse->>'dotKey';
  files_ jsonb := p_reuse->'files';
  item jsonb;
begin
  if not portal_private.ops_keys(p_reuse,array['dotKey','files'])
    or jsonb_typeof(p_reuse->'dotKey') is distinct from 'string'
    or jsonb_typeof(files_) is distinct from 'array' then
    raise exception using errcode='22023',message='staff_workflow_invalid_files';
  end if;
  if exists(select from jsonb_array_elements(p_before->'subtasks') d where d->>'key'=dot_key_)
    or not exists(select from jsonb_array_elements(p_after->'subtasks') d where d->>'key'=dot_key_ and d->'done'='false') then
    raise exception using errcode='22023',message='staff_workflow_invalid_dot';
  end if;
  if jsonb_array_length(files_)>50 then
    raise exception using errcode='22023',message='staff_workflow_invalid_files';
  end if;
  if exists(select from jsonb_array_elements(files_) f
    where not portal_private.ops_keys(f,array['sourceCaseId','fileId'])
      or portal_private.ops_uuid(f->'sourceCaseId') is not true or portal_private.ops_uuid(f->'fileId') is not true)
    or (select count(distinct f) from jsonb_array_elements(files_) f)<>jsonb_array_length(files_) then
    raise exception using errcode='22023',message='staff_workflow_invalid_files';
  end if;
  for item in select jsonb_array_elements(files_) loop
    perform public.portal_staff_workflow_link_material_v1(p_project,p_actor,p_case,p_step,dot_key_,
      (item->>'sourceCaseId')::uuid,(item->>'fileId')::uuid);
  end loop;
end;
$$;
revoke all on function portal_private.staff_workflow_apply_reuse_materials(uuid,uuid,uuid,text,jsonb,jsonb,jsonb)
  from public,anon,authenticated,service_role;

-- Keep the complete command in the existing timeline event fingerprint. Omit
-- the selection from stage metadata and run it only when creating a new event.
do $migration$
declare
  definition text := pg_get_functiondef('portal_private.staff_workflow_edit_timeline(uuid,uuid,uuid,jsonb)'::regprocedure);
  patch record;
begin
  for patch in select * from (values
    ($old$meta jsonb := p_command-array[$old$,
     $new$meta jsonb := p_command-'reuseMaterials'-array[$new$),
    ($old$not portal_private.ops_keys(p_command,array['op','id','expectedRevision','action','stepKey'] ||$old$,
     $new$not portal_private.ops_keys(p_command,array['op','id','expectedRevision','action','stepKey'] ||
      case when op='update' and p_command ? 'reuseMaterials' then array['reuseMaterials'] else array[]::text[] end ||$new$),
    ($old$  next_rev := scope.revision+1;$old$,
     $new$  if p_command ? 'reuseMaterials' then
    perform portal_private.staff_workflow_apply_reuse_materials(p_project,p_actor,target,step_id,before_,after_,p_command->'reuseMaterials');
  end if;
  next_rev := scope.revision+1;$new$)
  ) as edits(anchor,replacement) loop
    if cardinality(string_to_array(definition,patch.anchor))<>2 then raise exception 'Unexpected timeline edit definition'; end if;
    definition:=replace(definition,patch.anchor,patch.replacement);
  end loop;
  execute definition;
end;
$migration$;

create function public.portal_staff_workflow_reuse_dot_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_command->>'op' is distinct from 'editTimeline' or p_command->>'action' is distinct from 'update'
    or not p_command ? 'reuseMaterials' then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  return public.portal_staff_workflow_command_v1(p_project_id,p_expected_actor_id,p_request_id,p_command);
end;
$$;
revoke all on function public.portal_staff_workflow_reuse_dot_v1(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_workflow_reuse_dot_v1(uuid,uuid,uuid,jsonb) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

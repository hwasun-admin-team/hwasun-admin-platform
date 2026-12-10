-- A confirmed whole-duty deletion hides collaboration against the existing
-- tombstone. Restore reopens the same relationships and receipt history.
begin;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private,public to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_duty_has_collaboration(p_project uuid,p_duty uuid)
returns boolean language sql stable security invoker set search_path='' set row_security=on as $$
  select
    exists(select from portal_private.staff_workflow_dot_links l where l.project_id=p_project and p_duty in (l.case_id,l.duty_id))
    or exists(select from portal_private.staff_workflow_handoffs h where (h.project_id,h.case_id)=(p_project,p_duty))
    or exists(select from portal_private.staff_workflow_handoff_files f where (f.project_id,f.case_id)=(p_project,p_duty))
    or exists(select from portal_private.staff_workflow_stage_help h where (h.project_id,h.case_id)=(p_project,p_duty))
    or exists(select from portal_private.staff_workflow_related_bands r where r.project_id=p_project and r.ended_at is null
      and p_duty in (r.source_case_id,r.target_case_id))
    or exists(select from portal_private.staff_workflow_dot_references r where r.project_id=p_project
      and p_duty in (r.source_case_id,r.target_case_id))
    or exists(select from portal_private.staff_workflow_dot_plans p where (p.project_id,p.case_id)=(p_project,p_duty)
      and p.assignee_id is not null)
    or exists(select from portal_private.staff_duty_coassignees a where (a.project_id,a.duty_id)=(p_project,p_duty));
$$;

create function portal_private.staff_duty_delete_check(p_project uuid,p_actor uuid,p_duty uuid,p_revision integer)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; task portal_private.staff_duty_tasks;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_duty is null or p_revision is null or p_revision not between 1 and 2147483646 then
    raise exception using errcode='22023',message='staff_duty_invalid_command';
  end if;
  select * into task from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(p_project,p_duty) and t.deleted_at is null;
  if not found or (task.assignee_id<>p_actor and not actor.can_manage) then
    raise exception using errcode='42501',message='staff_duty_task_unavailable';
  end if;
  if task.revision<>p_revision then
    raise exception using errcode='40001',message='staff_duty_revision_conflict';
  end if;
  if exists(select from portal_private.staff_workflow_material_links l where l.project_id=p_project
      and p_duty in (l.case_id,l.source_case_id))
    or exists(select from portal_private.staff_purchase_executions e where (e.project_id,e.case_id)=(p_project,p_duty)
      and e.state<>'cancelled') then
    raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
  end if;
  return jsonb_build_object('hasCollaboration',portal_private.staff_duty_has_collaboration(p_project,p_duty));
end;
$$;

create function public.portal_staff_duty_delete_check_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_duty_id uuid,p_expected_revision integer
) returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_duty_delete_check(p_project_id,p_expected_actor_id,p_duty_id,p_expected_revision);
$$;

revoke all on function portal_private.staff_duty_has_collaboration(uuid,uuid),
  portal_private.staff_duty_delete_check(uuid,uuid,uuid,integer),public.portal_staff_duty_delete_check_v1(uuid,uuid,uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_delete_check(uuid,uuid,uuid,integer),
  public.portal_staff_duty_delete_check_v1(uuid,uuid,uuid,integer) to authenticated;

do $patch$
declare definition text := pg_get_functiondef('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  guard text;
  edit record;
begin
  definition := replace(definition, E'\r\n', E'\n');
  foreach guard in array array[
$old$    if exists(select from portal_private.staff_workflow_dot_links l
          where l.project_id=p_project and (l.case_id=task.id or l.duty_id=task.id))
      or exists(select from portal_private.staff_workflow_handoffs h where (h.project_id,h.case_id)=(p_project,task.id))
      or exists(select from portal_private.staff_workflow_handoff_files hf where (hf.project_id,hf.case_id)=(p_project,task.id)) then
      raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
    end if;
$old$,
$old$    if exists(select from portal_private.staff_workflow_stage_help h where (h.project_id,h.case_id)=(p_project,task.id)) then
      raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
    end if;
$old$,
$old$    if exists(select from portal_private.staff_workflow_related_bands r where r.project_id=p_project and r.ended_at is null
          and (r.source_case_id=task.id or r.target_case_id=task.id)) then
        raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
      end if;
$old$] loop
    guard := replace(guard, E'\r\n', E'\n');
    if cardinality(string_to_array(definition,guard))<>2 then raise exception 'Unexpected legacy duty deletion guard: %', left(guard,110); end if;
    definition := replace(definition,guard,'');
  end loop;
  -- Keep the original evidence-reuse guard and purchase trigger. A linked
  -- checklist child still uses the positional protection in remap_dot_children.
  for edit in select * from (values
    ($old$    if not portal_private.ops_keys(p_command,array['op','id','childIndex','expectedRevision'] ||$old$,
     $new$    if (p_command ? 'unlinkCollaboration' and (operation <> 'delete'
        or p_command->'childIndex' is distinct from 'null'::jsonb
        or p_command->'unlinkCollaboration' is distinct from 'true'::jsonb))
      or not portal_private.ops_keys(p_command-'unlinkCollaboration',array['op','id','childIndex','expectedRevision'] ||$new$),
    ($old$    perform portal_private.staff_trash_capture_task(task,p_actor,null,changed_at);$old$,
     $new$    if p_command->'unlinkCollaboration' is distinct from 'true'::jsonb
      and portal_private.staff_duty_has_collaboration(p_project,task.id) then
      raise exception using errcode='22023',message='staff_duty_collaboration_confirmation_required';
    end if;
    perform portal_private.staff_trash_capture_task(task,p_actor,null,changed_at);$new$)
  ) as edits(anchor,replacement) loop
    if cardinality(string_to_array(definition,edit.anchor))<>2 then
      raise exception 'Unexpected duty confirmation dependency: %', edit.anchor;
    end if;
    definition := replace(definition,edit.anchor,edit.replacement);
  end loop;
  definition := replace(definition,'if task.completed_at is not null then', 'if task.completed_at is not null and not (operation = ''delete'' and child_index is null) then');
  definition := replace(definition,'and t.completed_at is null', 'and (t.completed_at is null or (operation = ''delete'' and child_index is null))');
  execute definition;
end;
$patch$;

-- Retain all stored DOT links for checklist remapping and restoration. Block
-- an older unlink caller from removing an invisible endpoint by its stale ID.
do $unlink$
declare definition text := pg_get_functiondef('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor text := $old$    delete from portal_private.staff_workflow_dot_links where
      (project_id,case_id,id)=(p_project,target,(cmd->>'linkId')::uuid) returning id into result_id;$old$;
begin
  definition := replace(definition, E'\r\n', E'\n');
  anchor := replace(anchor, E'\r\n', E'\n');
  if cardinality(string_to_array(definition,anchor))<>2 then
    raise exception 'Unexpected workflow unlink dependency';
  end if;
  execute replace(definition,anchor,$new$    delete from portal_private.staff_workflow_dot_links l where
      (l.project_id,l.case_id,l.id)=(p_project,target,(cmd->>'linkId')::uuid)
      and exists(select from portal_private.staff_duty_tasks t
        where (t.project_id,t.id)=(l.project_id,l.duty_id) and t.deleted_at is null)
      returning l.id into result_id;$new$);
end;
$unlink$;

reset role;
revoke create on schema portal_private,public from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;

-- These rows also back direct replies, attachments, and notifications. The
-- executor sees them only while the parent is active. Account and participant
-- checks remain in their existing policies and RPCs.
create policy staff_help_active_duty on portal_private.staff_workflow_stage_help
 as restrictive for all to portal_foundation_executor
 using (exists(select from portal_private.staff_duty_tasks t
   where (t.project_id,t.id)=(staff_workflow_stage_help.project_id,staff_workflow_stage_help.case_id) and t.deleted_at is null));
create policy staff_handoff_active_duty on portal_private.staff_workflow_handoffs
 as restrictive for all to portal_foundation_executor
 using (exists(select from portal_private.staff_duty_tasks t
   where (t.project_id,t.id)=(staff_workflow_handoffs.project_id,staff_workflow_handoffs.case_id) and t.deleted_at is null));
create policy staff_handoff_file_active_original on portal_private.staff_workflow_handoff_files
 as restrictive for all to portal_foundation_executor
 using (exists(select from portal_private.staff_duty_tasks t
   where (t.project_id,t.id)=(staff_workflow_handoff_files.project_id,staff_workflow_handoff_files.case_id) and t.deleted_at is null));

-- A completed record keeps its original completion when moved/restored.
create policy staff_task_completed_trash on portal_private.staff_duty_tasks for update to portal_foundation_executor
 using(deleted_at is null and completed_at is not null and (assignee_id=portal_private.foundation_actor() or portal_private.access_admin(project_id)))
 with check(deleted_at is not null and completed_at is not null and (assignee_id=portal_private.foundation_actor() or portal_private.access_admin(project_id)));
alter policy staff_task_restore_trash on portal_private.staff_duty_tasks
 with check(deleted_at is null and (assignee_id=portal_private.foundation_actor() or portal_private.access_admin(project_id)));
notify pgrst,'reload schema';
commit;

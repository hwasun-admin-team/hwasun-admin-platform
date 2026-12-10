-- Whole-duty deletion is a recoverable tombstone, not removal of its evidence.
-- Older flow guards predate the trash and run before its capture hook. Keep
-- child-index protection and the separate purchase-execution trigger intact.
begin;
do $patch$
declare definition text := pg_get_functiondef('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  guard text;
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
$old$    if exists(select from portal_private.staff_workflow_material_links l where l.project_id=p_project
      and (l.case_id=task.id or l.source_case_id=task.id)) then
      raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
    end if;
$old$,
$old$    if exists(select from portal_private.staff_workflow_related_bands r where r.project_id=p_project and r.ended_at is null
          and (r.source_case_id=task.id or r.target_case_id=task.id)) then
        raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
      end if;
$old$] loop
    if cardinality(string_to_array(definition,guard))<>2 then raise exception 'Unexpected legacy duty deletion guard: %', left(guard,110); end if;
    definition := replace(definition,guard,'');
  end loop;
  if position('perform portal_private.staff_trash_capture_task(task,p_actor,null,changed_at);' in definition)=0 then
    raise exception 'Recoverable duty trash must be installed first';
  end if;
  definition := replace(definition,'if task.completed_at is not null then', 'if task.completed_at is not null and not (operation = ''delete'' and child_index is null) then');
  definition := replace(definition,'and t.completed_at is null', 'and (t.completed_at is null or (operation = ''delete'' and child_index is null))');
  execute definition;
end;
$patch$;
-- A completed record keeps its original completion when moved/restored.
create policy staff_task_completed_trash on portal_private.staff_duty_tasks for update to portal_foundation_executor
 using(deleted_at is null and completed_at is not null and (assignee_id=portal_private.foundation_actor() or portal_private.access_admin(project_id)))
 with check(deleted_at is not null and completed_at is not null and (assignee_id=portal_private.foundation_actor() or portal_private.access_admin(project_id)));
alter policy staff_task_restore_trash on portal_private.staff_duty_tasks
 with check(deleted_at is null and (assignee_id=portal_private.foundation_actor() or portal_private.access_admin(project_id)));
commit;

begin;

-- Use the duty list's existing owner for the DDL, as in staff_duty_stage_help_calendar.
grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Keep the existing visibility checks. A display name can change or be shared by
-- two staff members. Return only whether the signed-in actor created this task.
do $migration$
declare
  definition text := pg_get_functiondef('portal_private.staff_duty_list(uuid,uuid,text)'::regprocedure);
  old_field constant text := $field$'assignedByName',t.assigned_by_name,$field$;
begin
  if position('''assignedByMe''' in definition) > 0 then return; end if;
  if array_length(string_to_array(definition, old_field), 1) <> 2 then
    raise exception 'Unexpected staff_duty_list projection';
  end if;
  execute replace(definition, old_field, old_field || $field$'assignedByMe',t.assigned_by=p_actor,$field$);
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

begin;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- A manager's exception applies to the approved description and plan.
do $migration$
declare
  definition text := pg_get_functiondef('portal_private.staff_workflow_edit_timeline(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor text := '      update portal_private.staff_workflow_steps set title=title_,timeline=meta';
begin
  if cardinality(string_to_array(definition,anchor))<>2 then
    raise exception 'Unexpected timeline update definition';
  end if;
  execute replace(definition,anchor,$guard$      if stage.requirement='required' and stage.status='skipped' then
        raise exception using errcode='22023',message='staff_workflow_approved_step_locked';
      end if;
$guard$||anchor);
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

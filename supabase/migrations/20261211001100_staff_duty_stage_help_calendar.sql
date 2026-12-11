begin;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Project only the current account's relationship on duty rows already admitted
-- by the ordinary visibility predicate. The helper request itself never grants
-- access to a parent duty and no request contents are returned with the parent.
do $stage_help_calendar$
declare
  body text := pg_get_functiondef('portal_private.staff_duty_list(uuid,uuid,text)'::regprocedure);
  anchor constant text := $old$'id',t.id,'title',t.title,'assigneeId',t.assignee_id,'assigneeName',t.assignee_name,$old$;
begin
  if cardinality(string_to_array(body,anchor)) <> 2 then
    raise exception 'Unexpected staff duty list projection';
  end if;
  execute replace(body,anchor,$new$'id',t.id,'title',t.title,'assigneeId',t.assignee_id,'assigneeName',t.assignee_name,
    'sharedByStageHelp',exists(
      select from portal_private.staff_workflow_stage_help h
      where (h.project_id,h.case_id)=(t.project_id,t.id)
        and p_actor in (h.sender_id,h.recipient_id)
    ),$new$);
end;
$stage_help_calendar$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

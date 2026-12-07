begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Return only the existing visible parent link and display color. A link to a
-- private workflow must not reveal its identifier or title to a calendar viewer.
do $patch$
declare body text:=pg_get_functiondef('portal_private.staff_duty_list(uuid,uuid,text)'::regprocedure);
  anchor constant text:='''completedSubtasks'',t.completed_subtasks';
begin
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected staff duty list definition'; end if;
  execute replace(body,anchor,anchor||$projection$,'linkedDotColors',(
    select coalesce(jsonb_agg(jsonb_build_object('childIndex',l.child_index,'occurrenceOn',l.occurrence_on,
      'parentId',src.id,'color',coalesce(src.calendar->>'color',src.calendar->>'defaultColor')) order by l.linked_at desc,l.id),'[]'::jsonb)
    from portal_private.staff_workflow_dot_links l
    join portal_private.staff_duty_tasks src on (src.project_id,src.id)=(l.project_id,l.case_id)
    where (l.project_id,l.duty_id)=(t.project_id,t.id) and not l.whole_case and src.deleted_at is null
      and portal_private.staff_duty_visible_for(src.project_id,src.id,src.assignee_id,src.shared_team,p_actor,actor.team,actor.can_manage)
  )$projection$);
end;
$patch$;
reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

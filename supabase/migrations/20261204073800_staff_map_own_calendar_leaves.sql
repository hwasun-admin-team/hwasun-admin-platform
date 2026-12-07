begin;

-- A checklist item or a single calendar occurrence can be evidence for a stage
-- of the same duty. Only whole-case links recurse when evidence is aggregated.
alter table portal_private.staff_workflow_dot_links
  add constraint staff_workflow_concrete_leaf_or_other_duty
  check (cardinality(file_ids) <= 30 and
    (case_id <> duty_id or (not whole_case and (child_index is not null or occurrence_on is not null))));
alter table portal_private.staff_workflow_dot_links drop constraint staff_workflow_dot_links_check;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

do $patch$
declare patch record; body text;
begin
  for patch in select * from (values
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
     $old$if portal_private.staff_workflow_link_cycle(p_project,target,source.id) then$old$,
     $new$if portal_private.staff_workflow_link_cycle(p_project,target,source.id) and not (
       target=source.id and cmd ? 'sourceRevision' and (cmd->'wholeCase' is not distinct from 'false'::jsonb or cmd ? 'linkId')
       and exists(select from portal_private.staff_map_resolve_node(p_project,p_actor,actor.team,actor.can_manage,
         'duty:' || source.id || coalesce('/child:' || (cmd->>'childIndex'),'') || coalesce('/date:' || (cmd->>'occurrenceOn'),''))
         n where n.node_kind in ('child','occurrence'))
     ) then$new$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
     $old$    if cmd->>'wholeCase'='true' then$old$,
     $new$    if target=source.id and child is not null and cmd->'occurrenceOn'='null'::jsonb then
       day_:=null;
     end if;
     if cmd->>'wholeCase'='true' then$new$),
    ('portal_private.staff_map_move(uuid,uuid,uuid,uuid,uuid,text,uuid,text,integer,integer)',
     $old$if portal_private.staff_workflow_link_cycle(p_project,p_target,source.id) then$old$,
     $new$if portal_private.staff_workflow_link_cycle(p_project,p_target,source.id) and not (
       p_target=source.id and not edge.whole_case and exists(select from portal_private.staff_map_resolve_node(
         p_project,p_actor,actor.team,actor.can_manage,'duty:' || source.id || coalesce('/child:' || edge.child_index,'') ||
         coalesce('/date:' || to_char(edge.occurrence_on,'YYYY-MM-DD'),'')) n where n.node_kind in ('child','occurrence'))
     ) then$new$)
  ) x(signature,old_code,new_code) loop
    body:=pg_get_functiondef(patch.signature::regprocedure);
    if cardinality(string_to_array(body,patch.old_code)) <> 2 then
      raise exception 'Unexpected calendar link function %',patch.signature;
    end if;
    execute replace(body,patch.old_code,patch.new_code);
  end loop;
end;
$patch$;
reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

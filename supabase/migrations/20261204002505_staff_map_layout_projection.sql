begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- The overview and write receipt only need metadata. Do not touch
-- staff_map_positions or evaluate per-card access for these projections.
create function portal_private.staff_map_board_headers(p_project uuid,p_actor uuid,p_team text,p_manager boolean,p_roots uuid[])
returns setof jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('rootDutyId',t.id,'title',b.title,'revision',b.revision,'canEdit',p_manager or t.assignee_id=p_actor)
  from portal_private.staff_map_boards b
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(b.project_id,b.root_id)
  where b.project_id=p_project and (p_roots is null or b.root_id=any(p_roots)) and t.deleted_at is null
    and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,p_team,p_manager)
  order by b.root_id;
$$;

-- Extract the existing, authorized graph/command implementations once. The
-- published v1 entry points keep their full-board responses for older clients.
do $split$
declare
  graph text; writer text; tail text:= $old$return result||jsonb_build_object('whiteboards',(
    select coalesce(jsonb_agg(b),'[]') from portal_private.staff_map_board_state(p_project,p_actor,actor.team,actor.can_manage,null) b));$old$;
  old_return text:='return portal_private.staff_map_board_read(p_project,p_actor,p_root);';
begin
  select prosrc into strict graph from pg_proc where oid='portal_private.staff_map_overview(uuid,uuid)'::regprocedure;
  if cardinality(string_to_array(graph,tail))<>2 then raise exception 'Unexpected workflow map projection'; end if;
  graph:=replace(graph,tail,$new$if p_metadata then
    return result||jsonb_build_object('whiteboards',(select coalesce(jsonb_agg(h),'[]') from
      portal_private.staff_map_board_headers(p_project,p_actor,actor.team,actor.can_manage,null) h));
  end if;
  $new$||tail);
  execute format('create function portal_private.staff_map_overview_mode(p_project uuid,p_actor uuid,p_metadata boolean)
    returns jsonb language plpgsql volatile security definer set search_path='''' set row_security=on as %L',graph);

  select prosrc into strict writer from pg_proc where oid='portal_private.staff_map_board_save(uuid,uuid,uuid,uuid,integer,jsonb)'::regprocedure;
  if cardinality(string_to_array(writer,old_return))<>3 then raise exception 'Unexpected workflow board acknowledgement'; end if;
  writer:=replace(writer,old_return,
    $new$return (select h||jsonb_build_object('replayed',previous.request_id is not null)
      from portal_private.staff_map_board_headers(p_project,p_actor,a.team,a.can_manage,array[p_root]) h);$new$);
  execute format('create function portal_private.staff_map_apply_layout(p_project uuid,p_actor uuid,p_root uuid,p_request uuid,p_version integer,patch jsonb)
    returns jsonb language plpgsql volatile security definer set search_path='''' set row_security=on as %L',writer);
end;
$split$;

create or replace function portal_private.staff_map_overview(p_project uuid,p_actor uuid)
returns jsonb language sql volatile security definer set search_path='' set row_security=on as $$
  select portal_private.staff_map_overview_mode(p_project,p_actor,false);
$$;

create or replace function portal_private.staff_map_board_save(p_project uuid,p_actor uuid,p_root uuid,p_request uuid,p_version integer,patch jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  perform portal_private.staff_map_apply_layout(p_project,p_actor,p_root,p_request,p_version,patch);
  return portal_private.staff_map_board_read(p_project,p_actor,p_root);
end;
$$;

-- Fetch in one round trip for the saved roots present in the current view.
-- Resolve only their saved overrides and recheck mutable checklist identities.
create function portal_private.staff_map_positions_for(p_project uuid,p_actor uuid,p_roots uuid[])
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a record; result jsonb;
begin
  select * into strict a from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_roots is null or cardinality(p_roots)>128 or coalesce(array_ndims(p_roots),1)<>1 or array_position(p_roots,null) is not null then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  with roots as materialized (
    select b.root_id,b.revision from portal_private.staff_map_boards b
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(b.project_id,b.root_id)
    where b.project_id=p_project and b.root_id=any(p_roots) and t.deleted_at is null
      and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,a.team,a.can_manage)
  ), coords as (
    select p.root_id,jsonb_agg(jsonb_build_object('nodeId',p.node_id,'x',p.x,'y',p.y) order by p.node_id) items
    from roots r join portal_private.staff_map_positions p on (p.project_id,p.root_id)=(p_project,r.root_id)
    cross join lateral portal_private.staff_map_resolve_node(p_project,p_actor,a.team,a.can_manage,p.node_id) n
    where p.child_identity is not distinct from n.child_identity group by p.root_id
  )
  select jsonb_build_object('boards',coalesce(jsonb_agg(jsonb_build_object('rootDutyId',r.root_id,'revision',r.revision,
    'positions',coalesce(c.items,'[]')) order by r.root_id),'[]')) into result
  from roots r left join coords c on c.root_id=r.root_id;
  return result;
end;
$$;

create function public.portal_staff_workflow_map_v2(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_overview_mode(p_project_id,p_expected_actor_id,true);
$$;
create function public.portal_staff_workflow_map_positions_v1(p_project_id uuid,p_expected_actor_id uuid,p_root_ids uuid[])
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_positions_for(p_project_id,p_expected_actor_id,p_root_ids);
$$;
create function public.portal_staff_workflow_whiteboard_save_v2(p_project_id uuid,p_expected_actor_id uuid,p_root_duty_id uuid,
  p_request_id uuid,p_expected_revision integer,p_patch jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_apply_layout(p_project_id,p_expected_actor_id,p_root_duty_id,p_request_id,p_expected_revision,p_patch);
$$;
revoke all on function portal_private.staff_map_board_headers(uuid,uuid,text,boolean,uuid[]),
  portal_private.staff_map_overview_mode(uuid,uuid,boolean),portal_private.staff_map_positions_for(uuid,uuid,uuid[]),
  portal_private.staff_map_apply_layout(uuid,uuid,uuid,uuid,integer,jsonb),public.portal_staff_workflow_map_v2(uuid,uuid),
  public.portal_staff_workflow_map_positions_v1(uuid,uuid,uuid[]),public.portal_staff_workflow_whiteboard_save_v2(uuid,uuid,uuid,uuid,integer,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_map_overview_mode(uuid,uuid,boolean),portal_private.staff_map_positions_for(uuid,uuid,uuid[]),
  portal_private.staff_map_apply_layout(uuid,uuid,uuid,uuid,integer,jsonb),public.portal_staff_workflow_map_v2(uuid,uuid),
  public.portal_staff_workflow_map_positions_v1(uuid,uuid,uuid[]),public.portal_staff_workflow_whiteboard_save_v2(uuid,uuid,uuid,uuid,integer,jsonb) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

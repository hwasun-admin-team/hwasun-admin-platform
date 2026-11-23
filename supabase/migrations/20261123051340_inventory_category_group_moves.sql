begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Replace the selected prefix as a unit. A moved 항 keeps each original 목.
create function portal_private.inventory_reparent_path(p_value text,p_target text[],p_depth integer) returns text
language sql immutable security invoker set search_path='' as $$
  select portal_private.inventory_catalog_path(array[p_target[1],p_target[2],
    case when p_depth=2 then (portal_private.inventory_catalog_parts(p_value))[3] else p_target[3] end]);
$$;

create function portal_private.inventory_move_category_group(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  source text; target text; old_parts text[]; new_parts text[]; depth integer;
  source_exists boolean; parent_exists boolean; target_exists boolean;
  request_row public.portal_inventory_requests; item public.portal_operations_records; group_row public.portal_inventory_groups;
  doc uuid; result jsonb; original_groups jsonb; next_path text; current_revision bigint;
  moved_groups integer := 0; moved_items integer := 0;
begin
  perform portal_private.inventory_lock(p_project,p_actor,true);
  if p_request is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>4096
    or not coalesce(portal_private.ops_keys(p_command,array['type','id','expectedInventoryRevision','value','newValue','level'])
        and p_command->>'type'='moveCategoryGroup' and p_command->>'level' in ('hang','mok')
        and portal_private.ops_uuid(p_command->'id')
        and portal_private.ops_integer(p_command->'expectedInventoryRevision',0,9007199254740991)
        and portal_private.inventory_catalog_text(p_command->'value',80,true)
        and portal_private.inventory_catalog_text(p_command->'newValue',80,true),false) then
    raise exception using errcode='22023',message='invalid category move';
  end if;
  select * into request_row from public.portal_inventory_requests where id=p_request;
  if found then
    if request_row.project_id<>p_project or request_row.actor_id<>p_actor or request_row.command<>p_command then
      raise exception using errcode='40001',message='inventory request identity reused';
    end if;
    return request_row.receipt;
  end if;
  select revision into current_revision from public.portal_inventory_revisions where project_id=p_project;
  if coalesce(current_revision,0)<>(p_command->>'expectedInventoryRevision')::bigint then
    raise exception using errcode='40001',message='inventory snapshot revision conflict';
  end if;
  doc := (p_command->>'id')::uuid;
  source := p_command->>'value'; target := p_command->>'newValue';
  old_parts := portal_private.inventory_catalog_parts(source);
  new_parts := portal_private.inventory_catalog_parts(target);
  depth := case p_command->>'level' when 'hang' then 2 else 3 end;
  if source=target or source<>portal_private.inventory_catalog_path(old_parts) or target<>portal_private.inventory_catalog_path(new_parts)
    or cardinality(regexp_split_to_array(source,'[>›]'))>3 or old_parts[depth]='' or old_parts[depth]<>new_parts[depth]
    or new_parts[1]='' or (depth=2 and (old_parts[3]<>'' or new_parts[3]<>'')) or (depth=3 and new_parts[2]='') then
    raise exception using errcode='22023',message='invalid category parent or name';
  end if;
  select bool_or(portal_private.inventory_catalog_matches(path,source,depth)),
         bool_or(portal_private.inventory_catalog_matches(path,target,depth-1)),
         bool_or(portal_private.inventory_catalog_matches(path,target,depth))
    into source_exists,parent_exists,target_exists
  from (select value as path from public.portal_inventory_groups where project_id=p_project and kind='category'
        union all select inventory_category from public.portal_operations_records where project_id=p_project and entity='item') paths;
  if not coalesce(source_exists,false) or not coalesce(parent_exists,false) then
    raise exception using errcode='22023',message='source category or destination parent unavailable';
  end if;
  if target_exists then raise exception using errcode='40001',message='destination category already exists'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'value',g.value,'revision',g.revision) order by g.id),'[]'::jsonb)
    into original_groups from public.portal_inventory_groups g
    where g.project_id=p_project and g.kind='category' and portal_private.inventory_catalog_matches(g.value,source,depth);
  for item in select r.* from public.portal_operations_records r where r.project_id=p_project and r.entity='item'
       and portal_private.inventory_catalog_matches(r.inventory_category,source,depth) order by r.id for update loop
    next_path := portal_private.inventory_reparent_path(item.inventory_category,new_parts,depth);
    if not portal_private.inventory_catalog_text(to_jsonb(next_path),80,true) then
      raise exception using errcode='22023',message='moved descendant category exceeds maximum length';
    end if;
    perform portal_private.inventory_catalog_item_save(p_project,p_actor,p_request,item,next_path,item.data->>'location','moveCategoryGroup','');
    moved_items := moved_items + 1;
  end loop;
  for group_row in select g.* from public.portal_inventory_groups g where g.project_id=p_project and g.kind='category'
       and portal_private.inventory_catalog_matches(g.value,source,depth) order by g.id for update loop
    next_path := portal_private.inventory_reparent_path(group_row.value,new_parts,depth);
    if not portal_private.inventory_catalog_text(to_jsonb(next_path),80,true) then
      raise exception using errcode='22023',message='moved descendant category exceeds maximum length';
    end if;
    update public.portal_inventory_groups set value=next_path,revision=group_row.revision+1,updated_by=p_actor,updated_at=statement_timestamp()
      where project_id=p_project and id=group_row.id;
    moved_groups := moved_groups + 1;
  end loop;
  -- Former implicit parents can be empty after the move. Preserve both levels.
  perform portal_private.inventory_catalog_ensure_group(p_project,p_actor,'category',
    portal_private.inventory_catalog_path(array[old_parts[1],case when depth=3 then old_parts[2] else '' end,'']));
  perform portal_private.inventory_catalog_ensure_group(p_project,p_actor,'category',target);
  perform portal_private.inventory_bump(p_project);
  result := jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,
      'requestId',p_request,'entity','group','id',doc,'revision',1,'qrToken',null);
  insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
  insert into public.portal_inventory_catalog_audit(project_id,request_id,id,action,before_data,after_data,actor_id)
    values(p_project,p_request,doc,'moveCategoryGroup',original_groups,
      jsonb_build_object('from',source,'to',target,'level',p_command->>'level','groups',moved_groups,'items',moved_items),p_actor);
  return result;
exception when unique_violation then raise exception using errcode='40001',message='inventory category move identity conflict';
end;
$$;

create or replace function public.portal_inventory_field_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select case when p_command->>'type'='moveCategoryGroup'
    then portal_private.inventory_move_category_group(p_project_id,p_expected_actor_id,p_request_id,p_command)
    when p_command->>'type'='saveReorderIntent' then portal_private.inventory_reorder_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
    when p_command->>'type' in ('createGroup','renameGroup','moveItems','quarterAudit')
    then portal_private.inventory_catalog_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
    else portal_private.inventory_field_command(p_project_id,p_expected_actor_id,p_request_id,p_command) end;
$$;

-- Earlier clients validate the exact response shape of the previous overloads.
create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_catalog boolean,
  p_include_closed_orders boolean,p_include_category_moves boolean) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_include_category_moves is distinct from true then raise exception using errcode='22023',message='explicit inventory category move projection required'; end if;
  return public.portal_inventory_field_read_v1(p_project_id,p_expected_actor_id,p_include_catalog,p_include_closed_orders)
       || jsonb_build_object('canMoveCategoryGroup',true)
       || case when to_regprocedure('portal_private.inventory_correct_line(uuid,uuid,uuid,jsonb)') is not null
          then jsonb_build_object('lineCorrections',true) else '{}'::jsonb end;
end;
$$;
revoke all on function portal_private.inventory_reparent_path(text,text[],integer),portal_private.inventory_move_category_group(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_move_category_group(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

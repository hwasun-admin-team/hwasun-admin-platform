begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

-- Keep optional dates outside the original, strictly validated operations JSON.
-- "stock" belongs to an item. Numeric keys are zero-based rows in a purchase.
alter table public.portal_operations_records
  add column inventory_expiries jsonb not null default '{}'::jsonb
    check(jsonb_typeof(inventory_expiries)='object' and (entity in ('item','purchase') or inventory_expiries='{}'::jsonb));
grant update(inventory_expiries) on public.portal_operations_records to portal_foundation_executor;
create index portal_inventory_dated_records on public.portal_operations_records(project_id)
  where inventory_expiries<>'{}'::jsonb and not inventory_voided;
set local role portal_foundation_executor;

create function portal_private.inventory_prune_expiries() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.inventory_voided then
    new.inventory_expiries := '{}'::jsonb;
  elsif new.data->'lines' is distinct from old.data->'lines' then
    -- A date stays on its original item and row through price/quantity edits.
    -- Remove it permanently if any writer replaces or removes that row.
    select coalesce(jsonb_object_agg(k,v),'{}'::jsonb) into new.inventory_expiries
    from jsonb_each(old.inventory_expiries) e(k,v)
    where old.data->'lines'->(k::integer)->'itemId'=new.data->'lines'->(k::integer)->'itemId';
  end if;
  return new;
end; $$;
reset role;
create trigger inventory_prune_expiries before update of data,inventory_voided on public.portal_operations_records
  for each row when (old.entity='purchase' and old.inventory_expiries<>'{}'::jsonb)
  execute function portal_private.inventory_prune_expiries();
set local role portal_foundation_executor;

create function portal_private.inventory_stock_expiries(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  perform portal_private.inventory_lock(p_project,p_actor,false);
  return coalesce((select jsonb_agg(jsonb_build_object(
    'itemId',case when r.entity='item' then to_jsonb(r.id) else r.data->'lines'->(e.k::integer)->'itemId' end,
    'purchaseId',case when r.entity='purchase' then r.id end,
    'lineIndex',case when r.entity='purchase' then e.k::integer end,
    'expiresOn',e.v) order by r.id,e.k)
    from public.portal_operations_records r cross join lateral jsonb_each(r.inventory_expiries) e(k,v)
    where r.project_id=p_project and r.inventory_expiries<>'{}'::jsonb and not r.inventory_voided),'[]'::jsonb);
end; $$;

create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_catalog boolean,
  p_include_closed_orders boolean,p_include_category_moves boolean,p_include_stock_expiries boolean) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_include_stock_expiries is distinct from true then
    raise exception using errcode='22023',message='explicit inventory expiry projection required';
  end if;
  return public.portal_inventory_field_read_v1(p_project_id,p_expected_actor_id,p_include_catalog,p_include_closed_orders,p_include_category_moves)
    || jsonb_build_object('stockExpiries',portal_private.inventory_stock_expiries(p_project_id,p_expected_actor_id));
end; $$;

create function portal_private.inventory_expiry_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  operation text := p_command->>'type'; prior public.portal_inventory_requests; target_item uuid; doc uuid;
  current_revision bigint; key text; target_entity text; old_value jsonb; next_value jsonb := p_command->'expiresOn';
  dates jsonb; stripped_lines jsonb; child uuid; result jsonb;
begin
  perform portal_private.inventory_lock(p_project,p_actor,true);
  if p_request is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>524288
    or operation is null or operation not in ('saveStockExpiry','receive','quickReceive') then
    raise exception using errcode='22023',message='invalid inventory expiry command';
  end if;
  select * into prior from public.portal_inventory_requests where id=p_request;
  if found then
    if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then
      raise exception using errcode='40001',message='inventory request identity reused';
    end if;
    return prior.receipt;
  end if;
  if operation='saveStockExpiry' then
    if not coalesce(portal_private.ops_keys(p_command,array['type','id','purchaseId','lineIndex','expiresOn','expectedInventoryRevision'])
      and portal_private.ops_uuid(p_command->'id') and (next_value='null'::jsonb or portal_private.ops_date(next_value))
      and portal_private.ops_integer(p_command->'expectedInventoryRevision',0,9007199254740991)
      and ((p_command->'purchaseId'='null'::jsonb and p_command->'lineIndex'='null'::jsonb)
        or (portal_private.ops_uuid(p_command->'purchaseId') and portal_private.ops_integer(p_command->'lineIndex',0,99))),false) then
      raise exception using errcode='22023',message='invalid stock expiry';
    end if;
    select revision into current_revision from public.portal_inventory_revisions where project_id=p_project;
    if coalesce(current_revision,0)<>(p_command->>'expectedInventoryRevision')::bigint then
      raise exception using errcode='40001',message='inventory snapshot revision conflict';
    end if;
    target_item := (p_command->>'id')::uuid;
    if not exists(select 1 from public.portal_operations_records where project_id=p_project and entity='item'
                  and id=target_item and data->'active'='true'::jsonb) then
      raise exception using errcode='23514',message='inventory expiry item unavailable';
    end if;
    doc := coalesce((p_command->>'purchaseId')::uuid,target_item);
    key := coalesce(p_command->>'lineIndex','stock');
    target_entity := case when key='stock' then 'item' else 'purchase' end;
    select inventory_expiries->key into old_value from public.portal_operations_records
      where project_id=p_project and entity=target_entity and id=doc and not inventory_voided
        and (target_entity='item' or data->'lines'->((p_command->>'lineIndex')::integer)->'itemId'=p_command->'id') for update;
    if not found then raise exception using errcode='40001',message='inventory expiry receipt changed'; end if;
    update public.portal_operations_records
      set inventory_expiries=case when next_value='null'::jsonb then inventory_expiries-key else jsonb_set(inventory_expiries,array[key],next_value) end
      where project_id=p_project and entity=target_entity and id=doc;
    -- The existing record-update trigger bumps the project revision exactly once.
    select revision into current_revision from public.portal_inventory_revisions where project_id=p_project;
    result := jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,
      'requestId',p_request,'entity','item','id',target_item,'revision',current_revision,'qrToken',null);
    insert into public.portal_inventory_catalog_audit(project_id,request_id,id,action,before_data,after_data,actor_id)
      values(p_project,p_request,p_request,operation,old_value,p_command,p_actor);
  elsif operation in ('receive','quickReceive') then
    if jsonb_typeof(p_command->'lines') is distinct from 'array' then raise exception using errcode='22023',message='invalid expiry receipt'; end if;
    if jsonb_array_length(p_command->'lines') not between 1 and 100 or exists(
      select 1 from jsonb_array_elements(p_command->'lines') l where l?'expiresOn' and not portal_private.ops_date(l->'expiresOn')) then
      raise exception using errcode='22023',message='invalid receipt expiry';
    end if;
    select jsonb_agg(l-'expiresOn' order by n),jsonb_object_agg((n-1)::text,l->'expiresOn') filter(where l?'expiresOn')
      into stripped_lines,dates from jsonb_array_elements(p_command->'lines') with ordinality a(l,n);
    if dates is null then raise exception using errcode='22023',message='missing receipt expiry'; end if;
    child := md5('inventory-expiry-receive:'||p_request::text)::uuid;
    if exists(select 1 from public.portal_inventory_requests where id=child) then
      raise exception using errcode='40001',message='inventory request identity reused';
    end if;
    -- The original intake performs all purchase, order, code, and stock checks.
    -- Its request and our dated receipt commit together, also for QR intake.
    if operation='quickReceive' then
      result := public.portal_inventory_field_command_v1(p_project,p_actor,child,jsonb_set(p_command,'{lines}',stripped_lines));
    else
      result := public.portal_inventory_command_v1(p_project,p_actor,child,jsonb_set(p_command,'{lines}',stripped_lines));
    end if;
    update public.portal_operations_records set inventory_expiries=dates
      where project_id=p_project and entity='purchase' and id=(result->>'id')::uuid and not inventory_voided;
    if not found then raise exception using errcode='40001',message='inventory expiry receipt changed'; end if;
    result := jsonb_set(result,'{requestId}',to_jsonb(p_request));
  end if;
  insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
  return result;
end; $$;

create function public.portal_inventory_expiry_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_expiry_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
revoke all on function portal_private.inventory_prune_expiries(),portal_private.inventory_stock_expiries(uuid,uuid),
  portal_private.inventory_expiry_command(uuid,uuid,uuid,jsonb),public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean),
  public.portal_inventory_expiry_command_v1(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_stock_expiries(uuid,uuid),portal_private.inventory_expiry_command(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean),public.portal_inventory_expiry_command_v1(uuid,uuid,uuid,jsonb)
  to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- A ledger batch is a single request containing ordinary roster dispatches.
-- Holding the project lock for the full call keeps their balances and receipts atomic.
create function portal_private.inventory_dispatch_batch(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  prior public.portal_inventory_requests;
  line jsonb;
  line_number integer;
  movement uuid;
  child_request uuid;
  movements jsonb := '[]'::jsonb;
  result jsonb;
begin
  perform portal_private.inventory_lock(p_project,p_actor,true,true);
  if p_request is null
    or not coalesce(portal_private.ops_keys(p_command,array['type','id','date','reason','lines'])
      and p_command->>'type'='dispatchBatch'
      and portal_private.ops_uuid(p_command->'id')
      and portal_private.ops_date(p_command->'date')
      and portal_private.ops_text(p_command->'reason',1000,true)
      and jsonb_typeof(p_command->'lines')='array',false)
    or octet_length(p_command::text)>524288 then
    raise exception using errcode='22023',message='invalid inventory dispatch batch';
  end if;
  if jsonb_array_length(p_command->'lines') not between 1 and 100 then
    raise exception using errcode='22023',message='invalid inventory dispatch batch size';
  end if;

  select * into prior from public.portal_inventory_requests where id=p_request;
  if found then
    if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then
      raise exception using errcode='40001',message='inventory request identity reused';
    end if;
    return prior.receipt;
  end if;

  for line,line_number in
    select value,ordinality::integer from jsonb_array_elements(p_command->'lines') with ordinality order by ordinality
  loop
    if not coalesce(portal_private.ops_keys(line,array['id','itemId','expectedItemRevision','recipientId','quantity'])
      and portal_private.ops_uuid(line->'id')
      and portal_private.ops_uuid(line->'itemId')
      and portal_private.ops_integer(line->'expectedItemRevision',1,1000000)
      and portal_private.ops_uuid(line->'recipientId')
      and portal_private.ops_integer(line->'quantity',1,1000000),false) then
      raise exception using errcode='22023',message='invalid inventory dispatch batch line',
        detail='inventory dispatch batch line '||line_number;
    end if;
    movement:=(line->>'id')::uuid;
    if movements @> jsonb_build_array(movement) then
      raise exception using errcode='22023',message='duplicate inventory dispatch movement',
        detail='inventory dispatch batch line '||line_number;
    end if;
    child_request:=md5('smart-inventory-dispatch-batch-1:'||p_request::text||':'||movement::text)::uuid;
    if child_request=p_request or exists(select 1 from public.portal_inventory_requests where id=child_request) then
      raise exception using errcode='40001',message='inventory request identity reused',
        detail='inventory dispatch batch line '||line_number;
    end if;
    begin
      perform portal_private.inventory_command(p_project,p_actor,child_request,
        line || jsonb_build_object('type','dispatch','id',movement,'date',p_command->'date',
          'itemId',(line->>'itemId')::uuid,'recipientId',(line->>'recipientId')::uuid,'reason',p_command->'reason'));
    exception when serialization_failure or invalid_parameter_value or check_violation
      or foreign_key_violation or not_null_violation or no_data_found then
      -- Return a row reference without exposing names or internal error detail.
      raise exception using errcode=sqlstate,message='inventory dispatch batch line rejected',
        detail='inventory dispatch batch line '||line_number;
    end;
    movements:=movements||jsonb_build_array(movement);
  end loop;

  result:=jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,
    'actorId',p_actor,'requestId',p_request,'entity','dispatchBatch','id',(p_command->>'id')::uuid,
    'revision',1,'qrToken',null,'movementIds',movements);
  insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt)
    values(p_request,p_project,p_actor,p_command,result);
  return result;
exception when unique_violation then
  raise exception using errcode='40001',message='inventory identity conflict';
end;$$;

create function public.portal_inventory_dispatch_batch_command_v1(p_project_id uuid,p_expected_actor_id uuid,
  p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_dispatch_batch(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;

-- Keep the recovery response and privilege checks used by existing clients.
-- The first movement in a batch identifies the original journal entry.
create or replace function portal_private.inventory_dispatch_lookup(p_project uuid,p_actor uuid,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare movement uuid;
begin
  perform portal_private.inventory_lock(p_project,p_actor,false,true);
  if p_request is null then raise exception using errcode='22023',message='inventory request id required'; end if;
  select (case when r.command->>'type'='dispatchBatch' then r.receipt#>>'{movementIds,0}' else r.receipt->>'id' end)::uuid
  into movement from public.portal_inventory_requests r
  where r.id=p_request and r.project_id=p_project and r.actor_id=p_actor
    and ((r.command->>'type'='dispatch' and r.receipt->>'entity'='movement')
      or (r.command->>'type'='dispatchBatch' and r.receipt->>'entity'='dispatchBatch'));
  return jsonb_build_object('projectId',p_project,'actorId',p_actor,'requestId',p_request,'movementId',movement);
end;$$;

-- Opt-in schema projection so older reader versions keep their exact response.
create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,
  p_include_catalog boolean,p_include_closed_orders boolean,p_include_category_moves boolean,
  p_include_stock_expiries boolean,p_include_audit_methods boolean,p_include_actor_labels boolean,
  p_include_item_purposes boolean,p_include_receiving boolean,p_include_receiving_revocations boolean,
  p_include_dispatch_batch boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select public.portal_inventory_field_read_v1(p_project_id,p_expected_actor_id,p_include_catalog,
    p_include_closed_orders,p_include_category_moves,p_include_stock_expiries,p_include_audit_methods,
    p_include_actor_labels,p_include_item_purposes,p_include_receiving,p_include_receiving_revocations)
    || case when p_include_dispatch_batch then jsonb_build_object('dispatchBatch',true) else '{}'::jsonb end;
$$;

revoke all on function portal_private.inventory_dispatch_batch(uuid,uuid,uuid,jsonb),
  public.portal_inventory_dispatch_batch_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_dispatch_batch(uuid,uuid,uuid,jsonb),
  public.portal_inventory_dispatch_batch_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

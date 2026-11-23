begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.inventory_correct_line(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  original public.portal_operations_records;
  corrected public.portal_operations_records;
  prior public.portal_inventory_requests;
  entity_name text := p_command->>'entity';
  record_id uuid;
  target_item uuid;
  previous_item uuid;
  line_index integer;
  new_line jsonb;
  body jsonb;
  known jsonb;
  reason text := btrim(p_command->>'reason');
  result jsonb;
begin
  perform portal_private.inventory_lock(p_project,p_actor,true);
  if p_request is null or octet_length(p_command::text)>16384 or not coalesce(p_command->>'type'='correctTransactionLine' and entity_name in ('purchase','movement')
      and portal_private.ops_uuid(p_command->'id') and portal_private.ops_uuid(p_command->'itemId')
      and portal_private.ops_integer(p_command->'expectedRevision',1,999999)
      and portal_private.ops_text(p_command->'reason',1000,true) and length(reason)>0 and reason ~ '[^[:space:]]',false)
      then raise exception using errcode='22023',message='invalid inventory line correction'; end if;
  record_id := (p_command->>'id')::uuid;
  target_item := (p_command->>'itemId')::uuid;
  select * into original from public.portal_operations_records where project_id=p_project and entity=entity_name and id=record_id for update;
  if entity_name='movement' and (original.data->>'kind' is distinct from 'adjust' or original.data->'learnerId'<>'null'::jsonb or p_command->'learnerId'<>'null'::jsonb) then
    perform portal_private.inventory_lock(p_project,p_actor,true,true);
  end if;
  select * into prior from public.portal_inventory_requests where id=p_request;
  if found then
    if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then
      raise exception using errcode='40001',message='inventory request identity reused'; end if;
    return prior.receipt;
  end if;
  if original.id is null or original.inventory_voided or original.revision<>(p_command->>'expectedRevision')::integer then
    raise exception using errcode='40001',message='inventory transaction revision conflict'; end if;
  body := original.data;
  if entity_name='purchase' then
    if not portal_private.ops_keys(p_command,array['type','entity','id','expectedRevision','lineIndex','itemId','quantity','unitPrice','reason'])
       or not coalesce(portal_private.ops_integer(p_command->'lineIndex',0,jsonb_array_length(body->'lines')-1)
         and portal_private.ops_integer(p_command->'quantity',1,1000000)
         and (p_command->'unitPrice'='null'::jsonb or portal_private.ops_integer(p_command->'unitPrice',0,10000000000)),false) then
      raise exception using errcode='22023',message='invalid corrected purchase line'; end if;
    if (p_command->>'unitPrice')::numeric * (p_command->>'quantity')::numeric > 9007199254740991 then
      raise exception using errcode='22023',message='purchase line amount out of range'; end if;
    line_index := (p_command->>'lineIndex')::integer;
    previous_item := (body->'lines'->line_index->>'itemId')::uuid;
    new_line := jsonb_build_object('itemId',target_item,'quantity',p_command->'quantity','unitPrice',coalesce((p_command->>'unitPrice')::bigint,0));
    body := jsonb_set(body,array['lines',line_index::text],new_line);
    -- Historic purchases with no flag array represent explicit prices. Preserve each
    -- untouched line and distinguish a newly confirmed zero from a missing price.
    select jsonb_agg(case when n-1=line_index then p_command->'unitPrice'<>'null'::jsonb
      else coalesce((original.inventory_price_known->>(n-1)::int)::boolean,true) end order by n)
      into known from jsonb_array_elements(body->'lines') with ordinality l(v,n);
    if body=original.data and coalesce((original.inventory_price_known->>line_index)::boolean,true)=(p_command->'unitPrice'<>'null'::jsonb) then
      raise exception using errcode='22023',message='inventory correction has no changes'; end if;
  else
    if not portal_private.ops_keys(p_command,array['type','entity','id','expectedRevision','lineIndex','itemId','quantity','learnerId','reason'])
       or not coalesce(p_command->'lineIndex'='null'::jsonb and portal_private.ops_integer(p_command->'quantity',
         case when body->>'kind'='adjust' then -1000000 else 1 end,1000000) and (p_command->>'quantity')::numeric<>0
         and (p_command->'learnerId'='null'::jsonb or portal_private.ops_uuid(p_command->'learnerId')),false) then
      raise exception using errcode='22023',message='invalid corrected movement'; end if;
    if body->>'kind'='adjust' and p_command->'learnerId' is distinct from body->'learnerId' then
      raise exception using errcode='23514',message='adjustment recipient cannot be changed'; end if;
    if body->>'kind' in ('issue','return') and p_command->'learnerId'='null'::jsonb then
      raise exception using errcode='23514',message='movement recipient required'; end if;
    if p_command->'learnerId'<>'null'::jsonb and p_command->'learnerId' is distinct from original.data->'learnerId'
       and portal_private.inventory_recipient(p_project,(p_command->>'learnerId')::uuid) is null then
      raise exception using errcode='23514',message='inventory recipient unavailable'; end if;
    previous_item := (body->>'itemId')::uuid;
    body := body || jsonb_build_object('itemId',target_item,'learnerId',p_command->'learnerId','quantity',p_command->'quantity');
    if body=original.data then raise exception using errcode='22023',message='inventory correction has no changes'; end if;
  end if;
  if target_item is distinct from previous_item and not exists (
    select from public.portal_operations_records where project_id=p_project and entity='item'
      and id=target_item and data->>'active'='true'
  ) then raise exception using errcode='23514',message='correction item unavailable'; end if;
  -- Normal ledger write checks item/recipient references, stock, borrower balances
  -- and the existing purchase-order trigger. Never mutate the item master or append a receipt.
  perform portal_private.inventory_save(p_project,p_actor,p_request,'line-correction',entity_name,record_id,original.revision,body);
  if entity_name='purchase' then
    update public.portal_operations_records set inventory_price_known=known
      where project_id=p_project and entity=entity_name and id=record_id and inventory_price_known is distinct from known;
  end if;
  select * into strict corrected from public.portal_operations_records where project_id=p_project and entity=entity_name and id=record_id;
  perform portal_private.inventory_audit_record(p_project,p_actor,p_request,entity_name,record_id,corrected.revision,'correctTransactionLine',reason,to_jsonb(original),to_jsonb(corrected));
  result:=jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,
    'requestId',p_request,'entity',entity_name,'id',record_id,'revision',corrected.revision,'qrToken',null);
  insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
  return result;
exception when unique_violation then raise exception using errcode='40001',message='inventory request identity reused';
end; $$;
revoke all on function portal_private.inventory_correct_line(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_correct_line(uuid,uuid,uuid,jsonb) to authenticated;

create or replace function public.portal_inventory_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select case when p_command->>'type'='correctTransactionLine'
    then portal_private.inventory_correct_line(p_project_id,p_expected_actor_id,p_request_id,p_command)
    else portal_private.inventory_command(p_project_id,p_expected_actor_id,p_request_id,p_command) end;
$$;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

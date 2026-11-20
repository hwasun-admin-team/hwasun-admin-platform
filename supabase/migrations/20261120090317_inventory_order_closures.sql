begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create table public.portal_inventory_closed_orders (
  project_id uuid not null,
  order_id uuid not null,
  item_id uuid not null,
  order_note text not null check (length(order_note) <= 1000),
  reason text not null check (length(reason) <= 500 and reason ~ '[^[:space:]]'),
  received_quantity integer not null check (received_quantity between 0 and 999999),
  actor_id uuid not null references auth.users(id),
  closed_at timestamptz not null,
  primary key (project_id,order_id),
  foreign key (project_id,item_id) references public.portal_inventory_item_numbers(project_id,item_id)
);
create index inventory_closed_order_item on public.portal_inventory_closed_orders(project_id,item_id);
create index inventory_closed_order_actor on public.portal_inventory_closed_orders(actor_id);
alter table public.portal_inventory_closed_orders enable row level security;
revoke all on public.portal_inventory_closed_orders from public,anon,authenticated,service_role;
grant select,insert on public.portal_inventory_closed_orders to portal_foundation_executor;
create policy inventory_closed_order_read on public.portal_inventory_closed_orders
  for select to portal_foundation_executor using (true);
create policy inventory_closed_order_create on public.portal_inventory_closed_orders
  for insert to portal_foundation_executor with check (true);

-- The existing saveReorderIntent RPC has checked project membership, write
-- permission, replay identity, item activity and expectedRevision before its upsert.
-- AFTER triggers observe the actual INSERT/UPDATE choice of ON CONFLICT.
create function portal_private.inventory_guard_reorder_transition() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
declare
  previous jsonb;
  proposed jsonb;
  closing jsonb;
  previous_id uuid;
  proposed_id uuid;
  received bigint;
  previous_note text;
  marker text := left(new.note,10);
  replacing boolean;
begin
  if tg_op='UPDATE' then
    previous_note := old.note;
    previous := portal_private.inventory_po_terms(old.note);
    previous_id := (previous->>'id')::uuid;
  end if;
  if marker='HEDU-POX1 ' then
    closing := substring(new.note from 11)::jsonb;
    if new.status <> 'hold' or not portal_private.ops_keys(closing,array['id','reason','receivedQuantity'])
       or not coalesce(portal_private.ops_uuid(closing->'id') and portal_private.ops_text(closing->'reason',500,true)
         and (closing->>'reason') ~ '[^[:space:]]' and portal_private.ops_integer(closing->'receivedQuantity',0,999999),false)
      then raise exception using errcode='22023',message='invalid order closure'; end if;
    if previous_id is null or previous_id <> (closing->>'id')::uuid
       or old.status <> 'ordered' or previous->>'itemId' <> new.item_id::text
      then raise exception using errcode='40001',message='order no longer current'; end if;
    received := portal_private.inventory_po_received(new.project_id,previous_id,new.item_id);
    if received <> (closing->>'receivedQuantity')::integer or received >= (previous->>'quantity')::integer
      then raise exception using errcode='40001',message='order receipt balance changed'; end if;
    insert into public.portal_inventory_closed_orders
      (project_id,order_id,item_id,order_note,reason,received_quantity,actor_id,closed_at)
      values (new.project_id,previous_id,new.item_id,'HEDU-PO/1 '||substring(previous_note from 11),
        btrim(closing->>'reason'),received,new.actor_id,new.updated_at);
    return new;
  end if;

  if marker in ('HEDU-PO/1 ','HEDU-PO!1 ') then
    proposed := portal_private.inventory_po_terms(new.note);
    if new.status <> 'ordered' or proposed is null or proposed->>'itemId' <> new.item_id::text
       or position(E'\n' in new.note) > 0
      then raise exception using errcode='22023',message='invalid reorder terms or item'; end if;
    proposed_id := (proposed->>'id')::uuid;
  end if;
  replacing := previous_id is distinct from proposed_id;
  if previous_id is not null and replacing then
    received := portal_private.inventory_po_received(new.project_id,previous_id,new.item_id);
    if received < (previous->>'quantity')::integer
      then raise exception using errcode='40001',message='close the outstanding order first'; end if;
  end if;
  if proposed_id is null then return new; end if;

  if marker='HEDU-PO!1 ' and (previous is distinct from proposed or replacing) then
    raise exception using errcode='40001',message='only current order terms can be sealed';
  end if;
  if not replacing and left(previous_note,10)='HEDU-PO!1 ' and new.note<>previous_note then
    raise exception using errcode='40001',message='sealed order cannot be edited';
  end if;
  if exists(select from public.portal_inventory_closed_orders
      where project_id=new.project_id and order_id=proposed_id) then
    raise exception using errcode='40001',message='closed order cannot be reused';
  end if;
  if replacing and exists(select from public.portal_inventory_reorder_intents i
      where i.project_id=new.project_id and i.item_id<>new.item_id and i.status='ordered'
        and portal_private.inventory_po_terms(i.note)->>'id'=proposed_id::text) then
    raise exception using errcode='40001',message='order id is assigned to another item';
  end if;
  -- A completed order can be superseded, but cannot be recycled, even if one
  -- of its receipts was subsequently voided. Use the original receipt slot range.
  if (replacing or previous is distinct from proposed) and exists(select from public.portal_operations_records r
      where r.project_id=new.project_id and r.entity='purchase' and r.id<>proposed_id
        and r.id between (left(proposed_id::text,28)||'00000000')::uuid and (left(proposed_id::text,28)||'ffffffff')::uuid
        and portal_private.inventory_po_terms(r.data->>'notes')->>'id'=proposed_id::text) then
    raise exception using errcode='40001',message='received order cannot be edited or reused';
  end if;
  return new;
end; $$;
create trigger inventory_guard_reorder_transition after insert or update on public.portal_inventory_reorder_intents
  for each row execute function portal_private.inventory_guard_reorder_transition();

create function portal_private.inventory_closed_order_read(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare snapshot jsonb;
begin
  snapshot := portal_private.inventory_numbered_read(p_project,p_actor);
  return snapshot || jsonb_build_object('closedOrders',(
    select coalesce(jsonb_agg(jsonb_build_object('orderId',order_id,'itemId',item_id,'orderNote',order_note,
      'reason',reason,'closedAt',closed_at,'actorId',actor_id,'receivedQuantity',received_quantity)
      order by closed_at desc,order_id),'[]'::jsonb)
    from public.portal_inventory_closed_orders where project_id=p_project));
end; $$;

alter function portal_private.inventory_closed_order_read(uuid,uuid) owner to portal_foundation_executor;
alter function portal_private.inventory_guard_reorder_transition() owner to portal_foundation_executor;
set local role portal_foundation_executor;
revoke all on function portal_private.inventory_closed_order_read(uuid,uuid),portal_private.inventory_guard_reorder_transition()
  from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_closed_order_read(uuid,uuid) to authenticated;

-- Opt-in overload. Old clients strictly validate their three-argument response.
create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,
   p_include_catalog boolean,p_include_closed_orders boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_include_catalog is distinct from true or p_include_closed_orders is distinct from true
    then raise exception using errcode='22023',message='explicit inventory order projection required'; end if;
  return portal_private.inventory_closed_order_read(p_project_id,p_expected_actor_id);
end; $$;
revoke all on function public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

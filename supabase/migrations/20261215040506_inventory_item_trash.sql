begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

-- A retained marker protects the item's identity, QR and historical transactions.
-- Only a successful restore removes a marker. Expiry never depends on a browser or a scheduled job.
create table public.portal_inventory_item_trash (
  project_id uuid not null,
  item_id uuid not null,
  item_entity text generated always as ('item'::text) stored,
  deleted_at timestamptz not null,
  was_active boolean not null,
  primary key(project_id,item_id),
  foreign key(project_id,item_entity,item_id) references public.portal_operations_records(project_id,entity,id)
);
alter table public.portal_inventory_item_trash enable row level security;
revoke all on public.portal_inventory_item_trash from public,anon,authenticated,service_role;
grant select,insert,delete on public.portal_inventory_item_trash to portal_foundation_executor;
create policy inventory_item_trash_executor on public.portal_inventory_item_trash
  to portal_foundation_executor using(true) with check(true);

-- Protect old operations, item editor and intake RPCs as well as the new client.
-- For a mixed receipt, unchanged lines must not prevent correcting other items.
set local role portal_foundation_executor;
create function portal_private.inventory_item_trash_guard() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if new.entity='item' then
    if new.data->'active'='true'::jsonb and exists(select from public.portal_inventory_item_trash
        where project_id=new.project_id and item_id=new.id) then
      raise exception using errcode='23514',message='inventory item in trash';
    end if;
  elsif new.entity='movement' then
    if exists(select from public.portal_inventory_item_trash where project_id=new.project_id
        and item_id in ((new.data->>'itemId')::uuid,(old.data->>'itemId')::uuid)) then
      raise exception using errcode='23514',message='inventory item in trash';
    end if;
  elsif new.entity='purchase' then
    if exists(
      select from (
        select (line->>'itemId')::uuid as item_id,(line->>'quantity')::numeric as delta
          from jsonb_array_elements(new.data->'lines') line where not new.inventory_voided
        union all
        select (line->>'itemId')::uuid,-(line->>'quantity')::numeric
          from jsonb_array_elements(old.data->'lines') line where not old.inventory_voided
      ) changes join public.portal_inventory_item_trash t on t.project_id=new.project_id and t.item_id=changes.item_id
      group by changes.item_id having sum(delta)<>0
    ) then raise exception using errcode='23514',message='inventory item in trash'; end if;
  end if;
  return new;
end;$$;
reset role;
create trigger inventory_item_trash_guard before insert or update of data,inventory_voided on public.portal_operations_records
  for each row when (new.entity in ('item','movement','purchase')) execute function portal_private.inventory_item_trash_guard();

set local role portal_foundation_executor;
revoke all on function portal_private.inventory_item_trash_guard() from public,anon,authenticated,service_role;
create function portal_private.inventory_item_trash_read(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare at_time timestamptz;
begin
  perform portal_private.inventory_lock(p_project,p_actor,false);
  at_time:=clock_timestamp();
  return jsonb_build_object(
    'canTrashItems',portal_private.access_can(p_project,'inventory','write')
      and portal_private.access_can(p_project,'inventory','delete'),
    'itemTrash',(select coalesce(jsonb_agg(jsonb_build_object('itemId',item_id,
      'expiresAt',case when deleted_at+interval '72 hours'>at_time then deleted_at+interval '72 hours' end)
      order by deleted_at desc,item_id),'[]'::jsonb) from public.portal_inventory_item_trash where project_id=p_project));
end;$$;

create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,
  p_include_catalog boolean,p_include_closed_orders boolean,p_include_category_moves boolean,
  p_include_stock_expiries boolean,p_include_audit_methods boolean,p_include_actor_labels boolean,
  p_include_item_purposes boolean,p_include_receiving boolean,p_include_receiving_revocations boolean,
  p_include_dispatch_batch boolean,p_include_shortage_alerts boolean,p_include_item_trash boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare snapshot jsonb;
begin
  snapshot:=public.portal_inventory_field_read_v1(p_project_id,p_expected_actor_id,p_include_catalog,
    p_include_closed_orders,p_include_category_moves,p_include_stock_expiries,p_include_audit_methods,
    p_include_actor_labels,p_include_item_purposes,p_include_receiving,p_include_receiving_revocations,
    p_include_dispatch_batch,p_include_shortage_alerts);
  return snapshot || case when p_include_item_trash and snapshot#>'{permissions,read}'='true'::jsonb
    then portal_private.inventory_item_trash_read(p_project_id,p_expected_actor_id)
    else jsonb_build_object('itemTrash','[]'::jsonb,'canTrashItems',false) end;
end;$$;

create function portal_private.inventory_trash_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  prior public.portal_inventory_requests%rowtype;
  operation text:=p_command->>'type';
  selected uuid[];
  reactivate uuid[]:='{}';
  at_time timestamptz;
  version bigint;
  affected integer;
  result jsonb;
begin
  perform portal_private.inventory_lock(p_project,p_actor,true);
  if portal_private.access_can(p_project,'inventory','delete') is not true then
    raise exception using errcode='42501',message='inventory delete permission required';
  end if;
  if p_request is null or octet_length(p_command::text)>65536 or not coalesce(
    portal_private.ops_keys(p_command,array['type','id','itemIds','expectedInventoryRevision'])
    and operation in ('trashItems','restoreItems') and portal_private.ops_uuid(p_command->'id')
    and jsonb_typeof(p_command->'itemIds')='array'
    and portal_private.ops_integer(p_command->'expectedInventoryRevision',0,9007199254740991),false) then
    raise exception using errcode='22023',message='invalid inventory trash command';
  end if;
  if jsonb_array_length(p_command->'itemIds') not between 1 and 500
    or p_command->'id' is distinct from p_command#>'{itemIds,0}'
    or exists(select from jsonb_array_elements(p_command->'itemIds') where portal_private.ops_uuid(value) is not true) then
    raise exception using errcode='22023',message='invalid inventory trash selection';
  end if;
  select array_agg(distinct value::uuid) into selected from jsonb_array_elements_text(p_command->'itemIds');
  if cardinality(selected)<>jsonb_array_length(p_command->'itemIds') then
    raise exception using errcode='22023',message='duplicate inventory trash item';
  end if;
  select * into prior from public.portal_inventory_requests where id=p_request;
  if found then
    if (prior.project_id,prior.actor_id,prior.command) is distinct from (p_project,p_actor,p_command) then
      raise exception using errcode='40001',message='inventory request identity reused';
    end if;
    return prior.receipt;
  end if;
  select revision into version from public.portal_inventory_revisions where project_id=p_project;
  if coalesce(version,0)<>(p_command->>'expectedInventoryRevision')::bigint then
    raise exception using errcode='40001',message='inventory trash conflict';
  end if;
  -- Reserve one subsequent item revision for restoring a newly trashed item.
  perform 1 from public.portal_operations_records where project_id=p_project and entity='item' and id=any(selected)
    and revision<=case when operation='trashItems' then 999998 else 999999 end order by id for update;
  get diagnostics affected=row_count;
  if affected<>cardinality(selected) then raise exception using errcode='40001',message='inventory trash conflict'; end if;

  if operation='trashItems' then
    if exists(select from public.portal_inventory_item_trash where project_id=p_project and item_id=any(selected)) then
      raise exception using errcode='40001',message='inventory trash conflict';
    end if;
    if exists(select from public.portal_operations_records i join public.portal_operations_records m
        on m.project_id=i.project_id and m.entity='movement' and m.data->>'itemId'=i.id::text
        where i.project_id=p_project and i.entity='item' and i.id=any(selected) and i.data->>'kind'='loan'
          and not m.inventory_voided and m.data->>'kind' in ('issue','return')
        group by i.id,m.data->>'learnerId'
        having sum(case m.data->>'kind' when 'issue' then (m.data->>'quantity')::numeric
          else -(m.data->>'quantity')::numeric end)>0) then
      raise exception using errcode='23514',message='inventory trash outstanding loan';
    end if;
    if exists(select from public.portal_inventory_reorder_intents i
        cross join lateral portal_private.inventory_po_terms(i.note) as terms
        where i.project_id=p_project and i.item_id=any(selected) and i.status='ordered'
          and terms->>'itemId'=i.item_id::text
          and portal_private.inventory_po_received(p_project,(terms->>'id')::uuid,i.item_id)<(terms->>'quantity')::integer) then
      raise exception using errcode='23514',message='inventory trash open order';
    end if;
    at_time:=clock_timestamp();
    insert into public.portal_inventory_item_trash(project_id,item_id,deleted_at,was_active)
      select project_id,id,at_time,(data->>'active')::boolean from public.portal_operations_records
      where project_id=p_project and entity='item' and id=any(selected);
  else
    -- Check expiry after acquiring all locks, even for requests that spent time waiting in a queue.
    at_time:=clock_timestamp();
    if exists(select from public.portal_inventory_item_trash where project_id=p_project and item_id=any(selected)
        and deleted_at+interval '72 hours'<=at_time) then
      raise exception using errcode='40001',message='inventory trash expired';
    end if;
    with restored as (
      delete from public.portal_inventory_item_trash where project_id=p_project and item_id=any(selected)
        returning item_id,was_active
    )
    select count(*),coalesce(array_agg(item_id) filter(where was_active),'{}') into affected,reactivate from restored;
    if affected<>cardinality(selected) then raise exception using errcode='40001',message='inventory trash conflict'; end if;
  end if;

  -- Change only availability. The ledger's existing row trigger advances the project revision.
  with previous as materialized (
    select r.id,to_jsonb(r) as before_data from public.portal_operations_records r
      where r.project_id=p_project and r.entity='item' and r.id=any(selected)
  ), changed as (
    update public.portal_operations_records r set data=jsonb_set(r.data,'{active}',to_jsonb(r.id=any(reactivate))),
      revision=r.revision+1,updated_by=p_actor,updated_at=at_time from previous b
      where r.project_id=p_project and r.entity='item' and r.id=b.id
      returning r.id,r.revision,b.before_data,to_jsonb(r) as after_data
  )
  insert into public.portal_inventory_audit(project_id,request_id,entity,id,revision,action,reason,before_data,after_data,actor_id)
    select p_project,p_request,'item',id,revision,operation,'',before_data,after_data,p_actor from changed;
  get diagnostics affected=row_count;
  if affected<>cardinality(selected) then raise exception using errcode='40001',message='inventory trash conflict'; end if;
  result:=jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,
    'requestId',p_request,'entity','itemTrash','id',p_command->'id','revision',1,'qrToken',null);
  insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
  insert into public.portal_inventory_catalog_audit(project_id,request_id,id,action,after_data,actor_id)
    values(p_project,p_request,p_request,operation,p_command,p_actor);
  return result;
exception when unique_violation then
  raise exception using errcode='40001',message='inventory trash conflict';
end;$$;

create function public.portal_inventory_trash_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_trash_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
revoke all on function portal_private.inventory_item_trash_read(uuid,uuid),
  portal_private.inventory_trash_command(uuid,uuid,uuid,jsonb),
  public.portal_inventory_trash_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_item_trash_read(uuid,uuid),
  portal_private.inventory_trash_command(uuid,uuid,uuid,jsonb),
  public.portal_inventory_trash_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

-- Only the recovery record lives for 72 hours. The original exclusion marker
-- suppresses this uninterrupted shortage, even after the trash is emptied.
create table portal_private.inventory_alert_trash (
  project_id uuid not null,
  item_id uuid not null,
  deleted_at timestamptz not null default clock_timestamp(),
  primary key(project_id,item_id),
  foreign key(project_id,item_id) references public.portal_inventory_shortage_alerts(project_id,item_id) on delete cascade
);
create index inventory_alert_trash_expiry on portal_private.inventory_alert_trash(deleted_at);
alter table portal_private.inventory_alert_trash enable row level security;
revoke all on portal_private.inventory_alert_trash from public,anon,authenticated,service_role;
grant select,insert,delete on portal_private.inventory_alert_trash to portal_foundation_executor;
create policy inventory_alert_trash_executor on portal_private.inventory_alert_trash
  to portal_foundation_executor using(true) with check(true);
grant delete on public.portal_inventory_shortage_alerts to portal_foundation_executor;

set local role portal_foundation_executor;
-- Last successful dismissal wins. Replays return the original receipt and
-- never create a new audit row or extend the recovery window.
insert into portal_private.inventory_alert_trash(project_id,item_id,deleted_at)
  select a.project_id,a.item_id,coalesce(max(c.created_at),statement_timestamp())
  from public.portal_inventory_shortage_alerts a
  left join public.portal_inventory_catalog_audit c on c.project_id=a.project_id
    and c.action='setShortageAlert' and c.after_data->>'id'=a.item_id::text and c.after_data->'excluded'='true'::jsonb
  where a.excluded group by a.project_id,a.item_id
  having coalesce(max(c.created_at),statement_timestamp())>statement_timestamp()-interval '72 hours';

-- Use the same active receipt and movement deltas as inventory_resolve.
-- Zero is out of stock even when the minimum is zero.
create function portal_private.inventory_sufficient_items(p_project uuid,p_items uuid[])
returns setof uuid language sql stable security invoker set search_path='' set row_security=on as $$
  with changes as (
    select (l->>'itemId')::uuid item_id,(l->>'quantity')::numeric delta
      from public.portal_operations_records t cross join lateral jsonb_array_elements(t.data->'lines') l
      where t.project_id=p_project and t.entity='purchase' and not t.inventory_voided
        and (l->>'itemId')::uuid=any(p_items)
    union all
    select (data->>'itemId')::uuid,case data->>'kind' when 'issue' then -(data->>'quantity')::numeric else (data->>'quantity')::numeric end
      from public.portal_operations_records where project_id=p_project and entity='movement' and not inventory_voided
        and (data->>'itemId')::uuid=any(p_items)
  )
  select i.id from changes c join public.portal_operations_records i on i.project_id=p_project and i.entity='item' and i.id=c.item_id
    group by i.id,i.data->>'minimumQuantity' having sum(c.delta)>=greatest(1,(i.data->>'minimumQuantity')::integer);
$$;

-- Old versions could leave an exclusion set after the item was replenished.
-- Clear just those stale markers so the next shortage can be reported.
with by_project as (
  select project_id,array_agg(item_id) as item_ids from public.portal_inventory_shortage_alerts
    where excluded group by project_id
)
delete from public.portal_inventory_shortage_alerts a
  using by_project p cross join lateral portal_private.inventory_sufficient_items(p.project_id,p.item_ids) as recovered(id)
  where a.project_id=p.project_id and a.item_id=recovered.id;

-- The command already holds the project lock, validates write permission,
-- checks revision and handles request replay. Cover older clients as well.
create function portal_private.inventory_alert_trash_capture() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if new.excluded then
    if exists(select from portal_private.inventory_sufficient_items(new.project_id,array[new.item_id])) then
      raise exception using errcode='40001',message='inventory shortage alert conflict';
    end if;
    insert into portal_private.inventory_alert_trash(project_id,item_id) values(new.project_id,new.item_id);
  else
    delete from portal_private.inventory_alert_trash where project_id=new.project_id and item_id=new.item_id
      and deleted_at>clock_timestamp()-interval '72 hours';
    if not found then raise exception using errcode='40001',message='inventory alert trash expired'; end if;
  end if;
  return new;
end;$$;

-- Re-arm on recovery, including restocks, returns, corrections, voided issues
-- and minimum changes. Avoid ledger aggregation for unrelated items.
create function portal_private.inventory_alert_rearm() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
declare affected uuid[];
begin
  if new.entity='item' then
    if tg_op='INSERT' or new.data->'minimumQuantity'=old.data->'minimumQuantity' then return new; end if;
    affected:=array[new.id];
  elsif new.entity='movement' then
    if tg_op='INSERT' and new.data->>'kind'='issue' then return new; end if;
    affected:=array[(new.data->>'itemId')::uuid,(old.data->>'itemId')::uuid];
  else
    select array_agg((line->>'itemId')::uuid) into affected from jsonb_array_elements(new.data->'lines') line;
  end if;
  select array_agg(item_id) into affected from public.portal_inventory_shortage_alerts
    where project_id=new.project_id and excluded and item_id=any(affected);
  if affected is not null then
    delete from public.portal_inventory_shortage_alerts where project_id=new.project_id
      and item_id in (select portal_private.inventory_sufficient_items(new.project_id,affected));
  end if;
  return new;
end;$$;
reset role;
create trigger inventory_alert_trash_capture after insert or update of excluded on public.portal_inventory_shortage_alerts
  for each row execute function portal_private.inventory_alert_trash_capture();
create trigger inventory_alert_rearm after insert or update of data,inventory_voided on public.portal_operations_records
  for each row when (new.entity in ('item','movement','purchase')) execute function portal_private.inventory_alert_rearm();

set local role portal_foundation_executor;
revoke all on function portal_private.inventory_alert_trash_capture(),portal_private.inventory_alert_rearm(),
  portal_private.inventory_sufficient_items(uuid,uuid[]) from public,anon,authenticated,service_role;
create function portal_private.inventory_alert_trash_read(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare at_time timestamptz;
begin
  perform portal_private.inventory_lock(p_project,p_actor,false);
  at_time:=clock_timestamp();
  return (select coalesce(jsonb_agg(jsonb_build_object('itemId',item_id,'expiresAt',deleted_at+interval '72 hours')
      order by deleted_at desc,item_id),'[]'::jsonb)
    from portal_private.inventory_alert_trash where project_id=p_project and deleted_at>at_time-interval '72 hours');
end;$$;

-- The previous projections and their exact client contracts are unchanged.
create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,
  p_include_catalog boolean,p_include_closed_orders boolean,p_include_category_moves boolean,
  p_include_stock_expiries boolean,p_include_audit_methods boolean,p_include_actor_labels boolean,
  p_include_item_purposes boolean,p_include_receiving boolean,p_include_receiving_revocations boolean,
  p_include_dispatch_batch boolean,p_include_shortage_alerts boolean,p_include_item_trash boolean,p_include_alert_trash boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare snapshot jsonb;
begin
  snapshot:=public.portal_inventory_field_read_v1(p_project_id,p_expected_actor_id,p_include_catalog,
    p_include_closed_orders,p_include_category_moves,p_include_stock_expiries,p_include_audit_methods,
    p_include_actor_labels,p_include_item_purposes,p_include_receiving,p_include_receiving_revocations,
    p_include_dispatch_batch,p_include_shortage_alerts,p_include_item_trash);
  return snapshot || jsonb_build_object('shortageAlertTrash',
    case when p_include_alert_trash and p_include_shortage_alerts and snapshot#>'{permissions,read}'='true'::jsonb
      then portal_private.inventory_alert_trash_read(p_project_id,p_expected_actor_id) else '[]'::jsonb end);
end;$$;
revoke all on function portal_private.inventory_alert_trash_read(uuid,uuid),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_alert_trash_read(uuid,uuid),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  to authenticated;
reset role;

-- Read and restore apply the precise deadline independently of the scheduled
-- cleanup. Local PostgreSQL fixtures without pg_cron can run the same purge.
create function portal_private.inventory_alert_trash_purge()
returns void language sql volatile security definer set search_path='' as $$
  delete from portal_private.inventory_alert_trash where deleted_at<=statement_timestamp()-interval '72 hours';
$$;
revoke all on function portal_private.inventory_alert_trash_purge() from public,anon,authenticated,service_role,portal_foundation_executor;
do $job$
begin
  if exists(select from pg_available_extensions where name='pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('inventory-alert-trash-purge','* * * * *','select portal_private.inventory_alert_trash_purge()');
  end if;
end;
$job$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

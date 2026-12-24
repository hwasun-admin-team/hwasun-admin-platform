begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

-- A single alert preference per project and item. Never modify stock or ordering metadata.
create table public.portal_inventory_shortage_alerts (
  project_id uuid not null,
  item_id uuid not null,
  excluded boolean not null,
  item_entity text generated always as ('item'::text) stored,
  primary key (project_id,item_id),
  foreign key (project_id,item_entity,item_id) references public.portal_operations_records(project_id,entity,id)
);
alter table public.portal_inventory_shortage_alerts enable row level security;
revoke all on public.portal_inventory_shortage_alerts from public,anon,authenticated,service_role;
grant select,insert,update(excluded) on public.portal_inventory_shortage_alerts to portal_foundation_executor;
create policy inventory_shortage_executor on public.portal_inventory_shortage_alerts
  to portal_foundation_executor using(true) with check(true);

set local role portal_foundation_executor;
create function portal_private.inventory_shortage_alert_read(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  perform portal_private.inventory_lock(p_project,p_actor,false);
  return (select coalesce(jsonb_agg(item_id order by item_id),'[]'::jsonb)
    from public.portal_inventory_shortage_alerts where project_id=p_project and excluded);
end;$$;

-- Leave earlier readers' strict response shape intact. Receipt-only users do not get ledger preferences.
create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,
  p_include_catalog boolean,p_include_closed_orders boolean,p_include_category_moves boolean,
  p_include_stock_expiries boolean,p_include_audit_methods boolean,p_include_actor_labels boolean,
  p_include_item_purposes boolean,p_include_receiving boolean,p_include_receiving_revocations boolean,
  p_include_dispatch_batch boolean,p_include_shortage_alerts boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare snapshot jsonb;
begin
  snapshot := public.portal_inventory_field_read_v1(p_project_id,p_expected_actor_id,p_include_catalog,
    p_include_closed_orders,p_include_category_moves,p_include_stock_expiries,p_include_audit_methods,
    p_include_actor_labels,p_include_item_purposes,p_include_receiving,p_include_receiving_revocations,p_include_dispatch_batch);
  return snapshot || jsonb_build_object('shortageAlertExclusions',
    case when p_include_shortage_alerts and snapshot#>'{permissions,read}'='true'::jsonb
      then portal_private.inventory_shortage_alert_read(p_project_id,p_expected_actor_id) else '[]'::jsonb end);
end;$$;

create function portal_private.inventory_shortage_alert_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  prior public.portal_inventory_requests%rowtype;
  version bigint;
  doc uuid;
  hide boolean;
  was_hidden boolean;
  result jsonb;
begin
  perform portal_private.inventory_lock(p_project,p_actor,true);
  if p_request is null or octet_length(p_command::text)>2048 or not coalesce(
    portal_private.ops_keys(p_command,array['type','id','excluded','expectedInventoryRevision'])
    and p_command->>'type'='setShortageAlert' and portal_private.ops_uuid(p_command->'id')
    and jsonb_typeof(p_command->'excluded')='boolean'
    and portal_private.ops_integer(p_command->'expectedInventoryRevision',0,9007199254740991),false) then
    raise exception using errcode='22023',message='invalid shortage alert command';
  end if;
  select * into prior from public.portal_inventory_requests where id=p_request;
  if found then
    if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then
      raise exception using errcode='40001',message='inventory request identity reused';
    end if;
    return prior.receipt;
  end if;
  select revision into version from public.portal_inventory_revisions where project_id=p_project;
  version := coalesce(version,0);
  doc := (p_command->>'id')::uuid;
  hide := (p_command->>'excluded')::boolean;
  select excluded into was_hidden from public.portal_inventory_shortage_alerts where project_id=p_project and item_id=doc;
  if version<>(p_command->>'expectedInventoryRevision')::bigint or hide=coalesce(was_hidden,false)
    or not exists(select 1 from public.portal_operations_records where project_id=p_project and entity='item'
      and id=doc and (not hide or data->'active'='true'::jsonb)) then
    raise exception using errcode='40001',message='inventory shortage alert conflict';
  end if;
  insert into public.portal_inventory_shortage_alerts(project_id,item_id,excluded) values(p_project,doc,hide)
    on conflict(project_id,item_id) do update set excluded=hide;
  perform portal_private.inventory_bump(p_project);
  result := jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,
    'requestId',p_request,'entity','shortageAlert','id',doc,'revision',version+1,'qrToken',null);
  insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
  insert into public.portal_inventory_catalog_audit(project_id,request_id,id,action,before_data,after_data,actor_id)
    values(p_project,p_request,p_request,'setShortageAlert',jsonb_build_object('id',doc,'excluded',coalesce(was_hidden,false)),p_command,p_actor);
  return result;
exception when unique_violation then
  raise exception using errcode='40001',message='inventory shortage request conflict';
end;$$;

create function public.portal_inventory_shortage_alert_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_shortage_alert_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
revoke all on function portal_private.inventory_shortage_alert_read(uuid,uuid),
  portal_private.inventory_shortage_alert_command(uuid,uuid,uuid,jsonb),
  public.portal_inventory_shortage_alert_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_shortage_alert_read(uuid,uuid),
  portal_private.inventory_shortage_alert_command(uuid,uuid,uuid,jsonb),
  public.portal_inventory_shortage_alert_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

-- Stable item numbers are allocated at registration, independently of views, labels and QR identifiers.
create function portal_private.inventory_product_code(p_date date, p_annual_number bigint)
returns text language plpgsql immutable strict security invoker set search_path='' as $$
declare
  block_number bigint := (p_annual_number - 1) / 9999;
  suffix text := '';
begin
  if p_annual_number < 1 then raise exception using errcode='22023', message='invalid annual item number'; end if;
  while block_number > 0 loop
    suffix := chr(97 + ((block_number - 1) % 26)::int) || suffix;
    block_number := (block_number - 1) / 26;
  end loop;
  return lpad((extract(year from p_date)::int % 100)::text, 2, '0')
    || lpad(extract(month from p_date)::int::text, 2, '0')
    || lpad((((p_annual_number - 1) % 9999) + 1)::text, 4, '0') || suffix;
end; $$;

create table public.portal_inventory_item_numbers (
  project_id uuid not null, item_id uuid not null, entity text not null default 'item' check(entity='item'),
  serial bigint not null check(serial > 0), registration_date date not null,
  registration_year integer generated always as (extract(year from registration_date)::integer) stored,
  annual_number bigint not null check(annual_number > 0), product_code text not null,
  primary key(project_id,item_id), unique(project_id,serial), unique(project_id,product_code),
  unique(project_id,registration_year,annual_number),
  foreign key(project_id,entity,item_id) references public.portal_operations_records(project_id,entity,id)
);
create table public.portal_inventory_reorder_intents (
  project_id uuid not null, item_id uuid not null, status text not null check(status in ('planned','hold','ordered')),
  note text not null check(length(note) <= 1000), revision integer not null check(revision between 1 and 1000000),
  actor_id uuid not null references auth.users(id), updated_at timestamptz not null default statement_timestamp(),
  primary key(project_id,item_id), foreign key(project_id,item_id) references public.portal_inventory_item_numbers(project_id,item_id)
);
create index inventory_reorder_actor on public.portal_inventory_reorder_intents(actor_id);

-- Writers and the backfill cannot interleave. For older records without a creation event,
-- the oldest surviving item timestamp supplies the numbering month only.
lock table public.portal_operations_records in share row exclusive mode;
with existing as (
  select r.project_id, r.id, coalesce(a.created_at,r.updated_at) as stamp
  from public.portal_operations_records r
  left join lateral (select min(created_at) as created_at from public.portal_operations_audit a
    where (a.project_id,a.entity,a.id)=(r.project_id,r.entity,r.id)) a on true
  where r.entity='item'
), dated as (
  select *, (stamp at time zone 'Asia/Seoul')::date as on_date from existing
), numbered as (
  select *, row_number() over(partition by project_id order by stamp,id) as serial,
    row_number() over(partition by project_id,extract(year from on_date) order by stamp,id) as annual
  from dated
)
insert into public.portal_inventory_item_numbers(project_id,item_id,serial,registration_date,annual_number,product_code)
select project_id,id,serial,on_date,annual,portal_private.inventory_product_code(on_date,annual) from numbered;

create function portal_private.inventory_number_new_item() returns trigger
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  on_date date := (new.updated_at at time zone 'Asia/Seoul')::date;
  next_serial bigint;
  next_annual bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.project_id::text,0));
  select coalesce(max(serial),0)+1 into next_serial from public.portal_inventory_item_numbers where project_id=new.project_id;
  select coalesce(max(annual_number),0)+1 into next_annual from public.portal_inventory_item_numbers
    where project_id=new.project_id and registration_year=extract(year from on_date)::integer;
  insert into public.portal_inventory_item_numbers(project_id,item_id,serial,registration_date,annual_number,product_code)
    values(new.project_id,new.id,next_serial,on_date,next_annual,portal_private.inventory_product_code(on_date,next_annual));
  return new;
end; $$;
create trigger inventory_number_new_item after insert on public.portal_operations_records
for each row when (new.entity='item') execute function portal_private.inventory_number_new_item();

alter table public.portal_inventory_item_numbers enable row level security;
alter table public.portal_inventory_reorder_intents enable row level security;
revoke all on public.portal_inventory_item_numbers,public.portal_inventory_reorder_intents from public,anon,authenticated,service_role;
grant select,insert on public.portal_inventory_item_numbers,public.portal_inventory_reorder_intents to portal_foundation_executor;
grant update(status,note,revision,actor_id,updated_at) on public.portal_inventory_reorder_intents to portal_foundation_executor;
create policy inventory_numbers_executor on public.portal_inventory_item_numbers to portal_foundation_executor using(true) with check(true);
create policy inventory_reorders_executor on public.portal_inventory_reorder_intents to portal_foundation_executor using(true) with check(true);

create function portal_private.inventory_numbered_read(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare snapshot jsonb;
begin
  snapshot := portal_private.inventory_catalog_read(p_project,p_actor);
  return snapshot || jsonb_build_object(
    'itemNumbers', (select coalesce(jsonb_agg(jsonb_build_object('itemId',item_id,'serial',serial,'productCode',product_code) order by serial),'[]')
      from public.portal_inventory_item_numbers where project_id=p_project),
    'reorderIntents', (select coalesce(jsonb_agg(jsonb_build_object('itemId',item_id,'status',status,'note',note,'actorId',actor_id,'at',updated_at,'revision',revision) order by item_id),'[]')
      from public.portal_inventory_reorder_intents where project_id=p_project));
end; $$;

create function portal_private.inventory_reorder_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare prior public.portal_inventory_requests; intent public.portal_inventory_reorder_intents; item_id_value uuid; result jsonb;
begin
  perform portal_private.inventory_lock(p_project,p_actor,true);
  if p_request is null or not portal_private.ops_keys(p_command,array['type','id','expectedRevision','status','note'])
      or p_command->>'type' is distinct from 'saveReorderIntent'
      or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedRevision',0,999999)
        and portal_private.ops_text(p_command->'note',1000) and p_command->>'status' in ('planned','hold','ordered'),false)
    then raise exception using errcode='22023',message='invalid inventory reorder intent'; end if;
  select * into prior from public.portal_inventory_requests where id=p_request;
  if found then
    if (prior.project_id,prior.actor_id,prior.command) is distinct from (p_project,p_actor,p_command)
      then raise exception using errcode='40001',message='inventory request identity reused'; end if;
    return prior.receipt;
  end if;
  item_id_value := (p_command->>'id')::uuid;
  if not exists(select 1 from public.portal_operations_records where project_id=p_project and entity='item' and id=item_id_value and (data->>'active')::boolean)
    then raise exception using errcode='23514',message='inventory reorder item unavailable'; end if;
  select * into intent from public.portal_inventory_reorder_intents where project_id=p_project and item_id=item_id_value for update;
  if coalesce(intent.revision,0) <> (p_command->>'expectedRevision')::integer
    then raise exception using errcode='40001',message='inventory reorder revision conflict'; end if;
  insert into public.portal_inventory_reorder_intents(project_id,item_id,status,note,revision,actor_id)
    values(p_project,item_id_value,p_command->>'status',btrim(p_command->>'note'),coalesce(intent.revision,0)+1,p_actor)
    on conflict(project_id,item_id) do update set status=excluded.status,note=excluded.note,revision=excluded.revision,
      actor_id=excluded.actor_id,updated_at=excluded.updated_at returning * into intent;
  result := jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,'requestId',p_request,
    'entity','reorderIntent','id',intent.item_id,'revision',intent.revision,'qrToken',null);
  insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
  perform portal_private.inventory_bump(p_project);
  return result;
end; $$;

alter function portal_private.inventory_product_code(date,bigint) owner to portal_foundation_executor;
alter function portal_private.inventory_number_new_item() owner to portal_foundation_executor;
alter function portal_private.inventory_numbered_read(uuid,uuid) owner to portal_foundation_executor;
alter function portal_private.inventory_reorder_command(uuid,uuid,uuid,jsonb) owner to portal_foundation_executor;
set local role portal_foundation_executor;
revoke all on function portal_private.inventory_product_code(date,bigint),portal_private.inventory_number_new_item(),
  portal_private.inventory_numbered_read(uuid,uuid),portal_private.inventory_reorder_command(uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_numbered_read(uuid,uuid),portal_private.inventory_reorder_command(uuid,uuid,uuid,jsonb) to authenticated;

create or replace function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_catalog boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_include_catalog is null then raise exception using errcode='22023',message='inventory catalog projection must be explicit'; end if;
  if p_include_catalog then return portal_private.inventory_numbered_read(p_project_id,p_expected_actor_id); end if;
  return portal_private.inventory_field_read(p_project_id,p_expected_actor_id);
end; $$;

create or replace function public.portal_inventory_field_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select case when p_command->>'type' = 'saveReorderIntent'
    then portal_private.inventory_reorder_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
    when p_command->>'type' in ('createGroup','renameGroup','moveItems','quarterAudit')
    then portal_private.inventory_catalog_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
    else portal_private.inventory_field_command(p_project_id,p_expected_actor_id,p_request_id,p_command) end;
$$;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create table public.portal_inventory_purpose_groups (
  project_id uuid not null references public.portal_projects(id),
  id uuid not null,
  name text collate "C" not null check (length(name) between 1 and 80),
  primary key (project_id,id),
  unique (project_id,name)
);
create table public.portal_inventory_item_purposes (
  project_id uuid not null,
  item_id uuid not null,
  purpose_id uuid,
  quick_purchase_id uuid,
  formalized_at timestamptz,
  item_entity text generated always as ('item'::text) stored,
  purchase_entity text generated always as ('purchase'::text) stored,
  primary key (project_id,item_id),
  foreign key (project_id,item_entity,item_id) references public.portal_operations_records(project_id,entity,id),
  foreign key (project_id,purchase_entity,quick_purchase_id) references public.portal_operations_records(project_id,entity,id),
  foreign key (project_id,purpose_id) references public.portal_inventory_purpose_groups(project_id,id),
  check (formalized_at is null or quick_purchase_id is not null)
);
create index inventory_purpose_members on public.portal_inventory_item_purposes(project_id,purpose_id) where purpose_id is not null;
create index inventory_purpose_quick_purchase on public.portal_inventory_item_purposes(project_id,quick_purchase_id) where quick_purchase_id is not null;
alter table public.portal_inventory_purpose_groups enable row level security;
alter table public.portal_inventory_item_purposes enable row level security;
revoke all on public.portal_inventory_purpose_groups,public.portal_inventory_item_purposes from public,anon,authenticated,service_role;
grant select,insert on public.portal_inventory_purpose_groups,public.portal_inventory_item_purposes to portal_foundation_executor;
grant update(purpose_id,formalized_at) on public.portal_inventory_item_purposes to portal_foundation_executor;
create policy inventory_purpose_executor on public.portal_inventory_purpose_groups to portal_foundation_executor using(true) with check(true);
create policy inventory_purpose_executor on public.portal_inventory_item_purposes to portal_foundation_executor using(true) with check(true);

-- Dated quick intake can record both an inner and an outer request for the
-- same purchase. Only record creation (expected revision zero) establishes
-- origin; repeat receipts and ordinary edits never change it.
set local role portal_foundation_executor;
create function portal_private.inventory_quick_origin() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  insert into public.portal_inventory_item_purposes(project_id,item_id,quick_purchase_id)
    select distinct new.project_id,(line->>'itemId')::uuid,(new.receipt->>'id')::uuid
    from jsonb_array_elements(new.command->'lines') line
    where line->'expectedItemRevision'='0'::jsonb and jsonb_typeof(line->'item')='object'
    on conflict (project_id,item_id) do nothing;
  return new;
end; $$;
reset role;
create trigger inventory_record_quick_origin after insert on public.portal_inventory_requests
  for each row when (new.command->>'type'='quickReceive' and new.receipt->>'entity'='purchase')
  execute function portal_private.inventory_quick_origin();

-- Capture historical quick-created stock once, while the trigger's table lock
-- orders concurrent commits around this migration. Reads only use the projection.
insert into public.portal_inventory_item_purposes(project_id,item_id,quick_purchase_id)
  select distinct r.project_id,(line->>'itemId')::uuid,(r.receipt->>'id')::uuid
  from public.portal_inventory_requests r cross join lateral jsonb_array_elements(r.command->'lines') line
  where r.command->>'type'='quickReceive' and r.receipt->>'entity'='purchase'
    and line->'expectedItemRevision'='0'::jsonb and jsonb_typeof(line->'item')='object'
  on conflict (project_id,item_id) do nothing;

set local role portal_foundation_executor;
create function portal_private.inventory_purpose_read(p_project uuid,p_actor uuid,p_include boolean)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  perform portal_private.inventory_lock(p_project,p_actor,false);
  if p_include is distinct from true then raise exception using errcode='22023',message='item purpose projection required'; end if;
  return jsonb_build_object(
    'purposeGroups',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id)
      from public.portal_inventory_purpose_groups where project_id=p_project),'[]'::jsonb),
    'itemPurposes',coalesce((select jsonb_agg(jsonb_build_object(
      'itemId',item_id,'purposeId',purpose_id,'quickPurchaseId',quick_purchase_id,'formalizedAt',formalized_at) order by item_id)
      from public.portal_inventory_item_purposes where project_id=p_project and (purpose_id is not null or quick_purchase_id is not null)),'[]'::jsonb));
end; $$;
create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_catalog boolean,
  p_include_closed_orders boolean,p_include_category_moves boolean,p_include_stock_expiries boolean,p_include_audit_methods boolean,
  p_include_actor_labels boolean,p_include_item_purposes boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_review_read(p_project_id,p_expected_actor_id,p_include_catalog,p_include_closed_orders,
    p_include_category_moves,p_include_stock_expiries,p_include_audit_methods,p_include_actor_labels)
    || portal_private.inventory_purpose_read(p_project_id,p_expected_actor_id,p_include_item_purposes);
$$;

create function portal_private.inventory_purpose_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  operation text := p_command->>'type';
  prior public.portal_inventory_requests;
  version bigint;
  doc uuid;
  purpose uuid;
  label text;
  selected uuid[];
  previous jsonb;
  result jsonb;
  entity_name text;
begin
  perform portal_private.inventory_lock(p_project,p_actor,true);
  if p_request is null or octet_length(p_command::text)>65536 or not coalesce(
    portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedInventoryRevision',0,9007199254740991),false) then
    raise exception using errcode='22023',message='invalid item purpose command';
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
  if version<>(p_command->>'expectedInventoryRevision')::bigint then
    raise exception using errcode='40001',message='inventory snapshot revision conflict';
  end if;
  doc := (p_command->>'id')::uuid;
  if operation='createPurposeGroup' then
    label := p_command->>'name';
    if not coalesce(portal_private.ops_keys(p_command,array['type','id','name','expectedInventoryRevision'])
      and portal_private.inventory_catalog_text(p_command->'name',80,true)
      and label=portal_private.inventory_catalog_trim(label) and label !~ U&'[[:cntrl:]\007F-\009F]'
      and replace(label,' ','')<>'기타(용도지정없음)',false) then
      raise exception using errcode='22023',message='invalid inventory purpose name';
    end if;
    insert into public.portal_inventory_purpose_groups(project_id,id,name) values(p_project,doc,label);
    entity_name := 'group';
  elsif operation='assignItemPurpose' then
    if not portal_private.ops_keys(p_command,array['type','id','purposeId','itemIds','expectedInventoryRevision'])
       or not coalesce(p_command->'purposeId'='null'::jsonb or portal_private.ops_uuid(p_command->'purposeId'),false)
       or jsonb_typeof(p_command->'itemIds') is distinct from 'array' then
      raise exception using errcode='22023',message='invalid inventory purpose assignment';
    end if;
    if jsonb_array_length(p_command->'itemIds') not between 1 and 500 or exists (
      select 1 from jsonb_array_elements(p_command->'itemIds') a where not coalesce(portal_private.ops_uuid(a),false)) then
      raise exception using errcode='22023',message='invalid inventory purpose selection';
    end if;
    select array_agg(distinct value::uuid) into selected from jsonb_array_elements_text(p_command->'itemIds');
    if cardinality(selected)<>jsonb_array_length(p_command->'itemIds') then
      raise exception using errcode='22023',message='duplicate inventory purpose selection';
    end if;
    purpose := (p_command->>'purposeId')::uuid;
    if (purpose is not null and not exists (select 1 from public.portal_inventory_purpose_groups where project_id=p_project and id=purpose))
       or cardinality(selected)<>(select count(*) from public.portal_operations_records
         where project_id=p_project and entity='item' and id=any(selected) and data->'active'='true'::jsonb) then
      raise exception using errcode='40001',message='inventory purpose selection changed';
    end if;
    select jsonb_agg(jsonb_build_object('itemId',i,'purposeId',p.purpose_id) order by i) into previous
      from unnest(selected) i left join public.portal_inventory_item_purposes p on p.project_id=p_project and p.item_id=i;
    if purpose is null then
      update public.portal_inventory_item_purposes set purpose_id=null where project_id=p_project and item_id=any(selected) and purpose_id is not null;
    else
      insert into public.portal_inventory_item_purposes(project_id,item_id,purpose_id)
        select p_project,i,purpose from unnest(selected) i on conflict(project_id,item_id) do update set purpose_id=excluded.purpose_id
        where portal_inventory_item_purposes.purpose_id is distinct from excluded.purpose_id;
    end if;
    entity_name := 'bulkMove';
  elsif operation='formalizeQuickItem' then
    if not portal_private.ops_keys(p_command,array['type','id','expectedInventoryRevision']) then
      raise exception using errcode='22023',message='invalid inventory formalization';
    end if;
    update public.portal_inventory_item_purposes p set formalized_at=statement_timestamp()
      where p.project_id=p_project and p.item_id=doc and p.quick_purchase_id is not null and p.formalized_at is null
        and exists(select 1 from public.portal_operations_records r where r.project_id=p_project and r.entity='item' and r.id=doc and r.data->'active'='true'::jsonb)
      returning jsonb_build_object('quickPurchaseId',p.quick_purchase_id) into previous;
    if not found then raise exception using errcode='40001',message='inventory quick item unavailable'; end if;
    entity_name := 'item';
  else
    raise exception using errcode='22023',message='unknown item purpose command';
  end if;
  perform portal_private.inventory_bump(p_project);
  result := jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,'requestId',p_request,
    'entity',entity_name,'id',doc,'revision',version+1,'qrToken',null);
  insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
  insert into public.portal_inventory_catalog_audit(project_id,request_id,id,action,before_data,after_data,actor_id)
    values(p_project,p_request,p_request,operation,previous,p_command,p_actor);
  return result;
exception when unique_violation then
  raise exception using errcode='40001',message='inventory purpose identity conflict';
end; $$;
create function public.portal_inventory_purpose_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_purpose_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
revoke all on function portal_private.inventory_quick_origin(),portal_private.inventory_purpose_read(uuid,uuid,boolean),
  portal_private.inventory_purpose_command(uuid,uuid,uuid,jsonb),public.portal_inventory_purpose_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_purpose_read(uuid,uuid,boolean),portal_private.inventory_purpose_command(uuid,uuid,uuid,jsonb),
  public.portal_inventory_purpose_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create table public.portal_inventory_item_supports (
  project_id uuid not null,
  item_id uuid not null,
  kind text not null,
  name text,
  item_entity text generated always as ('item'::text) stored,
  primary key (project_id,item_id),
  foreign key (project_id,item_entity,item_id)
    references public.portal_operations_records(project_id,entity,id),
  check (
    (kind='educationOffice' and name is null)
    or (kind='other' and name is not null and char_length(name) between 1 and 80)
  )
);
alter table public.portal_inventory_item_supports enable row level security;
revoke all on public.portal_inventory_item_supports from public,anon,authenticated,service_role;
grant select,insert,delete on public.portal_inventory_item_supports to portal_foundation_executor;
grant update(kind,name) on public.portal_inventory_item_supports to portal_foundation_executor;
create policy inventory_item_support_executor on public.portal_inventory_item_supports
  to portal_foundation_executor using(true) with check(true);

set local role portal_foundation_executor;

create function portal_private.inventory_item_support_read(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  perform portal_private.inventory_lock(p_project,p_actor,false);
  return jsonb_build_object(
    'projectId',p_project,
    'actorId',p_actor,
    'revision',coalesce((select revision from public.portal_inventory_revisions where project_id=p_project),0),
    'itemSupports',coalesce((
      select jsonb_agg(
        jsonb_build_object('itemId',item_id,'support',jsonb_strip_nulls(jsonb_build_object('kind',kind,'name',name)))
        order by item_id)
      from public.portal_inventory_item_supports where project_id=p_project
    ),'[]'::jsonb));
end; $$;

create function portal_private.inventory_item_support_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  proposed_support jsonb := p_command->'support';
  support_kind text := proposed_support->>'kind';
  support_name text := proposed_support->>'name';
  item uuid;
  inventory_revision bigint;
  prior public.portal_inventory_requests;
  previous_support jsonb;
  receipt jsonb;
begin
  perform portal_private.inventory_lock(p_project,p_actor,true);
  if p_request is null or octet_length(p_command::text)>8192 or not coalesce(
    portal_private.ops_keys(p_command,array['type','id','expectedInventoryRevision','support'])
    and p_command->>'type'='setItemSupport'
    and portal_private.ops_uuid(p_command->'id')
    and portal_private.ops_integer(p_command->'expectedInventoryRevision',0,9007199254740991)
    and (
      proposed_support='null'::jsonb
      or (support_kind='educationOffice' and portal_private.ops_keys(proposed_support,array['kind']))
      or (
        support_kind='other' and portal_private.ops_keys(proposed_support,array['kind','name'])
        and portal_private.inventory_catalog_text(proposed_support->'name',80,true)
        and support_name=portal_private.inventory_catalog_trim(support_name)
        and support_name !~ U&'[[:cntrl:]\007F-\009F]' and support_name<>'교육청'
      )
    ),false) then
    raise exception using errcode='22023',message='invalid inventory item support command';
  end if;

  select * into prior from public.portal_inventory_requests where id=p_request;
  if found then
    if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then
      raise exception using errcode='40001',message='inventory request identity reused';
    end if;
    return prior.receipt;
  end if;

  select coalesce((select revision from public.portal_inventory_revisions where project_id=p_project),0)
    into inventory_revision;
  if inventory_revision<>(p_command->>'expectedInventoryRevision')::bigint then
    raise exception using errcode='40001',message='inventory snapshot revision conflict';
  end if;
  item := (p_command->>'id')::uuid;
  if not exists (
    select 1 from public.portal_operations_records where project_id=p_project and entity='item' and id=item
  ) then
    raise exception using errcode='40001',message='inventory item unavailable';
  end if;

  select jsonb_strip_nulls(jsonb_build_object('kind',kind,'name',name)) into previous_support
    from public.portal_inventory_item_supports where project_id=p_project and item_id=item;
  if proposed_support='null'::jsonb then
    delete from public.portal_inventory_item_supports where project_id=p_project and item_id=item;
  else
    insert into public.portal_inventory_item_supports(project_id,item_id,kind,name)
      values(p_project,item,support_kind,support_name)
      on conflict(project_id,item_id) do update set kind=excluded.kind,name=excluded.name;
  end if;

  perform portal_private.inventory_bump(p_project);
  receipt := jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,
    'requestId',p_request,'entity','item','id',item,'revision',inventory_revision+1,'qrToken',null);
  insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt)
    values(p_request,p_project,p_actor,p_command,receipt);
  insert into public.portal_inventory_catalog_audit(project_id,request_id,id,action,before_data,after_data,actor_id)
    values(p_project,p_request,p_request,'setItemSupport',jsonb_build_object('itemId',item,'support',previous_support),p_command,p_actor);
  return receipt;
exception when unique_violation then
  raise exception using errcode='40001',message='inventory request identity conflict';
end; $$;

create function public.portal_inventory_item_support_read_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_item_support_read(p_project_id,p_expected_actor_id);
$$;

create function public.portal_inventory_item_support_command_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb
)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_item_support_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;

revoke execute on function
  portal_private.inventory_item_support_read(uuid,uuid),
  portal_private.inventory_item_support_command(uuid,uuid,uuid,jsonb),
  public.portal_inventory_item_support_read_v1(uuid,uuid),
  public.portal_inventory_item_support_command_v1(uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function
  portal_private.inventory_item_support_read(uuid,uuid),
  portal_private.inventory_item_support_command(uuid,uuid,uuid,jsonb),
  public.portal_inventory_item_support_read_v1(uuid,uuid),
  public.portal_inventory_item_support_command_v1(uuid,uuid,uuid,jsonb)
  to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

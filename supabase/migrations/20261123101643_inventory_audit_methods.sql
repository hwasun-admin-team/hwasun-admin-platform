begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

-- Previously recorded checks did not identify their method. Leave them as such.
alter table public.portal_inventory_quarterly_audits
  add column audit_scope text,
  add column method text,
  add column presence_only boolean,
  add constraint inventory_audit_method_valid check (
    (audit_scope is null and method is null and presence_only is null) or
    (audit_scope is not null and method is not null and presence_only is not null
     and audit_scope in ('annual','semester','quarter','spot') and method in ('manual','scan')
     and (not presence_only or (method='scan' and counted_quantity=book_quantity and book_quantity>0)))
  );
grant update(audit_scope,method,presence_only) on public.portal_inventory_quarterly_audits to portal_foundation_executor;
set local role portal_foundation_executor;

-- Preserve the stock reconciliation, adjustment audit, revision checks, and all
-- group commands in their original implementation. Only the checked wrapper
-- can invoke that implementation after this migration.
alter function portal_private.inventory_catalog_command(uuid,uuid,uuid,jsonb) rename to inventory_catalog_apply;
revoke all on function portal_private.inventory_catalog_apply(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function portal_private.inventory_catalog_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  target_item uuid; extended boolean; audit_kind text; check_method text; only_presence boolean;
  old_request public.portal_inventory_requests; base_request uuid; base_command jsonb; result jsonb; resolved jsonb;
begin
  if p_command->>'type' is distinct from 'quarterAudit' then
    return portal_private.inventory_catalog_apply(p_project,p_actor,p_request,p_command);
  end if;
  perform portal_private.inventory_lock(p_project,p_actor,true);
  if p_request is null or octet_length(p_command::text)>524288 then
    raise exception using errcode='22023',message='invalid physical inventory audit';
  end if;
  extended := p_command ?| array['auditScope','method','presenceOnly','code'];
  if extended then
    audit_kind:=p_command->>'auditScope'; check_method:=p_command->>'method';
    if audit_kind is null or audit_kind not in ('annual','semester','quarter','spot') or check_method is null or check_method not in ('manual','scan')
       or jsonb_typeof(p_command->'presenceOnly') is distinct from 'boolean'
       or (check_method='scan') is distinct from (p_command?'code') then
      raise exception using errcode='22023',message='invalid physical inventory audit method';
    end if;
    only_presence:=(p_command->>'presenceOnly')::boolean;
    if only_presence and (check_method<>'scan' or p_command->'bookQuantity' is distinct from p_command->'countedQuantity' or p_command->'bookQuantity'='0'::jsonb) then
      raise exception using errcode='22023',message='presence scan cannot reconcile a quantity';
    end if;
  else
    -- Older clients only supported typing a quarterly count.
    audit_kind:='quarter'; check_method:='manual'; only_presence:=false;
  end if;
  if check_method='manual' and not portal_private.access_admin(p_project) then
    raise exception using errcode='42501',message='inventory manager approval required';
  end if;
  select * into old_request from public.portal_inventory_requests where id=p_request;
  if found then
    if old_request.project_id<>p_project or old_request.actor_id<>p_actor or old_request.command<>p_command then
      raise exception using errcode='40001',message='inventory request identity reused';
    end if;
    return old_request.receipt;
  end if;

  if not coalesce(portal_private.ops_uuid(p_command->'itemId'),false) then
    raise exception using errcode='22023',message='invalid inventory audit item';
  end if;
  target_item:=(p_command->>'itemId')::uuid;
  if check_method='scan' then
    if jsonb_typeof(p_command->'code') is distinct from 'string' then
      raise exception using errcode='22023',message='inventory scan code required';
    end if;
    resolved:=portal_private.inventory_field_resolve(p_project,p_actor,p_command->>'code');
    if resolved->>'kind' is distinct from 'item' or (resolved#>>'{item,id}')::uuid is distinct from target_item then
      raise exception using errcode='22023',message='inventory scan does not match audit item';
    end if;
  end if;
  if not exists(select 1 from public.portal_operations_records r where r.project_id=p_project and r.entity='item'
                and r.id=target_item and r.data->'active'='true'::jsonb) then
    raise exception using errcode='23514',message='inventory audit item unavailable';
  end if;

  -- The server-owned Seoul date in inventory_catalog_apply supplies year and
  -- quarter. All annual entries share one project/year cycle; individual
  -- confirmations are append-only, including explicit rechecks.
  base_command:=p_command - array['auditScope','method','presenceOnly','code'];
  base_request:=case when extended then md5('inventory-audit-method:'||p_request::text)::uuid else p_request end;
  if extended and exists(select 1 from public.portal_inventory_requests where id=base_request) then
    raise exception using errcode='40001',message='inventory request identity reused';
  end if;
  result:=portal_private.inventory_catalog_apply(p_project,p_actor,base_request,base_command);
  update public.portal_inventory_quarterly_audits a set audit_scope=audit_kind,
    method=check_method,presence_only=only_presence
    where a.project_id=p_project and a.request_id=base_request and a.method is null;
  if not found then raise exception using errcode='40001',message='inventory audit receipt changed';end if;
  if extended then
    result:=jsonb_set(result,'{requestId}',to_jsonb(p_request));
    insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
  end if;
  return result;
end;$$;

-- An opt-in read keeps prior clients' strict JSON validators working.
create function portal_private.inventory_audit_read(p_project uuid,p_actor uuid,p_catalog boolean,p_closed_orders boolean,
  p_category_moves boolean,p_stock_expiries boolean,p_audit_methods boolean) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb; checks jsonb;
begin
  if p_audit_methods is distinct from true or p_catalog is distinct from true then
    raise exception using errcode='22023',message='explicit inventory audit projection required';
  end if;
  result:=public.portal_inventory_field_read_v1(p_project,p_actor,p_catalog,p_closed_orders,p_category_moves,p_stock_expiries);
  select coalesce(jsonb_agg(entry || case when a.method is null then '{}'::jsonb else
      jsonb_build_object('auditScope',a.audit_scope,'method',a.method,'presenceOnly',a.presence_only) end order by ordinal),'[]'::jsonb)
    into checks from jsonb_array_elements(result->'quarterlyAudits') with ordinality e(entry,ordinal)
    join public.portal_inventory_quarterly_audits a on a.project_id=p_project and a.id=(entry->>'id')::uuid;
  return result || jsonb_build_object('quarterlyAudits',checks,'auditPolicy',jsonb_build_object('manualApproval',
    (result#>>'{permissions,write}')::boolean and portal_private.access_admin(p_project)));
end; $$;
create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_catalog boolean,
  p_include_closed_orders boolean,p_include_category_moves boolean,p_include_stock_expiries boolean,p_include_audit_methods boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_audit_read(p_project_id,p_expected_actor_id,p_include_catalog,p_include_closed_orders,
    p_include_category_moves,p_include_stock_expiries,p_include_audit_methods);
$$;
revoke all on function portal_private.inventory_catalog_command(uuid,uuid,uuid,jsonb),
  portal_private.inventory_audit_read(uuid,uuid,boolean,boolean,boolean,boolean,boolean),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_catalog_command(uuid,uuid,uuid,jsonb),
  portal_private.inventory_audit_read(uuid,uuid,boolean,boolean,boolean,boolean,boolean),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

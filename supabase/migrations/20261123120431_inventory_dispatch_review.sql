begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- A recovery reference is only useful to the same signed-in dispatcher. Never
-- project the stored command, QR token or recipient when resolving the reference.
create function portal_private.inventory_dispatch_lookup(p_project uuid,p_actor uuid,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare movement uuid;
begin
  perform portal_private.inventory_lock(p_project,p_actor,false,true);
  if p_request is null then raise exception using errcode='22023',message='inventory request id required'; end if;
  select (r.receipt->>'id')::uuid into movement from public.portal_inventory_requests r
    where r.id=p_request and r.project_id=p_project and r.actor_id=p_actor
      and r.command->>'type'='dispatch' and r.receipt->>'entity'='movement';
  return jsonb_build_object('projectId',p_project,'actorId',p_actor,'requestId',p_request,'movementId',movement);
end;$$;
create function public.portal_inventory_dispatch_lookup_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_dispatch_lookup(p_project_id,p_expected_actor_id,p_request_id);
$$;

-- Derive actor IDs only from records the existing authorized projection already
-- returned. This endpoint cannot be used to look up an arbitrary account.
create function portal_private.inventory_review_read(p_project uuid,p_actor uuid,p_catalog boolean,p_closed_orders boolean,
  p_category_moves boolean,p_stock_expiries boolean,p_audit_methods boolean,p_actor_labels boolean)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb; labels jsonb;
begin
  if p_actor_labels is distinct from true then
    raise exception using errcode='22023',message='explicit inventory actor projection required';
  end if;
  result:=portal_private.inventory_audit_read(p_project,p_actor,p_catalog,p_closed_orders,p_category_moves,p_stock_expiries,p_audit_methods);
  with visible(actor_id) as (
    select (r->>'actorId')::uuid from jsonb_array_elements(result->'events') r
    union select (r->>'actorId')::uuid from jsonb_array_elements(result->'quarterlyAudits') r
    union select (r#>>'{record,updatedBy}')::uuid from jsonb_array_elements(result->'transactions') r
  ), display as (
    select v.actor_id,
      nullif(btrim(coalesce(a.name,o.name)),'') as account_name,
      case when f.can_approve then '운영 관리자' when f.user_id is not null then '운영 담당자'
           when a.kind='staff' then '직원' when a.kind='instructor' then '강사' end as account_role
    from visible v
      left join public.portal_access_accounts a on a.project_id=p_project and a.user_id=v.actor_id
      left join public.portal_operator_records o on o.project_id=p_project and o.user_id=v.actor_id
      left join public.portal_foundation_operators f on f.project_id=p_project and f.user_id=v.actor_id
    where v.actor_id is not null
  ), safe as (
    select actor_id,account_role,case when account_name !~ '[@[:cntrl:]]' and account_name !~ '^[+0-9 ()-]+$'
      and lower(account_name)<>actor_id::text then left(account_name,120) end as name from display
  )
  select coalesce(jsonb_agg(jsonb_build_object('actorId',actor_id,'name',name,'role',account_role) order by actor_id),'[]'::jsonb)
    into labels from safe where name is not null or account_role is not null;
  return result || jsonb_build_object('actorLabels',labels);
end;$$;

create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_catalog boolean,
  p_include_closed_orders boolean,p_include_category_moves boolean,p_include_stock_expiries boolean,p_include_audit_methods boolean,
  p_include_actor_labels boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_review_read(p_project_id,p_expected_actor_id,p_include_catalog,p_include_closed_orders,
    p_include_category_moves,p_include_stock_expiries,p_include_audit_methods,p_include_actor_labels);
$$;

revoke all on function portal_private.inventory_dispatch_lookup(uuid,uuid,uuid),public.portal_inventory_dispatch_lookup_v1(uuid,uuid,uuid),
  portal_private.inventory_review_read(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_dispatch_lookup(uuid,uuid,uuid),public.portal_inventory_dispatch_lookup_v1(uuid,uuid,uuid),
  portal_private.inventory_review_read(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

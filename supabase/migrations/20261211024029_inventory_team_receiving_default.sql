begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Old admin saves omitted a removed grant. Keep that decision in effect using
-- the immutable account snapshots. A JSON null records an explicit reset and
-- takes precedence over older audit entries; older clients see the original shape.
create function portal_private.inventory_receiving_override(a public.portal_access_accounts) returns boolean
language sql stable security invoker set search_path='' set row_security=on as $$
  select case when a.kind<>'staff' then null
    when (a.permissions->'inventory') ? 'receive' then (a.permissions#>>'{inventory,receive}')::boolean
    when exists(select 1 from public.portal_access_audit history
      left join public.portal_access_commands decision on decision.id=history.request_id and decision.project_id=a.project_id
      where history.project_id=a.project_id and history.entity='account' and history.id=a.user_id and history.revision<=a.revision
        and (history.revision<a.revision and history.data#>'{permissions,inventory,receive}'='true'::jsonb
          or decision.command->>'type'='saveAccount' and decision.command#>'{permissions,inventory,receive}'='false'::jsonb)) then false
    else null end;
$$;

create function portal_private.inventory_receiving_page_blocked(p_project uuid,p_user uuid) returns boolean
language sql volatile security invoker set search_path='' set row_security=on as $$
  select exists(select 1 from public.portal_role_page_settings s where s.project_id=p_project
    and 'operations-inventory'=any(portal_private.role_page_exception_choices_v4(
      s.blocked_pages,portal_private.role_page_role(p_project,p_user))));
$$;

create or replace function portal_private.inventory_receiving_granted(p_project uuid,p_user uuid) returns boolean
language sql stable security invoker set search_path='' set row_security=on as $$
  select exists(select 1 from public.portal_access_accounts a where a.project_id=p_project and a.user_id=p_user
    and a.kind='staff' and a.status='active' and portal_private.inventory_receiving_override(a) is distinct from false)
    and portal_private.inventory_receiving_eligible(p_project,p_user);
$$;

create or replace function portal_private.inventory_receiving_allowed(p_project uuid,p_user uuid) returns boolean
language sql volatile security invoker set search_path='' set row_security=on as $$
  select portal_private.inventory_receiving_granted(p_project,p_user)
    and not portal_private.inventory_receiving_page_blocked(p_project,p_user);
$$;

-- Keep unrelated inventory writes for existing staff who hold those rights.
-- Foundation operators have their existing administrator path.
create function portal_private.inventory_receiving_denied(p_project uuid,p_actor uuid) returns boolean
language sql volatile security invoker set search_path='' set row_security=on as $$
  select portal_private.inventory_receiving_institution(p_project) and not portal_private.access_operator(p_project) and exists(
    select 1 from public.portal_access_accounts a where a.project_id=p_project and a.user_id=p_actor
      and a.kind='staff' and a.status='active' and (portal_private.inventory_receiving_override(a) is false
        or portal_private.inventory_receiving_page_blocked(p_project,p_actor)));
$$;

create function portal_private.inventory_receiving_check_intake(p_project uuid,p_actor uuid,p_command jsonb) returns void
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
begin
  if (p_command->>'type' in ('receive','quickReceive')
      or p_command->>'type'='saveItem' and p_command->'expectedRevision'='0'::jsonb
      or p_command->>'type'='save' and p_command->>'entity' in ('item','purchase') and p_command->'expectedRevision'='0'::jsonb)
    and portal_private.inventory_receiving_denied(p_project,p_actor) then
    raise exception using errcode='42501',message='inventory receiving permission revoked';
  end if;
end;
$$;

create or replace function portal_private.inventory_receiving_account_guard() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if new.kind<>'staff' then
    new.permissions:=new.permissions#-'{inventory,receive}';
    return new;
  end if;
  if tg_op='UPDATE' then
    if new.status='revoked' and portal_private.inventory_receiving_institution(new.project_id) then
      new.permissions:=jsonb_set(new.permissions,'{inventory,receive}','false');
    elsif not ((new.permissions->'inventory') ? 'receive') and (old.permissions->'inventory') ? 'receive' then
      -- A cached editor can omit the field. Preserve prior denials and resets.
      -- Prior explicit grants used omission as the removal action.
      new.permissions:=jsonb_set(new.permissions,'{inventory,receive}',
        case when old.permissions#>'{inventory,receive}'='true'::jsonb then 'false'::jsonb
          else old.permissions#>'{inventory,receive}' end);
    end if;
    if new.permissions#>'{inventory,receive}' is not distinct from old.permissions#>'{inventory,receive}' then
      return new;
    end if;
  end if;
  if new.permissions#>'{inventory,receive}'='true'::jsonb and
    (new.status<>'active' or not portal_private.inventory_receiving_eligible(new.project_id,new.user_id,true)) then
    raise exception using errcode='42501',message='verified education or administration staff required for inventory receiving';
  end if;
  return new;
end;
$$;

create or replace function portal_private.inventory_receiving_signup_permissions(p_project uuid,p_preset text,p_user uuid default null) returns jsonb
language sql stable security invoker set search_path='' set row_security=on as $$
  select case when p_preset in ('education','admin') and portal_private.inventory_receiving_institution(p_project)
    then jsonb_set(portal_private.access_signup_permissions(p_preset),'{inventory}',jsonb_build_object('read',false,'write',false,'delete',false))
    else portal_private.access_signup_permissions(p_preset) end;
$$;

-- Keep old account/admin and inventory readers available for already open tabs.
create function portal_private.inventory_receiving_team_admin(p_project uuid,p_actor uuid,p_signups boolean,p_receiving boolean,
  p_receiving_defaults boolean) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb;
begin
  result:=portal_private.inventory_receiving_admin(p_project,p_actor,p_signups,p_receiving);
  if not coalesce(p_receiving and p_receiving_defaults,false) then return result; end if;
  return jsonb_set(result,'{accounts}',coalesce((select jsonb_agg(
    jsonb_set(account.value,'{permissions}',case when policy.override is null
        then (account.value->'permissions')#-'{inventory,receive}'
        else jsonb_set(account.value->'permissions','{inventory,receive}',to_jsonb(policy.override)) end)
      || jsonb_build_object('inventoryReceiveDefault',account.value->'inventoryReceiveEligible',
        'inventoryReceiveEffective',portal_private.inventory_receiving_allowed(p_project,a.user_id)) order by account.position)
    from jsonb_array_elements(result->'accounts') with ordinality account(value,position)
    join public.portal_access_accounts a on a.project_id=p_project and a.user_id=(account.value->>'userId')::uuid
    cross join lateral (select portal_private.inventory_receiving_override(a) as override) policy),'[]'));
end;
$$;

create function portal_private.inventory_receiving_team_read(p_project uuid,p_actor uuid,p_catalog boolean,p_closed_orders boolean,
  p_category_moves boolean,p_stock_expiries boolean,p_audit_methods boolean,p_actor_labels boolean,p_item_purposes boolean,
  p_receiving boolean,p_receiving_revocations boolean) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare snapshot jsonb;
begin
  snapshot:=portal_private.inventory_receiving_read(p_project,p_actor,p_catalog,p_closed_orders,p_category_moves,p_stock_expiries,
    p_audit_methods,p_actor_labels,p_item_purposes,p_receiving);
  if snapshot#>'{permissions,read}'='false'::jsonb then
    snapshot:=jsonb_set(snapshot,'{itemRegistrations}',coalesce((select jsonb_agg(
      jsonb_build_object('itemId',item.value->'id','registeredAt',null) order by item.value->>'id')
      from jsonb_array_elements(snapshot#>'{operations,items}') item(value)),'[]'));
  end if;
  if p_receiving and p_receiving_revocations and portal_private.inventory_receiving_denied(p_project,p_actor) then
    snapshot:=jsonb_set(snapshot,'{permissions,receive}','false');
  end if;
  return snapshot;
end;
$$;

create function public.portal_account_admin(p_project_id uuid,p_expected_actor_id uuid,p_include_signups boolean,
  p_include_receiving boolean,p_include_receiving_defaults boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_receiving_team_admin(p_project_id,p_expected_actor_id,p_include_signups,p_include_receiving,p_include_receiving_defaults);
$$;

-- The previous browser rejects nonempty registration rows for a receipt-only
-- view, yet requires one per item if catalog fields are present. Omit that
-- extension only on its older scoped projection so existing readers still work.
create or replace function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_catalog boolean,
  p_include_closed_orders boolean,p_include_category_moves boolean,p_include_stock_expiries boolean,p_include_audit_methods boolean,
  p_include_actor_labels boolean,p_include_item_purposes boolean,p_include_receiving boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select case when r.snapshot#>'{permissions,read}'='false'::jsonb
    then r.snapshot-array['groups','quarterlyAudits','itemRegistrations'] else r.snapshot end
  from (select portal_private.inventory_receiving_read(p_project_id,p_expected_actor_id,p_include_catalog,p_include_closed_orders,
    p_include_category_moves,p_include_stock_expiries,p_include_audit_methods,p_include_actor_labels,p_include_item_purposes,
    p_include_receiving) as snapshot) r;
$$;

create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_catalog boolean,
  p_include_closed_orders boolean,p_include_category_moves boolean,p_include_stock_expiries boolean,p_include_audit_methods boolean,
  p_include_actor_labels boolean,p_include_item_purposes boolean,p_include_receiving boolean,p_include_receiving_revocations boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_receiving_team_read(p_project_id,p_expected_actor_id,p_include_catalog,p_include_closed_orders,
    p_include_category_moves,p_include_stock_expiries,p_include_audit_methods,p_include_actor_labels,p_include_item_purposes,
    p_include_receiving,p_include_receiving_revocations);
$$;

-- The existing RPCs keep their actor checks, advisory locks and request audit.
-- Apply the new check before receipt replay, and audit the admin's original input.
do $migration$
declare change record; definition text;
begin
  for change in select * from (values
    ('portal_private.inventory_receiving_command_lock(uuid,uuid,jsonb)'::regprocedure,
      'perform portal_private.inventory_lock(p_project,p_actor,true);',
      $new$perform portal_private.inventory_lock(p_project,p_actor,true);
    perform portal_private.inventory_receiving_check_intake(p_project,p_actor,p_command);$new$),
    ('portal_private.inventory_field_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      'perform portal_private.inventory_lock(p_project,p_actor,true);',
      $new$perform portal_private.inventory_lock(p_project,p_actor,true);
 perform portal_private.inventory_receiving_check_intake(p_project,p_actor,p_command);$new$),
    ('portal_private.ops_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      'perform portal_private.inventory_actor_lock(p_project_id,true);',
      $new$perform portal_private.inventory_actor_lock(p_project_id,true);
 perform portal_private.inventory_receiving_check_intake(p_project_id,p_expected_actor_id,p_command);$new$),
    ('portal_private.inventory_receiving_admin(uuid,uuid,boolean,boolean)'::regprocedure,
      $old$when portal_private.inventory_receiving_granted(p_project,(a.value->>'userId')::uuid)$old$,
      $new$when portal_private.inventory_receiving_granted(p_project,(a.value->>'userId')::uuid)
        and exists(select 1 from public.portal_access_accounts stored where stored.project_id=p_project
          and stored.user_id=(a.value->>'userId')::uuid and stored.permissions#>'{inventory,receive}'='true'::jsonb)$new$),
    ('portal_private.access_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      $old$portal_private.ops_keys(p_command,array['type','userId','expectedRevision','name','kind','status','instructorId','permissions'])$old$,
      $new$portal_private.ops_keys(p_command-'inheritInventoryReceiving',array['type','userId','expectedRevision','name','kind','status','instructorId','permissions'])
     or (p_command?'inheritInventoryReceiving' and (p_command->'inheritInventoryReceiving' is distinct from 'true'::jsonb
       or p_command->>'kind' is distinct from 'staff' or ((p_command->'permissions')->'inventory')?'receive'))$new$),
    ('portal_private.access_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      $old$p_command->'permissions',1,actor) returning * into account;$old$,
      $new$case when p_command?'inheritInventoryReceiving' then jsonb_set(p_command->'permissions','{inventory,receive}','null')
      else p_command->'permissions' end,1,actor) returning * into account;$new$),
    ('portal_private.access_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      $old$permissions=p_command->'permissions',revision=revision+1$old$,
      $new$permissions=case when p_command?'inheritInventoryReceiving' then jsonb_set(p_command->'permissions','{inventory,receive}','null')
      else p_command->'permissions' end,revision=revision+1$new$)
  ) as edits(target,anchor,replacement) loop
    definition:=pg_get_functiondef(change.target);
    if cardinality(string_to_array(definition,change.anchor))<>2 then
      raise exception 'receiving team default requires one matching boundary on %',change.target;
    end if;
    execute replace(definition,change.anchor,change.replacement);
  end loop;
end;
$migration$;

revoke all on function portal_private.inventory_receiving_override(public.portal_access_accounts),
  portal_private.inventory_receiving_page_blocked(uuid,uuid),portal_private.inventory_receiving_denied(uuid,uuid),
  portal_private.inventory_receiving_check_intake(uuid,uuid,jsonb),portal_private.inventory_receiving_team_admin(uuid,uuid,boolean,boolean,boolean),
  portal_private.inventory_receiving_team_read(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean),
  public.portal_account_admin(uuid,uuid,boolean,boolean,boolean),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_receiving_team_admin(uuid,uuid,boolean,boolean,boolean),
  portal_private.inventory_receiving_team_read(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean),
  public.portal_account_admin(uuid,uuid,boolean,boolean,boolean),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

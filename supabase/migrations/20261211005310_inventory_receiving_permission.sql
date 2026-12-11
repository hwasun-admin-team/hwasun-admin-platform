begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public,portal_private to portal_foundation_executor;

-- Use the existing HR account link without projecting HR records to staff.
create policy staff_directory_receiving_self on public.portal_staff_directory_records
  for select to portal_foundation_executor using (
    account_user_id=(select portal_private.foundation_actor()) or portal_private.access_admin(project_id));

set local role portal_foundation_executor;

create function portal_private.inventory_receiving_institution(p_project uuid) returns boolean
language sql stable security invoker set search_path='' set row_security=on as $$
  select exists(select 1 from public.portal_access_institutions where project_id=p_project and enabled and code='hwasun');
$$;

create function portal_private.inventory_receiving_eligible(p_project uuid,p_user uuid,p_pending_approval boolean default false) returns boolean
language sql stable security invoker set search_path='' set row_security=on as $$
  select portal_private.inventory_receiving_institution(p_project) and portal_private.access_verified(p_user)
    and not exists(select 1 from public.portal_access_link_requests where project_id=p_project and user_id=p_user
      and signup_kind<>'staff' and status='approved')
    and coalesce((select archived_at is null and data->>'status'='active' and btrim(data->>'department') in ('교육팀','행정팀')
      from public.portal_staff_directory_records where project_id=p_project and account_user_id=p_user),
      exists(select 1 from public.portal_access_link_requests q join public.portal_access_audit a
        on (a.project_id,a.id,a.entity)=(q.project_id,q.id,'signupApproval')
        where q.project_id=p_project and q.user_id=p_user and q.signup_kind='staff'
        and (q.status='approved' and a.revision=q.revision or p_pending_approval and q.status='pending' and a.revision=q.revision+1)
        and a.data->>'preset' in ('education','admin')));
$$;

create function portal_private.inventory_receiving_granted(p_project uuid,p_user uuid) returns boolean
language sql stable security invoker set search_path='' set row_security=on as $$
  select exists(select 1 from public.portal_access_accounts a where a.project_id=p_project and a.user_id=p_user
    and a.kind='staff' and a.status='active' and a.permissions#>'{inventory,receive}'='true'::jsonb)
    and portal_private.inventory_receiving_eligible(p_project,p_user);
$$;

create function portal_private.inventory_receiving_allowed(p_project uuid,p_user uuid) returns boolean
language sql volatile security invoker set search_path='' set row_security=on as $$
  select portal_private.inventory_receiving_granted(p_project,p_user) and not exists (
    select 1 from public.portal_role_page_settings s where s.project_id=p_project
    and 'operations-inventory'=any(portal_private.role_page_exception_choices_v4(
      s.blocked_pages,portal_private.role_page_role(p_project,p_user))));
$$;

create function portal_private.inventory_receiving_account_guard() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if new.status<>'active' or new.permissions#>'{inventory,receive}'='false'::jsonb then
    new.permissions:=new.permissions#-'{inventory,receive}';
  elsif new.permissions#>'{inventory,receive}'='true'::jsonb and
    (new.kind<>'staff' or not portal_private.inventory_receiving_eligible(new.project_id,new.user_id,true)) then
    raise exception using errcode='42501',message='verified education or administration staff required for inventory receiving';
  end if;
  return new;
end;
$$;

create function portal_private.inventory_receiving_signup_permissions(p_project uuid,p_preset text,p_user uuid default null) returns jsonb
language sql stable security invoker set search_path='' set row_security=on as $$
  select case when p_preset in ('education','admin') and portal_private.inventory_receiving_institution(p_project)
    then jsonb_set(portal_private.access_signup_permissions(p_preset),'{inventory}',jsonb_build_object('read',false,'write',false,'delete',false)
      || case when p_user is null or portal_private.inventory_receiving_eligible(p_project,p_user,true)
        then '{"receive":true}'::jsonb else '{}'::jsonb end)
    else portal_private.access_signup_permissions(p_preset) end;
$$;

-- The same project lock protects the scoped command, authorization changes,
-- stock invariants and replay. General writes still go through their old checks.
create function portal_private.inventory_receiving_command_lock(p_project uuid,p_actor uuid,p_command jsonb) returns void
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
begin
  if portal_private.access_can(p_project,'inventory','write') then
    perform portal_private.inventory_lock(p_project,p_actor,true);
    return;
  end if;
  if p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode='42501',message='inventory authentication changed';
  end if;
  perform portal_private.access_lock(p_project,true);
  if not portal_private.inventory_receiving_allowed(p_project,p_actor) or not coalesce(
    p_command->>'type'='receive' or p_command->>'type'='saveItem' and p_command->'expectedRevision'='0'::jsonb,false) then
    raise exception using errcode='42501',message='inventory receiving permission required';
  end if;
  if p_command->>'type'='receive' and (
    coalesce(p_command->>'notes','') ~ '^HEDU-PO[/!]1 ' or p_command->'evidenceId'<>'null'::jsonb) then
    raise exception using errcode='42501',message='linked inventory receipt requires general inventory permission';
  end if;
end;
$$;

create function portal_private.inventory_receiving_save(p_project uuid,p_actor uuid,p_request uuid,p_step text,p_entity text,
  p_id uuid,p_expected integer,p_data jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
begin
  if portal_private.access_can(p_project,'inventory','write') then
    return portal_private.inventory_save(p_project,p_actor,p_request,p_step,p_entity,p_id,p_expected,p_data);
  end if;
  -- Restricted intake inserts only new items and new purchases using the same
  -- ledger validator, invariants and audit as the general inventory writer.
  if p_expected is distinct from 0 or p_entity not in ('item','purchase') or
     not portal_private.inventory_receiving_allowed(p_project,p_actor) then
    raise exception using errcode='42501',message='inventory receiving cannot edit existing ledger records';
  end if;
  return portal_private.ops_apply(p_project,p_actor,md5('smart-inventory-1:'||p_request::text||':'||p_step)::uuid,
    jsonb_build_object('type','save','entity',p_entity,'id',p_id,'expectedRevision',0,'data',p_data));
end;
$$;

create function portal_private.inventory_receiving_read(p_project uuid,p_actor uuid,p_catalog boolean,p_closed_orders boolean,
  p_category_moves boolean,p_stock_expiries boolean,p_audit_methods boolean,p_actor_labels boolean,p_item_purposes boolean,
  p_receiving boolean) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  snapshot jsonb;
  items jsonb;
  metadata jsonb;
  groups jsonb;
begin
  if p_receiving is distinct from true or portal_private.inventory_can_read(p_project) then
    snapshot:=public.portal_inventory_field_read_v1(p_project,p_actor,p_catalog,p_closed_orders,p_category_moves,p_stock_expiries,
      p_audit_methods,p_actor_labels,p_item_purposes);
    if p_receiving and portal_private.inventory_receiving_allowed(p_project,p_actor) then
      snapshot:=jsonb_set(snapshot,'{permissions,receive}','true');
    end if;
    return snapshot;
  end if;
  if p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode='42501',message='inventory authentication changed';
  end if;
  perform portal_private.access_lock(p_project,false);
  if not portal_private.inventory_receiving_allowed(p_project,p_actor) then
    raise exception using errcode='42501',message='inventory receiving permission required';
  end if;
  select coalesce(jsonb_agg(jsonb_set(portal_private.ops_record(r),'{data,notes}','""') order by id),'[]'),
         coalesce(jsonb_agg(jsonb_build_object('itemId',id,'category',inventory_category) order by id),'[]')
    into items,metadata from public.portal_operations_records r
    where project_id=p_project and entity='item' and data->'active'='true'::jsonb;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'value',value,'revision',revision) order by kind,value,id),'[]')
    into groups from public.portal_inventory_groups where project_id=p_project;
  return jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,
    'revision',coalesce((select revision from public.portal_inventory_revisions where project_id=p_project),0),
    'permissions',jsonb_build_object('read',false,'write',false,'recipients',false,'receive',true),
    'operations',jsonb_build_object('contractVersion','operations-ledger-1','projectId',p_project,'role','operator',
      'items',items,'programs','[]'::jsonb,'learners','[]'::jsonb,'enrollments','[]'::jsonb,'purchases','[]'::jsonb,'movements','[]'::jsonb),
    'itemMetadata',metadata,'groups',groups,'stockExpiries','[]'::jsonb,'quarterlyAudits','[]'::jsonb,'itemRegistrations','[]'::jsonb,
    'labels','[]'::jsonb,'inspections','[]'::jsonb,'recipients','[]'::jsonb,'transactions','[]'::jsonb,'events','[]'::jsonb);
end;
$$;

create function portal_private.inventory_receiving_entry(p_actor uuid,p_signups boolean,p_receiving boolean) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb;
begin
  result:=public.portal_account_entry(p_actor,p_signups);
  if p_receiving is distinct from true then return result; end if;
  return jsonb_set(result,'{projects}',coalesce((select jsonb_agg(case
    when portal_private.inventory_receiving_allowed((p.value->>'id')::uuid,p_actor)
      then jsonb_set(p.value,'{permissions,inventory,receive}','true') else p.value end order by p.position)
    from jsonb_array_elements(result->'projects') with ordinality p(value,position)),'[]'));
end;
$$;

create function portal_private.inventory_receiving_admin(p_project uuid,p_actor uuid,p_signups boolean,p_receiving boolean) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb;
begin
  result:=public.portal_account_admin(p_project,p_actor,p_signups);
  if p_receiving is distinct from true then return result; end if;
  return jsonb_build_object('inventoryReceiveDefaults',portal_private.inventory_receiving_institution(p_project)) ||
    jsonb_set(result,'{accounts}',coalesce((select jsonb_agg((case
      when portal_private.inventory_receiving_granted(p_project,(a.value->>'userId')::uuid)
        then jsonb_set(a.value,'{permissions,inventory,receive}','true') else a.value end)
      || jsonb_build_object('inventoryReceiveEligible',a.value->>'kind'='staff' and a.value->>'status'='active'
        and portal_private.inventory_receiving_eligible(p_project,(a.value->>'userId')::uuid)) order by a.position)
      from jsonb_array_elements(result->'accounts') with ordinality a(value,position)),'[]'));
end;
$$;

create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_catalog boolean,
  p_include_closed_orders boolean,p_include_category_moves boolean,p_include_stock_expiries boolean,p_include_audit_methods boolean,
  p_include_actor_labels boolean,p_include_item_purposes boolean,p_include_receiving boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_receiving_read(p_project_id,p_expected_actor_id,p_include_catalog,p_include_closed_orders,
    p_include_category_moves,p_include_stock_expiries,p_include_audit_methods,p_include_actor_labels,p_include_item_purposes,p_include_receiving);
$$;

create function public.portal_account_entry(p_expected_actor_id uuid,p_include_signups boolean,p_include_receiving boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_receiving_entry(p_expected_actor_id,p_include_signups,p_include_receiving);
$$;

create function public.portal_account_admin(p_project_id uuid,p_expected_actor_id uuid,p_include_signups boolean,p_include_receiving boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.inventory_receiving_admin(p_project_id,p_expected_actor_id,p_include_signups,p_include_receiving);
$$;

-- Keep the installed commands, validators, policies and versioned readers.
-- Each edit requires a single matching source boundary before replacing it.
do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('portal_private.access_permissions(text,jsonb)'::regprocedure,
      'declare c text;a text;v jsonb;begin',
      $new$declare c text;a text;v jsonb;begin
 if (p->'inventory') ? 'receive' then
  if p_kind is distinct from 'staff' or jsonb_typeof(p#>'{inventory,receive}') is distinct from 'boolean' then return false;end if;
  p:=p#-'{inventory,receive}';
 end if;$new$),
    ('portal_private.access_entry(uuid)'::regprocedure,'a.permissions,''accountRevision''','(a.permissions#-''{inventory,receive}''),''accountRevision'''),
    ('portal_private.access_account_json(public.portal_access_accounts)'::regprocedure,'''permissions'',p.permissions','''permissions'',p.permissions#-''{inventory,receive}'''),
    ('portal_private.role_page_role(uuid,uuid)'::regprocedure,'if account.permissions=portal_private.access_signup_permissions(''education'')',
      'if (account.permissions#-''{inventory,receive}'')=portal_private.access_signup_permissions(''education'')'),
    ('portal_private.role_page_role(uuid,uuid)'::regprocedure,'if account.permissions=portal_private.access_signup_permissions(''admin'')',
      'if (account.permissions#-''{inventory,receive}'') in (portal_private.access_signup_permissions(''admin''),portal_private.inventory_receiving_signup_permissions(p_project,''admin'')#-''{inventory,receive}'')'),
    ('portal_private.role_page_read_v5(uuid,uuid,integer)'::regprocedure,$old$  if p_version=5 then snap:=snap||jsonb_build_object('contractVersion','role-page-5','blockedPages',blocked); end if;$old$,
      $new$  if p_version=5 then
    snap:=snap||jsonb_build_object('contractVersion','role-page-5','blockedPages',blocked);
    if not ('operations-inventory'=any(blocked)) and not (snap->'allowedPages' ? 'operations-inventory')
      and portal_private.inventory_receiving_granted(p_project,p_actor) then
      snap:=jsonb_set(snap,'{allowedPages}',(snap->'allowedPages')||jsonb_build_array('operations-inventory'));
    end if;
  end if;$new$),
    ('portal_private.access_signup_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      $old$    child:=portal_private.access_command(project,actor,child_request,jsonb_build_object('type','saveAccount','userId',q.user_id,'expectedRevision',0,'name',q.name,'kind','staff','status','active','instructorId',null,'permissions',portal_private.access_signup_permissions(preset)));$old$,
      $new$    if q.signup_kind='staff' then
     -- The private approval audit is visible to the save guard in this transaction.
     -- A failed save rolls back the audit and the rest of the signup approval.
     insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id)
      values(project,'signupApproval',q.id,q.revision+1,jsonb_build_object('signupKind','staff','preset',preset,'accountKind','staff','applicantId',q.user_id),actor,p_request_id);
    end if;
    child:=portal_private.access_command(project,actor,child_request,jsonb_build_object('type','saveAccount','userId',q.user_id,'expectedRevision',0,'name',q.name,'kind','staff','status','active','instructorId',null,'permissions',portal_private.inventory_receiving_signup_permissions(project,preset,q.user_id)));$new$),
    ('portal_private.access_signup_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      $old$   insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(project,'signupApproval',q.id,q.revision,jsonb_build_object('signupKind',q.signup_kind,'preset',preset,'accountKind',case when q.signup_kind='instructor' then 'instructor' else 'staff' end,'applicantId',q.user_id),actor,p_request_id);$old$,
      $new$   if q.signup_kind<>'staff' then
    insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values(project,'signupApproval',q.id,q.revision,jsonb_build_object('signupKind',q.signup_kind,'preset',preset,'accountKind',case when q.signup_kind='instructor' then 'instructor' else 'staff' end,'applicantId',q.user_id),actor,p_request_id);
   end if;$new$),
    ('portal_private.inventory_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      ' perform portal_private.inventory_lock(p_project,p_actor,true);',' perform portal_private.inventory_receiving_command_lock(p_project,p_actor,p_command);'),
    ('portal_private.inventory_expiry_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      '  perform portal_private.inventory_lock(p_project,p_actor,true);','  perform portal_private.inventory_receiving_command_lock(p_project,p_actor,p_command);'),
    ('portal_private.inventory_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      '    result:=portal_private.inventory_save(p_project,p_actor,p_request,''item:''',
      '    result:=portal_private.inventory_receiving_save(p_project,p_actor,p_request,''item:'''),
    ('portal_private.inventory_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      '  result:=portal_private.inventory_save(p_project,p_actor,p_request,''purchase''',
      '  result:=portal_private.inventory_receiving_save(p_project,p_actor,p_request,''purchase'''),
    ('portal_private.inventory_command(uuid,uuid,uuid,jsonb)'::regprocedure,
      '  result:=portal_private.inventory_save(p_project,p_actor,p_request,''item''',
      '  result:=portal_private.inventory_receiving_save(p_project,p_actor,p_request,''item''')
  ) as changes(target,anchor,replacement) loop
    definition:=pg_get_functiondef(change.target);
    if cardinality(string_to_array(definition,change.anchor))<>2 then
      raise exception 'receiving migration requires one matching boundary on %',change.target;
    end if;
    execute replace(definition,change.anchor,change.replacement);
  end loop;
end;
$migration$;

reset role;
create trigger inventory_receiving_account_guard before insert or update of permissions,status,kind on public.portal_access_accounts
  for each row execute function portal_private.inventory_receiving_account_guard();

set local role portal_foundation_executor;
revoke all on function portal_private.inventory_receiving_institution(uuid),portal_private.inventory_receiving_eligible(uuid,uuid,boolean),
  portal_private.inventory_receiving_granted(uuid,uuid),portal_private.inventory_receiving_allowed(uuid,uuid),
  portal_private.inventory_receiving_account_guard(),portal_private.inventory_receiving_signup_permissions(uuid,text,uuid),
  portal_private.inventory_receiving_command_lock(uuid,uuid,jsonb),portal_private.inventory_receiving_save(uuid,uuid,uuid,text,text,uuid,integer,jsonb),
  portal_private.inventory_receiving_read(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean),
  portal_private.inventory_receiving_entry(uuid,boolean,boolean),portal_private.inventory_receiving_admin(uuid,uuid,boolean,boolean),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean),
  public.portal_account_entry(uuid,boolean,boolean),public.portal_account_admin(uuid,uuid,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.inventory_receiving_read(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean),
  portal_private.inventory_receiving_entry(uuid,boolean,boolean),portal_private.inventory_receiving_admin(uuid,uuid,boolean,boolean),
  public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean),
  public.portal_account_entry(uuid,boolean,boolean),public.portal_account_admin(uuid,uuid,boolean,boolean) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

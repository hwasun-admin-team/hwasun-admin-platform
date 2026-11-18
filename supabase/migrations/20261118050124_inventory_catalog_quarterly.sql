-- Persistent empty inventory groups and current-quarter physical stock checks.
-- No business rows are seeded. Existing two-argument field readers stay exact.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create table public.portal_inventory_groups (
 project_id uuid not null references public.portal_projects(id), id uuid not null,
 kind text not null check(kind in ('category','location')), value text collate "C" not null,
 revision integer not null check(revision between 1 and 1000000),
 created_by uuid not null references auth.users(id), updated_by uuid not null references auth.users(id),
 updated_at timestamptz not null default statement_timestamp(),
 primary key(project_id,id), unique(project_id,kind,value),
 check(length(btrim(value))>0 and length(value)<=case kind when 'category' then 80 else 120 end)
);
create index inventory_groups_created_actor on public.portal_inventory_groups(created_by);
create index inventory_groups_updated_actor on public.portal_inventory_groups(updated_by);
create table public.portal_inventory_quarterly_audits (
 project_id uuid not null references public.portal_projects(id), id uuid not null, item_id uuid not null,
 entity text not null default 'item' check(entity='item'),
 year integer not null check(year between 2000 and 9999), quarter integer not null check(quarter between 1 and 4),
 book_quantity bigint not null check(book_quantity between 0 and 9007199254740991),
 counted_quantity bigint not null check(counted_quantity between 0 and 9007199254740991),
 previous_location text not null check(length(previous_location)<=120), location text not null check(length(location)<=120),
 reason text not null check(length(reason)<=1000),
 actor_id uuid not null references auth.users(id),
 request_id uuid not null unique references public.portal_inventory_requests(id) deferrable initially deferred,
 checked_at timestamptz not null default statement_timestamp(),
 primary key(project_id,id),
 foreign key(project_id,entity,item_id) references public.portal_operations_records(project_id,entity,id)
);
create index inventory_quarterly_item on public.portal_inventory_quarterly_audits(project_id,entity,item_id,checked_at desc);
create index inventory_quarterly_actor on public.portal_inventory_quarterly_audits(actor_id);
create table public.portal_inventory_catalog_audit (
 project_id uuid not null references public.portal_projects(id),
 request_id uuid not null references public.portal_inventory_requests(id) deferrable initially deferred,
 id uuid not null, action text not null, before_data jsonb, after_data jsonb not null,
 actor_id uuid not null references auth.users(id), created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,request_id), unique(project_id,id)
);
create index inventory_catalog_audit_request on public.portal_inventory_catalog_audit(request_id);
create index inventory_catalog_audit_actor on public.portal_inventory_catalog_audit(actor_id);
do $$declare t text;begin foreach t in array array['groups','quarterly_audits','catalog_audit'] loop
 execute format('alter table public.portal_inventory_%I enable row level security',t);
 execute format('revoke all on public.portal_inventory_%I from public,anon,authenticated,service_role',t);
 execute format('grant select,insert on public.portal_inventory_%I to portal_foundation_executor',t);
 execute format('create policy inventory_catalog_executor on public.portal_inventory_%I to portal_foundation_executor using(true) with check(true)',t);
end loop;end $$;
grant update(value,revision,updated_by,updated_at) on public.portal_inventory_groups to portal_foundation_executor;

-- Match the existing browser's parseInventoryCategory/categoryForSave exactly:
-- a single legacy name is a leaf, while a two-part path has an empty leaf.
create function portal_private.inventory_catalog_trim(p_value text) returns text
language sql immutable security invoker set search_path='' as $$
 select btrim(p_value,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
$$;
create function portal_private.inventory_catalog_text(p_value jsonb,p_maximum integer,p_required boolean default false) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare units integer;begin
 if not coalesce(portal_private.ops_text(p_value,p_maximum,p_required),false) then return false;end if;
 select coalesce(sum(case when ascii(c)>65535 then 2 else 1 end),0) into units from regexp_split_to_table(p_value#>>'{}','') c;
 return units<=p_maximum and (not p_required or portal_private.inventory_catalog_trim(p_value#>>'{}')<>'');
end;$$;
create function portal_private.inventory_catalog_parts(p_value text) returns text[]
language plpgsql immutable security invoker set search_path='' as $$
declare parts text[];begin
 parts:=regexp_split_to_array(p_value,'[>›]');
 if cardinality(parts) in (2,3) then return array[portal_private.inventory_catalog_trim(parts[1]),portal_private.inventory_catalog_trim(parts[2]),coalesce(portal_private.inventory_catalog_trim(parts[3]),'')];end if;
 return array['','',portal_private.inventory_catalog_trim(p_value)];
end;$$;
create function portal_private.inventory_catalog_path(p_parts text[]) returns text
language sql immutable security invoker set search_path='' as $$
 select case when p_parts[1]='' and p_parts[2]='' then p_parts[3]
 else btrim(array_to_string(case when p_parts[3]<>'' then p_parts else p_parts[1:2] end,' > ')) end;
$$;
create function portal_private.inventory_catalog_matches(p_value text,p_source text,p_depth integer) returns boolean
language sql immutable security invoker set search_path='' as $$
 select (portal_private.inventory_catalog_parts(p_value))[1:p_depth]=(portal_private.inventory_catalog_parts(p_source))[1:p_depth];
$$;
create function portal_private.inventory_catalog_renamed(p_value text,p_target text,p_depth integer) returns text
language plpgsql immutable security invoker set search_path='' as $$
declare parts text[]:=portal_private.inventory_catalog_parts(p_value);target text[]:=portal_private.inventory_catalog_parts(p_target);begin
 parts[p_depth]:=target[p_depth];return portal_private.inventory_catalog_path(parts);
end;$$;
create function portal_private.inventory_catalog_ensure_group(p_project uuid,p_actor uuid,p_kind text,p_value text) returns void
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare group_value text:=case when p_kind='category' then portal_private.inventory_catalog_path(portal_private.inventory_catalog_parts(p_value)) else p_value end;begin
 if portal_private.inventory_catalog_trim(group_value)='' then return;end if;
 if not portal_private.inventory_catalog_text(to_jsonb(group_value),case p_kind when 'category' then 80 else 120 end,true) then raise exception using errcode='22023',message='inventory retained group path too long';end if;
 insert into public.portal_inventory_groups(project_id,id,kind,value,revision,created_by,updated_by) values(p_project,gen_random_uuid(),p_kind,group_value,1,p_actor,p_actor)
 on conflict(project_id,kind,value) do nothing;
end;$$;
create function portal_private.inventory_catalog_stock(p_project uuid,p_item uuid) returns numeric
language sql stable security invoker set search_path='' set row_security=on as $$
 select coalesce(sum(q),0) from (
  select (l->>'quantity')::numeric q from public.portal_operations_records r cross join lateral jsonb_array_elements(r.data->'lines') l
   where r.project_id=p_project and r.entity='purchase' and not r.inventory_voided and l->>'itemId'=p_item::text
  union all select case data->>'kind' when 'issue' then -(data->>'quantity')::numeric else (data->>'quantity')::numeric end
   from public.portal_operations_records where project_id=p_project and entity='movement' and not inventory_voided and data->>'itemId'=p_item::text
 ) d;
$$;
create function portal_private.inventory_catalog_read(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb;begin
 -- This delegates authentication, project/category permissions and shared lock.
 result:=portal_private.inventory_field_read(p_project,p_actor);
 return result||jsonb_build_object(
  'groups',coalesce((select jsonb_agg(jsonb_build_object('id',id,'kind',kind,'value',value,'revision',revision) order by kind,value,id) from public.portal_inventory_groups where project_id=p_project),'[]'::jsonb),
  'quarterlyAudits',coalesce((select jsonb_agg(jsonb_build_object('id',id,'itemId',item_id,'year',year,'quarter',quarter,'bookQuantity',book_quantity,'countedQuantity',counted_quantity,'previousLocation',previous_location,'location',location,'reason',reason,'actorId',actor_id,'at',checked_at) order by checked_at desc,id) from public.portal_inventory_quarterly_audits where project_id=p_project),'[]'::jsonb),
  -- Records have no created_at. Only a real revision-one creation audit is an
  -- available registration date; never infer it from last edit or purchase.
  'itemRegistrations',coalesce((select jsonb_agg(jsonb_build_object('itemId',r.id,'registeredAt',a.created_at) order by r.id) from public.portal_operations_records r left join public.portal_operations_audit a on a.project_id=r.project_id and a.entity=r.entity and a.id=r.id and a.revision=1 where r.project_id=p_project and r.entity='item'),'[]'::jsonb));
end;$$;
create function portal_private.inventory_catalog_item_save(p_project uuid,p_actor uuid,p_request uuid,p_old public.portal_operations_records,p_category text,p_location text,p_action text,p_reason text) returns void
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare current_row public.portal_operations_records;begin
 if p_old.inventory_category=p_category and p_old.data->>'location'=p_location then return;end if;
 if not coalesce(portal_private.inventory_catalog_text(to_jsonb(p_category),80) and portal_private.inventory_catalog_text(to_jsonb(p_location),120),false) then raise exception using errcode='22023',message='inventory group path too long';end if;
 perform portal_private.inventory_save(p_project,p_actor,p_request,'catalog-item:'||p_old.id::text,'item',p_old.id,p_old.revision,jsonb_set(p_old.data,'{location}',to_jsonb(p_location)));
 update public.portal_operations_records set inventory_category=p_category where project_id=p_project and entity='item' and id=p_old.id returning * into current_row;
 perform portal_private.inventory_audit_record(p_project,p_actor,p_request,'item',p_old.id,current_row.revision,p_action,p_reason,to_jsonb(p_old),to_jsonb(current_row));
end;$$;
create function portal_private.inventory_catalog_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
 prior public.portal_inventory_requests;item public.portal_operations_records;group_row public.portal_inventory_groups;
 operation text;group_kind text;source text;target text;depth integer;old_parts text[];new_parts text[];idx integer;
 doc uuid;current_revision bigint;line jsonb;result jsonb;before_value jsonb;after_value jsonb;
 actual numeric;book numeric;counted numeric;delta numeric;location text;reason text;seoul_date date;
 entity_name text;affected integer:=0;
begin
 perform portal_private.inventory_lock(p_project,p_actor,true);
 if p_request is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>524288
  or not coalesce(portal_private.ops_text(p_command->'type',40,true),false) then raise exception using errcode='22023',message='invalid inventory catalog command';end if;
 -- An exact request replay is valid even after revision or quarter changed,
 -- but only after rechecking the current actor and inventory write authority.
 select * into prior from public.portal_inventory_requests where id=p_request;
 if found then
  if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then raise exception using errcode='40001',message='inventory request identity reused';end if;
  return prior.receipt;
 end if;
 operation:=p_command->>'type';
 if not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedInventoryRevision',0,9007199254740991),false) then raise exception using errcode='22023',message='invalid inventory catalog version';end if;
 doc:=(p_command->>'id')::uuid;
 select revision into current_revision from public.portal_inventory_revisions where project_id=p_project;
 if coalesce(current_revision,0)<>(p_command->>'expectedInventoryRevision')::bigint then raise exception using errcode='40001',message='inventory snapshot revision conflict';end if;
 if operation in ('createGroup','renameGroup','moveItems') then
  group_kind:=p_command->>'kind';
  if coalesce(group_kind not in ('category','location'),true) or not coalesce(portal_private.inventory_catalog_text(p_command->'value',case group_kind when 'category' then 80 else 120 end),false) then raise exception using errcode='22023',message='invalid inventory group';end if;
  source:=p_command->>'value';
  if group_kind='category' and portal_private.inventory_catalog_path(portal_private.inventory_catalog_parts(source))<>source then raise exception using errcode='22023',message='noncanonical inventory category';end if;
 end if;
 if operation='createGroup' then
  if not portal_private.ops_keys(p_command,array['type','id','kind','value','expectedInventoryRevision']) or btrim(source)='' then raise exception using errcode='22023',message='inventory group name required';end if;
  old_parts:=portal_private.inventory_catalog_parts(source);
  depth:=case when old_parts[3]<>'' then 3 when old_parts[2]<>'' then 2 else 1 end;
  if exists(select 1 from public.portal_inventory_groups g where g.project_id=p_project and g.kind=group_kind and (case when group_kind='location' then g.value=source else portal_private.inventory_catalog_matches(g.value,source,depth) end))
   or exists(select 1 from public.portal_operations_records r where r.project_id=p_project and r.entity='item' and (case when group_kind='location' then r.data->>'location'=source else portal_private.inventory_catalog_matches(r.inventory_category,source,depth) end)) then raise exception using errcode='40001',message='inventory group already exists';end if;
  insert into public.portal_inventory_groups(project_id,id,kind,value,revision,created_by,updated_by) values(p_project,doc,group_kind,source,1,p_actor,p_actor) returning * into group_row;
  entity_name:='group';before_value:=null;after_value:=to_jsonb(group_row);
 elsif operation='renameGroup' then
  if not portal_private.ops_keys(p_command,array['type','id','kind','value','newValue','level','expectedInventoryRevision'])
   or not coalesce(portal_private.inventory_catalog_text(p_command->'newValue',case group_kind when 'category' then 80 else 120 end,true),false) then raise exception using errcode='22023',message='invalid inventory group rename';end if;
  target:=p_command->>'newValue';
  if group_kind='category' then
   depth:=case p_command->>'level' when 'gwan' then 1 when 'hang' then 2 when 'mok' then 3 else 0 end;
   if depth=0 then raise exception using errcode='22023',message='invalid category rename level';end if;
   old_parts:=portal_private.inventory_catalog_parts(source);new_parts:=portal_private.inventory_catalog_parts(target);
   if portal_private.inventory_catalog_path(new_parts)<>target or new_parts[depth]='' then raise exception using errcode='22023',message='category target name required';end if;
   for idx in 1..3 loop
    if (idx<depth and old_parts[idx]<>new_parts[idx]) or (idx>depth and (old_parts[idx]<>'' or new_parts[idx]<>'')) then raise exception using errcode='22023',message='category rename must keep its parent scope';end if;
   end loop;
  elsif p_command->'level' is distinct from 'null'::jsonb then raise exception using errcode='22023',message='location rename has no category level';end if;
  if source=target then raise exception using errcode='22023',message='inventory group name unchanged';end if;
  if exists(select 1 from public.portal_inventory_groups g where g.project_id=p_project and g.kind=group_kind and (case when group_kind='location' then g.value=target else portal_private.inventory_catalog_matches(g.value,target,depth) end))
   or exists(select 1 from public.portal_operations_records r where r.project_id=p_project and r.entity='item' and (case when group_kind='location' then r.data->>'location'=target else portal_private.inventory_catalog_matches(r.inventory_category,target,depth) end)) then raise exception using errcode='40001',message='inventory rename target already exists';end if;
  before_value:=jsonb_build_object('groups',coalesce((select jsonb_agg(to_jsonb(g) order by g.id) from public.portal_inventory_groups g where g.project_id=p_project and g.kind=group_kind and (case when group_kind='location' then g.value=source else portal_private.inventory_catalog_matches(g.value,source,depth) end)),'[]'::jsonb));
  for item in select r.* from public.portal_operations_records r where r.project_id=p_project and r.entity='item' and (case when group_kind='location' then r.data->>'location'=source else portal_private.inventory_catalog_matches(r.inventory_category,source,depth) end) order by r.id for update loop
   perform portal_private.inventory_catalog_item_save(p_project,p_actor,p_request,item,case when group_kind='category' then portal_private.inventory_catalog_renamed(item.inventory_category,target,depth) else item.inventory_category end,case when group_kind='location' then target else item.data->>'location' end,operation,'');
   affected:=affected+1;
  end loop;
  for group_row in select g.* from public.portal_inventory_groups g where g.project_id=p_project and g.kind=group_kind and (case when group_kind='location' then g.value=source else portal_private.inventory_catalog_matches(g.value,source,depth) end) order by g.id for update loop
   update public.portal_inventory_groups set value=case when group_kind='location' then target else portal_private.inventory_catalog_renamed(group_row.value,target,depth) end,revision=group_row.revision+1,updated_by=p_actor,updated_at=statement_timestamp() where project_id=p_project and id=group_row.id;
   affected:=affected+1;
  end loop;
  if affected=0 then raise exception using errcode='22023',message='inventory group unavailable';end if;
  -- An implicit or unassigned group becomes a persistent named group too.
  if not exists(select 1 from public.portal_inventory_groups g where g.project_id=p_project and g.kind=group_kind and g.value=target) then
   insert into public.portal_inventory_groups(project_id,id,kind,value,revision,created_by,updated_by) values(p_project,doc,group_kind,target,1,p_actor,p_actor);
  end if;
  entity_name:='group';after_value:=jsonb_build_object('from',source,'to',target,'level',p_command->'level','affected',affected);
 elsif operation='moveItems' then
  if not portal_private.ops_keys(p_command,array['type','id','kind','value','items','expectedInventoryRevision']) or jsonb_typeof(p_command->'items') is distinct from 'array' then raise exception using errcode='22023',message='invalid inventory batch move';end if;
  if jsonb_array_length(p_command->'items') not between 1 and 100 then raise exception using errcode='22023',message='invalid inventory batch size';end if;
  if exists(select 1 from jsonb_array_elements(p_command->'items') l group by l->>'itemId' having count(*)>1) then raise exception using errcode='22023',message='duplicate inventory batch item';end if;
  -- Validate every row before mutating any item; transaction rollback is still
  -- the authority if any later invariant or audit insertion rejects the batch.
  for line in select value from jsonb_array_elements(p_command->'items') loop
   if not portal_private.ops_keys(line,array['itemId','expectedItemRevision']) or not coalesce(portal_private.ops_uuid(line->'itemId') and portal_private.ops_integer(line->'expectedItemRevision',1,999999),false) then raise exception using errcode='22023',message='invalid inventory batch item';end if;
   select * into item from public.portal_operations_records where project_id=p_project and entity='item' and id=(line->>'itemId')::uuid for update;
   if item.id is null or item.revision<>(line->>'expectedItemRevision')::integer then raise exception using errcode='40001',message='inventory item revision conflict';end if;
  end loop;
  for line in select value from jsonb_array_elements(p_command->'items') order by value->>'itemId' loop
   select * into item from public.portal_operations_records where project_id=p_project and entity='item' and id=(line->>'itemId')::uuid;
   -- Retain emptied source containers as well as the destination, including
   -- groups which existed implicitly only through these selected items.
   perform portal_private.inventory_catalog_ensure_group(p_project,p_actor,group_kind,case when group_kind='category' then item.inventory_category else item.data->>'location' end);
   perform portal_private.inventory_catalog_item_save(p_project,p_actor,p_request,item,case when group_kind='category' then source else item.inventory_category end,case when group_kind='location' then source else item.data->>'location' end,operation,'');
  end loop;
  perform portal_private.inventory_catalog_ensure_group(p_project,p_actor,group_kind,source);
  entity_name:='bulkMove';before_value:=null;after_value:=p_command-'type'-'expectedInventoryRevision';
 elsif operation='quarterAudit' then
  if not portal_private.ops_keys(p_command,array['type','id','itemId','year','quarter','expectedItemRevision','bookQuantity','countedQuantity','location','reason','expectedInventoryRevision'])
   or not coalesce(portal_private.ops_uuid(p_command->'itemId') and portal_private.ops_integer(p_command->'year',2000,9999) and portal_private.ops_integer(p_command->'quarter',1,4) and portal_private.ops_integer(p_command->'expectedItemRevision',1,999999)
    and portal_private.ops_integer(p_command->'bookQuantity',0,9007199254740991) and portal_private.ops_integer(p_command->'countedQuantity',0,9007199254740991) and portal_private.inventory_catalog_text(p_command->'location',120) and portal_private.inventory_catalog_text(p_command->'reason',1000),false) then raise exception using errcode='22023',message='invalid quarterly inventory audit';end if;
  seoul_date:=(statement_timestamp() at time zone 'Asia/Seoul')::date;
  if (p_command->>'year')::integer<>extract(year from seoul_date)::integer or (p_command->>'quarter')::integer<>extract(quarter from seoul_date)::integer then raise exception using errcode='22023',message='physical stock audit must use current Seoul quarter';end if;
  select * into item from public.portal_operations_records where project_id=p_project and entity='item' and id=(p_command->>'itemId')::uuid for update;
  if item.id is null or item.revision<>(p_command->>'expectedItemRevision')::integer then raise exception using errcode='40001',message='inventory item revision conflict';end if;
  book:=(p_command->>'bookQuantity')::numeric;counted:=(p_command->>'countedQuantity')::numeric;location:=p_command->>'location';reason:=p_command->>'reason';
  actual:=portal_private.inventory_catalog_stock(p_project,item.id);
  if actual<>book then raise exception using errcode='40001',message='inventory book quantity changed';end if;
  delta:=counted-book;
  if abs(delta)>1000000 then raise exception using errcode='22023',message='quarterly adjustment exceeds single ledger movement limit';end if;
  if (delta<>0 or location<>item.data->>'location') and portal_private.inventory_catalog_trim(reason)='' then raise exception using errcode='22023',message='inventory adjustment reason required';end if;
  before_value:=jsonb_build_object('item',to_jsonb(item),'bookQuantity',book);
  if delta<>0 then
   perform portal_private.inventory_command(p_project,p_actor,md5('inventory-quarterly-movement-request:'||p_request::text)::uuid,jsonb_build_object('type','saveMovement','id',md5('inventory-quarterly-movement:'||p_request::text)::uuid,'expectedRevision',0,'data',jsonb_build_object('date',seoul_date,'itemId',item.id,'learnerId',null,'kind','adjust','quantity',delta,'reason',reason)));
  end if;
  perform portal_private.inventory_catalog_ensure_group(p_project,p_actor,'location',item.data->>'location');
  perform portal_private.inventory_catalog_ensure_group(p_project,p_actor,'location',location);
  perform portal_private.inventory_catalog_item_save(p_project,p_actor,p_request,item,item.inventory_category,location,operation,reason);
  if portal_private.inventory_catalog_stock(p_project,item.id)<>counted then raise exception using errcode='23514',message='quarterly inventory adjustment mismatch';end if;
  insert into public.portal_inventory_quarterly_audits(project_id,id,item_id,year,quarter,book_quantity,counted_quantity,previous_location,location,reason,actor_id,request_id)
   values(p_project,doc,item.id,(p_command->>'year')::integer,(p_command->>'quarter')::integer,book::bigint,counted::bigint,item.data->>'location',location,reason,p_actor,p_request);
  entity_name:='quarterlyAudit';after_value:=p_command-'type'-'expectedInventoryRevision';
 else raise exception using errcode='22023',message='unknown inventory catalog command';end if;
 perform portal_private.inventory_bump(p_project);
 result:=jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,'requestId',p_request,'entity',entity_name,'id',doc,'revision',1,'qrToken',null);
 insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
 insert into public.portal_inventory_catalog_audit(project_id,request_id,id,action,before_data,after_data,actor_id) values(p_project,p_request,doc,operation,before_value,after_value,p_actor);
 return result;
 exception when unique_violation then raise exception using errcode='40001',message='inventory catalog identity conflict';
end;$$;

-- No default: old clients resolve the untouched two-argument exact contract.
create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_catalog boolean) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
begin
 if p_include_catalog is null then raise exception using errcode='22023',message='inventory catalog projection must be explicit';end if;
 if p_include_catalog then return portal_private.inventory_catalog_read(p_project_id,p_expected_actor_id);end if;
 return portal_private.inventory_field_read(p_project_id,p_expected_actor_id);
end;$$;
do $migration$declare f record;entry boolean;original_role text:=current_user;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,18)='inventory_catalog_') or p.oid='public.portal_inventory_field_read_v1(uuid,uuid,boolean)'::regprocedure loop
  execute format('alter function %s owner to portal_foundation_executor',f.signature);
 end loop;
 set local role portal_foundation_executor;
 -- Keep all original commands and internal behavior on their original path.
 execute $definition$create or replace function public.portal_inventory_field_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
 language sql volatile security invoker set search_path='' as $body$
  select case when p_command->>'type' in ('createGroup','renameGroup','moveItems','quarterAudit')
   then portal_private.inventory_catalog_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
   else portal_private.inventory_field_command(p_project_id,p_expected_actor_id,p_request_id,p_command) end;
 $body$;$definition$;
 for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,18)='inventory_catalog_') or p.oid in ('public.portal_inventory_field_read_v1(uuid,uuid,boolean)'::regprocedure,'public.portal_inventory_field_command_v1(uuid,uuid,uuid,jsonb)'::regprocedure) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  entry:=f.proname in ('inventory_catalog_read','inventory_catalog_command','portal_inventory_field_read_v1','portal_inventory_field_command_v1');
  if entry then execute format('grant execute on function %s to authenticated',f.signature);end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'inventory catalog ACL postcondition failed';end if;
 end loop;
 execute format('set local role %I',original_role);
end;$migration$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

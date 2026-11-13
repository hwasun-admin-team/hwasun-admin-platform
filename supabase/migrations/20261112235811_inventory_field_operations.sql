-- Field stock checks and editable QR/barcode labels extend the existing ledger.
-- No operational items, labels, inspections, or receipts are seeded.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create table public.portal_inventory_labels (
 project_id uuid not null, id uuid not null, item_id uuid not null,
 entity text not null default 'item' check(entity='item'),
 kind text not null check(kind in ('qr','barcode')), value text not null,
 active boolean not null default true, revision integer not null check(revision between 1 and 1000000),
 updated_by uuid not null references auth.users(id), updated_at timestamptz not null default statement_timestamp(),
 primary key(project_id,id), unique(project_id,id,item_id),
 foreign key(project_id,entity,item_id) references public.portal_operations_records(project_id,entity,id),
 check(length(value) between 1 and 512 and value !~ '[[:cntrl:]]'),
 check(kind='qr' or (length(value)<=80 and value ~ '^[ -~]+$'))
);
create index inventory_labels_item on public.portal_inventory_labels(project_id,entity,item_id);
create index inventory_labels_actor on public.portal_inventory_labels(updated_by);
-- Values never move to another item or label, even after retirement. This
-- prevents an old printed label from silently identifying a different item.
create table public.portal_inventory_label_codes (
 project_id uuid not null, value text collate "C" not null, label_id uuid not null, item_id uuid not null,
 active boolean not null, created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,value),
 foreign key(project_id,label_id,item_id) references public.portal_inventory_labels(project_id,id,item_id),
 check(length(value) between 1 and 512 and value !~ '[[:cntrl:]]')
);
create index inventory_label_codes_label on public.portal_inventory_label_codes(project_id,label_id,item_id);
create table public.portal_inventory_inspections (
 project_id uuid not null, id uuid not null, item_id uuid not null,
 entity text not null default 'item' check(entity='item'),
 actor_id uuid not null references auth.users(id), request_id uuid not null references public.portal_inventory_requests(id) deferrable initially deferred,
 checked_at timestamptz not null default statement_timestamp(),
 primary key(project_id,id), unique(request_id),
 foreign key(project_id,entity,item_id) references public.portal_operations_records(project_id,entity,id)
);
create index inventory_inspections_item on public.portal_inventory_inspections(project_id,entity,item_id,checked_at desc);
create index inventory_inspections_actor on public.portal_inventory_inspections(actor_id);
create table public.portal_inventory_field_audit (
 project_id uuid not null references public.portal_projects(id), request_id uuid not null references public.portal_inventory_requests(id) deferrable initially deferred,
 entity text not null check(entity in ('label','inspection')), id uuid not null, revision integer not null,
 action text not null, before_data jsonb, after_data jsonb not null,
 actor_id uuid not null references auth.users(id), created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,request_id,entity,id,revision)
);
create index inventory_field_audit_actor on public.portal_inventory_field_audit(actor_id);
create index inventory_field_audit_request on public.portal_inventory_field_audit(request_id);
do $$declare t text;begin foreach t in array array['labels','label_codes','inspections','field_audit'] loop
 execute format('alter table public.portal_inventory_%I enable row level security',t);
 execute format('revoke all on public.portal_inventory_%I from public,anon,authenticated,service_role',t);
 execute format('grant select,insert on public.portal_inventory_%I to portal_foundation_executor',t);
 execute format('create policy inventory_field_executor on public.portal_inventory_%I to portal_foundation_executor using(true) with check(true)',t);
end loop;end $$;
grant update(kind,value,active,revision,updated_by,updated_at) on public.portal_inventory_labels to portal_foundation_executor;
grant update(active) on public.portal_inventory_label_codes to portal_foundation_executor;

create function portal_private.inventory_field_code(p_value text,p_kind text default 'qr') returns text
language plpgsql immutable security invoker set search_path='' as $$
declare code text;units integer;maximum integer;begin
 code:=btrim(p_value);
 maximum:=case p_kind when 'barcode' then 80 else 512 end;
 if code is null or p_kind is null or p_kind not in ('qr','barcode') or length(code) not between 1 and maximum then
  raise exception using errcode='22023',message='invalid inventory label code';
 end if;
 -- Match the browser's UTF-16 string bounds and ASCII-space-only trimming.
 -- Reject other ECMAScript trim characters at the boundary instead of storing
 -- a value which the strict reader would later be unable to display.
 select coalesce(sum(case when ascii(c)>65535 then 2 else 1 end),0) into units from regexp_split_to_table(code,'') c;
 if units>maximum
  or code ~ '[[:cntrl:]]' or code ~ U&'^[\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]|[\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]$'
  or (p_kind='barcode' and code !~ '^[ -~]+$') then
  raise exception using errcode='22023',message='invalid inventory label code';
 end if;
 return code;
end;$$;
create function portal_private.inventory_field_read(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb;begin
 result:=portal_private.inventory_read(p_project,p_actor);
 return result||jsonb_build_object(
  'labels',coalesce((select jsonb_agg(jsonb_build_object('id',id,'itemId',item_id,'kind',kind,'value',value,'active',active,'revision',revision,'updatedAt',updated_at) order by item_id,updated_at desc,id) from public.portal_inventory_labels where project_id=p_project),'[]'::jsonb),
  'inspections',coalesce((select jsonb_agg(jsonb_build_object('itemId',item_id,'lastCheckedAt',checked_at) order by item_id) from (select item_id,max(checked_at) checked_at from public.portal_inventory_inspections where project_id=p_project group by item_id) i),'[]'::jsonb));
end;$$;
create function portal_private.inventory_field_resolve(p_project uuid,p_actor uuid,p_code text) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare code text;item uuid;binding public.portal_inventory_label_codes;begin
 perform portal_private.inventory_lock(p_project,p_actor,false);
 code:=portal_private.inventory_field_code(p_code);
 if code ~ '^hwasun:inventory:v1:item:[0-9a-fA-F-]{36}:[0-9a-fA-F-]{36}$' then
  if not portal_private.ops_uuid(to_jsonb(split_part(code,':',5))) or not portal_private.ops_uuid(to_jsonb(split_part(code,':',6))) or split_part(code,':',5)::uuid<>p_project then raise exception using errcode='22023',message='inventory code project mismatch';end if;
  item:=split_part(code,':',6)::uuid;
 elsif code ~ '^hwasun:item:[0-9a-fA-F-]{36}$' then
  if not portal_private.ops_uuid(to_jsonb(split_part(code,':',3))) then raise exception using errcode='22023',message='invalid legacy inventory code';end if;
  item:=split_part(code,':',3)::uuid;
 else
  if lower(code) like 'hwasun:%' then
   if code !~ '^hwasun:inventory:v1:label:[0-9a-f-]{36}:[0-9a-f-]{36}$' or not portal_private.ops_uuid(to_jsonb(split_part(code,':',5))) or split_part(code,':',5)::uuid<>p_project then raise exception using errcode='22023',message='invalid inventory label namespace';end if;
  end if;
  select * into binding from public.portal_inventory_label_codes where project_id=p_project and value=code;
  if found then
   if not binding.active or not exists(select 1 from public.portal_inventory_labels where project_id=p_project and id=binding.label_id and item_id=binding.item_id and value=code and active) then raise exception using errcode='22023',message='inventory label retired';end if;
   item:=binding.item_id;
  elsif lower(code) like 'hwasun:%' or lower(code) like 'hwi1-%' then raise exception using errcode='22023',message='inventory internal label unavailable';
  else return jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,'kind','unregistered','code',code);
  end if;
 end if;
 return portal_private.inventory_resolve(p_project,p_actor,'item',item)||jsonb_build_object('code',code);
end;$$;
create function portal_private.inventory_field_audit_record(p_project uuid,p_actor uuid,p_request uuid,p_entity text,p_id uuid,p_revision integer,p_action text,p_before jsonb,p_after jsonb) returns void
language sql volatile security invoker set search_path='' set row_security=on as $$
 insert into public.portal_inventory_field_audit(project_id,request_id,entity,id,revision,action,before_data,after_data,actor_id) values(p_project,p_request,p_entity,p_id,p_revision,p_action,p_before,p_after,p_actor);
$$;
create function portal_private.inventory_field_label_save(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare old public.portal_inventory_labels;current_row public.portal_inventory_labels;item public.portal_operations_records;binding public.portal_inventory_label_codes;
 label_id uuid;item_id uuid;expected integer;kind text;code text;generated boolean;begin
 if not portal_private.ops_keys(p_command,array['type','id','itemId','expectedRevision','expectedItemRevision','kind','value'])
  or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_uuid(p_command->'itemId') and portal_private.ops_integer(p_command->'expectedRevision',0,999999) and portal_private.ops_integer(p_command->'expectedItemRevision',1,1000000),false)
  or coalesce(p_command->>'kind' not in ('qr','barcode'),true) or not (p_command->'value'='null'::jsonb or jsonb_typeof(p_command->'value')='string') then raise exception using errcode='22023',message='invalid inventory label command';end if;
 label_id:=(p_command->>'id')::uuid;item_id:=(p_command->>'itemId')::uuid;expected:=(p_command->>'expectedRevision')::integer;kind:=p_command->>'kind';
 select * into item from public.portal_operations_records where project_id=p_project and entity='item' and id=item_id for update;
 if item.id is null or item.revision<>(p_command->>'expectedItemRevision')::integer then raise exception using errcode='40001',message='inventory item revision conflict';end if;
 if not (item.data->>'active')::boolean then raise exception using errcode='23514',message='inventory item inactive';end if;
 select * into old from public.portal_inventory_labels where project_id=p_project and id=label_id for update;
 if (expected=0 and old.id is not null) or (expected>0 and (old.id is null or old.revision<>expected or not old.active or old.item_id<>item_id)) then raise exception using errcode='40001',message='inventory label revision conflict';end if;
 generated:=p_command->'value'='null'::jsonb;
 if generated then code:=case kind when 'qr' then 'hwasun:inventory:v1:label:'||p_project::text||':'||gen_random_uuid()::text else 'HWI1-'||replace(gen_random_uuid()::text,'-','') end;
 else code:=portal_private.inventory_field_code(p_command->>'value',kind);
  if (lower(code) like 'hwasun:%' or lower(code) like 'hwi1-%') and (old.id is null or code<>old.value) then raise exception using errcode='22023',message='inventory reserved code cannot be assigned';end if;
 end if;
 code:=portal_private.inventory_field_code(code,kind);
 select * into binding from public.portal_inventory_label_codes where project_id=p_project and value=code;
 if found and (binding.label_id<>label_id or binding.item_id<>item_id or not binding.active or old.id is null or code<>old.value) then raise exception using errcode='40001',message='inventory code already bound or retired';end if;
 if old.id is not null and old.value<>code then update public.portal_inventory_label_codes c set active=false where c.project_id=p_project and c.label_id=old.id and c.value=old.value;end if;
 insert into public.portal_inventory_labels(project_id,id,item_id,kind,value,active,revision,updated_by) values(p_project,label_id,item_id,kind,code,true,expected+1,p_actor)
 on conflict(project_id,id) do update set kind=excluded.kind,value=excluded.value,active=true,revision=excluded.revision,updated_by=p_actor,updated_at=statement_timestamp() returning * into current_row;
 if binding.label_id is null then insert into public.portal_inventory_label_codes(project_id,value,label_id,item_id,active) values(p_project,code,label_id,item_id,true);end if;
 perform portal_private.inventory_field_audit_record(p_project,p_actor,p_request,'label',label_id,current_row.revision,'saveLabel',case when old.id is null then null else to_jsonb(old) end,to_jsonb(current_row));
 perform portal_private.inventory_bump(p_project);
 return to_jsonb(current_row);
end;$$;
create function portal_private.inventory_field_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare prior public.portal_inventory_requests;operation text;item public.portal_operations_records;old public.portal_inventory_labels;current_label public.portal_inventory_labels;inspection public.portal_inventory_inspections;
 doc uuid;entity_name text;revision integer;line jsonb;resolved jsonb;lines jsonb:='[]'::jsonb;result jsonb;child_request uuid;code text;label_data jsonb;idx integer:=0;begin
 perform portal_private.inventory_lock(p_project,p_actor,true);
 if p_request is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>524288 or not coalesce(portal_private.ops_text(p_command->'type',40,true),false) then raise exception using errcode='22023',message='invalid field command';end if;
 select * into prior from public.portal_inventory_requests where id=p_request;
 if found then
  if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then raise exception using errcode='40001',message='inventory request identity reused';end if;
  return prior.receipt;
 end if;
 operation:=p_command->>'type';
 if operation='inspect' then
  if not portal_private.ops_keys(p_command,array['type','id','itemId','expectedItemRevision']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_uuid(p_command->'itemId') and portal_private.ops_integer(p_command->'expectedItemRevision',1,1000000),false) then raise exception using errcode='22023',message='invalid inventory inspection';end if;
  select * into item from public.portal_operations_records where project_id=p_project and entity='item' and id=(p_command->>'itemId')::uuid;
  if item.id is null or item.revision<>(p_command->>'expectedItemRevision')::integer then raise exception using errcode='40001',message='inventory item revision conflict';end if;
  if not (item.data->>'active')::boolean then raise exception using errcode='23514',message='inventory item inactive';end if;
  doc:=(p_command->>'id')::uuid;entity_name:='inspection';revision:=1;
  insert into public.portal_inventory_inspections(project_id,id,item_id,actor_id,request_id) values(p_project,doc,item.id,p_actor,p_request) returning * into inspection;
  perform portal_private.inventory_field_audit_record(p_project,p_actor,p_request,entity_name,doc,revision,operation,null,to_jsonb(inspection));
  perform portal_private.inventory_bump(p_project);
 elsif operation='saveLabel' then
  label_data:=portal_private.inventory_field_label_save(p_project,p_actor,p_request,p_command);
  doc:=(label_data->>'id')::uuid;entity_name:='label';revision:=(label_data->>'revision')::integer;
 elsif operation='revokeLabel' then
  if not portal_private.ops_keys(p_command,array['type','id','expectedRevision']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedRevision',1,999999),false) then raise exception using errcode='22023',message='invalid label revocation';end if;
  doc:=(p_command->>'id')::uuid;entity_name:='label';
  select * into old from public.portal_inventory_labels where project_id=p_project and id=doc for update;
  if old.id is null or old.revision<>(p_command->>'expectedRevision')::integer or not old.active then raise exception using errcode='40001',message='inventory label revision conflict';end if;
  update public.portal_inventory_labels set active=false,revision=old.revision+1,updated_by=p_actor,updated_at=statement_timestamp() where project_id=p_project and id=doc returning * into current_label;
  update public.portal_inventory_label_codes set active=false where project_id=p_project and label_id=doc and active;
  revision:=current_label.revision;
  perform portal_private.inventory_field_audit_record(p_project,p_actor,p_request,entity_name,doc,revision,operation,to_jsonb(old),to_jsonb(current_label));
  perform portal_private.inventory_bump(p_project);
 elsif operation='quickReceive' then
  if not portal_private.ops_keys(p_command,array['type','id','date','notes','lines']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_text(p_command->'notes',1000),false) or jsonb_typeof(p_command->'lines') is distinct from 'array' then raise exception using errcode='22023',message='invalid quick intake';end if;
  if jsonb_array_length(p_command->'lines') not between 1 and 100 then raise exception using errcode='22023',message='invalid quick intake size';end if;
  for line in select value from jsonb_array_elements(p_command->'lines') loop
   if not portal_private.ops_keys(line,array['itemId','expectedItemRevision','item','category','quantity','unitPrice','code','kind']) or not coalesce(portal_private.ops_text(line->'category',80,true),false) or coalesce(line->>'kind' not in ('qr','barcode'),true) or jsonb_typeof(line->'code') is distinct from 'string' then raise exception using errcode='22023',message='invalid quick intake line';end if;
   code:=portal_private.inventory_field_code(line->>'code',line->>'kind');
   if code<>line->>'code' then raise exception using errcode='22023',message='quick intake code must be reviewed';end if;
   resolved:=portal_private.inventory_field_resolve(p_project,p_actor,code);
   if resolved->>'kind'='item' and (resolved->'item'->>'id' is distinct from line->>'itemId' or line->'item'<>'null'::jsonb or resolved->'item'->'revision' is distinct from line->'expectedItemRevision') then raise exception using errcode='40001',message='quick intake code or item changed';end if;
   lines:=lines||jsonb_build_array(line-'code'-'kind');
  end loop;
  if exists(select 1 from jsonb_array_elements(p_command->'lines') l group by l->>'code' having count(*)>1) then raise exception using errcode='22023',message='duplicate quick intake code';end if;
  doc:=(p_command->>'id')::uuid;entity_name:='purchase';
  child_request:=md5('inventory-field-quick:'||p_request::text)::uuid;
  result:=portal_private.inventory_command(p_project,p_actor,child_request,jsonb_build_object('type','receive','id',doc,'date',p_command->'date','vendor','','documentType','manual','evidenceId',null,'reference','','notes',p_command->'notes','lines',lines));
  revision:=(result->>'revision')::integer;
  for line in select value from jsonb_array_elements(p_command->'lines') loop
   idx:=idx+1;resolved:=portal_private.inventory_field_resolve(p_project,p_actor,line->>'code');
   if resolved->>'kind'='unregistered' then
    select * into item from public.portal_operations_records where project_id=p_project and entity='item' and id=(line->>'itemId')::uuid;
    label_data:=portal_private.inventory_field_label_save(p_project,p_actor,p_request,jsonb_build_object('type','saveLabel','id',md5('inventory-field-label:'||p_request::text||':'||idx::text)::uuid,'itemId',item.id,'expectedRevision',0,'expectedItemRevision',item.revision,'kind',line->'kind','value',line->'code'));
   end if;
  end loop;
 else raise exception using errcode='22023',message='unknown inventory field command';end if;
 result:=jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,'requestId',p_request,'entity',entity_name,'id',doc,'revision',revision,'qrToken',null);
 insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
 return result;
 exception when unique_violation then raise exception using errcode='40001',message='inventory field identity conflict';
end;$$;
create function public.portal_inventory_field_read_v1(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.inventory_field_read(p_project_id,p_expected_actor_id);$$;
create function public.portal_inventory_field_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.inventory_field_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
create function public.portal_inventory_code_resolve_v1(p_project_id uuid,p_expected_actor_id uuid,p_code text) returns jsonb
language sql volatile security invoker set search_path='' as $$select portal_private.inventory_field_resolve(p_project_id,p_expected_actor_id,p_code);$$;
do $$declare f record;entry boolean;original_role text:=current_user;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,16)='inventory_field_') or (n.nspname='public' and p.proname in ('portal_inventory_field_read_v1','portal_inventory_field_command_v1','portal_inventory_code_resolve_v1')) loop execute format('alter function %s owner to portal_foundation_executor',f.signature);end loop;
 set local role portal_foundation_executor;
 for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,16)='inventory_field_') or (n.nspname='public' and p.proname in ('portal_inventory_field_read_v1','portal_inventory_field_command_v1','portal_inventory_code_resolve_v1')) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  entry:=f.proname in ('inventory_field_read','inventory_field_command','inventory_field_resolve','portal_inventory_field_read_v1','portal_inventory_field_command_v1','portal_inventory_code_resolve_v1');
  if entry then execute format('grant execute on function %s to authenticated',f.signature);end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'inventory field ACL postcondition failed';end if;
 end loop;
 execute format('set local role %I',original_role);
end $$;
-- Existing revision invalidations are sufficient. Business rows and code values
-- are deliberately absent from the Realtime publication.
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

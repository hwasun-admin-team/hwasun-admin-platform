-- Inventory extension of the existing operations ledger; no business rows are seeded.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
alter table public.portal_operations_records
 add column inventory_category text not null default '' check(length(inventory_category)<=80),
 add column inventory_voided boolean not null default false check(not inventory_voided or entity in ('purchase','movement')),
 add column inventory_price_known jsonb not null default '[]'::jsonb check(jsonb_typeof(inventory_price_known)='array');
grant update(inventory_category,inventory_voided,inventory_price_known) on public.portal_operations_records to portal_foundation_executor;

create table public.portal_inventory_recipient_qr (
 project_id uuid not null,learner_id uuid not null,entity text not null default 'learner' check(entity='learner'),
 token uuid not null,revision integer not null check(revision between 1 and 1000000),active boolean not null,
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default statement_timestamp(),
 primary key(project_id,learner_id),unique(project_id,token),
 foreign key(project_id,entity,learner_id) references public.portal_operations_records(project_id,entity,id)
);
create index inventory_qr_actor on public.portal_inventory_recipient_qr(updated_by);
create table public.portal_inventory_requests (
 id uuid primary key,project_id uuid not null references public.portal_projects(id),actor_id uuid not null references auth.users(id),
 command jsonb not null,receipt jsonb not null,created_at timestamptz not null default statement_timestamp()
);
create index inventory_requests_project on public.portal_inventory_requests(project_id,created_at);
create index inventory_requests_actor on public.portal_inventory_requests(actor_id);
create table public.portal_inventory_audit (
 project_id uuid not null references public.portal_projects(id),request_id uuid not null references public.portal_inventory_requests(id) deferrable initially deferred,
 entity text not null check(entity in ('item','purchase','movement','recipient')),id uuid not null,revision integer not null,
 action text not null,reason text not null,before_data jsonb,after_data jsonb not null,
 actor_id uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,request_id,entity,id,revision)
);
create index inventory_audit_actor on public.portal_inventory_audit(actor_id);
create index inventory_audit_request on public.portal_inventory_audit(request_id);
create index inventory_audit_project_time on public.portal_inventory_audit(project_id,created_at desc);
create table public.portal_inventory_revisions (
 project_id uuid primary key references public.portal_projects(id),revision bigint not null default 1 check(revision between 1 and 9007199254740991),
 updated_at timestamptz not null default statement_timestamp()
);
do $$declare t text;begin foreach t in array array['recipient_qr','requests','audit','revisions'] loop
 execute format('alter table public.portal_inventory_%I enable row level security',t);
 execute format('revoke all on public.portal_inventory_%I from public,anon,authenticated,service_role',t);
 execute format('grant select,insert on public.portal_inventory_%I to portal_foundation_executor',t);
 execute format('create policy inventory_executor on public.portal_inventory_%I to portal_foundation_executor using(true) with check(true)',t);
end loop;end $$;
grant update(token,revision,active,updated_by,updated_at) on public.portal_inventory_recipient_qr to portal_foundation_executor;
grant update(revision,updated_at) on public.portal_inventory_revisions to portal_foundation_executor;

create function portal_private.inventory_can_read(p_project uuid) returns boolean language sql stable security definer set search_path='' set row_security=on as $$
 select portal_private.access_verified(portal_private.foundation_actor()) and
 (portal_private.access_operator(p_project) or portal_private.access_staff_active(p_project)) and portal_private.access_can(p_project,'inventory','read');
$$;
grant select on public.portal_inventory_revisions to authenticated;
create policy inventory_revision_reader on public.portal_inventory_revisions for select to authenticated using(portal_private.inventory_can_read(project_id));
create function portal_private.inventory_lock(p_project uuid,p_actor uuid,p_write boolean,p_recipient boolean default false) returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
begin
 if p_actor is null or p_actor is distinct from portal_private.foundation_actor() then raise exception using errcode='42501',message='inventory authentication changed';end if;
 perform portal_private.access_lock(p_project,p_write);
 if not portal_private.inventory_can_read(p_project) or (p_write and not portal_private.access_can(p_project,'inventory','write')) or (p_recipient and (not portal_private.access_can(p_project,'learners','read') or not portal_private.access_can(p_project,'inventory','write'))) then raise exception using errcode='42501',message='inventory permission required';end if;
end;$$;
create function portal_private.inventory_bump(p_project uuid) returns void language sql volatile security invoker set search_path='' set row_security=on as $$
 insert into public.portal_inventory_revisions(project_id) values(p_project)
 on conflict(project_id) do update set revision=public.portal_inventory_revisions.revision+1,updated_at=statement_timestamp();
$$;
-- Legacy writers cannot rewrite a cancelled transaction. When they edit a
-- purchase price, reconcile the separate unknown-price flag without changing
-- their strict legacy JSON contract; quantity-only corrections retain it.
create function portal_private.inventory_record_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare flags jsonb;begin
 if old.inventory_voided and (new.data is distinct from old.data or not new.inventory_voided) then raise exception using errcode='23514',message='cancelled inventory transaction is immutable';end if;
 if new.entity='purchase' and new.data->'lines' is distinct from old.data->'lines' then
  select coalesce(jsonb_agg(case when old.inventory_price_known->((n-1)::integer)='false'::jsonb and old.data->'lines'->((n-1)::integer)->'itemId'=line->'itemId' and old.data->'lines'->((n-1)::integer)->'unitPrice'=line->'unitPrice' then false else true end order by n),'[]'::jsonb)
   into flags from jsonb_array_elements(new.data->'lines') with ordinality a(line,n);
  new.inventory_price_known:=flags;
 end if;
 return new;
end;$$;
create trigger inventory_record_guard before update on public.portal_operations_records for each row execute function portal_private.inventory_record_guard();
create function portal_private.inventory_changed() returns trigger language plpgsql security definer set search_path='' set row_security=on as $$
begin
 if new.entity in ('item','purchase','movement','learner') then perform portal_private.inventory_bump(new.project_id);end if;
 return new;
end;$$;
create trigger inventory_revision_changed after insert or update on public.portal_operations_records for each row execute function portal_private.inventory_changed();

-- Retain the current account/operator authorization functions. Only the balance
-- calculation changes, so old operations writers share the same stock invariant.
do $$declare original_role text:=current_user;begin
 set local role portal_foundation_executor;
 execute $ddl$create or replace function portal_private.ops_stock_valid(p_project uuid) returns boolean language plpgsql stable security invoker set search_path='' set row_security=on as $body$
begin
 if exists(with deltas as (
  select (l->>'itemId')::uuid item,(l->>'quantity')::numeric q from public.portal_operations_records r cross join lateral jsonb_array_elements(r.data->'lines') l where r.project_id=p_project and r.entity='purchase' and not r.inventory_voided
  union all select (data->>'itemId')::uuid,case data->>'kind' when 'issue' then -(data->>'quantity')::numeric else (data->>'quantity')::numeric end from public.portal_operations_records where project_id=p_project and entity='movement' and not inventory_voided
 ) select 1 from deltas group by item having sum(q)<0 or sum(q)>9007199254740991) then return false;end if;
 if exists(select 1 from public.portal_operations_records m left join public.portal_operations_records i on i.project_id=m.project_id and i.entity='item' and i.id=(m.data->>'itemId')::uuid
 where m.project_id=p_project and m.entity='movement' and not m.inventory_voided and m.data->>'kind'='return' and (i.id is null or i.data->>'kind'<>'loan' or m.data->'learnerId'='null'::jsonb)) then return false;end if;
 if exists(select 1 from public.portal_operations_records m join public.portal_operations_records i on i.project_id=m.project_id and i.entity='item' and i.id=(m.data->>'itemId')::uuid
 where m.project_id=p_project and m.entity='movement' and not m.inventory_voided and i.data->>'kind'='loan' and m.data->>'kind' in ('issue','return') group by m.data->>'itemId',m.data->>'learnerId'
 having sum(case m.data->>'kind' when 'issue' then (m.data->>'quantity')::numeric else -(m.data->>'quantity')::numeric end)<0) then return false;end if;
 return true;
end;$body$;$ddl$;
 execute format('set local role %I',original_role);
end $$;
create function portal_private.inventory_legacy_read(p_project uuid,p_actor uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare r jsonb;begin
 -- Delegate to the currently installed scoped reader, including later operator
 -- appointments and masking rules, rather than freezing an older implementation.
 r:=portal_private.ops_read(p_project,p_actor);
 r:=jsonb_set(r,'{purchases}',coalesce((select jsonb_agg(x order by n) from jsonb_array_elements(r->'purchases') with ordinality a(x,n) where not exists(select 1 from public.portal_operations_records d where d.project_id=p_project and d.entity='purchase' and d.id=(x->>'id')::uuid and d.inventory_voided)),'[]'::jsonb));
 r:=jsonb_set(r,'{movements}',coalesce((select jsonb_agg(x order by n) from jsonb_array_elements(r->'movements') with ordinality a(x,n) where not exists(select 1 from public.portal_operations_records d where d.project_id=p_project and d.entity='movement' and d.id=(x->>'id')::uuid and d.inventory_voided)),'[]'::jsonb));
 return r;
end;$$;
do $$declare original_role text:=current_user;begin
 set local role portal_foundation_executor;
 execute $ddl$create or replace function public.portal_operations_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql volatile security invoker set search_path='' as 'select portal_private.inventory_legacy_read(p_project_id,p_expected_actor_id)';$ddl$;
 execute format('set local role %I',original_role);
end $$;
create function portal_private.inventory_recipient(p_project uuid,p_learner uuid) returns jsonb language sql stable security invoker set search_path='' set row_security=on as $$
 select jsonb_build_object('id',l.id,'name',l.data->>'name','institutionNumber',l.data->>'institutionNumber','qrToken',case when q.active then q.token else null end,'qrRevision',coalesce(q.revision,0))
 from public.portal_operations_records l left join public.portal_inventory_recipient_qr q on q.project_id=l.project_id and q.learner_id=l.id
 where l.project_id=p_project and l.entity='learner' and l.id=p_learner and l.data->>'status'='active' and not portal_private.access_person_deleted(l.project_id,l.id);
$$;
create function portal_private.inventory_read(p_project uuid,p_actor uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare operations jsonb;recipients boolean;begin
 perform portal_private.inventory_lock(p_project,p_actor,false);
 operations:=portal_private.inventory_legacy_read(p_project,p_actor);recipients:=portal_private.access_can(p_project,'learners','read') and portal_private.access_can(p_project,'inventory','write');
 operations:=jsonb_set(jsonb_set(operations,'{programs}','[]'::jsonb),'{enrollments}','[]'::jsonb);
 operations:=jsonb_set(operations,'{learners}',coalesce((select jsonb_agg(jsonb_set(l,'{data}',jsonb_build_object('institutionNumber',case when recipients then l->'data'->>'institutionNumber' else '' end,'name',case when recipients then l->'data'->>'name' else '수령인' end,'phone','','guardianName','','guardianPhone','','status',l->'data'->>'status','notes','')) order by n) from jsonb_array_elements(operations->'learners') with ordinality a(l,n)),'[]'::jsonb));
 return jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,'revision',coalesce((select revision from public.portal_inventory_revisions where project_id=p_project),0),
 'permissions',jsonb_build_object('read',true,'write',portal_private.access_can(p_project,'inventory','write'),'recipients',recipients),'operations',operations,
 'itemMetadata',coalesce((select jsonb_agg(jsonb_build_object('itemId',id,'category',inventory_category) order by id) from public.portal_operations_records where project_id=p_project and entity='item'),'[]'::jsonb),
 'recipients',case when recipients then coalesce((select jsonb_agg(portal_private.inventory_recipient(p_project,id) order by data->>'name',id) from public.portal_operations_records where project_id=p_project and entity='learner' and data->>'status'='active' and not portal_private.access_person_deleted(project_id,id)),'[]'::jsonb) else '[]'::jsonb end,
 'transactions',coalesce((select jsonb_agg(case when entity='purchase' then jsonb_build_object('entity',entity,'record',portal_private.ops_record(t),'voided',inventory_voided,'priceKnown',case when jsonb_array_length(inventory_price_known)=jsonb_array_length(data->'lines') then inventory_price_known else (select jsonb_agg(true) from jsonb_array_elements(data->'lines')) end) else jsonb_build_object('entity',entity,'record',portal_private.ops_record(t),'voided',inventory_voided) end order by updated_at desc,id) from public.portal_operations_records t where project_id=p_project and entity in ('purchase','movement')),'[]'::jsonb),
 'events',coalesce((select jsonb_agg(jsonb_build_object('requestId',request_id,'entity',entity,'id',id,'revision',revision,'action',action,'actorId',actor_id,'at',created_at,'reason',reason) order by created_at desc,request_id,entity,id) from (select * from public.portal_inventory_audit where project_id=p_project and (recipients or entity<>'recipient') order by created_at desc,request_id,entity,id limit 1000) e),'[]'::jsonb));
end;$$;
create function portal_private.inventory_resolve(p_project uuid,p_actor uuid,p_kind text,p_value uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare r public.portal_operations_records;recipient jsonb;stock numeric;begin
 perform portal_private.inventory_lock(p_project,p_actor,false,p_kind='recipient');
 if p_kind='item' then
  select * into r from public.portal_operations_records where project_id=p_project and entity='item' and id=p_value;
  if not found or not (r.data->>'active')::boolean then raise exception using errcode='22023',message='inventory item unavailable';end if;
  select coalesce(sum(q),0) into stock from (
   select (l->>'quantity')::numeric q from public.portal_operations_records t cross join lateral jsonb_array_elements(t.data->'lines') l where t.project_id=p_project and t.entity='purchase' and not t.inventory_voided and l->>'itemId'=r.id::text
   union all select case data->>'kind' when 'issue' then -(data->>'quantity')::numeric else (data->>'quantity')::numeric end from public.portal_operations_records where project_id=p_project and entity='movement' and not inventory_voided and data->>'itemId'=r.id::text) d;
  return jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,'kind','item','item',portal_private.ops_record(r),'category',r.inventory_category,'stock',stock);
 elsif p_kind='recipient' then
  select portal_private.inventory_recipient(p_project,learner_id) into recipient from public.portal_inventory_recipient_qr where project_id=p_project and token=p_value and active;
  if recipient is null then raise exception using errcode='22023',message='inventory recipient QR unavailable';end if;
  return jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,'kind','recipient','recipient',recipient);
 else raise exception using errcode='22023',message='invalid inventory QR kind';end if;
end;$$;
create function portal_private.inventory_save(p_project uuid,p_actor uuid,p_request uuid,p_step text,p_entity text,p_id uuid,p_expected integer,p_data jsonb) returns jsonb language sql volatile security invoker set search_path='' set row_security=on as $$
 select portal_private.ops_command(p_project,p_actor,md5('smart-inventory-1:'||p_request::text||':'||p_step)::uuid,jsonb_build_object('type','save','entity',p_entity,'id',p_id,'expectedRevision',p_expected,'data',p_data));
$$;
create function portal_private.inventory_audit_record(p_project uuid,p_actor uuid,p_request uuid,p_entity text,p_id uuid,p_revision integer,p_action text,p_reason text,p_before jsonb,p_after jsonb) returns void language sql volatile security invoker set search_path='' set row_security=on as $$
 insert into public.portal_inventory_audit(project_id,actor_id,request_id,entity,id,revision,action,reason,before_data,after_data) values(p_project,p_actor,p_request,p_entity,p_id,p_revision,p_action,p_reason,p_before,p_after);
$$;
create function portal_private.inventory_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
 prior public.portal_inventory_requests;old public.portal_operations_records;current_row public.portal_operations_records;item_row public.portal_operations_records;qr public.portal_inventory_recipient_qr;
 operation text;entity_name text;doc uuid;expected integer;revision integer;body jsonb;line jsonb;lines jsonb:='[]'::jsonb;known jsonb:='[]'::jsonb;result jsonb;before_value jsonb;qr_value uuid;learner uuid;reason text:='';idx integer;
begin
 perform portal_private.inventory_lock(p_project,p_actor,true);
 if p_request is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>524288 or not coalesce(portal_private.ops_text(p_command->'type',40,true),false) then raise exception using errcode='22023',message='invalid inventory command';end if;
 operation:=p_command->>'type';
 if operation in ('issueRecipientQr','revokeRecipientQr','dispatch') then perform portal_private.inventory_lock(p_project,p_actor,true,true);end if;
 select * into prior from public.portal_inventory_requests where id=p_request;
 if found then
  if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>p_command then raise exception using errcode='40001',message='inventory request identity reused';end if;
  return prior.receipt;
 end if;
 if operation='receive' then
  if not portal_private.ops_keys(p_command,array['type','id','date','vendor','documentType','evidenceId','reference','notes','lines']) or not coalesce(portal_private.ops_uuid(p_command->'id'),false) or jsonb_typeof(p_command->'lines') is distinct from 'array' then raise exception using errcode='22023',message='invalid inventory receipt';end if;
  if jsonb_array_length(p_command->'lines') not between 1 and 100 then raise exception using errcode='22023',message='invalid inventory receipt size';end if;
  -- Validate all original revisions before changing any item, including repeated
  -- receipt lines with different real prices for the same physical item.
  for line in select value from jsonb_array_elements(p_command->'lines') loop
   if not portal_private.ops_keys(line,array['itemId','expectedItemRevision','item','category','quantity','unitPrice']) or not coalesce(portal_private.ops_uuid(line->'itemId') and portal_private.ops_integer(line->'expectedItemRevision',0,999999) and portal_private.ops_text(line->'category',80) and portal_private.ops_integer(line->'quantity',1,1000000) and (line->'unitPrice'='null'::jsonb or portal_private.ops_integer(line->'unitPrice',0,10000000000)) and (line->'item'='null'::jsonb or portal_private.ops_data('item',line->'item')),false) then raise exception using errcode='22023',message='invalid inventory receipt line';end if;
   select * into item_row from public.portal_operations_records where project_id=p_project and entity='item' and id=(line->>'itemId')::uuid for update;
   expected:=(line->>'expectedItemRevision')::integer;
   if (expected=0 and (item_row.id is not null or line->'item'='null'::jsonb)) or (expected>0 and (item_row.id is null or item_row.revision<>expected)) then raise exception using errcode='40001',message='inventory item revision conflict';end if;
   if line->'item'='null'::jsonb and not coalesce((item_row.data->>'active')::boolean,false) then raise exception using errcode='23514',message='inventory item inactive';end if;
   lines:=lines||jsonb_build_array(jsonb_build_object('itemId',line->'itemId','quantity',line->'quantity','unitPrice',case when line->'unitPrice'='null'::jsonb then '0'::jsonb else line->'unitPrice' end));
   known:=known||jsonb_build_array(line->'unitPrice'<>'null'::jsonb);
  end loop;
  if exists(select 1 from jsonb_array_elements(p_command->'lines') l group by l->>'itemId' having count(distinct jsonb_build_object('expected',l->'expectedItemRevision','item',l->'item','category',l->'category'))>1) then raise exception using errcode='22023',message='conflicting repeated inventory item';end if;
  body:=jsonb_build_object('date',p_command->'date','vendor',p_command->'vendor','documentType',p_command->'documentType','evidenceId',p_command->'evidenceId','reference',p_command->'reference','notes',p_command->'notes','lines',lines);
  if not portal_private.ops_data('purchase',body) then raise exception using errcode='22023',message='invalid inventory purchase data';end if;
  for line in select distinct on (l->>'itemId') l from jsonb_array_elements(p_command->'lines') l order by l->>'itemId' loop
   doc:=(line->>'itemId')::uuid;expected:=(line->>'expectedItemRevision')::integer;
   select * into old from public.portal_operations_records where project_id=p_project and entity='item' and id=doc;
   if line->'item'<>'null'::jsonb or old.inventory_category is distinct from line->>'category' then
    result:=portal_private.inventory_save(p_project,p_actor,p_request,'item:'||doc::text,'item',doc,expected,case when line->'item'='null'::jsonb then old.data else line->'item' end);
    update public.portal_operations_records set inventory_category=line->>'category' where project_id=p_project and entity='item' and id=doc returning * into current_row;
    perform portal_private.inventory_audit_record(p_project,p_actor,p_request,'item',doc,current_row.revision,operation,'',case when old.id is null then null else to_jsonb(old) end,to_jsonb(current_row));
   end if;
  end loop;
  doc:=(p_command->>'id')::uuid;entity_name:='purchase';
  result:=portal_private.inventory_save(p_project,p_actor,p_request,'purchase','purchase',doc,0,body);
  update public.portal_operations_records set inventory_price_known=known where project_id=p_project and entity='purchase' and id=doc returning * into current_row;
  revision:=current_row.revision;
  perform portal_private.inventory_audit_record(p_project,p_actor,p_request,entity_name,doc,revision,operation,'',null,to_jsonb(current_row));
 elsif operation='saveItem' then
  if not portal_private.ops_keys(p_command,array['type','id','expectedRevision','data','category']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedRevision',0,999999) and portal_private.ops_text(p_command->'category',80),false) then raise exception using errcode='22023',message='invalid inventory item';end if;
  doc:=(p_command->>'id')::uuid;entity_name:='item';expected:=(p_command->>'expectedRevision')::integer;
  select * into old from public.portal_operations_records where project_id=p_project and entity=entity_name and id=doc;
  result:=portal_private.inventory_save(p_project,p_actor,p_request,'item',entity_name,doc,expected,p_command->'data');
  update public.portal_operations_records set inventory_category=p_command->>'category' where project_id=p_project and entity=entity_name and id=doc returning * into current_row;
  revision:=current_row.revision;
  perform portal_private.inventory_audit_record(p_project,p_actor,p_request,entity_name,doc,revision,operation,'',case when old.id is null then null else to_jsonb(old) end,to_jsonb(current_row));
 elsif operation in ('issueRecipientQr','revokeRecipientQr') then
  if not portal_private.ops_keys(p_command,array['type','learnerId','expectedRevision']) or not coalesce(portal_private.ops_uuid(p_command->'learnerId') and portal_private.ops_integer(p_command->'expectedRevision',0,999999),false) then raise exception using errcode='22023',message='invalid inventory recipient command';end if;
  doc:=(p_command->>'learnerId')::uuid;entity_name:='recipient';expected:=(p_command->>'expectedRevision')::integer;
  if portal_private.inventory_recipient(p_project,doc) is null then raise exception using errcode='23514',message='inventory recipient unavailable';end if;
  select * into qr from public.portal_inventory_recipient_qr where project_id=p_project and learner_id=doc for update;
  if coalesce(qr.revision,0)<>expected or (operation='revokeRecipientQr' and (qr.learner_id is null or not qr.active)) then raise exception using errcode='40001',message='inventory recipient revision conflict';end if;
  before_value:=case when qr.learner_id is null then null else to_jsonb(qr) end;
  revision:=expected+1;qr_value:=case when operation='issueRecipientQr' then gen_random_uuid() else qr.token end;
  insert into public.portal_inventory_recipient_qr(project_id,learner_id,token,revision,active,updated_by) values(p_project,doc,qr_value,revision,operation='issueRecipientQr',p_actor)
  on conflict(project_id,learner_id) do update set token=excluded.token,revision=excluded.revision,active=excluded.active,updated_by=p_actor,updated_at=statement_timestamp() returning * into qr;
  perform portal_private.inventory_bump(p_project);
  perform portal_private.inventory_audit_record(p_project,p_actor,p_request,entity_name,doc,revision,operation,'',before_value,to_jsonb(qr));
  if not qr.active then qr_value:=null;end if;
 elsif operation='dispatch' then
  if not portal_private.ops_keys(p_command,array['type','id','date','itemId','expectedItemRevision','recipientToken','quantity','reason']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_uuid(p_command->'itemId') and portal_private.ops_uuid(p_command->'recipientToken') and portal_private.ops_integer(p_command->'expectedItemRevision',1,1000000),false) then raise exception using errcode='22023',message='invalid inventory dispatch';end if;
  select * into item_row from public.portal_operations_records where project_id=p_project and entity='item' and id=(p_command->>'itemId')::uuid;
  if item_row.id is null or item_row.revision<>(p_command->>'expectedItemRevision')::integer then raise exception using errcode='40001',message='inventory item revision conflict';end if;
  select learner_id into learner from public.portal_inventory_recipient_qr where project_id=p_project and token=(p_command->>'recipientToken')::uuid and active;
  if learner is null or portal_private.inventory_recipient(p_project,learner) is null then raise exception using errcode='23514',message='inventory recipient QR unavailable';end if;
  doc:=(p_command->>'id')::uuid;entity_name:='movement';reason:=p_command->>'reason';
  body:=jsonb_build_object('date',p_command->'date','itemId',p_command->'itemId','learnerId',learner,'kind','issue','quantity',p_command->'quantity','reason',p_command->'reason');
  result:=portal_private.inventory_save(p_project,p_actor,p_request,'dispatch',entity_name,doc,0,body);
  select * into current_row from public.portal_operations_records where project_id=p_project and entity=entity_name and id=doc;revision:=current_row.revision;
  perform portal_private.inventory_audit_record(p_project,p_actor,p_request,entity_name,doc,revision,operation,reason,null,to_jsonb(current_row));
 elsif operation in ('saveMovement','correctQuantity','cancel') then
  if operation='saveMovement' then
   if not portal_private.ops_keys(p_command,array['type','id','expectedRevision','data']) then raise exception using errcode='22023',message='invalid inventory movement';end if;
   entity_name:='movement';body:=p_command->'data';
  elsif operation='correctQuantity' then
   if not portal_private.ops_keys(p_command,array['type','entity','id','expectedRevision','lineIndex','quantity','reason']) then raise exception using errcode='22023',message='invalid inventory correction';end if;
   entity_name:=p_command->>'entity';
  else
   if not portal_private.ops_keys(p_command,array['type','entity','id','expectedRevision','reason']) then raise exception using errcode='22023',message='invalid inventory cancellation';end if;
   entity_name:=p_command->>'entity';
  end if;
  if entity_name not in ('purchase','movement') or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedRevision',case when operation='saveMovement' then 0 else 1 end,999999),false) then raise exception using errcode='22023',message='invalid inventory target';end if;
  doc:=(p_command->>'id')::uuid;expected:=(p_command->>'expectedRevision')::integer;
  select * into old from public.portal_operations_records where project_id=p_project and entity=entity_name and id=doc for update;
  if (expected=0 and old.id is not null) or (expected>0 and (old.id is null or old.revision<>expected)) or coalesce(old.inventory_voided,false) then raise exception using errcode='40001',message='inventory transaction revision conflict';end if;
  if operation in ('correctQuantity','cancel') then
   if not coalesce(portal_private.ops_text(p_command->'reason',1000,true),false) then raise exception using errcode='22023',message='inventory correction reason required';end if;
   reason:=p_command->>'reason';
  else reason:=coalesce(body->>'reason','');end if;
  if operation='cancel' then
   update public.portal_operations_records set inventory_voided=true,revision=public.portal_operations_records.revision+1,updated_by=p_actor,updated_at=statement_timestamp() where project_id=p_project and entity=entity_name and id=doc returning * into current_row;
   if not portal_private.ops_stock_valid(p_project) then raise exception using errcode='23514',message='invalid stock or loan balance';end if;
  else
   if operation='correctQuantity' then
    body:=old.data;
    if entity_name='purchase' then
     if not coalesce(portal_private.ops_integer(p_command->'lineIndex',0,jsonb_array_length(body->'lines')-1) and portal_private.ops_integer(p_command->'quantity',1,1000000),false) then raise exception using errcode='22023',message='invalid purchase quantity correction';end if;
     idx:=(p_command->>'lineIndex')::integer;body:=jsonb_set(body,array['lines',idx::text,'quantity'],p_command->'quantity');
    else
     if p_command->'lineIndex'<>'null'::jsonb then raise exception using errcode='22023',message='movement line index must be null';end if;
     body:=jsonb_set(body,'{quantity}',p_command->'quantity');
    end if;
   end if;
   if entity_name='movement' and body->'learnerId'<>'null'::jsonb then perform portal_private.inventory_lock(p_project,p_actor,true,true);end if;
   result:=portal_private.inventory_save(p_project,p_actor,p_request,'transaction',entity_name,doc,expected,body);
   select * into current_row from public.portal_operations_records where project_id=p_project and entity=entity_name and id=doc;
  end if;
  revision:=current_row.revision;
  perform portal_private.inventory_audit_record(p_project,p_actor,p_request,entity_name,doc,revision,operation,reason,case when old.id is null then null else to_jsonb(old) end,to_jsonb(current_row));
 else raise exception using errcode='22023',message='unknown inventory command';end if;
 result:=jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,'requestId',p_request,'entity',entity_name,'id',doc,'revision',revision,'qrToken',qr_value);
 insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(p_request,p_project,p_actor,p_command,result);
 return result;
 exception when unique_violation then raise exception using errcode='40001',message='inventory identity conflict';
end;$$;

-- Cancellation remains possible after a recipient is deleted; no person or
-- movement data can change through this exception to the lifecycle guard.
do $$declare original_role text:=current_user;begin
 set local role portal_foundation_executor;
 execute $ddl$create or replace function portal_private.lifecycle_operations_guard() returns trigger language plpgsql security invoker set search_path='' set row_security=on as $body$
begin
 if tg_op='UPDATE' and new.entity='movement' and old.entity=new.entity and old.project_id=new.project_id and old.id=new.id and old.data=new.data and not old.inventory_voided and new.inventory_voided and new.revision=old.revision+1 then return new;end if;
 if new.entity='learner' and portal_private.access_person_deleted(new.project_id,new.id) then raise exception using errcode='23514',message='deleted learner requires explicit restore';
 elsif new.entity='enrollment' and new.data->>'status' in ('active','waitlisted') and portal_private.access_person_deleted(new.project_id,(new.data->>'learnerId')::uuid) then raise exception using errcode='23514',message='deleted learner cannot receive enrollment';
 elsif new.entity='movement' and new.data->>'kind'='issue' and new.data->>'learnerId' is not null and portal_private.access_person_deleted(new.project_id,(new.data->>'learnerId')::uuid) then raise exception using errcode='23514',message='deleted learner cannot receive goods';end if;
 return new;
end;$body$;$ddl$;
 execute format('set local role %I',original_role);
end $$;
-- Lifecycle changes invalidate an existing recipient token permanently. Restoring
-- a person requires an explicit new QR issue; the old paper cannot revive.
create function portal_private.inventory_revoke_unavailable(p_project uuid,p_learner uuid,p_actor uuid) returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare old public.portal_inventory_recipient_qr;q public.portal_inventory_recipient_qr;request uuid;receipt jsonb;begin
 select * into old from public.portal_inventory_recipient_qr where project_id=p_project and learner_id=p_learner and active for update;
 if not found then return;end if;
 update public.portal_inventory_recipient_qr set active=false,revision=revision+1,updated_by=p_actor,updated_at=statement_timestamp() where project_id=p_project and learner_id=p_learner returning * into q;
 request:=gen_random_uuid();receipt:=jsonb_build_object('contractVersion','smart-inventory-1','projectId',p_project,'actorId',p_actor,'requestId',request,'entity','recipient','id',p_learner,'revision',q.revision,'qrToken',null);
 insert into public.portal_inventory_requests(id,project_id,actor_id,command,receipt) values(request,p_project,p_actor,jsonb_build_object('type','recipientUnavailable','learnerId',p_learner),receipt);
 perform portal_private.inventory_audit_record(p_project,p_actor,request,'recipient',p_learner,q.revision,'recipientUnavailable','수령인 비활성 또는 삭제',to_jsonb(old),to_jsonb(q));
 perform portal_private.inventory_bump(p_project);
end;$$;
create function portal_private.inventory_learner_changed() returns trigger language plpgsql security definer set search_path='' set row_security=on as $$
begin
 if new.entity='learner' and new.data->>'status'<>'active' then perform portal_private.inventory_revoke_unavailable(new.project_id,new.id,new.updated_by);end if;return new;
end;$$;
create trigger inventory_learner_changed after update on public.portal_operations_records for each row execute function portal_private.inventory_learner_changed();
create function portal_private.inventory_lifecycle_changed() returns trigger language plpgsql security definer set search_path='' set row_security=on as $$
begin
 if new.kind='learner' and new.deleted then perform portal_private.inventory_revoke_unavailable(new.project_id,new.id,new.changed_by);end if;return new;
end;$$;
create trigger inventory_lifecycle_changed after insert or update on public.portal_people_lifecycle for each row execute function portal_private.inventory_lifecycle_changed();
create function public.portal_inventory_read_v1(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.inventory_read(p_project_id,p_expected_actor_id);$$;
create function public.portal_inventory_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.inventory_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
create function public.portal_inventory_resolve_v1(p_project_id uuid,p_expected_actor_id uuid,p_kind text,p_value uuid) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.inventory_resolve(p_project_id,p_expected_actor_id,p_kind,p_value);$$;
do $$declare f record;entry boolean;original_role text:=current_user;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,10)='inventory_') or (n.nspname='public' and p.proname in ('portal_inventory_read_v1','portal_inventory_command_v1','portal_inventory_resolve_v1')) loop execute format('alter function %s owner to portal_foundation_executor',f.signature);end loop;
 set local role portal_foundation_executor;
 for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,10)='inventory_') or (n.nspname='public' and p.proname in ('portal_inventory_read_v1','portal_inventory_command_v1','portal_inventory_resolve_v1')) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  entry:=f.proname in ('inventory_can_read','inventory_legacy_read','inventory_read','inventory_command','inventory_resolve','portal_inventory_read_v1','portal_inventory_command_v1','portal_inventory_resolve_v1');
  if entry then execute format('grant execute on function %s to authenticated',f.signature);end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'inventory function ACL postcondition failed';end if;
 end loop;
 execute format('set local role %I',original_role);
end $$;
-- Realtime publishes only a monotonic invalidation counter, never the ledger,
-- recipient registry or audit. Subscription SELECT still obeys project RLS.
do $$begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='portal_inventory_revisions') then alter publication supabase_realtime add table public.portal_inventory_revisions;end if;
end $$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

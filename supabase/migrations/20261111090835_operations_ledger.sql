-- Editable program/learner/enrollment and inventory ledgers. No actual people or source rows seeded.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create table public.portal_operations_records (
 project_id uuid not null references public.portal_projects(id), entity text not null check(entity in ('program','learner','enrollment','item','purchase','movement')),
 id uuid not null, data jsonb not null, revision integer not null check(revision between 1 and 1000000),
 updated_at timestamptz not null default statement_timestamp(),updated_by uuid not null references auth.users(id),
 primary key(project_id,entity,id)
);
create index operations_records_actor on public.portal_operations_records(updated_by);
create unique index operations_program_source on public.portal_operations_records(project_id,(data->>'sourceId')) where entity='program' and data->>'sourceId' is not null;
create unique index operations_learner_number on public.portal_operations_records(project_id,(data->>'institutionNumber')) where entity='learner';
create unique index operations_enrollment_active on public.portal_operations_records(project_id,(data->>'programId'),(data->>'learnerId')) where entity='enrollment' and data->>'status'='active';
create index operations_enrollment_program on public.portal_operations_records(project_id,(data->>'programId')) where entity='enrollment';
create index operations_enrollment_learner on public.portal_operations_records(project_id,(data->>'learnerId')) where entity='enrollment';
create index operations_movement_item on public.portal_operations_records(project_id,(data->>'itemId')) where entity='movement';
create index operations_purchase_lines on public.portal_operations_records using gin(data jsonb_path_ops) where entity='purchase';

create table public.portal_operations_requests (
 id uuid primary key,project_id uuid not null references public.portal_projects(id),actor_id uuid not null references auth.users(id),
 command jsonb not null,receipt jsonb not null,created_at timestamptz not null default statement_timestamp()
);
create index operations_requests_project on public.portal_operations_requests(project_id,created_at);
create index operations_requests_actor on public.portal_operations_requests(actor_id);
create table public.portal_operations_audit (
 project_id uuid not null,entity text not null,id uuid not null,revision integer not null,data jsonb not null,
 actor_id uuid not null references auth.users(id),request_id uuid not null references public.portal_operations_requests(id) deferrable initially deferred,
 created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,entity,id,revision),foreign key(project_id,entity,id) references public.portal_operations_records(project_id,entity,id)
);
create index operations_audit_actor on public.portal_operations_audit(actor_id);
create index operations_audit_request on public.portal_operations_audit(request_id);
do $$ declare n text;begin foreach n in array array['records','requests','audit'] loop
 execute format('alter table public.portal_operations_%I enable row level security',n);
 execute format('revoke all on public.portal_operations_%I from public,anon,authenticated,service_role',n);
 execute format('grant select,insert on public.portal_operations_%I to portal_foundation_executor',n);
 execute format('create policy operations_executor on public.portal_operations_%I to portal_foundation_executor using(portal_private.foundation_operator(project_id)) with check(portal_private.foundation_operator(project_id))',n);
 end loop;end $$;
grant update(data,revision,updated_at,updated_by) on public.portal_operations_records to portal_foundation_executor;

create function portal_private.ops_keys(p jsonb,ks text[]) returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
 if jsonb_typeof(p) is distinct from 'object' then return false;end if;
 return (select count(*) from jsonb_object_keys(p))=cardinality(ks) and not exists(select 1 from unnest(ks) k where not p?k);
end;$$;
create function portal_private.ops_text(p jsonb,n integer,required boolean default false) returns boolean language sql immutable security invoker set search_path='' as $$
 select jsonb_typeof(p)='string' and length(p#>>'{}')<=n and (not required or length(trim(p#>>'{}'))>0) and (p#>>'{}') !~ '[\x00-\x08\x0b\x0c\x0e-\x1f]';
$$;
create function portal_private.ops_integer(p jsonb,lo numeric,hi numeric) returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare v numeric;begin
 if jsonb_typeof(p) is distinct from 'number' then return false;end if;
 v:=(p#>>'{}')::numeric;return v between lo and hi and v=trunc(v);
 exception when others then return false;end;$$;
create function portal_private.ops_uuid(p jsonb) returns boolean language sql immutable security invoker set search_path='' as $$
 select jsonb_typeof(p)='string' and (p#>>'{}') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
$$;
create function portal_private.ops_date(p jsonb,blank boolean default false) returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare t text;begin
 if jsonb_typeof(p) is distinct from 'string' then return false;end if;t:=p#>>'{}';
 if blank and t='' then return true;end if;
 return t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and t between '1900-01-01' and '2200-12-31' and to_char(t::date,'YYYY-MM-DD')=t;
 exception when others then return false;end;$$;
create function portal_private.ops_data(e text,p jsonb) returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare l jsonb;total numeric:=0;begin
 if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>32768 then return false;end if;
 if e='program' then
  if not portal_private.ops_keys(p,array['sourceId','title','category','academicYear','semester','weekday','startTime','endTime','room','active','scheduleMode','sessionDates','capacity','instructorName','notes']) then return false;end if;
  if not coalesce((p->'sourceId'='null'::jsonb or portal_private.ops_text(p->'sourceId',160,true)) and portal_private.ops_text(p->'title',160,true) and portal_private.ops_text(p->'category',80) and portal_private.ops_integer(p->'academicYear',1900,2200) and portal_private.ops_integer(p->'semester',1,2) and portal_private.ops_integer(p->'weekday',1,5) and portal_private.ops_text(p->'startTime',5,true) and portal_private.ops_text(p->'endTime',5,true) and (p->>'startTime') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and (p->>'endTime') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and p->>'startTime'<p->>'endTime' and portal_private.ops_text(p->'room',120) and jsonb_typeof(p->'active')='boolean' and p->>'scheduleMode' in ('weekly','specific_dates') and (p->'capacity'='null'::jsonb or portal_private.ops_integer(p->'capacity',1,1000000)) and portal_private.ops_text(p->'instructorName',120) and portal_private.ops_text(p->'notes',1000),false) then return false;end if;
  if jsonb_typeof(p->'sessionDates') is distinct from 'array' then return false;end if;
  if jsonb_array_length(p->'sessionDates')>500 or (p->>'scheduleMode'='weekly' and jsonb_array_length(p->'sessionDates')<>0) or (p->>'scheduleMode'='specific_dates' and jsonb_array_length(p->'sessionDates')=0) then return false;end if;
  if exists(select 1 from jsonb_array_elements(p->'sessionDates') x where not coalesce(portal_private.ops_date(x),false)) or (select count(*) from jsonb_array_elements(p->'sessionDates'))<>(select count(distinct x) from jsonb_array_elements(p->'sessionDates') x) then return false;end if;
 elsif e='learner' then
  if not portal_private.ops_keys(p,array['institutionNumber','name','phone','guardianName','guardianPhone','status','notes']) or not coalesce(portal_private.ops_text(p->'institutionNumber',64) and portal_private.ops_text(p->'name',120,true) and portal_private.ops_text(p->'phone',80) and portal_private.ops_text(p->'guardianName',120) and portal_private.ops_text(p->'guardianPhone',80) and p->>'status' in ('active','inactive') and portal_private.ops_text(p->'notes',1000),false) then return false;end if;
 elsif e='enrollment' then
  if not portal_private.ops_keys(p,array['programId','learnerId','assignedFrom','assignedTo','status','notes']) or not coalesce(portal_private.ops_uuid(p->'programId') and portal_private.ops_uuid(p->'learnerId') and portal_private.ops_date(p->'assignedFrom',true) and portal_private.ops_date(p->'assignedTo',true) and (p->>'assignedFrom'='' or p->>'assignedTo'='' or p->>'assignedFrom'<=p->>'assignedTo') and p->>'status' in ('active','waitlisted','withdrawn') and portal_private.ops_text(p->'notes',1000),false) then return false;end if;
 elsif e='item' then
  if not portal_private.ops_keys(p,array['name','spec','unit','kind','location','minimumQuantity','active','notes']) or not coalesce(portal_private.ops_text(p->'name',200,true) and portal_private.ops_text(p->'spec',200) and portal_private.ops_text(p->'unit',30,true) and p->>'kind' in ('consumable','loan') and portal_private.ops_text(p->'location',120) and portal_private.ops_integer(p->'minimumQuantity',0,1000000) and jsonb_typeof(p->'active')='boolean' and portal_private.ops_text(p->'notes',1000),false) then return false;end if;
 elsif e='purchase' then
  if not portal_private.ops_keys(p,array['date','vendor','documentType','evidenceId','reference','lines','notes']) or not coalesce(portal_private.ops_date(p->'date') and portal_private.ops_text(p->'vendor',200) and p->>'documentType' in ('receipt','statement','manual') and (p->'evidenceId'='null'::jsonb or portal_private.ops_uuid(p->'evidenceId')) and portal_private.ops_text(p->'reference',160) and portal_private.ops_text(p->'notes',1000),false) then return false;end if;
  if jsonb_typeof(p->'lines') is distinct from 'array' then return false;end if;
  if jsonb_array_length(p->'lines') not between 1 and 100 then return false;end if;
  for l in select value from jsonb_array_elements(p->'lines') loop
   if not portal_private.ops_keys(l,array['itemId','quantity','unitPrice']) or not coalesce(portal_private.ops_uuid(l->'itemId') and portal_private.ops_integer(l->'quantity',1,1000000) and portal_private.ops_integer(l->'unitPrice',0,10000000000),false) then return false;end if;
   total:=total+(l->>'quantity')::numeric*(l->>'unitPrice')::numeric;
  end loop;
  if total>9007199254740991 then return false;end if;
 elsif e='movement' then
  if not portal_private.ops_keys(p,array['date','itemId','learnerId','kind','quantity','reason']) or not coalesce(portal_private.ops_date(p->'date') and portal_private.ops_uuid(p->'itemId') and (p->'learnerId'='null'::jsonb or portal_private.ops_uuid(p->'learnerId')) and p->>'kind' in ('issue','return','adjust') and portal_private.ops_integer(p->'quantity',-1000000,1000000) and (p->>'quantity')::numeric<>0 and ((p->>'kind'='adjust') or (p->>'quantity')::numeric>0) and portal_private.ops_text(p->'reason',1000,true) and (p->>'kind'='adjust' or portal_private.ops_uuid(p->'learnerId')),false) then return false;end if;
 else return false;end if;
 return true;
 exception when others then return false;end;$$;

create function portal_private.ops_record(p public.portal_operations_records) returns jsonb language sql immutable security invoker set search_path='' as $$
 select jsonb_build_object('id',p.id,'revision',p.revision,'data',p.data,'updatedAt',p.updated_at,'updatedBy',p.updated_by);
$$;
create function portal_private.ops_stock_valid(p_project uuid) returns boolean language plpgsql stable security invoker set search_path='' set row_security=on as $$
begin
 -- Global project serialization makes a whole-ledger check safe for edits too.
 -- Nothing is deleted: editing old receipts/movements must not produce negative stock.
 if exists(
  with deltas as (
   select (l->>'itemId')::uuid as item,(l->>'quantity')::numeric as q from public.portal_operations_records r cross join lateral jsonb_array_elements(r.data->'lines') l where r.project_id=p_project and r.entity='purchase'
   union all select (data->>'itemId')::uuid,case data->>'kind' when 'issue' then -(data->>'quantity')::numeric else (data->>'quantity')::numeric end from public.portal_operations_records where project_id=p_project and entity='movement'
  ) select 1 from deltas group by item having sum(q)<0 or sum(q)>9007199254740991
 ) then return false;end if;
 -- A return must be for a loan item and cannot exceed this learner's issues.
 if exists(
  select 1 from public.portal_operations_records m left join public.portal_operations_records i on i.project_id=m.project_id and i.entity='item' and i.id=(m.data->>'itemId')::uuid
  where m.project_id=p_project and m.entity='movement' and m.data->>'kind'='return' and (i.id is null or i.data->>'kind'<>'loan' or m.data->'learnerId'='null'::jsonb)
 ) then return false;end if;
 if exists(
  select 1 from public.portal_operations_records m join public.portal_operations_records i on i.project_id=m.project_id and i.entity='item' and i.id=(m.data->>'itemId')::uuid
  where m.project_id=p_project and m.entity='movement' and i.data->>'kind'='loan' and m.data->>'kind' in ('issue','return')
  group by m.data->>'itemId',m.data->>'learnerId'
  having sum(case m.data->>'kind' when 'issue' then (m.data->>'quantity')::numeric else -(m.data->>'quantity')::numeric end)<0
 ) then return false;end if;
 return true;
end;$$;

create function portal_private.ops_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a uuid:=portal_private.foundation_actor();r jsonb;member_role text;begin
 if a is null or a is distinct from p_expected_actor_id then raise exception using errcode='42501',message='operations operator required';end if;
 select role into member_role from public.portal_memberships where project_id=p_project_id and user_id=a for share;
 if member_role is null or member_role not in ('coordinator','developer','reviewer') then raise exception using errcode='42501',message='operations membership required';end if;
 perform 1 from public.portal_foundation_operators where project_id=p_project_id and user_id=a for share;
 if not found then raise exception using errcode='42501',message='operations operator required';end if;
 perform pg_advisory_xact_lock_shared(hashtextextended(p_project_id::text,0));
 if (select count(*) from public.portal_operations_records where project_id=p_project_id)>50000 then raise exception using errcode='54000',message='operations ledger exceeds snapshot limit';end if;
 select jsonb_build_object('contractVersion','operations-ledger-1','projectId',p_project_id,'role','operator',
 'programs',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.data->>'academicYear',t.data->>'semester',t.data->>'weekday',t.data->>'startTime',t.id) filter(where t.entity='program'),'[]'::jsonb),
 'learners',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.data->>'name',t.id) filter(where t.entity='learner'),'[]'::jsonb),
 'enrollments',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.updated_at,t.id) filter(where t.entity='enrollment'),'[]'::jsonb),
 'items',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.data->>'name',t.id) filter(where t.entity='item'),'[]'::jsonb),
 'purchases',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.data->>'date' desc,t.id) filter(where t.entity='purchase'),'[]'::jsonb),
 'movements',coalesce(jsonb_agg(portal_private.ops_record(t) order by t.data->>'date' desc,t.id) filter(where t.entity='movement'),'[]'::jsonb)) into r from public.portal_operations_records t where project_id=p_project_id;
 return r;
end;$$;

create function portal_private.ops_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
 a uuid:=portal_private.foundation_actor();member_role text;prior public.portal_operations_requests;old public.portal_operations_records;
 entity_name text;doc uuid;expected integer;body jsonb;v jsonb;row_data public.portal_operations_records;receipt jsonb;count_imported integer:=0;program_row public.portal_operations_records;learner_row public.portal_operations_records;item_row public.portal_operations_records;source text;
begin
 if a is null or a is distinct from p_expected_actor_id or p_project_id is null or p_request_id is null then raise exception using errcode='42501',message='operations authentication changed';end if;
 select role into member_role from public.portal_memberships where project_id=p_project_id and user_id=a for share;
 if member_role is null or member_role not in ('coordinator','developer','reviewer') then raise exception using errcode='42501',message='operations membership required';end if;
 perform 1 from public.portal_foundation_operators where project_id=p_project_id and user_id=a for share;
 if not found then raise exception using errcode='42501',message='operations operator required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,0));
 if jsonb_typeof(p_command) is distinct from 'object' or jsonb_typeof(p_command->'type') is distinct from 'string' or octet_length(p_command::text)>1048576 then raise exception using errcode='22023',message='invalid operations command';end if;
 select * into prior from public.portal_operations_requests where id=p_request_id;
 if found then
  if prior.project_id<>p_project_id or prior.actor_id<>a or prior.command<>p_command then raise exception using errcode='40001',message='operations request identity reused';end if;
  return prior.receipt;
 end if;
 if p_command->>'type'='importPrograms' then
  if not portal_private.ops_keys(p_command,array['type','programs']) or jsonb_typeof(p_command->'programs') is distinct from 'array' then raise exception using errcode='22023',message='invalid program import';end if;
  if jsonb_array_length(p_command->'programs') not between 1 and 1000 then raise exception using errcode='22023',message='invalid program import size';end if;
  if (select count(*) from jsonb_array_elements(p_command->'programs'))<>(select count(distinct x->>'sourceId') from jsonb_array_elements(p_command->'programs') x) then raise exception using errcode='22023',message='duplicate program import source';end if;
  for body in select value from jsonb_array_elements(p_command->'programs') loop
   if not portal_private.ops_data('program',body) or body->'sourceId'='null'::jsonb then raise exception using errcode='22023',message='invalid source program';end if;
   if not exists(select 1 from public.portal_operations_records where project_id=p_project_id and entity='program' and data->>'sourceId'=body->>'sourceId') then
    insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by) values(p_project_id,'program',gen_random_uuid(),body,1,a) returning * into row_data;
    insert into public.portal_operations_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project_id,'program',row_data.id,1,body,a,p_request_id);
    count_imported:=count_imported+1;
   end if;
  end loop;
  receipt:=jsonb_build_object('contractVersion','operations-ledger-1','requestId',p_request_id,'id',null,'revision',null,'importedCount',count_imported);
 elsif p_command->>'type'='save' then
  if octet_length(p_command::text)>524288 or not portal_private.ops_keys(p_command,array['type','entity','id','expectedRevision','data']) or jsonb_typeof(p_command->'entity') is distinct from 'string' or not coalesce(portal_private.ops_integer(p_command->'expectedRevision',0,999999),false) or not coalesce(portal_private.ops_uuid(p_command->'id'),false) then raise exception using errcode='22023',message='invalid operations save';end if;
  entity_name:=p_command->>'entity';doc:=(p_command->>'id')::uuid;expected:=(p_command->>'expectedRevision')::integer;body:=p_command->'data';
  if not portal_private.ops_data(entity_name,body) then raise exception using errcode='22023',message='invalid operations data';end if;
  select * into old from public.portal_operations_records where project_id=p_project_id and entity=entity_name and id=doc for update;
  if (expected=0 and found) or (expected>0 and (not found or old.revision<>expected)) then raise exception using errcode='40001',message='operations revision conflict';end if;
  if entity_name='program' then
   if expected>0 and old.data->'sourceId' is distinct from body->'sourceId' then raise exception using errcode='23514',message='source identity is immutable';end if;
   if body->'capacity'<>'null'::jsonb and (select count(*) from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and data->>'programId'=doc::text and data->>'status'='active')>(body->>'capacity')::integer then raise exception using errcode='23514',message='program capacity below active enrollment';end if;
  elsif entity_name='learner' then
   if expected=0 then
    if body->>'institutionNumber'<>'' then raise exception using errcode='23514',message='new learner number is server assigned';end if;
    body:=jsonb_set(body,'{institutionNumber}',to_jsonb('HSL-'||replace(doc::text,'-','')));
   elsif old.data->>'institutionNumber' is distinct from body->>'institutionNumber' then raise exception using errcode='23514',message='learner number is immutable';end if;
  elsif entity_name='enrollment' then
   select * into program_row from public.portal_operations_records where project_id=p_project_id and entity='program' and id=(body->>'programId')::uuid;
   select * into learner_row from public.portal_operations_records where project_id=p_project_id and entity='learner' and id=(body->>'learnerId')::uuid;
   if program_row.id is null or learner_row.id is null then raise exception using errcode='23514',message='enrollment references unavailable';end if;
   if body->>'status' in ('active','waitlisted') and (not (program_row.data->>'active')::boolean or learner_row.data->>'status'<>'active') then raise exception using errcode='23514',message='inactive program or learner';end if;
   if body->>'status'='active' and exists(select 1 from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and id<>doc and data->>'programId'=body->>'programId' and data->>'learnerId'=body->>'learnerId' and data->>'status'='active') then raise exception using errcode='23514',message='duplicate active enrollment';end if;
   if body->>'status'='active' and program_row.data->'capacity'<>'null'::jsonb and (select count(*) from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and id<>doc and data->>'programId'=body->>'programId' and data->>'status'='active')>=(program_row.data->>'capacity')::integer then raise exception using errcode='23514',message='program capacity reached';end if;
  elsif entity_name='item' then
   if expected>0 and old.data->>'kind'<>body->>'kind' and exists(select 1 from public.portal_operations_records where project_id=p_project_id and entity='movement' and data->>'itemId'=doc::text) then raise exception using errcode='23514',message='item kind with movements is immutable';end if;
  elsif entity_name='purchase' then
   if body->'evidenceId'<>'null'::jsonb and not exists(select 1 from public.portal_foundation_items where project_id=p_project_id and id=(body->>'evidenceId')::uuid) then raise exception using errcode='23514',message='purchase evidence unavailable';end if;
   for v in select value from jsonb_array_elements(body->'lines') loop
    select * into item_row from public.portal_operations_records where project_id=p_project_id and entity='item' and id=(v->>'itemId')::uuid;
    if item_row.id is null then raise exception using errcode='23514',message='purchase item unavailable';end if;
   end loop;
  elsif entity_name='movement' then
   select * into item_row from public.portal_operations_records where project_id=p_project_id and entity='item' and id=(body->>'itemId')::uuid;
   if item_row.id is null or (body->>'kind'='issue' and not (item_row.data->>'active')::boolean) then raise exception using errcode='23514',message='movement item unavailable';end if;
   if body->'learnerId'<>'null'::jsonb and not exists(select 1 from public.portal_operations_records where project_id=p_project_id and entity='learner' and id=(body->>'learnerId')::uuid and (body->>'kind'<>'issue' or data->>'status'='active')) then raise exception using errcode='23514',message='movement learner unavailable';end if;
   if item_row.data->>'kind'='loan' and body->>'kind' in ('issue','return') and body->'learnerId'='null'::jsonb then raise exception using errcode='23514',message='loan learner required';end if;
  end if;
  if expected=0 then
   insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by) values(p_project_id,entity_name,doc,body,1,a) returning * into row_data;
  else
   update public.portal_operations_records set data=body,revision=revision+1,updated_at=statement_timestamp(),updated_by=a where project_id=p_project_id and entity=entity_name and id=doc returning * into row_data;
  end if;
  if entity_name in ('purchase','movement','item') and not portal_private.ops_stock_valid(p_project_id) then raise exception using errcode='23514',message='invalid stock or loan balance';end if;
  insert into public.portal_operations_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project_id,entity_name,doc,row_data.revision,body,a,p_request_id);
  receipt:=jsonb_build_object('contractVersion','operations-ledger-1','requestId',p_request_id,'id',doc,'revision',row_data.revision,'importedCount',0);
 else raise exception using errcode='22023',message='unknown operations command';end if;
 insert into public.portal_operations_requests(id,project_id,actor_id,command,receipt) values(p_request_id,p_project_id,a,p_command,receipt);
 return receipt;
 exception when unique_violation then raise exception using errcode='40001',message='operations identity conflict';
end;$$;

create function public.portal_operations_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.ops_read(p_project_id,p_expected_actor_id);$$;
create function public.portal_operations_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.ops_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
-- Assign every new helper to the existing non-login executor, remove default
-- PUBLIC/service privileges, and expose only the two checked RPC entrypoints.
do $$ declare f record;is_entry boolean;original_role text:=current_user;begin
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,4)='ops_') or (n.nspname='public' and p.proname in ('portal_operations_read','portal_operations_command')) loop
  execute format('alter function %s owner to portal_foundation_executor',f.signature);
 end loop;
 set local role portal_foundation_executor;
 for f in select p.oid,p.oid::regprocedure as signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,4)='ops_') or (n.nspname='public' and p.proname in ('portal_operations_read','portal_operations_command')) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  is_entry:=f.proname in ('ops_read','ops_command','portal_operations_read','portal_operations_command');
  if is_entry then execute format('grant execute on function %s to authenticated',f.signature);end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>is_entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'operations function ACL postcondition failed';end if;
 end loop;
 execute format('set local role %I',original_role);
end;$$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

begin;

-- One institutional request is the source document for one expenditure. The
-- inventory ledger remains the only writer of catalog, delivery and quantity.
create table portal_private.staff_purchase_executions (
  project_id uuid not null, case_id uuid not null, request_id uuid not null,
  channel text not null check(channel in ('online','offline')),
  revision integer not null default 1 check(revision>0),
  state text not null default 'requested' check(state in ('requested','paid','submitted','returned','approved','cancelled')),
  paid_on date, paid_by uuid references auth.users(id), paid_by_name text, payment_note text not null default '',
  preregistered_at timestamptz, preregistration text check(preregistration in ('before_delivery','retrospective')),
  preregistration_case_id uuid, preregistration_file_id uuid, receipt_file_id uuid, statement_file_id uuid,
  inspected_at timestamptz, photo_case_id uuid, photo_file_id uuid, placed_at timestamptz,
  location text not null default '', handoff_id uuid, reviewer_id uuid references auth.users(id), review_note text not null default '',
  primary key(project_id,case_id),
  foreign key(project_id,case_id) references portal_private.staff_workflow_cases(project_id,id),
  foreign key(project_id,handoff_id) references portal_private.staff_workflow_handoffs(project_id,id),
  foreign key(project_id,preregistration_case_id,preregistration_file_id) references portal_private.staff_workflow_files(project_id,case_id,id),
  foreign key(project_id,photo_case_id,photo_file_id) references portal_private.staff_workflow_files(project_id,case_id,id),
  check((state in ('requested','cancelled'))=(paid_on is null)),
  check((preregistered_at is null)=(preregistration is null)),
  check((inspected_at is null)=(photo_file_id is null) and (photo_case_id is null)=(photo_file_id is null))
);
create unique index staff_purchase_active_request on portal_private.staff_purchase_executions(project_id,request_id) where state<>'cancelled';
create index staff_purchase_finance_queue on portal_private.staff_purchase_executions(project_id,state,reviewer_id);
create index staff_purchase_handoff on portal_private.staff_purchase_executions(project_id,handoff_id) where handoff_id is not null;
create table portal_private.staff_purchase_orders (
  project_id uuid not null, case_id uuid not null, order_id uuid not null, item_id uuid not null,
  primary key(project_id,case_id,order_id),
  foreign key(project_id,case_id) references portal_private.staff_purchase_executions(project_id,case_id),
  foreign key(project_id,item_id) references public.portal_inventory_item_numbers(project_id,item_id)
);
create index staff_purchase_order_item on portal_private.staff_purchase_orders(project_id,item_id);
create table portal_private.staff_purchase_events (
  project_id uuid not null, case_id uuid not null, revision integer not null, actor_id uuid not null references auth.users(id),
  actor_name text not null, request_key uuid not null, fingerprint bytea not null, action text not null
    check(action in ('link','replace','cancel','pay','preregister','inspect','place','submit','return','approve')),
  note text not null default '', facts jsonb not null default '{}', at timestamptz not null default statement_timestamp(),
  primary key(project_id,case_id,revision), unique(project_id,actor_id,request_key),
  foreign key(project_id,case_id) references portal_private.staff_purchase_executions(project_id,case_id)
);
alter table portal_private.staff_purchase_executions enable row level security;
alter table portal_private.staff_purchase_orders enable row level security;
alter table portal_private.staff_purchase_events enable row level security;
revoke all on portal_private.staff_purchase_executions,portal_private.staff_purchase_orders,portal_private.staff_purchase_events
  from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_purchase_executions,portal_private.staff_purchase_orders,portal_private.staff_purchase_events to portal_foundation_executor;
grant delete on portal_private.staff_purchase_orders to portal_foundation_executor;
grant update(request_id,channel,revision,state,paid_on,paid_by,paid_by_name,payment_note,preregistered_at,preregistration,preregistration_case_id,preregistration_file_id,receipt_file_id,statement_file_id,inspected_at,photo_case_id,photo_file_id,
  placed_at,location,handoff_id,reviewer_id,review_note) on portal_private.staff_purchase_executions to portal_foundation_executor;
create policy staff_purchase_executor on portal_private.staff_purchase_executions for all to portal_foundation_executor using(true) with check(true);
create policy staff_purchase_order_executor on portal_private.staff_purchase_orders to portal_foundation_executor using(true) with check(true);
create policy staff_purchase_event_read on portal_private.staff_purchase_events for select to portal_foundation_executor using(true);
create policy staff_purchase_event_append on portal_private.staff_purchase_events for insert to portal_foundation_executor
  with check(actor_id=(select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
grant trigger on portal_private.staff_duty_tasks to portal_foundation_executor;
set local role portal_foundation_executor;

-- A role is resolved only from current institution membership and page access.
create function portal_private.staff_purchase_finance(p_project uuid,p_user uuid)
returns boolean language sql volatile security invoker set search_path='' set row_security=on as $$
  select exists(select from portal_private.staff_duty_people(p_project,p_user) p where p.team='행정팀' or exists(
    select from public.portal_memberships m join public.portal_foundation_operators o using(project_id,user_id)
    where (m.project_id,m.user_id)=(p_project,p_user) and m.role='coordinator' and o.can_approve));
$$;

-- Resolve the same original order in order-list precedence: live intent,
-- saved closure, historical receipt header. Do not derive stock from a memo.
create function portal_private.staff_purchase_document_lines(p_project uuid,p_request uuid)
returns table(request_id uuid,order_id uuid,item_id uuid,item_name text,quantity integer,line_no integer,line_count integer,
  requested_on date,requester text,category text,requested_quantity integer,unit_price bigint,vendor text)
language sql stable security invoker set search_path='' set row_security=on as $$
  with notes as (
    select i.note,1 priority,i.item_id as expected_item,null::uuid as expected_order,null::uuid as receipt_id,null::jsonb as receipt_lines
      from public.portal_inventory_reorder_intents i where i.project_id=p_project and i.status='ordered'
    union all
    select c.order_note,2,c.item_id,c.order_id,null::uuid,null::jsonb from public.portal_inventory_closed_orders c where c.project_id=p_project
    union all
    select r.data->>'notes',3,null::uuid,null::uuid,r.id,r.data->'lines' from public.portal_operations_records r
      where r.project_id=p_project and r.entity='purchase' and left(r.data->>'notes',10) in ('HEDU-PO/1 ','HEDU-PO!1 ')
  ), parsed as materialized (
    select portal_private.inventory_po_terms(n.note) as t,n.* from notes n
  ), orders as (
    select distinct on (t->>'id') t from parsed
    where t is not null and (expected_item is null or t->>'itemId'=expected_item::text)
      and (expected_order is null or t->>'id'=expected_order::text)
      and (receipt_id is null or (left(receipt_id::text,28)=left(t->>'id',28) and receipt_id::text<>t->>'id'
        and jsonb_typeof(receipt_lines)='array' and jsonb_array_length(receipt_lines)>0
        and not exists(select from jsonb_array_elements(receipt_lines) l where l->>'itemId' is distinct from t->>'itemId')))
    order by t->>'id',priority,note
  ), valid as materialized (
    select t,t->'request' r from orders where portal_private.ops_uuid(t->'request'->'id')
      and (p_request is null or t->'request'->>'id'=p_request::text)
      and portal_private.ops_integer(t->'request'->'lineNo',1,1000000) and portal_private.ops_integer(t->'request'->'lineCount',1,1000000)
      and portal_private.ops_date(t->'request'->'requestedOn') and portal_private.ops_text(t->'request'->'requester',100,true)
      and t->'request'->>'category' in ('소모성물품','사무용품','비품','기타')
      and portal_private.ops_integer(t->'request'->'quantity',1,1000000) and portal_private.ops_integer(t->'request'->'unitPrice',0,9007199254740991)
      and portal_private.ops_text(t->'request'->'vendor',200,true)
  )
  select (r->>'id')::uuid,(t->>'id')::uuid,(t->>'itemId')::uuid,
    coalesce(nullif(t->>'itemName',''),nullif(i.data->>'name',''),'품목'),(t->>'quantity')::integer,
    (r->>'lineNo')::integer,(r->>'lineCount')::integer,(r->>'requestedOn')::date,r->>'requester',r->>'category',
    (r->>'quantity')::integer,(r->>'unitPrice')::bigint,r->>'vendor'
    from valid left join public.portal_operations_records i on i.project_id=p_project and i.entity='item' and i.id=(t->>'itemId')::uuid;
$$;

create function portal_private.staff_purchase_stock(p_project uuid,p_case uuid,p_request uuid)
returns table(lines jsonb,ready boolean,received_any boolean)
language sql stable security invoker set search_path='' set row_security=on as $$
  with originals as materialized (select * from portal_private.staff_purchase_document_lines(p_project,p_request)),
  status as (
    select o.order_id,o.item_id,d.item_name,d.quantity,d.line_no,d.line_count,
      portal_private.inventory_po_received(p_project,o.order_id,o.item_id) as received, c.order_id is not null as closed
    from portal_private.staff_purchase_orders o left join originals d on (d.order_id,d.item_id)=(o.order_id,o.item_id)
    left join public.portal_inventory_closed_orders c on (c.project_id,c.order_id,c.item_id)=(p_project,o.order_id,o.item_id)
    where (o.project_id,o.case_id)=(p_project,p_case)
  )
  select coalesce(jsonb_agg(jsonb_build_object('orderId',order_id,'itemId',item_id,'itemName',item_name,
        'quantity',quantity,'received',received,'closed',closed) order by line_no,order_id) filter(where quantity is not null),'[]'),
    coalesce(count(*)>0 and count(*)=count(quantity) and count(*)=(select count(*) from originals)
      and sum(received)>0 and bool_and(received=quantity or (closed and received between 0 and quantity)),false),
    coalesce(sum(received)>0,false) from status;
$$;

create function portal_private.staff_purchase_requests(p_project uuid,p_actor uuid,p_query text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare out_ jsonb;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  perform portal_private.inventory_lock(p_project,p_actor,false);
  if char_length(coalesce(p_query,''))>200 then raise exception using errcode='22023',message='staff_purchase_invalid'; end if;
  with grouped as (
    select d.request_id,min(d.item_name) as first_name,min(d.requested_on) as day,max(d.line_count) as n,count(*) as actual
    from portal_private.staff_purchase_document_lines(p_project,null) d
    where not exists(select from portal_private.staff_purchase_executions x where (x.project_id,x.request_id)=(p_project,d.request_id) and x.state<>'cancelled')
    group by d.request_id having min(d.line_count)=max(d.line_count) and count(distinct d.line_no)=count(*) and max(d.line_no)<=max(d.line_count)
      and min(d.requested_on)=max(d.requested_on) and min(d.requester)=max(d.requester) and min(d.category)=max(d.category)
      and (coalesce(btrim(p_query),'')='' or bool_or(strpos(lower(d.item_name),lower(btrim(p_query)))>0)
        or strpos(d.request_id::text,lower(btrim(p_query)))>0)
    order by day desc,d.request_id limit 50
  ) select coalesce(jsonb_agg(jsonb_build_object('requestId',request_id,'label',first_name||case when actual>1 then ' 외 '||(actual-1)::text||'건' else '' end,
    'requestedOn',day,'lineCount',n,'availableCount',actual) order by day desc,request_id),'[]') into out_ from grouped;
  return out_;
end;
$$;

create function portal_private.staff_purchase_handoff_choices(x portal_private.staff_purchase_executions,p_actor uuid)
returns table(id uuid) language sql volatile security invoker set search_path='' set row_security=on as $$
  with recursive corrections(id) as (
    select x.handoff_id where x.state='returned' and x.handoff_id is not null
    union select next.id from portal_private.staff_workflow_handoffs next join corrections old on old.id=next.replaces_id
      where (next.project_id,next.case_id)=(x.project_id,x.case_id)
  )
  select h.id from portal_private.staff_workflow_handoffs h
    where (h.project_id,h.case_id,h.sender_id)=(x.project_id,x.case_id,p_actor)
      and h.file_scope='case' and h.state in ('sent','accepted')
      and portal_private.staff_purchase_finance(x.project_id,h.recipient_id)
      and (x.handoff_id is null or (h.id<>x.handoff_id and h.id in (select id from corrections)))
      and exists(select from portal_private.staff_workflow_handoff_files hf where (hf.project_id,hf.handoff_id)=(h.project_id,h.id));
$$;

create function portal_private.staff_purchase_read(p_project uuid,p_actor uuid,p_case uuid,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a record; x portal_private.staff_purchase_executions%rowtype; t portal_private.staff_duty_tasks%rowtype;
  stock record; edit boolean; finance boolean; inventory boolean; events jsonb; ids jsonb; hands jsonb; details jsonb; form_ jsonb;
begin
  select * into strict a from portal_private.staff_duty_actor(p_project,p_actor,false);
  if (p_case is null)=(p_request is null) then raise exception using errcode='22023',message='staff_purchase_invalid'; end if;
  finance := portal_private.staff_purchase_finance(p_project,p_actor);
  inventory := portal_private.inventory_can_read(p_project);
  select * into x from portal_private.staff_purchase_executions e where e.project_id=p_project and (e.case_id=p_case or (e.request_id=p_request and e.state<>'cancelled'));
  if x.case_id is null and p_request is not null then
    return jsonb_build_object('execution',null,'canLink',inventory);
  end if;
  select * into t from portal_private.staff_duty_tasks d where (d.project_id,d.id)=(p_project,coalesce(x.case_id,p_case)) and d.deleted_at is null;
  if not found or not (portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,a.team,a.can_manage)
    or (x.case_id is not null and finance and (x.state='requested' or x.paid_by=p_actor or x.reviewer_id=p_actor))) then raise exception using errcode='42501',message='staff_purchase_unavailable'; end if;
  edit := t.assignee_id=p_actor or a.can_manage;
  if x.case_id is null then
    return jsonb_build_object('execution',null,'canLink',inventory and edit and exists(
      select from portal_private.staff_workflow_cases c where (c.project_id,c.id,c.status)=(p_project,t.id,'open')));
  end if;
  select * into strict stock from portal_private.staff_purchase_stock(p_project,x.case_id,x.request_id);
  select coalesce(jsonb_agg(jsonb_build_object('action',e.action,'actorName',e.actor_name,'at',e.at,'note',e.note) order by e.revision),'[]')
    into events from portal_private.staff_purchase_events e where (e.project_id,e.case_id)=(p_project,x.case_id);
  select coalesce(jsonb_agg(p.id order by p.name,p.id),'[]') into ids from portal_private.staff_duty_people(p_project) p
    where edit and x.state<>'cancelled' and p.id<>p_actor and portal_private.staff_purchase_finance(p_project,p.id);
  select coalesce(jsonb_agg(h.id),'[]') into hands from portal_private.staff_purchase_handoff_choices(x,p_actor) h where edit;
  -- Only the explicitly attached application travels to the responsible
  -- finance lane. No stock snapshot or unrelated purchase is granted.
  if x.state<>'cancelled' and (edit or finance or inventory) then
    select jsonb_build_object('requestedOn',min(d.requested_on),'lines',jsonb_agg(jsonb_build_object('itemName',d.item_name,
      'quantity',d.requested_quantity,'unitPrice',d.unit_price,'vendor',d.vendor) order by d.line_no))
      into form_ from portal_private.staff_purchase_document_lines(p_project,x.request_id) d
      join portal_private.staff_purchase_orders o on (o.project_id,o.case_id,o.item_id,o.order_id)=(p_project,x.case_id,d.item_id,d.order_id)
      having count(*)>0;
  end if;
  details := jsonb_build_object('caseId',x.case_id,'caseTitle',t.title,'requestId',x.request_id,'state',x.state,'channel',x.channel,'revision',x.revision,
    'paidOn',x.paid_on,'paymentNote',x.payment_note,'paidByName',x.paid_by_name,'preregisteredAt',x.preregistered_at,'preregistration',x.preregistration,
    'preregistrationFileId',x.preregistration_file_id,'receiptFileId',x.receipt_file_id,'statementFileId',x.statement_file_id,
    'inspectedAt',x.inspected_at,'photoFileId',x.photo_file_id,'placedAt',x.placed_at,'location',x.location,'handoffId',x.handoff_id,
    'reviewNote',x.review_note,'canEdit',edit,'canPay',finance and x.state='requested',
    'canReview',coalesce(finance and x.reviewer_id=p_actor and x.state='submitted',false),
    'canSubmit',edit and x.state in ('paid','returned') and x.placed_at is not null and stock.ready,
    'purchaseDocument',form_,'inventoryVisible',inventory,'lines',case when inventory and x.state<>'cancelled' then stock.lines else '[]'::jsonb end,
    'eligibleRecipientIds',ids,'eligibleHandoffIds',hands,'history',events);
  return jsonb_build_object('execution',details,'canLink',inventory and edit and x.state in ('requested','cancelled')
    and exists(select from portal_private.staff_workflow_cases c where (c.project_id,c.id,c.status)=(p_project,x.case_id,'open')));
end;
$$;

create function portal_private.staff_purchase_queue(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a record; out_ jsonb;
begin
  select * into strict a from portal_private.staff_duty_actor(p_project,p_actor,false);
  if not portal_private.staff_purchase_finance(p_project,p_actor) then return jsonb_build_object('cases','[]'::jsonb); end if;
  select coalesce(jsonb_agg(jsonb_build_object('caseId',x.case_id,'caseTitle',t.title,'requestId',x.request_id,'state',x.state,
      'canPay',x.state='requested','canReview',coalesce(x.state='submitted' and x.reviewer_id=p_actor,false))
      order by (x.state='submitted') desc,t.assigned_at,t.id),'[]') into out_
    from portal_private.staff_purchase_executions x join portal_private.staff_duty_tasks t
      on (t.project_id,t.id)=(x.project_id,x.case_id) where x.project_id=p_project and t.deleted_at is null
      and (x.state='requested' or (x.state='submitted' and x.reviewer_id=p_actor));
  return jsonb_build_object('cases',out_);
end;
$$;

-- Resolve a case material or an explicitly linked DOT original. A guessed
-- file UUID, a pending upload, another team’s private file and an ambiguous
-- UUID occurring in two source cases cannot become expenditure evidence.
create function portal_private.staff_purchase_material(p_project uuid,p_actor uuid,p_case uuid,p_file uuid,p_image boolean)
returns uuid language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare a record; sources uuid[];
begin
  select * into strict a from portal_private.staff_duty_actor(p_project,p_actor,false);
  select array_agg(f.case_id) into sources from portal_private.staff_workflow_files f
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(f.project_id,f.case_id)
    where f.project_id=p_project and f.id=p_file and f.kind='material' and f.committed_at is not null and t.deleted_at is null
      and (not p_image or f.mime in ('image/jpeg','image/png','image/webp'))
      and portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,a.team,a.can_manage)
      and (f.case_id=p_case or ((not p_image or a.can_manage or t.assignee_id=p_actor) and exists(select from portal_private.staff_workflow_dot_links l where
        (l.project_id,l.case_id,l.duty_id)=(p_project,p_case,f.case_id) and f.id=any(l.file_ids))));
  if cardinality(sources)=1 then return sources[1]; end if;
  return null;
end;
$$;

create function portal_private.staff_purchase_command(p_project uuid,p_actor uuid,p_request_key uuid,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  a record; scope_ record; x portal_private.staff_purchase_executions%rowtype;
  prior portal_private.staff_purchase_events%rowtype; h portal_private.staff_workflow_handoffs%rowtype;
  op text := cmd->>'op'; key_ uuid; doc uuid; target uuid; sender uuid; edit boolean; finance boolean;
  fp bytea := sha256(convert_to(cmd::text,'UTF8')); stock record; lines_ok boolean;
  file_id uuid; source_case uuid; receipt uuid; statement_ uuid; next_revision integer; fields text[];
  note_ text := ''; facts_ jsonb := '{}'; recorded timestamptz := statement_timestamp();
begin
  select * into strict a from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request_key is null or jsonb_typeof(cmd) is distinct from 'object' or portal_private.ops_uuid(cmd->'caseId') is not true then
    raise exception using errcode='22023',message='staff_purchase_invalid';
  end if;
  target:=(cmd->>'caseId')::uuid;
  select t.assignee_id into sender from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,target) and t.deleted_at is null;
  if not found then raise exception using errcode='42501',message='staff_purchase_unavailable'; end if;
  edit := sender=p_actor or a.can_manage;
  finance := portal_private.staff_purchase_finance(p_project,p_actor);
  select * into x from portal_private.staff_purchase_executions e where (e.project_id,e.case_id)=(p_project,target) for update;
  fields:=case op when 'link' then array['requestId','channel'] when 'replace' then array['requestId','channel','expectedRevision']
    when 'cancel' then array['expectedRevision','note'] when 'pay' then array['expectedRevision','paidOn','note']
    when 'preregister' then array['expectedRevision','documentFileId'] when 'inspect' then array['expectedRevision','photoFileId']
    when 'place' then array['expectedRevision','location'] when 'submit' then array['expectedRevision','handoffId','receiptFileId','statementFileId']
    when 'return' then array['expectedRevision','note'] when 'approve' then array['expectedRevision','note'] end;
  if fields is null or not portal_private.ops_keys(cmd,array['op','caseId']||fields)
    or (op<>'link' and (x.case_id is null or portal_private.ops_integer(cmd->'expectedRevision',1,2147483646) is not true)) then
    raise exception using errcode='22023',message='staff_purchase_invalid';
  end if;
  if (op in ('link','replace','cancel','preregister','inspect','place','submit') and not edit)
    or (op in ('pay','approve','return') and not finance)
    or (op in ('return','approve') and x.reviewer_id is distinct from p_actor) then
    raise exception using errcode='42501',message='staff_purchase_role_required';
  end if;
  select * into prior from portal_private.staff_purchase_events e where
    (e.project_id,e.actor_id,e.request_key)=(p_project,p_actor,p_request_key);
  if found then
    if prior.fingerprint<>fp then raise exception using errcode='40001',message='staff_purchase_revision_conflict'; end if;
    return jsonb_build_object('caseId',target,'requestId',prior.facts->'resultRequestId','revision',prior.revision);
  end if;
  if op in ('link','replace') then
    if portal_private.ops_uuid(cmd->'requestId') is not true or (cmd->>'channel' in ('online','offline')) is not true then
      raise exception using errcode='22023',message='staff_purchase_invalid';
    end if;
    perform portal_private.inventory_lock(p_project,p_actor,false);
    select * into strict scope_ from portal_private.staff_workflow_scope(p_project,p_actor,target,true);
    doc := (cmd->>'requestId')::uuid;
    if op='replace' then
      if x.revision<>(cmd->>'expectedRevision')::integer then raise exception using errcode='40001',message='staff_purchase_revision_conflict'; end if;
      if x.state not in ('requested','cancelled') then raise exception using errcode='22023',message='staff_purchase_payment_locked'; end if;
    end if;
    if (op='link' and x.case_id is not null) or exists(select from portal_private.staff_purchase_executions e
        where (e.project_id,e.request_id)=(p_project,doc) and e.case_id<>target and e.state<>'cancelled') then
      raise exception using errcode='40001',message='staff_purchase_already_linked';
    end if;
    select count(*)>0 and count(*)=min(d.line_count) and min(d.line_count)=max(d.line_count)
      and count(distinct d.line_no)=count(*) and min(d.line_no)=1 and max(d.line_no)=max(d.line_count)
      and min(d.requester)=max(d.requester) and min(d.requested_on)=max(d.requested_on) and min(d.category)=max(d.category)
      into lines_ok from portal_private.staff_purchase_document_lines(p_project,doc) d;
    if lines_ok is not true then raise exception using errcode='22023',message='staff_purchase_request_incomplete'; end if;
    if op='replace' then
      facts_:=jsonb_build_object('previousRequestId',x.request_id,'previousChannel',x.channel,'previousState',x.state);
      note_:=x.request_id::text||' ('||(case x.channel when 'online' then '온라인' else '오프라인' end)||') → '
        ||doc::text||' ('||(case cmd->>'channel' when 'online' then '온라인' else '오프라인' end)||')';
      delete from portal_private.staff_purchase_orders where (project_id,case_id)=(p_project,target);
      update portal_private.staff_purchase_executions set request_id=doc,channel=cmd->>'channel',state='requested',revision=revision+1
        where (project_id,case_id)=(p_project,target) returning * into x;
    else
      insert into portal_private.staff_purchase_executions(project_id,case_id,request_id,channel)
        values(p_project,target,doc,cmd->>'channel') returning * into x;
    end if;
    insert into portal_private.staff_purchase_orders(project_id,case_id,order_id,item_id)
      select p_project,target,d.order_id,d.item_id from portal_private.staff_purchase_document_lines(p_project,doc) d;
    facts_:=facts_||jsonb_build_object('requestId',doc,'channel',x.channel);
    next_revision:=x.revision;
  else
    if x.revision<>(cmd->>'expectedRevision')::integer then raise exception using errcode='40001',message='staff_purchase_revision_conflict'; end if;
    next_revision:=x.revision+1;
    if op in ('pay','return','approve','cancel') then
      if jsonb_typeof(cmd->'note') is distinct from 'string' or length(cmd->>'note')>2000 then
        raise exception using errcode='22023',message='staff_purchase_invalid'; end if;
      note_:=btrim(cmd->>'note');
    end if;
    if op='cancel' then
      if x.state<>'requested' then raise exception using errcode='22023',message='staff_purchase_payment_locked'; end if;
      if note_='' then raise exception using errcode='22023',message='staff_purchase_invalid'; end if;
      facts_:=jsonb_build_object('requestId',x.request_id,'channel',x.channel);
      update portal_private.staff_purchase_executions set state='cancelled' where (project_id,case_id)=(p_project,target);
    elsif op='pay' then
      -- Require the original application to still resolve to the very same
      -- item/order set when a human confirms the card charge.
      if exists(
        with current_lines as materialized (select d.order_id,d.item_id from portal_private.staff_purchase_document_lines(p_project,x.request_id) d),
        attached as (select o.order_id,o.item_id from portal_private.staff_purchase_orders o where (o.project_id,o.case_id)=(p_project,target))
        select from current_lines full join attached using(order_id,item_id)
         where current_lines.order_id is null or attached.order_id is null) then
        raise exception using errcode='22023',message='staff_purchase_request_incomplete';
      end if;
      if x.state<>'requested' or portal_private.ops_date(cmd->'paidOn') is not true
        or (cmd->>'paidOn')::date>(recorded at time zone 'Asia/Seoul')::date then
        raise exception using errcode='22023',message='staff_purchase_payment_invalid'; end if;
      update portal_private.staff_purchase_executions set state='paid',paid_on=(cmd->>'paidOn')::date,paid_by=p_actor,
        paid_by_name=a.name,payment_note=note_ where (project_id,case_id)=(p_project,target);
      select jsonb_build_object('paidOn',cmd->>'paidOn','requestId',x.request_id,'lines',
        jsonb_agg(jsonb_build_object('orderId',d.order_id,'itemId',d.item_id,'quantity',d.requested_quantity,
          'unitPrice',d.unit_price,'vendor',d.vendor) order by d.line_no)) into facts_
        from portal_private.staff_purchase_document_lines(p_project,x.request_id) d;
    elsif op in ('preregister','inspect','place','submit') then
      if x.state not in ('paid','returned') then raise exception using errcode='22023',message='staff_purchase_not_paid_or_editable'; end if;
      select * into strict stock from portal_private.staff_purchase_stock(p_project,target,x.request_id);
      if op='preregister' then
        if x.preregistered_at is not null or portal_private.ops_uuid(cmd->'documentFileId') is not true then
          raise exception using errcode='22023',message='staff_purchase_documents_required'; end if;
        file_id :=(cmd->>'documentFileId')::uuid;
        source_case:=portal_private.staff_purchase_material(p_project,p_actor,target,file_id,false);
        if source_case is null then raise exception using errcode='22023',message='staff_purchase_documents_required'; end if;
        update portal_private.staff_purchase_executions set preregistered_at=recorded,
          preregistration=case when stock.received_any then 'retrospective' else 'before_delivery' end,
          preregistration_case_id=source_case,preregistration_file_id=file_id where (project_id,case_id)=(p_project,target);
        facts_:=jsonb_build_object('documentCaseId',source_case,'documentFileId',file_id,'lines',stock.lines);
      elsif op='inspect' then
        if x.preregistered_at is null then raise exception using errcode='22023',message='staff_purchase_preregistration_required'; end if;
        if not stock.ready then raise exception using errcode='22023',message='staff_purchase_stock_incomplete'; end if;
        if portal_private.ops_uuid(cmd->'photoFileId') is not true then raise exception using errcode='22023',message='staff_purchase_photo_required'; end if;
        file_id:=(cmd->>'photoFileId')::uuid;
        source_case:=portal_private.staff_purchase_material(p_project,p_actor,target,file_id,true);
        if source_case is null or (source_case,file_id)=(x.preregistration_case_id,x.preregistration_file_id) then
          raise exception using errcode='22023',message='staff_purchase_photo_required'; end if;
        update portal_private.staff_purchase_executions set inspected_at=recorded,photo_case_id=source_case,photo_file_id=file_id
          where (project_id,case_id)=(p_project,target);
        facts_:=jsonb_build_object('photoCaseId',source_case,'photoFileId',file_id,'lines',stock.lines);
      elsif op='place' then
        if x.inspected_at is null or portal_private.ops_text(cmd->'location',200,true) is not true or btrim(cmd->>'location')='' then
          raise exception using errcode='22023',message='staff_purchase_placement_required'; end if;
        update portal_private.staff_purchase_executions set placed_at=recorded,location=btrim(cmd->>'location')
          where (project_id,case_id)=(p_project,target);
        note_:=btrim(cmd->>'location');
      else
        if x.placed_at is null then raise exception using errcode='22023',message='staff_purchase_placement_required'; end if;
        if not stock.ready then raise exception using errcode='22023',message='staff_purchase_stock_incomplete'; end if;
        if portal_private.ops_uuid(cmd->'handoffId') is not true then raise exception using errcode='22023',message='staff_purchase_handoff_invalid'; end if;
        key_:=(cmd->>'handoffId')::uuid;
        select h0.* into h from portal_private.staff_workflow_handoffs h0 join portal_private.staff_purchase_handoff_choices(x,p_actor) eligible using(id)
          where (h0.project_id,h0.id)=(p_project,key_);
        if not found then raise exception using errcode='22023',message='staff_purchase_handoff_invalid'; end if;
        if not exists(select from portal_private.staff_workflow_handoff_files hf where
          (hf.project_id,hf.handoff_id,hf.case_id,hf.file_id)=(p_project,h.id,x.photo_case_id,x.photo_file_id)) then
          raise exception using errcode='22023',message='staff_purchase_photo_required'; end if;
        if (cmd->'receiptFileId'<>'null'::jsonb and portal_private.ops_uuid(cmd->'receiptFileId') is not true)
          or (cmd->'statementFileId'<>'null'::jsonb and portal_private.ops_uuid(cmd->'statementFileId') is not true) then
          raise exception using errcode='22023',message='staff_purchase_documents_required'; end if;
        receipt:=(cmd->>'receiptFileId')::uuid; statement_:=(cmd->>'statementFileId')::uuid;
        if (receipt is null and statement_ is null) or exists(select from unnest(array[receipt,statement_]) f(id) where f.id is not null
          and (f.id=x.photo_file_id or (select count(*) from portal_private.staff_workflow_handoff_files hf
            where (hf.project_id,hf.handoff_id,hf.file_id)=(p_project,h.id,f.id))<>1)) then
          raise exception using errcode='22023',message='staff_purchase_documents_required'; end if;
        update portal_private.staff_purchase_executions set state='submitted',handoff_id=h.id,reviewer_id=h.recipient_id,
          receipt_file_id=receipt,statement_file_id=statement_,review_note='' where (project_id,case_id)=(p_project,target);
        facts_:=jsonb_build_object('handoffId',h.id,'reviewerId',h.recipient_id,'receiptFileId',receipt,'statementFileId',statement_,
          'photoFileId',x.photo_file_id,'lines',stock.lines,'location',x.location);
      end if;
    else
      if x.state<>'submitted' or (op='return' and note_='') then raise exception using errcode='22023',message='staff_purchase_review_invalid'; end if;
      select * into strict h from portal_private.staff_workflow_handoffs f where (f.project_id,f.id,f.recipient_id)=(p_project,x.handoff_id,p_actor);
      if op='approve' then
        if h.state='returned' then raise exception using errcode='22023',message='staff_purchase_review_invalid'; end if;
        select * into strict stock from portal_private.staff_purchase_stock(p_project,target,x.request_id);
        if not stock.ready then raise exception using errcode='22023',message='staff_purchase_stock_incomplete'; end if;
      end if;
      facts_:=jsonb_build_object('handoffId',h.id,'priorReceipt',h.state,'acknowledgedAt',h.responded_at,'acknowledgementNote',h.response_note);
      if h.state='sent' or (h.state='accepted' and op='return') then
        update portal_private.staff_workflow_handoffs set state=case op when 'return' then 'returned' else 'accepted' end,
          responded_at=recorded,response_note=note_ where (project_id,id)=(p_project,h.id);
        if not found then raise exception using errcode='42501',message='staff_purchase_role_required'; end if;
      end if;
      update portal_private.staff_purchase_executions set state=case op when 'return' then 'returned' else 'approved' end,
        review_note=note_ where (project_id,case_id)=(p_project,target);
    end if;
    update portal_private.staff_purchase_executions set revision=next_revision where (project_id,case_id)=(p_project,target);
  end if;
  insert into portal_private.staff_purchase_events(project_id,case_id,revision,actor_id,actor_name,request_key,fingerprint,action,note,facts)
    values(p_project,target,next_revision,p_actor,a.name,p_request_key,fp,op,note_,facts_||jsonb_build_object('resultRequestId',x.request_id));
  return jsonb_build_object('caseId',target,'requestId',x.request_id,'revision',next_revision);
end;
$$;

-- A generic acknowledgement remains distinct from expenditure approval.
-- A return on an actual submitted expense bundle *is* a correction request.
-- Route both interfaces through the same locked finance transition, retaining
-- the original generic request receipt/response for interrupted-call retries.
do $bind_return$
declare
  definition text := pg_get_functiondef('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor constant text := $old$    if h.state<>'sent' then raise exception using errcode='40001',message='staff_workflow_handoff_answered'; end if;$old$;
begin
  if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected workflow handoff response handler'; end if;
  execute replace(definition,anchor,$new$    if op='return' and exists(select from portal_private.staff_purchase_executions x where
        (x.project_id,x.case_id,x.handoff_id,x.reviewer_id,x.state)=(p_project,h.case_id,h.id,p_actor,'submitted')) then
      perform portal_private.staff_purchase_command(p_project,p_actor,p_request,jsonb_build_object(
        'op','return','caseId',h.case_id,'expectedRevision',(select x.revision from portal_private.staff_purchase_executions x
          where (x.project_id,x.case_id)=(p_project,h.case_id)),'note',note_));
      insert into portal_private.staff_workflow_flow_receipts values(p_project,p_actor,p_request,fingerprint,h.id);
      return jsonb_build_object('id',h.id);
    end if;
$new$||anchor);
end;
$bind_return$;

create function portal_private.staff_purchase_preserve_task()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if old.deleted_at is null and new.deleted_at is not null and exists(select from portal_private.staff_purchase_executions e
    where (e.project_id,e.case_id)=(old.project_id,old.id) and e.state<>'cancelled') then
    raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
  end if;
  return new;
end;
$$;
create trigger staff_purchase_preserve_task before update of deleted_at on portal_private.staff_duty_tasks
  for each row execute function portal_private.staff_purchase_preserve_task();

-- Normal work can finish and its case remains available for evidence and
-- corrections until the finance recipient explicitly signs off.
create function portal_private.staff_purchase_authorize_archive()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if old.status='open' and new.status='closed' and exists(select from portal_private.staff_purchase_executions e
    where (e.project_id,e.case_id)=(old.project_id,old.id) and e.state not in ('approved','cancelled')) then
    raise exception using errcode='22023',message='staff_purchase_review_required';
  end if;
  return new;
end;
$$;
reset role;
grant trigger on portal_private.staff_workflow_cases to portal_foundation_executor;
set local role portal_foundation_executor;
create trigger staff_purchase_authorize_archive before update of status on portal_private.staff_workflow_cases
  for each row execute function portal_private.staff_purchase_authorize_archive();

create function public.portal_staff_purchase_execution_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid default null,p_purchase_request_id uuid default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_purchase_read(p_project_id,p_expected_actor_id,p_case_id,p_purchase_request_id);
$$;
create function public.portal_staff_purchase_requests_v1(p_project_id uuid,p_expected_actor_id uuid,p_query text)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_purchase_requests(p_project_id,p_expected_actor_id,p_query);
$$;
create function public.portal_staff_purchase_queue_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_purchase_queue(p_project_id,p_expected_actor_id);
$$;
create function public.portal_staff_purchase_execution_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_purchase_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
revoke all on function portal_private.staff_purchase_finance(uuid,uuid),portal_private.staff_purchase_document_lines(uuid,uuid),
  portal_private.staff_purchase_stock(uuid,uuid,uuid),portal_private.staff_purchase_handoff_choices(portal_private.staff_purchase_executions,uuid),
  portal_private.staff_purchase_material(uuid,uuid,uuid,uuid,boolean),portal_private.staff_purchase_preserve_task(),
  portal_private.staff_purchase_authorize_archive(),portal_private.staff_purchase_read(uuid,uuid,uuid,uuid),
  portal_private.staff_purchase_requests(uuid,uuid,text),portal_private.staff_purchase_queue(uuid,uuid),
  portal_private.staff_purchase_command(uuid,uuid,uuid,jsonb),public.portal_staff_purchase_execution_v1(uuid,uuid,uuid,uuid),
  public.portal_staff_purchase_requests_v1(uuid,uuid,text),public.portal_staff_purchase_queue_v1(uuid,uuid),
  public.portal_staff_purchase_execution_command_v1(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_purchase_read(uuid,uuid,uuid,uuid),portal_private.staff_purchase_requests(uuid,uuid,text),
  portal_private.staff_purchase_queue(uuid,uuid),portal_private.staff_purchase_command(uuid,uuid,uuid,jsonb),
  public.portal_staff_purchase_execution_v1(uuid,uuid,uuid,uuid),public.portal_staff_purchase_requests_v1(uuid,uuid,text),
  public.portal_staff_purchase_queue_v1(uuid,uuid),public.portal_staff_purchase_execution_command_v1(uuid,uuid,uuid,jsonb) to authenticated;
reset role;
revoke trigger on portal_private.staff_duty_tasks,portal_private.staff_workflow_cases from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;

-- A generic acceptance acknowledges receipt; finance may still request a
-- correction. Only that same recipient can return the active submitted pack.
create policy purchase_review_reopens_accepted_pack on portal_private.staff_workflow_handoffs
  for update to portal_foundation_executor using(state='accepted' and recipient_id=(select portal_private.foundation_actor())
    and exists(select from portal_private.staff_purchase_executions x where
      (x.project_id,x.handoff_id,x.reviewer_id)=(staff_workflow_handoffs.project_id,staff_workflow_handoffs.id,recipient_id) and x.state='submitted'))
  with check(state='returned' and recipient_id=(select portal_private.foundation_actor()));

notify pgrst, 'reload schema';
commit;

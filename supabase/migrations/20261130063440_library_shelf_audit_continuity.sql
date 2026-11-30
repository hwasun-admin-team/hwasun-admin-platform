begin;

alter table portal_private.library_shelf_audits
  add column started_by_name text,
  add column paused_at timestamptz,
  add column submitted_at timestamptz,
  add column submitted_by uuid references auth.users(id),
  add column submitted_by_name text,
  add column approved_at timestamptz,
  add column approved_by_name text,
  add column last_location text,
  add check (paused_at is null or (submitted_at is null and closed_at is null)),
  add check ((submitted_at is null) = (submitted_by is null)),
  add check (approved_at is null or (submitted_at is not null and closed_at is not null and approved_at=closed_at));
alter table portal_private.library_shelf_audit_copies
  add column observed_by_name text,
  add column note text,
  add column note_by_name text,
  add column note_at timestamptz;

-- Notes and participants stay in the append-only audit trail when a later
-- inspection changes the latest note displayed on a snapshot copy.
create table portal_private.library_shelf_audit_events (
  project_id uuid not null,
  audit_id uuid not null,
  id uuid not null default gen_random_uuid(),
  book_id uuid,
  action text not null check (action in ('start','scan','pause','resume','submit','approve','edit')),
  actor_id uuid not null references auth.users(id),
  actor_name text,
  recorded_at timestamptz not null default clock_timestamp(),
  note text,
  request_id uuid,
  request_hash bytea,
  receipt jsonb,
  primary key (project_id,audit_id,id),
  unique (project_id,actor_id,request_id),
  foreign key (project_id,audit_id) references portal_private.library_shelf_audits(project_id,id),
  foreign key (project_id,audit_id,book_id) references portal_private.library_shelf_audit_copies(project_id,audit_id,book_id),
  check ((request_id is null) = (request_hash is null))
);
alter table portal_private.library_shelf_audit_events enable row level security;
revoke all on portal_private.library_shelf_audit_events from public,anon,authenticated,service_role;
grant select,insert on portal_private.library_shelf_audit_events to portal_foundation_executor;
grant update (started_by_name,paused_at,submitted_at,submitted_by,submitted_by_name,approved_at,approved_by_name,last_location)
  on portal_private.library_shelf_audits to portal_foundation_executor;
grant update (observed_by_name,note,note_by_name,note_at) on portal_private.library_shelf_audit_copies to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
create policy library_shelf_events_read on portal_private.library_shelf_audit_events for select to portal_foundation_executor
  using (portal_private.inventory_can_read(project_id));
create policy library_shelf_events_insert on portal_private.library_shelf_audit_events for insert to portal_foundation_executor
  with check (actor_id=portal_private.foundation_actor() and portal_private.access_can(project_id,'inventory','write'));

set local role portal_foundation_executor;

-- Only verified, project-scoped callers reach this lookup. A legacy operator
-- record can contain an email or UUID fallback instead of a display name.
create function portal_private.library_audit_actor_name(p_project uuid,p_actor uuid) returns text
language sql stable security invoker set search_path='' set row_security=on as $$
  select n.name from (
    select 1 as priority,btrim(a.name) as name from public.portal_access_accounts a
      where a.project_id=p_project and a.user_id=p_actor and a.status='active'
    union all
    select 2,btrim(o.name) from public.portal_operator_records o
      where o.project_id=p_project and o.user_id=p_actor and o.status='active'
    union all
    select 3,btrim(h.data->>'name') from public.portal_hr_profiles h
      where h.project_id=p_project and h.user_id=p_actor and jsonb_typeof(h.data->'name')='string'
  ) n where n.name<>'' and strpos(n.name,'@')=0 and n.name<>p_actor::text
  order by n.priority limit 1
$$;

create function portal_private.library_audit_session_v2(a portal_private.library_shelf_audits, can_approve boolean) returns jsonb
language sql stable security invoker set search_path='' set row_security=on as $$
  select jsonb_build_object('id',a.id,'startedAt',a.started_at,'closedAt',a.closed_at,'pausedAt',a.paused_at,
    'submittedAt',a.submitted_at,'approvedAt',a.approved_at,'startedByName',a.started_by_name,
    'submittedByName',a.submitted_by_name,'approvedByName',a.approved_by_name,'canApprove',can_approve,
    'lastLocation',a.last_location,'inspectorNames',coalesce((
      select jsonb_agg(names.actor_name order by names.actor_name) from (
        select distinct e.actor_name from portal_private.library_shelf_audit_events e
        where e.project_id=a.project_id and e.audit_id=a.id and e.action<>'approve' and e.actor_name is not null
      ) names
    ),'[]'::jsonb))
$$;
create function portal_private.library_audit_copy_v2(c portal_private.library_shelf_audit_copies)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id',c.book_id,'serial',c.serial,'title',c.title,'expected',c.expected_location,
    'loaned',c.loaned,'observed',c.observed_location,'observedAt',c.observed_at,'observedByName',c.observed_by_name,
    'status',portal_private.library_shelf_result(c.expected_location,c.observed_location),
    'note',c.note,'noteByName',c.note_by_name,'noteAt',c.note_at)
$$;

create function portal_private.library_audit_observe_v2(p_project uuid, p_actor uuid, p_audit_id uuid,
  p_book_id uuid, p_location text, p_payload jsonb, p_actor_name text)
returns jsonb language plpgsql volatile security invoker set search_path = '' set row_security = on as $observe$
declare
  snapshot portal_private.library_shelf_audit_copies%rowtype;
  copy portal_private.library_books%rowtype;
  code text;
  shared boolean;
  cmd jsonb;
begin
  if p_location is null or length(btrim(p_location)) not between 1 and 120 or p_location ~ '[[:cntrl:]]' then
    raise exception using errcode='22023',message='library_shelf_invalid_location';
  end if;
  select c.* into snapshot from portal_private.library_shelf_audit_copies c
    where c.project_id=p_project and c.audit_id=p_audit_id and c.book_id=p_book_id;
  if not found then raise exception using errcode='P0002',message='library_shelf_unknown_book'; end if;

  if p_payload is distinct from '{}'::jsonb then
    if not (portal_private.ops_keys(p_payload,array['requestId','barcode'])
      or portal_private.ops_keys(p_payload,array['requestId','barcode','allowShared']))
      or portal_private.ops_uuid(p_payload->'requestId') is not true
      or (p_payload ? 'allowShared' and jsonb_typeof(p_payload->'allowShared') is distinct from 'boolean') then
      raise exception using errcode='22023',message='library_shelf_invalid_request';
    end if;
    code := btrim(p_payload->>'barcode');
    if portal_private.ops_text(p_payload->'barcode',160,true) is not true or code ~ '[[:cntrl:]]|^[[:space:]]*$'
       or code ~* '^(hwasun:|hwi1-)' then
      raise exception using errcode='22023',message='library_invalid_barcode';
    end if;
    shared := coalesce((p_payload->>'allowShared')::boolean,false);
    select b.* into copy from portal_private.library_books b
      where b.project_id=p_project and b.id=p_book_id and b.deleted_at is null for update;
    if not found then raise exception using errcode='22023',message='library_book_unavailable'; end if;
    if copy.barcode is not null and copy.barcode <> code then
      raise exception using errcode='23514',message='library_shelf_barcode_mismatch';
    end if;
    if not shared and exists(select from portal_private.library_books b
        where b.project_id=p_project and b.id<>p_book_id and b.deleted_at is null and b.barcode=code) then
      raise exception using errcode='23514',message='library_shared_barcode';
    end if;
    if copy.barcode is null then
      if copy.verified_at is null then
        cmd := jsonb_build_object('op','verify','id',p_book_id,'revision',copy.revision,'barcode',code,'allowShared',shared);
        perform portal_private.library_command(p_project,p_actor,gen_random_uuid(),cmd);
      else
        -- A previous per-copy QR can confirm the book before it has a physical
        -- barcode. Keep that stamp and the original bibliographic fields.
        if exists(select from portal_private.library_loans l
            where l.project_id=p_project and l.book_id=p_book_id and l.returned_at is null) then
          raise exception using errcode='23514',message='library_book_on_loan';
        end if;
        update portal_private.library_books b set barcode=code, revision=b.revision+1
          where b.project_id=p_project and b.id=p_book_id;
        insert into portal_private.library_requests(project_id,actor_id,request_id,operation,command_hash,book_id)
          values(p_project,p_actor,gen_random_uuid(),'verify',sha256(convert_to(jsonb_build_object(
            'auditId',p_audit_id,'bookId',p_book_id,'scan',p_payload)::text,'UTF8')),p_book_id);
      end if;
    end if;
  end if;
  if snapshot.observed_at is null then
    update portal_private.library_shelf_audit_copies c
      set observed_location=btrim(p_location),observed_at=clock_timestamp(),observed_by=p_actor,observed_by_name=p_actor_name
      where c.project_id=p_project and c.audit_id=p_audit_id and c.book_id=p_book_id
      returning c.* into snapshot;
  end if;
  return jsonb_build_object('id',snapshot.book_id,'serial',snapshot.serial,'observed',snapshot.observed_location,
    'observedAt',snapshot.observed_at,'observedByName',snapshot.observed_by_name,
    'status',portal_private.library_shelf_result(snapshot.expected_location,snapshot.observed_location));
end;
$observe$;

create function portal_private.library_audit_edit_v2(p_project uuid, p_actor uuid, p_audit_id uuid,
  p_book_id uuid, p_payload jsonb, p_actor_name text)
returns jsonb language plpgsql volatile security invoker set search_path = '' set row_security = on as $edit$
declare
  snapshot portal_private.library_shelf_audit_copies%rowtype;
  cmd jsonb := p_payload->'command';
  audit_note text := btrim(p_payload->>'note',E' \t\r\n');
begin
  if not (portal_private.ops_keys(p_payload,array['requestId','note'])
          or portal_private.ops_keys(p_payload,array['requestId','note','command']))
     or portal_private.ops_uuid(p_payload->'requestId') is not true
     or portal_private.ops_text(p_payload->'note',1000) is not true
     or (cmd is null and audit_note='') then
    raise exception using errcode='22023',message='library_shelf_invalid_request';
  end if;
  select c.* into snapshot from portal_private.library_shelf_audit_copies c
    where c.project_id=p_project and c.audit_id=p_audit_id and c.book_id=p_book_id;
  if not found then raise exception using errcode='P0002',message='library_shelf_unknown_book'; end if;
  if cmd is not null then
    if jsonb_typeof(cmd) is distinct from 'object' or coalesce(cmd->>'op','') not in ('edit','condition')
       or cmd->>'id' is distinct from p_book_id::text then
      raise exception using errcode='22023',message='library_shelf_invalid_request';
    end if;
    -- The outer audit receipt owns the caller's replay key. A separate inner
    -- receipt preserves the ordinary command's current revision check.
    perform portal_private.library_command(p_project,p_actor,gen_random_uuid(),cmd);
  end if;
  if audit_note<>'' then
    update portal_private.library_shelf_audit_copies c
      set note=audit_note, note_by_name=p_actor_name, note_at=clock_timestamp()
      where c.project_id=p_project and c.audit_id=p_audit_id and c.book_id=p_book_id
      returning c.* into snapshot;
  end if;
  return portal_private.library_audit_copy_v2(snapshot);
end;
$edit$;

revoke all on function portal_private.library_audit_copy_v2(portal_private.library_shelf_audit_copies),
  portal_private.library_audit_observe_v2(uuid,uuid,uuid,uuid,text,jsonb,text),
  portal_private.library_audit_edit_v2(uuid,uuid,uuid,uuid,jsonb,text) from public, anon, authenticated, service_role;

create function portal_private.library_audit_report_v2(a portal_private.library_shelf_audits, can_approve boolean) returns jsonb
language sql stable security invoker set search_path='' set row_security=on as $$
  select portal_private.library_audit_session_v2(a,can_approve) || jsonb_build_object('copies',coalesce((
    select jsonb_agg(portal_private.library_audit_copy_v2(c) order by c.serial)
      from portal_private.library_shelf_audit_copies c where c.project_id=a.project_id and c.audit_id=a.id
  ),'[]'::jsonb))
$$;

-- Retain the original snapshot creation and export implementation. Only the
-- checked entry points below may call this preserved function.
alter function portal_private.library_shelf_audit(uuid,uuid,text,uuid,uuid,text) rename to library_shelf_audit_legacy;
revoke all on function portal_private.library_shelf_audit_legacy(uuid,uuid,text,uuid,uuid,text) from public,anon,authenticated,service_role;

create function portal_private.library_shelf_audit_v2(p_project uuid,p_actor uuid,p_action text,
  p_audit uuid,p_book uuid,p_location text,p_payload jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $audit$
declare
  a portal_private.library_shelf_audits%rowtype;
  prior portal_private.library_shelf_audit_events%rowtype;
  actor_name text;
  can_approve boolean;
  request_id uuid;
  fingerprint bytea;
  response jsonb;
  recorded_note text;
  existing boolean;
  record_event boolean := true;
  stamp timestamptz;
begin
  if p_action is null or p_action not in ('list','detail','start','scan','catalog','loans','pause','resume','submit','approve','edit')
     or (p_audit is null) is distinct from (p_action in ('list','catalog','loans'))
     or (p_book is not null) is distinct from (p_action in ('scan','edit'))
     or (p_location is not null and p_action not in ('scan','pause')) or (p_action='scan' and p_location is null)
     or jsonb_typeof(p_payload) is distinct from 'object'
     or (p_action not in ('scan','edit','pause','resume','submit','approve') and p_payload<>'{}'::jsonb)
     or (p_action in ('pause','resume','submit','approve') and p_payload-array['requestId']<>'{}'::jsonb)
     or (p_payload ? 'requestId' and portal_private.ops_uuid(p_payload->'requestId') is not true) then
    raise exception using errcode='22023',message='library_shelf_invalid_request';
  end if;
  perform portal_private.inventory_lock(p_project,p_actor,p_action not in ('list','detail','catalog','loans'));
  can_approve := portal_private.access_admin(p_project);
  if p_action='approve' and not can_approve then
    raise exception using errcode='42501',message='library_shelf_approval_required';
  end if;
  if p_action='list' then
    return jsonb_build_object('sessions',coalesce((
      select jsonb_agg(portal_private.library_audit_session_v2(s,can_approve) order by s.started_at desc,s.id)
        from portal_private.library_shelf_audits s where s.project_id=p_project
    ),'[]'::jsonb));
  end if;
  if p_action in ('catalog','loans') then
    return portal_private.library_shelf_audit_legacy(p_project,p_actor,p_action,null,null,null);
  end if;
  select s.* into a from portal_private.library_shelf_audits s where s.project_id=p_project and s.id=p_audit;
  existing := found;
  if not existing and p_action<>'start' then raise exception using errcode='P0002',message='library_shelf_unknown_session'; end if;
  if p_action='detail' then return portal_private.library_audit_report_v2(a,can_approve); end if;

  if p_payload ? 'requestId' then
    request_id := (p_payload->>'requestId')::uuid;
    fingerprint := sha256(convert_to(jsonb_build_array(p_action,p_audit,p_book,p_location,p_payload)::text,'UTF8'));
    select e.* into prior from portal_private.library_shelf_audit_events e
      where e.project_id=p_project and e.actor_id=p_actor and e.request_id=(p_payload->>'requestId')::uuid;
    if found then
      if prior.request_hash<>fingerprint then raise exception using errcode='40001',message='library_shelf_request_conflict'; end if;
      if prior.receipt is not null then return prior.receipt; end if;
      return portal_private.library_audit_report_v2(a,can_approve);
    end if;
  end if;

  actor_name := portal_private.library_audit_actor_name(p_project,p_actor);
  if p_action='start' then
    if existing then
      if a.started_by<>p_actor then raise exception using errcode='40001',message='library_shelf_request_conflict'; end if;
      return portal_private.library_audit_report_v2(a,can_approve);
    end if;
    perform portal_private.library_shelf_audit_legacy(p_project,p_actor,'start',p_audit,null,null);
    update portal_private.library_shelf_audits s set started_by_name=actor_name
      where s.project_id=p_project and s.id=p_audit returning s.* into a;
  elsif a.closed_at is not null then
    if p_action='approve' and a.approved_at is not null then return portal_private.library_audit_report_v2(a,can_approve); end if;
    raise exception using errcode='40001',message='library_shelf_session_closed';
  elsif p_action='approve' then
    if a.submitted_at is null then raise exception using errcode='40001',message='library_shelf_not_submitted'; end if;
    stamp := clock_timestamp();
    update portal_private.library_shelf_audits s set approved_at=stamp,approved_by_name=actor_name,closed_at=stamp,closed_by=p_actor
      where s.project_id=p_project and s.id=p_audit returning s.* into a;
  elsif a.submitted_at is not null then
    if p_action='submit' then return portal_private.library_audit_report_v2(a,can_approve); end if;
    raise exception using errcode='40001',message='library_shelf_session_submitted';
  elsif p_action='pause' then
    if p_location is not null and (length(btrim(p_location)) not between 1 and 120 or p_location ~ '[[:cntrl:]]') then
      raise exception using errcode='22023',message='library_shelf_invalid_location';
    end if;
    if a.paused_at is not null then return portal_private.library_audit_report_v2(a,can_approve); end if;
    update portal_private.library_shelf_audits s set paused_at=clock_timestamp(),last_location=coalesce(btrim(p_location),s.last_location)
      where s.project_id=p_project and s.id=p_audit returning s.* into a;
  elsif p_action='resume' then
    if a.paused_at is null then
      if exists(select from portal_private.library_shelf_audit_events e where e.project_id=p_project and e.audit_id=p_audit and e.action='resume' and e.actor_id=p_actor) then
        return portal_private.library_audit_report_v2(a,can_approve);
      end if;
      raise exception using errcode='40001',message='library_shelf_not_paused';
    end if;
    update portal_private.library_shelf_audits s set paused_at=null
      where s.project_id=p_project and s.id=p_audit returning s.* into a;
  elsif a.paused_at is not null then
    raise exception using errcode='40001',message='library_shelf_session_paused';
  elsif p_action='submit' then
    update portal_private.library_shelf_audits s set submitted_at=clock_timestamp(),submitted_by=p_actor,submitted_by_name=actor_name
      where s.project_id=p_project and s.id=p_audit returning s.* into a;
  elsif p_action='scan' then
    select c.observed_at is null into record_event from portal_private.library_shelf_audit_copies c
      where c.project_id=p_project and c.audit_id=p_audit and c.book_id=p_book;
    response := portal_private.library_audit_observe_v2(p_project,p_actor,p_audit,p_book,p_location,p_payload,actor_name);
    if record_event then
      update portal_private.library_shelf_audits s set last_location=response->>'observed'
        where s.project_id=p_project and s.id=p_audit;
    end if;
  elsif p_action='edit' then
    response := portal_private.library_audit_edit_v2(p_project,p_actor,p_audit,p_book,p_payload,actor_name);
    recorded_note := nullif(btrim(p_payload->>'note',E' \t\r\n'),'');
  end if;
  if record_event or request_id is not null then
    insert into portal_private.library_shelf_audit_events(project_id,audit_id,book_id,action,actor_id,actor_name,note,request_id,request_hash,receipt)
      values(p_project,p_audit,p_book,p_action,p_actor,actor_name,recorded_note,request_id,fingerprint,
        case when request_id is not null then response end);
  end if;
  if response is not null then return response; end if;
  return portal_private.library_audit_report_v2(a,can_approve);
end;
$audit$;

create function portal_private.library_shelf_audit(project uuid,actor uuid,action text,audit uuid,book uuid,location text) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $compat$
declare result jsonb;
begin
  if action in ('scan','start') then
    result := portal_private.library_shelf_audit_v2(project,actor,action,audit,book,location,'{}'::jsonb);
    if action='scan' then return result-'observedByName'; end if;
    return portal_private.library_shelf_audit_legacy(project,actor,'detail',audit,null,null);
  end if;
  if action='finish' then
    perform portal_private.inventory_lock(project,actor,true);
    if not exists(select from portal_private.library_shelf_audits s where s.project_id=project and s.id=audit and s.closed_at is not null) then
      raise exception using errcode='40001',message='library_shelf_approval_required';
    end if;
  end if;
  return portal_private.library_shelf_audit_legacy(project,actor,action,audit,book,location);
end;
$compat$;

create or replace function public.portal_library_shelf_audit_v1(p_project_id uuid,p_expected_actor_id uuid,p_action text,
  p_audit_id uuid default null,p_book_id uuid default null,p_location text default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.library_shelf_audit(p_project_id,p_expected_actor_id,p_action,p_audit_id,p_book_id,p_location)
$$;

create function public.portal_library_shelf_audit_v2(p_project_id uuid,p_expected_actor_id uuid,p_action text,
  p_audit_id uuid default null,p_book_id uuid default null,p_location text default null,p_payload jsonb default '{}')
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.library_shelf_audit_v2(p_project_id,p_expected_actor_id,p_action,p_audit_id,p_book_id,p_location,p_payload)
$$;

revoke all on function portal_private.library_audit_actor_name(uuid,uuid),
  portal_private.library_audit_session_v2(portal_private.library_shelf_audits,boolean),
  portal_private.library_audit_report_v2(portal_private.library_shelf_audits,boolean),
  portal_private.library_shelf_audit(uuid,uuid,text,uuid,uuid,text),
  portal_private.library_shelf_audit_v2(uuid,uuid,text,uuid,uuid,text,jsonb),
  public.portal_library_shelf_audit_v2(uuid,uuid,text,uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.library_shelf_audit(uuid,uuid,text,uuid,uuid,text),
  portal_private.library_shelf_audit_v2(uuid,uuid,text,uuid,uuid,text,jsonb),
  public.portal_library_shelf_audit_v2(uuid,uuid,text,uuid,uuid,text,jsonb) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

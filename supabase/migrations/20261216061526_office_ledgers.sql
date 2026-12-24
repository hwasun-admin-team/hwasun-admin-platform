begin;

-- The live row is searchable. The matching immutable version is also the
-- acknowledgement for that exact write, even after a later correction.
create table portal_private.office_ledger_entries (
  project_id uuid not null references public.portal_projects(id),
  kind text not null check (kind in ('official','safety','volunteer')),
  id uuid not null,
  created_by uuid not null references auth.users(id),
  assignee_id uuid references auth.users(id),
  revision integer not null check (revision > 0),
  fields jsonb not null check (jsonb_typeof(fields)='object'),
  reason text not null check (length(reason) between 1 and 120),
  modified_at timestamptz not null,
  primary key (project_id,kind,id)
);
create index office_ledger_assignee on portal_private.office_ledger_entries (assignee_id);
create index office_ledger_author on portal_private.office_ledger_entries (created_by);
create index office_ledger_day on portal_private.office_ledger_entries (project_id,kind,(fields->>'date'));

-- Case and spaces do not turn copies into distinct official records.
-- Cancellations and returns continue to occupy their identifiers.
create unique index office_ledger_dispatch on portal_private.office_ledger_entries (
  project_id, (fields->>'direction'), (left(fields->>'date',4)),
  (lower(regexp_replace(fields->>'agency',U&'[ \00A0\1680\2000-\200A\202F\205F\3000\FEFF]','','g'))),
  (lower(regexp_replace(fields->>'number',U&'[ \00A0\1680\2000-\200A\202F\205F\3000\FEFF]','','g')))
) where kind='official';
create unique index office_ledger_receipt on portal_private.office_ledger_entries (
  project_id, (left(fields->>'date',4)),
  (lower(regexp_replace(fields->>'receipt',U&'[ \00A0\1680\2000-\200A\202F\205F\3000\FEFF]','','g')))
) where kind='official' and fields->>'receipt'<>'';

create table portal_private.office_ledger_versions (
  project_id uuid not null,
  kind text not null,
  id uuid not null,
  revision integer not null check (revision > 0),
  request_id uuid not null,
  actor_id uuid not null references auth.users(id),
  assignee_id uuid references auth.users(id),
  fields jsonb not null,
  reason text not null check (length(reason) between 1 and 120),
  modified_at timestamptz not null,
  primary key(project_id,kind,id,revision),
  foreign key(project_id,kind,id) references portal_private.office_ledger_entries(project_id,kind,id),
  unique(project_id,request_id)
);
create index office_version_actor on portal_private.office_ledger_versions(actor_id);
create index office_version_assignee on portal_private.office_ledger_versions(assignee_id);

alter table portal_private.office_ledger_entries enable row level security;
alter table portal_private.office_ledger_versions enable row level security;
revoke all on portal_private.office_ledger_entries,portal_private.office_ledger_versions
  from public,anon,authenticated,service_role;
grant select,insert,update(assignee_id,revision,fields,reason,modified_at)
  on portal_private.office_ledger_entries to portal_foundation_executor;
grant select,insert on portal_private.office_ledger_versions to portal_foundation_executor;

-- The executor already runs with NOBYPASSRLS. Reinforce the RPC's page and
-- identity checks with institution, document and current-assignment checks.
create policy office_entries_read on portal_private.office_ledger_entries
  for select to portal_foundation_executor using (
    portal_private.access_can(project_id,'documents','read') and
    (portal_private.access_admin(project_id) or portal_private.access_staff_active(project_id)) and
    (portal_private.access_can(project_id,'documents','write')
      or created_by=(select portal_private.foundation_actor())
      or assignee_id=(select portal_private.foundation_actor()))
  );
create policy office_entries_add on portal_private.office_ledger_entries
  for insert to portal_foundation_executor with check (
    created_by=(select portal_private.foundation_actor()) and revision=1
    and portal_private.access_can(project_id,'documents','write')
  );
create policy office_entries_change on portal_private.office_ledger_entries
  for update to portal_foundation_executor
  using (portal_private.access_can(project_id,'documents','write'))
  with check (portal_private.access_can(project_id,'documents','write'));
create policy office_versions_read on portal_private.office_ledger_versions
  for select to portal_foundation_executor using (
    portal_private.access_can(project_id,'documents','write') and
    (portal_private.access_admin(project_id) or portal_private.access_staff_active(project_id))
  );
create policy office_versions_add on portal_private.office_ledger_versions
  for insert to portal_foundation_executor with check (
    actor_id=(select portal_private.foundation_actor()) and portal_private.access_can(project_id,'documents','write')
  );

-- Store functions under the existing restricted executor. Restore both the
-- grantor-specific membership options and schema privileges before commit.
do $enter$
declare membership record;
begin
  select set_option into membership from pg_auth_members where roleid='portal_foundation_executor'::regrole
    and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('office_ledgers.membership',case when membership.set_option then 'retain'
    when membership.set_option is false then 'restore' else 'absent' end,true);
  if membership.set_option is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not membership.set_option then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('office_ledgers.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- Untrusted JSON must be a flat object of exactly the supported fields.
-- Empty optional strings and omitted optional fields are both accepted.
create function portal_private.office_ledger_valid(k text,v jsonb,previous text,kst timestamp)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare
  today text:=to_char(kst,'YYYY-MM-DD');
  now_hm text:=to_char(kst,'HH24:MI');
  allowed text[]:=array['title','date','status','owner','note','evidence'];
  needed text[]:=array['title','date','status','owner'];
  field text;
  value_ text;
  state_ text:=v->>'status';
  day_ text:=v->>'date';
  direction_ text:=v->>'direction';
  start_ text:=nullif(v->>'start','');
  end_ text:=nullif(v->>'end','');
  rest_ text:=nullif(v->>'rest','');
  action_day text:=nullif(v->>'actionDate','');
  checked_ text:=nullif(v->>'checked','');
  long_field boolean;
begin
  if jsonb_typeof(v) is distinct from 'object' then return false; end if;
  case k
    when 'official' then
      allowed:=allowed||array['direction','agency','number','receipt','due','reply','sentDate','sentTime'];
      needed:=needed||array['direction','agency','number'];
    when 'safety' then
      allowed:=allowed||array['facility','place','due','action','actionDate','reviewer','checked','next'];
      needed:=needed||array['facility','place'];
    when 'volunteer' then
      allowed:=allowed||array['code','place','planStart','planEnd','start','end','rest','checked','certificate'];
      needed:=needed||array['code','place'];
    else return false;
  end case;
  if exists(select from unnest(needed) key_ where nullif(v->>key_,'') is null) then return false; end if;
  for field,value_ in select * from jsonb_each_text(v) loop
    long_field:=field in ('action','note','evidence');
    if not field=any(allowed) or jsonb_typeof(v->field)<>'string' or
       length(value_)>(case when long_field then 500 else 120 end) or
       value_ ~ U&'[\0001-\0009\000b-\001F\007F-\009F\2028-\202E\2066-\2069]' or
       (not long_field and strpos(value_,chr(10))>0) or
       value_<>btrim(value_,U&' \000A\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\202F\205F\3000\FEFF')
    then return false; end if;
    if value_='' then continue; end if;
    if field in ('date','due','sentDate','actionDate','checked','next') then
      if portal_private.ops_date(v->field) is not true or
         (field in ('due','sentDate','actionDate','checked') and value_<day_) or
         (field in ('sentDate','actionDate','checked') and value_>today) or
         (field='next' and value_<=day_) then return false; end if;
    elsif field in ('sentTime','planStart','planEnd','start','end') and
        value_ !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false;
    end if;
  end loop;

  if k='official' then
    if day_>today or not (
      (direction_='수신' and state_ in ('접수','배부','처리 중','회신 완료','회신 불필요','취소'))
      or (direction_='발신' and state_ in ('발신 준비','부분 발송','반송','발송 완료','취소'))
    ) then return false; end if;
    if (nullif(v->>'sentDate','') is null)<>(nullif(v->>'sentTime','') is null) then return false; end if;
    if state_ in ('회신 완료','부분 발송','반송','발송 완료')
      and (nullif(v->>'sentDate','') is null or nullif(v->>'evidence','') is null or
           (v->>'sentDate'=today and v->>'sentTime'>now_hm)) then return false; end if;
    if state_='회신 완료' and nullif(v->>'reply','') is null then return false; end if;
    if state_='회신 불필요' and nullif(v->>'evidence','') is null then return false; end if;
  elsif k='safety' then
    if state_ not in ('점검 예정','미점검','정상','해당 없음','조치 필요','수리 중','재점검 대기','재점검 보완','재점검 완료','취소')
      or (day_>today and state_ not in ('점검 예정','취소'))
      or (state_ in ('미점검','해당 없음') and nullif(v->>'note','') is null)
      or (previous in ('조치 필요','수리 중','재점검 대기','재점검 보완')
          and state_ not in ('조치 필요','수리 중','재점검 대기','재점검 보완','재점검 완료','취소'))
      or (state_ in ('조치 필요','수리 중','재점검 대기','재점검 보완','재점검 완료') and nullif(v->>'due','') is null)
      or (state_ in ('재점검 대기','재점검 보완','재점검 완료') and (nullif(v->>'action','') is null or action_day is null))
      or (checked_ is not null and (action_day is null or checked_<action_day))
      or (state_ in ('재점검 보완','재점검 완료') and (checked_ is null or nullif(v->>'reviewer','') is null or nullif(v->>'evidence','') is null))
    then return false; end if;
  else
    if state_ not in ('배치 예정','확인 보류','활동 확인','발급 기록','취소') or
       v->>'code' !~ '^[A-Za-z]{1,6}-?[0-9]{1,6}$' or
       (nullif(v->>'planStart','') is null)<>(nullif(v->>'planEnd','') is null) or
       (nullif(v->>'planStart','') is not null and v->>'planStart'>=v->>'planEnd') or
       (state_='배치 예정' and nullif(v->>'planStart','') is null) or
       (start_ is null)<>(end_ is null) or start_>=end_ or
       (state_ in ('활동 확인','발급 기록') and
         (day_>today or (day_=today and end_>now_hm) or start_ is null or rest_ is null or
          checked_ is null or nullif(v->>'evidence','') is null)) or
       (state_='발급 기록' and nullif(v->>'certificate','') is null)
    then return false; end if;
    if rest_ is not null then
      if rest_ !~ '^(0|[1-9][0-9]{0,3})$' or start_ is null then return false; end if;
      if rest_::integer >= extract(epoch from (end_::time-start_::time))/60 then return false; end if;
    end if;
  end if;
  return true;
end;
$$;

-- Only a manager who already receives the roster can select a staff account.
-- No new page or document grant is written by a ledger assignment. Personal-
-- only accounts need an explicit selection even if their role has the page.
create function portal_private.office_ledger_candidates(p_project uuid,snap jsonb,view_id text)
returns jsonb language sql stable security invoker set search_path='' set row_security=on as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',u.user_id,'name',a->>'displayName')
    order by a->>'displayName',u.user_id),'[]'::jsonb)
  from jsonb_array_elements(snap->'assignments') as roster(a)
  join public.portal_access_accounts u on u.project_id=p_project and u.user_id=(a->>'userId')::uuid
  join jsonb_array_elements(snap->'roles') as role_rows(r) on r->>'role'=a->>'role'
  where snap->>'canManage'='true' and u.kind='staff' and u.status='active'
    and u.permissions->'documents'->>'read'='true'
    and a->>'role' in ('operator','deputy','education-lead','education','admin','staff')
    and portal_private.work_form_text(a->'displayName',120) is true
    and a->'eligiblePages' ? view_id and not (r->'blockedPages' ? view_id)
    and (a->'extraPages' ? view_id or coalesce(nullif(r->'allowedPages','null'::jsonb),r->'defaultPages') ? view_id)
    and (not u.personal_pages_only or exists(
       select from public.portal_role_page_extras e
       where e.project_id=u.project_id and e.user_id=u.user_id and e.identity_kind='staff' and e.pages ? view_id
    ));
$$;

create function portal_private.office_ledger_json(
  entry_id uuid, rev integer, data_ jsonb, assigned uuid, modified timestamptz, why text
) returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',entry_id,'revision',rev,'values',data_,'assigneeId',assigned,'updatedAt',modified,'reason',why);
$$;

create function portal_private.office_ledgers(p_project uuid,p_actor uuid,k text,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on set timezone='UTC' as $$
declare
  op text:=cmd->>'op';
  view_id text:=case k when 'official' then 'documents-correspondence' when 'safety' then 'operations-safety'
                    when 'volunteer' then 'operations-volunteers' end;
  snap jsonb;
  manager boolean;
  writer boolean;
  choices jsonb:='[]'::jsonb;
  result_ jsonb;
  item uuid;
  req uuid;
  assigned uuid;
  expected integer;
  why text:=cmd->>'reason';
  payload jsonb:=cmd->'values';
  current_ portal_private.office_ledger_entries;
  prior portal_private.office_ledger_versions;
  modified timestamptz;
  planned boolean;
  from_field text;
  to_field text;
begin
  if p_actor is null or p_actor is distinct from portal_private.foundation_actor() or p_project is null then
    raise exception using errcode='42501',message='ledger_access_required';
  end if;
  if view_id is null or op is null or op not in ('list','history','save') or octet_length(cmd::text)>32768 then
    raise exception using errcode='22023',message='ledger_invalid_request';
  end if;

  -- Same project lock for ledger writes, membership and page-policy changes.
  -- Recheck both identity and the exact screen for every operation and retry.
  perform portal_private.access_lock(p_project,op='save');
  snap:=portal_private.role_page_read_v5(p_project,p_actor,5);
  manager:=portal_private.access_admin(p_project) is true;
  if snap ? 'workScope' or (snap->'allowedPages' ? view_id) is not true
     or (snap->>'role' in ('operator','deputy','education-lead','education','admin','staff')) is not true
     or portal_private.access_can(p_project,'documents','read') is not true
     or (not manager and portal_private.access_staff_active(p_project) is not true)
     or (manager and exists(select from public.portal_operator_records where project_id=p_project
          and user_id=p_actor and status='revoked')) then
    raise exception using errcode='42501',message='ledger_access_required';
  end if;
  writer:=portal_private.access_can(p_project,'documents','write') is true;
  if op<>'list' and not writer then
    raise exception using errcode='42501',message='ledger_write_required';
  end if;
  if not portal_private.ops_keys(cmd,case op
       when 'list' then array['op']
       when 'history' then array['op','id']
       else array['op','id','expectedRevision','requestId','values','assigneeId','reason'] end)
     or (op<>'list' and portal_private.ops_uuid(cmd->'id') is not true) then
    raise exception using errcode='22023',message='ledger_invalid_request';
  end if;
  if op='list' then
    if writer and manager then choices:=portal_private.office_ledger_candidates(p_project,snap,view_id); end if;
    select coalesce(jsonb_agg(portal_private.office_ledger_json(e.id,e.revision,e.fields,e.assignee_id,e.modified_at,e.reason)
      order by e.fields->>'date' desc,e.modified_at desc,e.id),'[]'::jsonb) into result_
    from portal_private.office_ledger_entries e
    where e.project_id=p_project and e.kind=k and (writer or e.created_by=p_actor or e.assignee_id=p_actor);
    return jsonb_build_object('records',result_,'canWrite',writer,'assignees',choices);
  end if;

  item:=(cmd->>'id')::uuid;
  if op='history' then
    select coalesce(jsonb_agg(portal_private.office_ledger_json(h.id,h.revision,h.fields,h.assignee_id,h.modified_at,h.reason)
      order by h.revision desc),'[]'::jsonb) into result_
    from portal_private.office_ledger_versions h where h.project_id=p_project and h.kind=k and h.id=item;
    return jsonb_build_object('records',result_);
  end if;

  if portal_private.ops_uuid(cmd->'requestId') is not true or
     portal_private.ops_integer(cmd->'expectedRevision',0,2147483646) is not true or
     (cmd->'assigneeId'<>'null'::jsonb and portal_private.ops_uuid(cmd->'assigneeId') is not true) or
     portal_private.work_form_text(cmd->'reason',120) is not true then
    raise exception using errcode='22023',message='ledger_invalid_request';
  end if;
  req:=(cmd->>'requestId')::uuid;
  assigned:=(cmd->>'assigneeId')::uuid;
  expected:=(cmd->>'expectedRevision')::numeric::integer;
  select * into prior from portal_private.office_ledger_versions h where h.project_id=p_project and h.request_id=req;
  if found then
    if (prior.actor_id,prior.kind,prior.id,prior.revision,prior.fields,prior.assignee_id,prior.reason)
      is distinct from (p_actor,k,item,expected+1,payload,assigned,why) then
      raise exception using errcode='40001',message='ledger_request_reused';
    end if;
    return portal_private.office_ledger_json(prior.id,prior.revision,prior.fields,prior.assignee_id,prior.modified_at,prior.reason);
  end if;

  select * into current_ from portal_private.office_ledger_entries e
    where e.project_id=p_project and e.kind=k and e.id=item;
  if coalesce(current_.revision,0)<>expected then
    raise exception using errcode='40001',message='ledger_stale';
  end if;
  if (expected=0 and (why<>'최초 등록' or payload->>'status'='취소')) or (expected>0 and why='최초 등록')
    or portal_private.office_ledger_valid(k,payload,current_.fields->>'status',
         clock_timestamp() at time zone 'Asia/Seoul') is not true then
    raise exception using errcode='22023',message='ledger_invalid_values';
  end if;
  if (not manager and assigned is distinct from current_.assignee_id) or (manager and assigned is not null and
    not (portal_private.office_ledger_candidates(p_project,snap,view_id) @> jsonb_build_array(jsonb_build_object('id',assigned)))) then
    raise exception using errcode='22023',message='ledger_invalid_assignment';
  end if;

  -- Exclusive access_lock above serializes the overlap check with all writers
  -- in the institution. Separate planned and actual intervals, half open.
  if k='volunteer' and payload->>'status' in ('배치 예정','활동 확인','발급 기록') then
    planned:=payload->>'status'='배치 예정';
    from_field:=case when planned then 'planStart' else 'start' end;
    to_field:=case when planned then 'planEnd' else 'end' end;
    if exists(
      select from portal_private.office_ledger_entries e
      where e.project_id=p_project and e.kind=k and e.id<>item
        and e.fields->>'date'=payload->>'date'
        and upper(replace(e.fields->>'code','-',''))=upper(replace(payload->>'code','-',''))
        and case when planned then e.fields->>'status'='배치 예정' else e.fields->>'status' in ('활동 확인','발급 기록') end
        and e.fields->>from_field<payload->>to_field and payload->>from_field<e.fields->>to_field
    ) then raise exception using errcode='23P01',message='ledger_overlap'; end if;
  end if;

  modified:=clock_timestamp();
  if expected=0 then
    insert into portal_private.office_ledger_entries(project_id,kind,id,created_by,assignee_id,revision,fields,reason,modified_at)
    values(p_project,k,item,p_actor,assigned,1,payload,why,modified);
  else
    update portal_private.office_ledger_entries e set revision=expected+1,assignee_id=assigned,
      fields=payload,reason=why,modified_at=modified
      where e.project_id=p_project and e.kind=k and e.id=item and e.revision=expected;
    if not found then raise exception using errcode='40001',message='ledger_stale'; end if;
  end if;
  insert into portal_private.office_ledger_versions(project_id,kind,id,revision,request_id,actor_id,assignee_id,fields,reason,modified_at)
    values(p_project,k,item,expected+1,req,p_actor,assigned,payload,why,modified);
  return portal_private.office_ledger_json(item,expected+1,payload,assigned,modified,why);
exception when unique_violation then
  -- Do not echo a conflicting source number or a different person's data.
  raise exception using errcode='23505',message='ledger_duplicate';
end;
$$;

revoke all on function portal_private.office_ledger_valid(text,jsonb,text,timestamp),
  portal_private.office_ledger_candidates(uuid,jsonb,text),
  portal_private.office_ledger_json(uuid,integer,jsonb,uuid,timestamptz,text),
  portal_private.office_ledgers(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.office_ledgers(uuid,uuid,text,jsonb) to authenticated;
reset role;
do $leave$
begin
  if current_setting('office_ledgers.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('office_ledgers.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('office_ledgers.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_office_ledgers_v1(p_project_id uuid,p_expected_actor_id uuid,p_kind text,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.office_ledgers(p_project_id,p_expected_actor_id,p_kind,p_command);
$$;
revoke all on function public.portal_office_ledgers_v1(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.portal_office_ledgers_v1(uuid,uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

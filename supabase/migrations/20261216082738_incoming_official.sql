begin;

-- A missing document number or institution is not a shared blank identifier.
-- Complete keys keep the existing year, direction and normalization rules.
drop index portal_private.office_ledger_dispatch;
create unique index office_ledger_dispatch on portal_private.office_ledger_entries (
  project_id, (fields->>'direction'), (left(fields->>'date',4)),
  (lower(regexp_replace(fields->>'agency',U&'[ \00A0\1680\2000-\200A\202F\205F\3000\FEFF]','','g'))),
  (lower(regexp_replace(fields->>'number',U&'[ \00A0\1680\2000-\200A\202F\205F\3000\FEFF]','','g')))
) where kind='official' and fields->>'number'<>'' and fields->>'agency'<>'';

-- A reservation precedes the first save, so entry_id may not yet exist.
-- The uploader, document, storage key and file attributes cannot be changed.
create table portal_private.incoming_official_files (
  project_id uuid not null references public.portal_projects(id),
  id uuid not null,
  entry_id uuid not null,
  uploader uuid not null references auth.users(id),
  filename text not null check (length(filename) between 1 and 200 and filename !~ '[/\\[:cntrl:]]'),
  mime text not null,
  size_bytes integer not null check (size_bytes between 1 and 20971520),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  object_path text generated always as (project_id::text||'/'||id::text) stored unique,
  reserved_at timestamptz not null default statement_timestamp(),
  committed_at timestamptz,
  cancelled_at timestamptz,
  primary key (project_id,id),
  check (committed_at is null or cancelled_at is null)
);
create index incoming_files_by_document on portal_private.incoming_official_files(project_id, entry_id);
create index incoming_files_by_user on portal_private.incoming_official_files(uploader);
alter table portal_private.incoming_official_files enable row level security;
revoke all on portal_private.incoming_official_files from public,anon,authenticated,service_role;
grant select,insert,update(committed_at,cancelled_at) on portal_private.incoming_official_files to portal_foundation_executor;

-- Use the same authoritative menu role as role_page_read_v5. Neither form
-- fields nor a free-text HR department confer access. Legacy records without
-- visibility keep their named assignee and remain private otherwise.
alter policy office_entries_read on portal_private.office_ledger_entries using (
  portal_private.access_can(project_id,'documents','read') and
  (portal_private.access_admin(project_id) or portal_private.access_staff_active(project_id)) and
  case when kind='official' and fields->>'direction'='수신' then
    portal_private.access_admin(project_id) or
    case
      when not fields ? 'visibility' or fields->>'visibility'='individual'
        then assignee_id=(select portal_private.foundation_actor())
      when fields->>'visibility'='staff' then true
      when fields->>'visibility'='education'
        then portal_private.role_page_role(project_id,(select portal_private.foundation_actor())) in ('education','education-lead')
      when fields->>'visibility'='admin'
        then portal_private.role_page_role(project_id,(select portal_private.foundation_actor()))='admin'
      else false
    end
  else portal_private.access_can(project_id,'documents','write')
      or created_by=(select portal_private.foundation_actor())
      or assignee_id=(select portal_private.foundation_actor())
  end
);
create policy incoming_insert_guard on portal_private.office_ledger_entries as restrictive
  for insert to portal_foundation_executor with check (
    kind<>'official' or fields->>'direction'<>'수신' or portal_private.access_admin(project_id));
create policy incoming_edit_guard on portal_private.office_ledger_entries as restrictive
  for update to portal_foundation_executor
  using (kind<>'official' or fields->>'direction'<>'수신' or portal_private.access_admin(project_id))
  with check (kind<>'official' or fields->>'direction'<>'수신' or portal_private.access_admin(project_id));
create policy incoming_versions_guard on portal_private.office_ledger_versions as restrictive
  for all to portal_foundation_executor
  using (kind<>'official' or fields->>'direction'<>'수신' or portal_private.access_admin(project_id))
  with check (kind<>'official' or fields->>'direction'<>'수신' or portal_private.access_admin(project_id));

-- For a published file, follow the *current* parent and its SELECT policy.
-- Removing a file or narrowing visibility revokes access without moving bytes.
create policy incoming_files_read on portal_private.incoming_official_files for select to portal_foundation_executor
  using (
    (committed_at is null and uploader=(select portal_private.foundation_actor()) and portal_private.access_admin(project_id))
    or (committed_at is not null and exists (
      select from portal_private.office_ledger_entries e
      where (e.project_id,e.id)=(incoming_official_files.project_id,incoming_official_files.entry_id)
        and e.kind='official' and e.fields->>'direction'='수신'
        and incoming_official_files.id::text=any(string_to_array(e.fields->>'files',','))))
  );
create policy incoming_files_reserve on portal_private.incoming_official_files for insert to portal_foundation_executor
  with check (uploader=(select portal_private.foundation_actor()) and portal_private.access_admin(project_id)
    and committed_at is null and cancelled_at is null);
create policy incoming_files_finish on portal_private.incoming_official_files for update to portal_foundation_executor
  using (uploader=(select portal_private.foundation_actor()) and portal_private.access_admin(project_id)
    and committed_at is null and cancelled_at is null)
  with check (uploader=(select portal_private.foundation_actor()) and portal_private.access_admin(project_id));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('hwasun-incoming-official','hwasun-incoming-official',false,20971520,array[
  'application/x-hwp','application/vnd.hancom.hwpx','application/pdf',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv','image/jpeg','image/png','image/webp','image/heic'
]);

-- Resolve the Storage namespace at creation time, without granting the
-- executor new schema privileges. Its existing SELECT grant is subject to RLS.
create policy incoming_object_commit on storage.objects for select to portal_foundation_executor
  using (bucket_id='hwasun-incoming-official' and owner_id=(select portal_private.foundation_actor())::text
    and exists(select from portal_private.incoming_official_files f where f.object_path=storage.objects.name
      and f.uploader=(select portal_private.foundation_actor()) and f.committed_at is null and f.cancelled_at is null));
create function portal_private.incoming_official_uploaded(p_path text,p_owner uuid,p_bytes integer,p_mime text)
returns boolean language sql stable security invoker set search_path='' set row_security=on
begin atomic
  select exists(select from storage.objects o where o.bucket_id='hwasun-incoming-official' and o.name=p_path
    and o.owner_id=p_owner::text and o.metadata->>'size'=p_bytes::text
    and lower(split_part(o.metadata->>'mimetype',';',1))=p_mime);
end;
revoke all on function portal_private.incoming_official_uploaded(text,uuid,integer,text) from public,anon,authenticated,service_role;
grant execute on function portal_private.incoming_official_uploaded(text,uuid,integer,text) to portal_foundation_executor;


-- Store functions under the existing restricted executor. Restore both the
-- grantor-specific membership options and schema privileges before commit.
do $enter$
declare membership record;
begin
  select set_option into membership from pg_auth_members where roleid='portal_foundation_executor'::regrole
    and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('incoming_official.membership',case when membership.set_option then 'retain'
    when membership.set_option is false then 'restore' else 'absent' end,true);
  if membership.set_option is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not membership.set_option then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('incoming_official.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;


-- Untrusted JSON must be a flat object of exactly the supported fields.
-- Empty optional strings and omitted optional fields are both accepted.
create or replace function portal_private.office_ledger_valid(k text,v jsonb,previous text,kst timestamp)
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
      if direction_='수신' then
        allowed:=allowed||array['visibility','files'];
        needed:=array['title','date','status','direction'];
        if v ? 'visibility' and (v->>'visibility' in ('private','education','admin','staff','individual')) is not true then
          return false;
        end if;
        if v ? 'files' then
          if length(v->>'files')>406 or coalesce(v->>'files','')='' or
             exists(select from unnest(string_to_array(v->>'files',',')) item
               where portal_private.ops_uuid(to_jsonb(item)) is not true) then return false; end if;
        end if;
      else
        needed:=needed||array['direction','agency','number'];
      end if;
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
       length(value_)>(case when long_field then 500 when field='files' then 406 else 120 end) or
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


-- The same current session, page and institution checks cover the ledger,
-- metadata RPC, uploaded bytes and every subsequent authenticated download.
create function portal_private.ledger_screen_scope(p_project uuid,p_actor uuid,view_id text,write_ boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare snap jsonb; manager boolean;
begin
  if p_actor is null or p_actor is distinct from portal_private.foundation_actor() or p_project is null then
    raise exception using errcode='42501',message='ledger_access_required';
  end if;
  -- Same project lock for ledger writes, membership and page-policy changes.
  -- Recheck both identity and the exact screen for every operation and retry.
  perform portal_private.access_lock(p_project,write_);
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
  return snap;
end;
$$;

-- Only the shared ledger entrypoint calls this invoker after checking the
-- current account and menu. A client never supplies a storage path or user.
create function portal_private.incoming_file_command(p_project uuid,p_actor uuid,cmd jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare
  action text:=cmd->>'op';
  item uuid;
  target uuid;
  file_ portal_private.incoming_official_files;
  names text[];
  files jsonb;
  expected_mime text;
begin
  if not portal_private.ops_keys(cmd,case action
       when 'listFiles' then array['op','id']
       when 'prepareFile' then array['op','id','fileId','name','size','mime','sha256']
       else array['op','id','fileId'] end)
     or portal_private.ops_uuid(cmd->'id') is not true then
    raise exception using errcode='22023',message='ledger_invalid_file_request';
  end if;
  item:=(cmd->>'id')::uuid;
  if action='listFiles' then
    select string_to_array(e.fields->>'files',',') into names from portal_private.office_ledger_entries e
      where e.project_id=p_project and e.id=item and e.kind='official' and e.fields->>'direction'='수신';
    if not found then raise exception using errcode='42501',message='ledger_access_required'; end if;
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',f.id,'name',f.filename,'mime',f.mime,'size',f.size_bytes,'sha256',f.sha256,'path',f.object_path)
      order by l.position),'[]'::jsonb) into files
      from unnest(names) with ordinality l(file_id,position)
      join portal_private.incoming_official_files f on f.id=l.file_id::uuid
      where f.project_id=p_project and f.entry_id=item and f.committed_at is not null;
    return jsonb_build_object('files',files);
  end if;

  if action not in ('prepareFile','cancelFile') or portal_private.ops_uuid(cmd->'fileId') is not true then
    raise exception using errcode='22023',message='ledger_invalid_file_request';
  end if;
  target:=(cmd->>'fileId')::uuid;
  select * into file_ from portal_private.incoming_official_files f where f.project_id=p_project and f.id=target;
  if found and (file_.entry_id<>item or file_.uploader<>p_actor) then
    raise exception using errcode='42501',message='ledger_access_required';
  end if;
  if action='cancelFile' then
    if file_.committed_at is not null then raise exception using errcode='40001',message='ledger_file_attached'; end if;
    update portal_private.incoming_official_files f set cancelled_at=clock_timestamp()
      where f.project_id=p_project and f.id=target and f.cancelled_at is null and f.committed_at is null;
    return jsonb_build_object('id',target);
  end if;

  if file_.cancelled_at is not null or exists (
    select from portal_private.office_ledger_entries where project_id=p_project and id=item
      and kind='official' and fields->>'direction'<>'수신') then
    raise exception using errcode='40001',message='ledger_file_stale';
  end if;
  expected_mime:=case lower(substring(cmd->>'name' from '[.]([[:alnum:]]+)$'))
    when 'hwp' then 'application/x-hwp' when 'hwpx' then 'application/vnd.hancom.hwpx'
    when 'xls' then 'application/vnd.ms-excel'
    when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    when 'pdf' then 'application/pdf' when 'csv' then 'text/csv'
    when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg'
    when 'png' then 'image/png' when 'webp' then 'image/webp' when 'heic' then 'image/heic' end;
  if portal_private.work_form_text(cmd->'name',200) is not true or cmd->>'name' ~ '[/\\]'
    or expected_mime is null or expected_mime is distinct from cmd->>'mime'
    or portal_private.ops_integer(cmd->'size',1,20971520) is not true
    or (jsonb_typeof(cmd->'sha256')='string' and cmd->>'sha256' ~ '^[0-9a-f]{64}$') is not true then
    raise exception using errcode='22023',message='ledger_invalid_file';
  end if;
  if file_.id is null then
    insert into portal_private.incoming_official_files(project_id,id,entry_id,uploader,filename,mime,size_bytes,sha256)
    values(p_project,target,item,p_actor,cmd->>'name',expected_mime,(cmd->>'size')::numeric::integer,cmd->>'sha256')
    returning * into file_;
  elsif (file_.filename,file_.mime,file_.size_bytes,file_.sha256) is distinct from
    (cmd->>'name',expected_mime,(cmd->>'size')::numeric::integer,cmd->>'sha256') then
    raise exception using errcode='40001',message='ledger_file_stale';
  end if;
  return jsonb_build_object('id',target,'path',file_.object_path);
end;
$$;

-- Called in the same locked transaction as the current row and immutable
-- history. Failure of any part rolls the entire submission back. A removed
-- object cannot be reattached from an old revision by supplying its ID.
create function portal_private.incoming_file_commit(p_project uuid,p_actor uuid,item uuid,manifest text,previous text)
returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare
  ids uuid[]:=string_to_array(manifest,',')::uuid[];
  target uuid;
  file_ portal_private.incoming_official_files;
  bytes_ integer:=0;
begin
  if cardinality(ids) not between 1 and 11 or cardinality(ids)<>(select count(distinct i) from unnest(ids) i) then
    raise exception using errcode='22023',message='ledger_invalid_files';
  end if;
  foreach target in array ids loop
    select * into file_ from portal_private.incoming_official_files f
      where f.project_id=p_project and f.entry_id=item and f.id=target and f.cancelled_at is null;
    if not found or target=ids[1] and file_.mime<>'application/pdf' then
      raise exception using errcode='22023',message='ledger_invalid_file';
    end if;
    bytes_:=bytes_+file_.size_bytes;
    if bytes_>52428800 then raise exception using errcode='22023',message='ledger_files_too_large'; end if;
    if file_.committed_at is not null then
      if (target::text=any(string_to_array(previous,','))) is not true then
        raise exception using errcode='22023',message='ledger_invalid_file';
      end if;
    else
      if file_.uploader<>p_actor or not portal_private.incoming_official_uploaded(
          file_.object_path,p_actor,file_.size_bytes,file_.mime) then
        raise exception using errcode='55000',message='ledger_upload_pending';
      end if;
      update portal_private.incoming_official_files f set committed_at=clock_timestamp()
        where f.project_id=p_project and f.id=target and f.cancelled_at is null and f.committed_at is null;
      if not found then raise exception using errcode='40001',message='ledger_file_stale'; end if;
    end if;
  end loop;
end;
$$;

-- Replace the original implementation in place, leaving no old RPC that
-- could retrieve a wider view or save an unchecked attachment manifest.
create or replace function portal_private.office_ledgers(p_project uuid,p_actor uuid,k text,cmd jsonb)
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
  if view_id is null or op is null or op not in ('list','history','save','listFiles','prepareFile','cancelFile') or octet_length(cmd::text)>32768 then
    raise exception using errcode='22023',message='ledger_invalid_request';
  end if;

  snap:=portal_private.ledger_screen_scope(p_project,p_actor,view_id,op in ('save','prepareFile','cancelFile'));
  manager:=portal_private.access_admin(p_project) is true;
  writer:=portal_private.access_can(p_project,'documents','write') is true;
  if op in ('listFiles','prepareFile','cancelFile') then
    if k<>'official' then raise exception using errcode='22023',message='ledger_invalid_request'; end if;
    if op<>'listFiles' and not (writer and manager) then
      raise exception using errcode='42501',message='ledger_write_required';
    end if;
    return portal_private.incoming_file_command(p_project,p_actor,cmd);
  end if;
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
    -- Current access is enforced by office_entries_read. Staff receive no
    -- internal notes, other recipient identities or private audit reasons.
    select coalesce(jsonb_agg(case
      when k='official' and not manager and e.fields->>'direction'='수신' and e.fields ? 'visibility' then
        portal_private.office_ledger_json(e.id,e.revision,e.fields-'note',
          case when e.assignee_id=p_actor then p_actor end,e.modified_at,
          case when e.revision=1 then '최초 등록' else '정정' end)
      else portal_private.office_ledger_json(e.id,e.revision,e.fields,e.assignee_id,e.modified_at,e.reason)
      end
      order by e.fields->>'date' desc,e.modified_at desc,e.id),'[]'::jsonb) into result_
    from portal_private.office_ledger_entries e
    where e.project_id=p_project and e.kind=k;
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
  if k='official' and payload->>'direction'='수신' and not manager then
    raise exception using errcode='42501',message='ledger_write_required';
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
  if k='official' and payload->>'direction'='수신' and (
    (payload ? 'visibility' and (payload->>'visibility'='individual')<>(assigned is not null))
    or (not payload ? 'visibility' and (current_.fields ? 'visibility' or payload ? 'files'))
  ) then
    raise exception using errcode='22023',message='ledger_invalid_visibility';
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
  if k='official' and payload ? 'files' then
    perform portal_private.incoming_file_commit(p_project,p_actor,item,payload->>'files',current_.fields->>'files');
  end if;
  insert into portal_private.office_ledger_versions(project_id,kind,id,revision,request_id,actor_id,assignee_id,fields,reason,modified_at)
    values(p_project,k,item,expected+1,req,p_actor,assigned,payload,why,modified);
  return portal_private.office_ledger_json(item,expected+1,payload,assigned,modified,why);
exception when unique_violation then
  -- Do not echo a conflicting source number or a different person's data.
  raise exception using errcode='23505',message='ledger_duplicate';
end;
$$;


-- The file SELECT policy follows the current receipt, including team
-- transfers and removals. Storage operation guards below exclude signing,
-- listing and copying even if a different bucket policy is permissive.
create function portal_private.incoming_official_object(bucket text,path text,operation text)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor uuid:=portal_private.foundation_actor();
  file_ portal_private.incoming_official_files;
  project_ uuid;
begin
  if bucket is distinct from 'hwasun-incoming-official' or actor is null then return false; end if;
  -- Resolve the project from the opaque key, then check the *current* file
  -- again under the same project lock as reassignment and visibility edits.
  select f.project_id into project_ from portal_private.incoming_official_files f where f.object_path=path;
  if not found then return false; end if;
  perform portal_private.ledger_screen_scope(project_,actor,'documents-correspondence',false);
  select * into file_ from portal_private.incoming_official_files f where f.object_path=path;
  if not found then return false; end if;
  if file_.committed_at is not null then return operation in ('read','download'); end if;
  if file_.uploader<>actor or portal_private.access_admin(file_.project_id) is not true
    or portal_private.access_can(file_.project_id,'documents','write') is not true then return false; end if;
  if file_.cancelled_at is not null then return operation in ('read','remove'); end if;
  -- The uploader can verify bytes after a lost response, before publication.
  return operation in ('read','download','upload');
exception when insufficient_privilege then return false;
end;
$$;

revoke all on function portal_private.ledger_screen_scope(uuid,uuid,text,boolean),
  portal_private.incoming_file_command(uuid,uuid,jsonb),
  portal_private.incoming_file_commit(uuid,uuid,uuid,text,text),
  portal_private.incoming_official_object(text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.incoming_official_object(text,text,text) to authenticated;
reset role;
do $leave$
begin
  if current_setting('incoming_official.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('incoming_official.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('incoming_official.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

-- Positive policies and independent restrictive guards protect against
-- unrelated permissive Storage policies, without changing another bucket.
create policy incoming_object_read on storage.objects for select to authenticated
  using (portal_private.incoming_official_object(bucket_id,name,'read'));
create policy incoming_object_insert on storage.objects for insert to authenticated
  with check (owner_id=(select auth.uid())::text and portal_private.incoming_official_object(bucket_id,name,'upload'));
create policy incoming_object_remove on storage.objects for delete to authenticated
  using (owner_id=(select auth.uid())::text and portal_private.incoming_official_object(bucket_id,name,'remove'));
-- Supabase also uses SELECT for listing, copying and signing. Only direct
-- authenticated downloads of published files or one's own unfinished upload
-- are allowed. Cancelled bytes are visible only within the remove operation.
create policy incoming_read_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id<>'hwasun-incoming-official' or case
    when storage.allow_only_operation('storage.object.get_authenticated') then portal_private.incoming_official_object(bucket_id,name,'download')
    when storage.allow_only_operation('storage.object.upload') then portal_private.incoming_official_object(bucket_id,name,'upload')
    when storage.allow_only_operation('storage.object.delete_many') then portal_private.incoming_official_object(bucket_id,name,'remove')
    else false end);
create policy incoming_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id<>'hwasun-incoming-official' or
    (storage.allow_only_operation('storage.object.upload') and owner_id=(select auth.uid())::text
      and portal_private.incoming_official_object(bucket_id,name,'upload')));
create policy incoming_remove_guard on storage.objects as restrictive for delete to authenticated
  using (bucket_id<>'hwasun-incoming-official' or
    (storage.allow_only_operation('storage.object.delete_many') and owner_id=(select auth.uid())::text
      and portal_private.incoming_official_object(bucket_id,name,'remove')));
create policy incoming_update_guard on storage.objects as restrictive for update to authenticated
  using (bucket_id<>'hwasun-incoming-official') with check (bucket_id<>'hwasun-incoming-official');
create policy incoming_anon_guard on storage.objects as restrictive for all to anon
  using (bucket_id<>'hwasun-incoming-official') with check (bucket_id<>'hwasun-incoming-official');

notify pgrst,'reload schema';
commit;

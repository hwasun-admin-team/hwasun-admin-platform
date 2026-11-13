-- Standalone internal staff basics; importing never creates Auth users or roles.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;

create function portal_private.staff_directory_allowed(p_project uuid)
returns boolean language sql stable security invoker set search_path='' set row_security=on as $$
 select portal_private.access_verified(portal_private.foundation_actor())
   and portal_private.hr_role(p_project,'hr');
$$;

create function portal_private.staff_directory_guard(p_project uuid,p_actor uuid)
returns void language plpgsql security invoker set search_path='' set row_security=on as $$
begin
 perform portal_private.hr_guard(p_project,p_actor);
 if not coalesce(portal_private.staff_directory_allowed(p_project),false) then
  raise exception using errcode='42501',message='현재 기관의 인사관리 권한이 필요합니다.';
 end if;
end;$$;

create function portal_private.staff_directory_keys(v jsonb,allowed text[])
returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
 if jsonb_typeof(v) is distinct from 'object' then return false;end if;
 return (select count(*) from jsonb_object_keys(v))=cardinality(allowed)
   and not exists(select 1 from jsonb_object_keys(v) k where not(k=any(allowed)));
end;$$;

create function portal_private.staff_directory_data(v jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
 if not portal_private.staff_directory_keys(v,array['employeeNumber','name','department','position','hireDate','email','phone','notes','status']) then return false;end if;
 return coalesce(
  portal_private.ops_text(v->'employeeNumber',80,true)
  and portal_private.ops_text(v->'name',120,true)
  and portal_private.ops_text(v->'department',120)
  and portal_private.ops_text(v->'position',120)
  and (v->'hireDate'='null'::jsonb or portal_private.ops_date(v->'hireDate',true))
  and portal_private.ops_text(v->'email',254)
  and portal_private.ops_text(v->'phone',80)
  and portal_private.ops_text(v->'notes',2000)
  and jsonb_typeof(v->'status')='string' and v->>'status' in ('unknown','active','inactive'),false);
end;$$;

create function portal_private.staff_directory_source(v jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
 if not portal_private.staff_directory_keys(v,array['sourceName','sourceSha256','sheet','row','sourceKey']) then return false;end if;
 return coalesce(portal_private.ops_text(v->'sourceName',200,true)
  and portal_private.ops_text(v->'sheet',120,true)
  and jsonb_typeof(v->'sourceSha256')='string' and v->>'sourceSha256' ~ '^[0-9a-f]{64}$'
  and jsonb_typeof(v->'sourceKey')='string' and v->>'sourceKey' ~ '^[0-9a-f]{64}$'
  and portal_private.ops_integer(v->'row',1,1000000),false);
end;$$;

create table public.portal_staff_directory_records(
 project_id uuid not null references public.portal_projects(id),
 id uuid not null,
 employee_number text not null,
 data jsonb not null check(portal_private.staff_directory_data(data)),
 source jsonb check(source is null or portal_private.staff_directory_source(source)),
 source_identity_hash text,
 revision integer not null default 1 check(revision between 1 and 1000000),
 archived_at timestamptz,
 created_at timestamptz not null default statement_timestamp(),
 updated_at timestamptz not null default statement_timestamp(),
 updated_by uuid not null references auth.users(id),
 primary key(project_id,id),
 unique(project_id,employee_number),
 check(employee_number=upper(btrim(data->>'employeeNumber'))),
 check((source is null and source_identity_hash is null) or
  (source is not null and source_identity_hash is not null and source_identity_hash ~ '^[0-9a-f]{64}$'))
);
create unique index staff_directory_source_unique on public.portal_staff_directory_records(project_id,(source->>'sourceKey')) where source is not null;
create index staff_directory_updated_by on public.portal_staff_directory_records(updated_by);

create table public.portal_staff_directory_receipts(
 project_id uuid not null references public.portal_projects(id),
 request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 command_hash text not null check(command_hash ~ '^[0-9a-f]{64}$'),
 receipt jsonb not null,
 created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,request_id)
);
create index staff_directory_receipt_actor on public.portal_staff_directory_receipts(actor_id);

create table public.portal_staff_directory_audit(
 project_id uuid not null references public.portal_projects(id),
 request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 action text not null check(action in ('saveStaff','archiveStaff','restoreStaff','importStaff')),
 record_id uuid,
 revision integer,
 reason text not null default '' check(length(reason)<=1000),
 imported integer not null default 0,
 skipped integer not null default 0,
 created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,request_id),
 foreign key(project_id,record_id) references public.portal_staff_directory_records(project_id,id)
);
create index staff_directory_audit_actor on public.portal_staff_directory_audit(actor_id);
create index staff_directory_audit_record on public.portal_staff_directory_audit(project_id,record_id);

do $$declare t text;begin
 foreach t in array array['records','receipts','audit'] loop
  execute format('alter table public.portal_staff_directory_%I enable row level security',t);
  execute format('revoke all on public.portal_staff_directory_%I from public,anon,authenticated,service_role',t);
  execute format('grant select,insert on public.portal_staff_directory_%I to portal_foundation_executor',t);
  execute format('create policy staff_directory_hr on public.portal_staff_directory_%I to portal_foundation_executor using(portal_private.staff_directory_allowed(project_id)) with check(portal_private.staff_directory_allowed(project_id))',t);
 end loop;
end;$$;
grant update(employee_number,data,revision,archived_at,updated_at,updated_by) on public.portal_staff_directory_records to portal_foundation_executor;

create function portal_private.staff_directory_record(r public.portal_staff_directory_records)
returns jsonb language sql immutable security invoker set search_path='' as $$
 select jsonb_build_object('id',r.id,'revision',r.revision,'data',r.data,'source',r.source,
  'accountUserId',null,'archivedAt',r.archived_at,'updatedAt',r.updated_at,'updatedBy',r.updated_by);
$$;

create function public.portal_staff_directory_read(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language plpgsql security definer set search_path='' set row_security=on set statement_timeout='15s' as $$
begin
 perform portal_private.staff_directory_guard(p_project_id,p_expected_actor_id);
 return jsonb_build_object('contractVersion','staff-directory-1','projectId',p_project_id,
  'actorId',portal_private.foundation_actor(),'staff',coalesce((select jsonb_agg(portal_private.staff_directory_record(r) order by r.employee_number,r.id)
  from public.portal_staff_directory_records r where r.project_id=p_project_id),'[]'::jsonb));
end;$$;

create function public.portal_staff_directory_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' set row_security=on set statement_timeout='30s' as $$
declare
 actor uuid:=portal_private.foundation_actor();typ text;fingerprint text;old public.portal_staff_directory_receipts;
 item uuid;expected integer;v jsonb;src jsonb;part jsonb;r public.portal_staff_directory_records;
 matched public.portal_staff_directory_records;number_key text;identity_hash text;receipt jsonb;result_id uuid;result_revision integer;
 imported integer:=0;skipped integer:=0;remark text:='';batch_size integer;
begin
 perform portal_private.staff_directory_guard(p_project_id,p_expected_actor_id);
 -- Permission revocation and the mutation cannot pass one another unnoticed.
 perform 1 from public.portal_memberships where project_id=p_project_id and user_id=actor for share;
 perform 1 from public.portal_hr_roles where project_id=p_project_id and user_id=actor for share;
 perform portal_private.staff_directory_guard(p_project_id,p_expected_actor_id);
 if p_request_id is null or jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>2000000 then
  raise exception using errcode='22023',message='직원 명부 요청 형식을 확인하세요.';
 end if;
 fingerprint:=encode(sha256(convert_to(p_command::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,136));
 select * into old from public.portal_staff_directory_receipts where project_id=p_project_id and request_id=p_request_id;
 if found then
  if old.actor_id<>actor or old.command_hash<>fingerprint then
   raise exception using errcode='22023',message='같은 요청 번호에 다른 입력을 사용할 수 없습니다.';
  end if;
  return old.receipt;
 end if;
 typ:=p_command->>'type';
 if typ='saveStaff' then
  if not portal_private.staff_directory_keys(p_command,array['type','id','expectedRevision','data'])
   or not portal_private.ops_uuid(p_command->'id') or not portal_private.ops_integer(p_command->'expectedRevision',0,999999)
   or not portal_private.staff_directory_data(p_command->'data') then
   raise exception using errcode='22023',message='직원번호·성명과 기본정보 입력을 확인하세요.';
  end if;
  item:=(p_command->>'id')::uuid;expected:=(p_command->>'expectedRevision')::integer;v:=p_command->'data';
  v:=v||jsonb_build_object('employeeNumber',btrim(v->>'employeeNumber'),'name',btrim(v->>'name'),'hireDate',nullif(v->>'hireDate',''));
  number_key:=upper(v->>'employeeNumber');
  select * into r from public.portal_staff_directory_records where project_id=p_project_id and id=item;
  if (found and (r.revision<>expected or r.archived_at is not null)) or (not found and expected<>0) then
   raise exception using errcode='40001',message='직원 정보가 변경되었거나 삭제 보관 중입니다. 새로 확인하세요.';
  end if;
  if exists(select 1 from public.portal_staff_directory_records where project_id=p_project_id and employee_number=number_key and id<>item) then
   raise exception using errcode='40001',message='이미 등록된 직원번호입니다. 삭제 보관 명부도 확인하세요.';
  end if;
  insert into public.portal_staff_directory_records(project_id,id,employee_number,data,updated_by)
   values(p_project_id,item,number_key,v,actor)
   on conflict(project_id,id) do update set employee_number=excluded.employee_number,data=excluded.data,
    revision=portal_staff_directory_records.revision+1,updated_at=statement_timestamp(),updated_by=actor
   returning * into r;
  result_id:=r.id;result_revision:=r.revision;
 elsif typ in ('archiveStaff','restoreStaff') then
  if not portal_private.staff_directory_keys(p_command,array['type','id','expectedRevision','reason'])
   or not portal_private.ops_uuid(p_command->'id') or not portal_private.ops_integer(p_command->'expectedRevision',1,999999)
   or not portal_private.ops_text(p_command->'reason',1000,true) then
   raise exception using errcode='22023',message='대상 직원과 삭제·복구 사유를 확인하세요.';
  end if;
  item:=(p_command->>'id')::uuid;expected:=(p_command->>'expectedRevision')::integer;remark:=btrim(p_command->>'reason');
  select * into r from public.portal_staff_directory_records where project_id=p_project_id and id=item;
  if not found or r.revision<>expected or (typ='archiveStaff' and r.archived_at is not null) or (typ='restoreStaff' and r.archived_at is null) then
   raise exception using errcode='40001',message='직원 정보나 삭제 보관 상태가 변경되었습니다. 새로 확인하세요.';
  end if;
  update public.portal_staff_directory_records set archived_at=case when typ='archiveStaff' then statement_timestamp() else null end,
   revision=revision+1,updated_by=actor,updated_at=statement_timestamp()
   where project_id=p_project_id and id=item returning * into r;
  result_id:=r.id;result_revision:=r.revision;
 elsif typ='importStaff' then
  if not portal_private.staff_directory_keys(p_command,array['type','rows']) or jsonb_typeof(p_command->'rows') is distinct from 'array' then
   raise exception using errcode='22023',message='직원 명부 일괄 등록 형식을 확인하세요.';
  end if;
  batch_size:=jsonb_array_length(p_command->'rows');
  if batch_size not between 1 and 200 then raise exception using errcode='22023',message='직원 명부는 한 번에 1~200명 등록할 수 있습니다.';end if;
  -- Reject ambiguous rows before any insert. An exception rolls back the whole batch.
  for part in select value from jsonb_array_elements(p_command->'rows') loop
   if not portal_private.staff_directory_keys(part,array['id','data','source'])
    or not portal_private.ops_uuid(part->'id') or not portal_private.staff_directory_data(part->'data')
    or not portal_private.staff_directory_source(part->'source') then
    raise exception using errcode='22023',message='일괄 등록의 기본정보·출처·원본 행을 확인하세요.';
   end if;
  end loop;
  if (select count(distinct value->>'id') from jsonb_array_elements(p_command->'rows'))<>batch_size
   or (select count(distinct upper(btrim(value->'data'->>'employeeNumber'))) from jsonb_array_elements(p_command->'rows'))<>batch_size
   or (select count(distinct value->'source'->>'sourceKey') from jsonb_array_elements(p_command->'rows'))<>batch_size then
   raise exception using errcode='22023',message='명부 안의 직원번호·출처 행이 중복됩니다. 대조 후 다시 등록하세요.';
  end if;
  for part in select value from jsonb_array_elements(p_command->'rows') loop
   item:=(part->>'id')::uuid;v:=part->'data';src:=part->'source';
   v:=v||jsonb_build_object('employeeNumber',btrim(v->>'employeeNumber'),'name',btrim(v->>'name'),'hireDate',nullif(v->>'hireDate',''));
   number_key:=upper(v->>'employeeNumber');
   identity_hash:=encode(sha256(convert_to(jsonb_build_array(number_key,v->>'name')::text,'UTF8')),'hex');
   select * into r from public.portal_staff_directory_records where project_id=p_project_id and id=item;
   select * into matched from public.portal_staff_directory_records where project_id=p_project_id and source->>'sourceKey'=src->>'sourceKey';
   if found then
    if matched.source_identity_hash<>identity_hash or (r.id is not null and r.id<>matched.id)
     or matched.source->>'sourceSha256'<>src->>'sourceSha256'
     or matched.source->>'sheet'<>src->>'sheet' or matched.source->'row'<>src->'row' then
     raise exception using errcode='40001',message='같은 원본 행에 다른 직원 정보가 있습니다. 담당자가 대조해야 합니다.';
    end if;
    skipped:=skipped+1;continue;
   end if;
   if r.id is not null and (r.employee_number<>number_key or r.data->>'name'<>v->>'name') then
    raise exception using errcode='40001',message='기존 직원 식별자와 원본 정보가 다릅니다. 담당자가 대조해야 합니다.';
   end if;
   select * into matched from public.portal_staff_directory_records where project_id=p_project_id and employee_number=number_key;
   if found then
    if matched.data->>'name'<>v->>'name' then
     raise exception using errcode='40001',message='기존 직원번호의 성명이 원본과 다릅니다. 담당자가 대조해야 합니다.';
    end if;
    skipped:=skipped+1;continue;
   end if;
   if r.id is not null then raise exception using errcode='40001',message='직원 식별자가 이미 사용 중입니다. 담당자가 대조해야 합니다.';end if;
   insert into public.portal_staff_directory_records(project_id,id,employee_number,data,source,source_identity_hash,updated_by)
    values(p_project_id,item,number_key,v,src,identity_hash,actor);
   imported:=imported+1;
  end loop;
 else raise exception using errcode='22023',message='지원하지 않는 직원 명부 요청입니다.';
 end if;
 receipt:=jsonb_build_object('contractVersion','staff-directory-1','requestId',p_request_id,'saved',true,
  'id',result_id,'revision',result_revision,'imported',imported,'skipped',skipped);
 -- Audit and idempotency contain identifiers/counts/reasons/hash, never copied staff basics.
 insert into public.portal_staff_directory_audit(project_id,request_id,actor_id,action,record_id,revision,reason,imported,skipped)
  values(p_project_id,p_request_id,actor,typ,result_id,result_revision,remark,imported,skipped);
 insert into public.portal_staff_directory_receipts(project_id,request_id,actor_id,command_hash,receipt)
  values(p_project_id,p_request_id,actor,fingerprint,receipt);
 return receipt;
end;$$;

do $$declare f record;original_role text:=current_user;begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where (n.nspname='portal_private' and p.proname like 'staff_directory_%') or (n.nspname='public' and p.proname like 'portal_staff_directory_%') loop
  execute format('alter function %s owner to portal_foundation_executor',f.sig);
 end loop;
 set local role portal_foundation_executor;
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where (n.nspname='portal_private' and p.proname like 'staff_directory_%') or (n.nspname='public' and p.proname like 'portal_staff_directory_%') loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.sig);
 end loop;
 grant execute on function public.portal_staff_directory_read(uuid,uuid),public.portal_staff_directory_command(uuid,uuid,uuid,jsonb) to authenticated;
 execute format('set local role %I',original_role);
end;$$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

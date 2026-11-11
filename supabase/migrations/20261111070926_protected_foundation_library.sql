-- Approved hwasun-admin-dev only. Empty protected library; no people, grants or documents seeded.
begin;
create role portal_foundation_executor nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
create function portal_private.foundation_actor() returns uuid language sql stable security invoker set search_path='' begin atomic select auth.uid(); end;
alter function portal_private.foundation_actor() owner to portal_foundation_executor;
grant select on public.portal_memberships to portal_foundation_executor;
grant update(user_id) on public.portal_memberships to portal_foundation_executor;
create policy foundation_membership_read on public.portal_memberships for select to portal_foundation_executor using(user_id=(select portal_private.foundation_actor()));
create policy foundation_membership_lock on public.portal_memberships for update to portal_foundation_executor using(user_id=(select portal_private.foundation_actor())) with check(user_id=(select portal_private.foundation_actor()));
create function portal_private.foundation_member(p_project uuid) returns boolean language sql stable security invoker set search_path='' as $$ select exists(select 1 from public.portal_memberships where project_id=p_project and user_id=(select portal_private.foundation_actor()) and role in ('coordinator','developer','reviewer')); $$;
alter function portal_private.foundation_member(uuid) owner to portal_foundation_executor;

create table public.portal_foundation_operators(project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),can_approve boolean not null default false,granted_by uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),primary key(project_id,user_id),foreign key(project_id,user_id) references public.portal_memberships(project_id,user_id) on delete cascade);
create index foundation_operators_user on public.portal_foundation_operators(user_id);
create index foundation_operators_granter on public.portal_foundation_operators(granted_by);
create table public.portal_foundation_teaching_assignments(project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),program_id text not null check(length(program_id) between 1 and 160 and program_id !~ '[\x00-\x1f]'),assigned_by uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),primary key(project_id,user_id,program_id),foreign key(project_id,user_id) references public.portal_memberships(project_id,user_id) on delete cascade);
create index foundation_assignments_user on public.portal_foundation_teaching_assignments(user_id);
create index foundation_assignments_assigner on public.portal_foundation_teaching_assignments(assigned_by);
create table public.portal_foundation_items(
 project_id uuid not null references public.portal_projects(id),id uuid not null,
 filename text not null check(length(filename) between 1 and 200 and filename !~ '[/\\\x00-\x1f]'),mime text not null,size integer not null check(size between 1 and 20971520),
 revision integer not null check(revision between 1 and 1000),original_version_id uuid not null,current_version_id uuid not null,metadata jsonb not null,
 review_state text not null default 'draft' check(review_state in ('draft','submitted','approved')),submitted_by uuid references auth.users(id),approved_by uuid references auth.users(id),approved_revision integer,
 created_by uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),updated_at timestamptz not null default statement_timestamp(),primary key(project_id,id)
);
create index foundation_items_updated on public.portal_foundation_items(project_id,updated_at desc,id);
create index foundation_items_creator on public.portal_foundation_items(created_by);
create index foundation_items_submitter on public.portal_foundation_items(submitted_by);
create index foundation_items_approver on public.portal_foundation_items(approved_by);
create table public.portal_foundation_uploads(
 id uuid primary key,project_id uuid not null references public.portal_projects(id),item_id uuid not null,actor_id uuid not null references auth.users(id),expected_revision integer not null check(expected_revision between 0 and 999),
 filename text not null,mime text not null,size integer not null check(size between 1 and 20971520),sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),metadata jsonb not null,path text not null unique,
 status text not null default 'pending' check(status in ('pending','committed','cancelled')),result jsonb,created_at timestamptz not null default statement_timestamp(),unique(project_id,item_id,id)
);
create index foundation_upload_actor on public.portal_foundation_uploads(actor_id);
create index foundation_upload_project on public.portal_foundation_uploads(project_id,item_id);
create table public.portal_foundation_versions(
 project_id uuid not null,item_id uuid not null,id uuid not null,version integer not null check(version between 1 and 1000),filename text not null,mime text not null,size integer not null,sha256 text not null,path text not null unique,metadata jsonb not null,
 created_by uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),primary key(project_id,item_id,id),unique(project_id,item_id,version),foreign key(project_id,item_id) references public.portal_foundation_items(project_id,id),foreign key(project_id,item_id,id) references public.portal_foundation_uploads(project_id,item_id,id)
);
create index foundation_versions_creator on public.portal_foundation_versions(created_by);
alter table public.portal_foundation_items add constraint foundation_original_fk foreign key(project_id,id,original_version_id) references public.portal_foundation_versions(project_id,item_id,id) deferrable initially deferred,add constraint foundation_current_fk foreign key(project_id,id,current_version_id) references public.portal_foundation_versions(project_id,item_id,id) deferrable initially deferred;
create table public.portal_foundation_reviews(project_id uuid not null,item_id uuid not null,revision integer not null,version_id uuid not null,action text not null check(action in ('submitted','approved')),actor_id uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),primary key(project_id,item_id,revision,action),foreign key(project_id,item_id,version_id) references public.portal_foundation_versions(project_id,item_id,id));
create index foundation_reviews_actor on public.portal_foundation_reviews(actor_id);

-- Only the non-login executor can touch tables. Its RLS still checks current membership.
do $$ declare t text; begin foreach t in array array['operators','teaching_assignments','items','uploads','versions','reviews'] loop
 execute format('alter table public.portal_foundation_%I enable row level security',t);
 execute format('revoke all on public.portal_foundation_%I from public,anon,authenticated,service_role',t);
 execute format('grant select,insert on public.portal_foundation_%I to portal_foundation_executor',t);
 execute format('create policy foundation_executor on public.portal_foundation_%I to portal_foundation_executor using(portal_private.foundation_member(project_id)) with check(portal_private.foundation_member(project_id))',t);
 end loop; end $$;
grant update(can_approve) on public.portal_foundation_operators to portal_foundation_executor;
grant update(filename,mime,size,revision,current_version_id,metadata,review_state,submitted_by,approved_by,approved_revision,updated_at) on public.portal_foundation_items to portal_foundation_executor;
grant update(status,result) on public.portal_foundation_uploads to portal_foundation_executor;

create function portal_private.foundation_operator(p_project uuid) returns boolean language sql stable security invoker set search_path='' as $$ select portal_private.foundation_member(p_project) and exists(select 1 from public.portal_foundation_operators where project_id=p_project and user_id=portal_private.foundation_actor()); $$;
alter function portal_private.foundation_operator(uuid) owner to portal_foundation_executor;
create function portal_private.foundation_approver(p_project uuid) returns boolean language sql stable security invoker set search_path='' as $$ select portal_private.foundation_member(p_project) and exists(select 1 from public.portal_foundation_operators where project_id=p_project and user_id=portal_private.foundation_actor() and can_approve); $$;
alter function portal_private.foundation_approver(uuid) owner to portal_foundation_executor;
create function portal_private.foundation_read_metadata(p_project uuid,p_metadata jsonb) returns boolean language sql stable security invoker set search_path='' as $$ select portal_private.foundation_member(p_project) and (portal_private.foundation_operator(p_project) or (p_metadata->>'visibility'='teaching' and p_metadata->>'bundleId' in ('programs','learners','attendance') and exists(select 1 from public.portal_foundation_teaching_assignments a where a.project_id=p_project and a.user_id=portal_private.foundation_actor() and a.program_id=p_metadata->>'programId'))); $$;
alter function portal_private.foundation_read_metadata(uuid,jsonb) owner to portal_foundation_executor;
create function portal_private.foundation_can_read(p public.portal_foundation_items) returns boolean language sql stable security invoker set search_path='' as $$ select portal_private.foundation_read_metadata(p.project_id,p.metadata); $$;
alter function portal_private.foundation_can_read(public.portal_foundation_items) owner to portal_foundation_executor;
create function portal_private.foundation_mime(p_name text) returns text language sql immutable security invoker set search_path='' as $$ select case lower(substring(p_name from '\.([^.]+)$')) when 'pdf' then 'application/pdf' when 'hwp' then 'application/x-hwp' when 'hwpx' then 'application/vnd.hancom.hwpx' when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' when 'xls' then 'application/vnd.ms-excel' when 'csv' then 'text/csv' when 'png' then 'image/png' when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg' when 'webp' then 'image/webp' when 'heic' then 'image/heic' end; $$;
alter function portal_private.foundation_mime(text) owner to portal_foundation_executor;
create function portal_private.foundation_metadata(p jsonb) returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare k text;v text;begin
 if jsonb_typeof(p) is distinct from 'object' or (p->>'bundleId') not in ('programs','learners','attendance','contracts','payments','settlement','operations') or p->>'bundleId' is null or (p->>'documentKind') not in ('blankForm','guideline','schedule','ledger','evidence','personalRecord','signedCopy') or p->>'documentKind' is null or p->>'visibility' not in ('operators','teaching') or p->>'visibility' is null or jsonb_typeof(p->'title') is distinct from 'string' or length(trim(p->>'title')) not between 1 and 300 then return false;end if;
 for k,v in select key,value from jsonb_each_text(p) loop
  if k not in ('bundleId','programId','title','documentKind','revisionDate','appliesFrom','appliesTo','referenceLocation','reviewNote','visibility','academicYear','semester') then return false; end if;
  if k in ('academicYear','semester') then if jsonb_typeof(p->k)<>'number' or v !~ '^[0-9]+$' then return false;end if;if k='academicYear' and v::integer not between 1900 and 2200 then return false;end if;if k='semester' and v::integer not in (1,2) then return false;end if;
  else if jsonb_typeof(p->k)<>'string' or (case when k='reviewNote' then v ~ '[\x00-\x08\x0b\x0c\x0e-\x1f]' else v ~ '[\x00-\x1f]' end) or length(v)>(case when k in ('referenceLocation','reviewNote') then 1000 else 300 end) then return false;end if;end if;
  if k='programId' and length(v)>160 then return false;end if;
  if k in ('revisionDate','appliesFrom','appliesTo') and v<>'' then if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or v<'1900-01-01' or v>'2200-12-31' or to_char(v::date,'YYYY-MM-DD')<>v then return false;end if;end if;
 end loop;
 if nullif(p->>'appliesFrom','') is not null and nullif(p->>'appliesTo','') is not null and p->>'appliesFrom'>p->>'appliesTo' then return false;end if;
 if p->>'visibility'='teaching' and (p->>'bundleId' not in ('programs','learners','attendance') or nullif(trim(p->>'programId'),'') is null) then return false;end if;
 return true;
 exception when others then return false;end;
$$;
alter function portal_private.foundation_metadata(jsonb) owner to portal_foundation_executor;
create function portal_private.foundation_record(p public.portal_foundation_items) returns jsonb language sql immutable security invoker set search_path='' as $$ select jsonb_build_object('id',p.id,'projectId',p.project_id,'filename',p.filename,'mime',p.mime,'size',p.size,'revision',p.revision,'originalVersionId',p.original_version_id,'currentVersionId',p.current_version_id,'metadata',p.metadata,'reviewState',p.review_state,'submittedBy',p.submitted_by,'approvedBy',p.approved_by,'approvedRevision',p.approved_revision,'createdBy',p.created_by,'createdAt',p.created_at,'updatedAt',p.updated_at); $$;
alter function portal_private.foundation_record(public.portal_foundation_items) owner to portal_foundation_executor;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('hwasun-foundation','hwasun-foundation',false,20971520,array['application/pdf','application/x-hwp','application/vnd.hancom.hwpx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel','text/csv','image/png','image/jpeg','image/webp','image/heic']);
grant select on storage.objects to portal_foundation_executor;
create function portal_private.foundation_storage_info(p_path text) returns jsonb language sql stable security invoker set search_path='' begin atomic select jsonb_build_object('size',metadata->>'size','mime',metadata->>'mimetype','owner',owner_id) from storage.objects where bucket_id='hwasun-foundation' and name=p_path; end;
alter function portal_private.foundation_storage_info(text) owner to portal_foundation_executor;
create policy foundation_executor_object_read on storage.objects for select to portal_foundation_executor using(bucket_id='hwasun-foundation' and exists(select 1 from public.portal_foundation_uploads u where u.path=name and u.actor_id=portal_private.foundation_actor()));
create function portal_private.foundation_storage_allowed(p_bucket text,p_path text,p_operation text) returns boolean language plpgsql stable security definer set search_path='' set row_security=on as $$
declare u public.portal_foundation_uploads;d public.portal_foundation_items;v public.portal_foundation_versions;begin
 if p_bucket<>'hwasun-foundation' or portal_private.foundation_actor() is null then return false;end if;
 select * into u from public.portal_foundation_uploads where path=p_path;
 if not found or not portal_private.foundation_member(u.project_id) then return false;end if;
 if p_operation='insert' then return u.status='pending' and u.actor_id=portal_private.foundation_actor() and portal_private.foundation_operator(u.project_id);end if;
 if p_operation='delete' then return u.status='cancelled' and u.actor_id=portal_private.foundation_actor() and portal_private.foundation_operator(u.project_id);end if;
 if p_operation<>'select' then return false;end if;
 if u.status in ('pending','cancelled') then return u.actor_id=portal_private.foundation_actor() and portal_private.foundation_operator(u.project_id);end if;
 select * into d from public.portal_foundation_items where project_id=u.project_id and id=u.item_id;
 if not found or not portal_private.foundation_can_read(d) then return false;end if;
 select * into v from public.portal_foundation_versions where project_id=u.project_id and item_id=u.item_id and id=u.id;
 return found and portal_private.foundation_read_metadata(v.project_id,v.metadata);
 end;$$;
alter function portal_private.foundation_storage_allowed(text,text,text) owner to portal_foundation_executor;
create policy foundation_object_select on storage.objects for select to authenticated using(portal_private.foundation_storage_allowed(bucket_id,name,'select'));
create policy foundation_object_insert on storage.objects for insert to authenticated with check(owner_id=(select auth.uid()::text) and portal_private.foundation_storage_allowed(bucket_id,name,'insert'));
create policy foundation_object_delete on storage.objects for delete to authenticated using(portal_private.foundation_storage_allowed(bucket_id,name,'delete'));
-- Restrictive guards ensure unrelated permissive policies cannot expose or overwrite this bucket.
create policy foundation_select_guard on storage.objects as restrictive for select to authenticated using(bucket_id<>'hwasun-foundation' or portal_private.foundation_storage_allowed(bucket_id,name,'select'));
create policy foundation_insert_guard on storage.objects as restrictive for insert to authenticated with check(bucket_id<>'hwasun-foundation' or (owner_id=(select auth.uid()::text) and portal_private.foundation_storage_allowed(bucket_id,name,'insert')));
create policy foundation_update_guard on storage.objects as restrictive for update to authenticated using(bucket_id<>'hwasun-foundation') with check(bucket_id<>'hwasun-foundation');
create policy foundation_delete_guard on storage.objects as restrictive for delete to authenticated using(bucket_id<>'hwasun-foundation' or portal_private.foundation_storage_allowed(bucket_id,name,'delete'));
create policy foundation_anon_guard on storage.objects as restrictive for all to anon using(bucket_id<>'hwasun-foundation') with check(bucket_id<>'hwasun-foundation');

create function portal_private.foundation_read(p_project_id uuid,p_expected_actor_id uuid,p_item_id uuid) returns jsonb language plpgsql stable security definer set search_path='' set row_security=on as $$
declare op boolean;begin
 if portal_private.foundation_actor() is null or portal_private.foundation_actor() is distinct from p_expected_actor_id or not portal_private.foundation_member(p_project_id) then raise exception using errcode='42501',message='foundation access required';end if;
 if not exists(select 1 from public.portal_foundation_operators where project_id=p_project_id) then raise exception using errcode='P0002',message='foundation library not initialized';end if;
 op:=portal_private.foundation_operator(p_project_id);
 if not op and not exists(select 1 from public.portal_foundation_teaching_assignments where project_id=p_project_id and user_id=portal_private.foundation_actor()) then raise exception using errcode='42501',message='foundation assignment required';end if;
 if p_item_id is not null and not exists(select 1 from public.portal_foundation_items d where d.project_id=p_project_id and d.id=p_item_id and portal_private.foundation_can_read(d)) then raise exception using errcode='42501',message='foundation item unavailable';end if;
 return jsonb_build_object('contractVersion','foundation-library-1','projectId',p_project_id,'role',case when op then 'operator' else 'teacher' end,'canApprove',portal_private.foundation_approver(p_project_id),'items',coalesce((select jsonb_agg(portal_private.foundation_record(d) order by d.updated_at desc,d.id) from public.portal_foundation_items d where d.project_id=p_project_id and (p_item_id is null or d.id=p_item_id) and portal_private.foundation_can_read(d)),'[]'::jsonb),'versions',case when p_item_id is null then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'itemId',v.item_id,'version',v.version,'filename',v.filename,'mime',v.mime,'size',v.size,'sha256',v.sha256,'path',v.path,'metadata',v.metadata,'createdBy',v.created_by,'createdAt',v.created_at) order by v.version) from public.portal_foundation_versions v where v.project_id=p_project_id and v.item_id=p_item_id and portal_private.foundation_read_metadata(v.project_id,v.metadata)),'[]'::jsonb) end,'operators',case when op then coalesce((select jsonb_agg(jsonb_build_object('userId',user_id,'canApprove',can_approve,'grantedBy',granted_by,'createdAt',created_at) order by created_at,user_id) from public.portal_foundation_operators where project_id=p_project_id),'[]'::jsonb) else '[]'::jsonb end);
 end;$$;
alter function portal_private.foundation_read(uuid,uuid,uuid) owner to portal_foundation_executor;

create function portal_private.foundation_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a uuid:=portal_private.foundation_actor();r text;op text;d public.portal_foundation_items;u public.portal_foundation_uploads;doc uuid;expected integer;info jsonb;target uuid;target_program text;begin
 if a is null or a is distinct from p_expected_actor_id or p_request_id is null then raise exception using errcode='42501',message='foundation authentication changed';end if;
 select role into r from public.portal_memberships where project_id=p_project_id and user_id=a for share;
 if r is null or r not in ('coordinator','developer','reviewer') then raise exception using errcode='42501',message='foundation membership required';end if;
 if jsonb_typeof(p_command) is distinct from 'object' or jsonb_typeof(p_command->'type') is distinct from 'string' then raise exception using errcode='22023',message='invalid foundation command';end if;
 op:=p_command->>'type';
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,0));
 if op='bootstrap' then
  if (select count(*) from jsonb_object_keys(p_command))<>1 then raise exception using errcode='22023',message='unexpected bootstrap fields';end if;
  if portal_private.foundation_operator(p_project_id) then return jsonb_build_object('operator',true,'canApprove',portal_private.foundation_approver(p_project_id));end if;
  if r<>'coordinator' or exists(select 1 from public.portal_foundation_operators where project_id=p_project_id) then raise exception using errcode='42501',message='foundation bootstrap unavailable';end if;
  insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values(p_project_id,a,true,a);
  return jsonb_build_object('operator',true,'canApprove',true);
 end if;
 if not portal_private.foundation_operator(p_project_id) then raise exception using errcode='42501',message='foundation operator required';end if;
 if op='grantOperator' then
  if not portal_private.foundation_approver(p_project_id) or (select count(*) from jsonb_object_keys(p_command))<>3 or jsonb_typeof(p_command->'canApprove') is distinct from 'boolean' then raise exception using errcode='42501',message='foundation approval authority required';end if;
  begin target:=(p_command->>'userId')::uuid;exception when others then raise exception using errcode='22023',message='invalid operator identity';end;
  if not (p_command->>'canApprove')::boolean and exists(select 1 from public.portal_foundation_operators where project_id=p_project_id and user_id=target and can_approve) and (select count(*) from public.portal_foundation_operators where project_id=p_project_id and can_approve)<=1 then raise exception using errcode='22023',message='last foundation approver required';end if;
  begin insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values(p_project_id,target,(p_command->>'canApprove')::boolean,a) on conflict(project_id,user_id) do update set can_approve=excluded.can_approve;
  exception when foreign_key_violation or not_null_violation then raise exception using errcode='42501',message='target membership required';end;
  return jsonb_build_object('granted',true);
 elsif op='assignTeacher' then
  if not portal_private.foundation_approver(p_project_id) or (select count(*) from jsonb_object_keys(p_command))<>3 then raise exception using errcode='42501',message='foundation approval authority required';end if;
  begin target:=(p_command->>'userId')::uuid;exception when others then raise exception using errcode='22023',message='invalid teacher identity';end;
  target_program:=p_command->>'programId';
  if target_program is null or length(target_program) not between 1 and 160 or target_program ~ '[\x00-\x1f]' then raise exception using errcode='22023',message='invalid program identity';end if;
  begin insert into public.portal_foundation_teaching_assignments(project_id,user_id,program_id,assigned_by) values(p_project_id,target,target_program,a) on conflict do nothing;
  exception when foreign_key_violation or not_null_violation then raise exception using errcode='42501',message='target membership required';end;
  return jsonb_build_object('assigned',true);
 elsif op='prepare' then
  if (select count(*) from jsonb_object_keys(p_command))<>8 or exists(select 1 from jsonb_object_keys(p_command) k where k not in ('type','itemId','expectedRevision','filename','mime','size','sha256','metadata')) or jsonb_typeof(p_command->'itemId') is distinct from 'string' or jsonb_typeof(p_command->'filename') is distinct from 'string' or jsonb_typeof(p_command->'mime') is distinct from 'string' or jsonb_typeof(p_command->'sha256') is distinct from 'string' or jsonb_typeof(p_command->'metadata') is distinct from 'object' or not portal_private.foundation_metadata(p_command->'metadata') then raise exception using errcode='22023',message='invalid foundation metadata';end if;
  begin doc:=(p_command->>'itemId')::uuid;expected:=(p_command->>'expectedRevision')::integer;exception when others then raise exception using errcode='22023',message='invalid item identity';end;
  if doc is null or expected is null or expected<0 or expected>999 or jsonb_typeof(p_command->'expectedRevision') is distinct from 'number' or (p_command->>'size') !~ '^[1-9][0-9]{0,7}$' or (p_command->>'size')::bigint>20971520 or jsonb_typeof(p_command->'size') is distinct from 'number' or (p_command->>'sha256') !~ '^[a-f0-9]{64}$' or length(p_command->>'filename') not between 1 and 200 or (p_command->>'filename') ~ '[/\\\x00-\x1f]' or portal_private.foundation_mime(p_command->>'filename') is null or portal_private.foundation_mime(p_command->>'filename') is distinct from p_command->>'mime' then raise exception using errcode='22023',message='invalid foundation file';end if;
  select * into u from public.portal_foundation_uploads where id=p_request_id for update;
  if found then
   if u.project_id<>p_project_id or u.actor_id<>a or u.item_id<>doc or u.expected_revision<>expected or u.filename<>p_command->>'filename' or u.mime<>p_command->>'mime' or u.size<>(p_command->>'size')::integer or u.sha256<>p_command->>'sha256' or u.metadata<>p_command->'metadata' or u.status='cancelled' then raise exception using errcode='40001',message='foundation request identity reused';end if;
   return jsonb_build_object('uploadId',u.id,'path',u.path,'committed',u.status='committed');
  end if;
  select * into d from public.portal_foundation_items where project_id=p_project_id and id=doc for update;
  if (expected=0 and found) or (expected>0 and (not found or d.revision<>expected)) then raise exception using errcode='40001',message='foundation revision conflict';end if;
  insert into public.portal_foundation_uploads(id,project_id,item_id,actor_id,expected_revision,filename,mime,size,sha256,metadata,path) values(p_request_id,p_project_id,doc,a,expected,p_command->>'filename',p_command->>'mime',(p_command->>'size')::integer,p_command->>'sha256',p_command->'metadata',p_project_id::text||'/'||a::text||'/'||doc::text||'/'||p_request_id::text) returning * into u;
  return jsonb_build_object('uploadId',u.id,'path',u.path,'committed',false);
 elsif op in ('commit','cancel') then
  if (select count(*) from jsonb_object_keys(p_command))<>1 then raise exception using errcode='22023',message='unexpected upload fields';end if;
  select * into u from public.portal_foundation_uploads where id=p_request_id and project_id=p_project_id and actor_id=a for update;
  if not found then raise exception using errcode='42501',message='foundation upload unavailable';end if;
  if op='cancel' then if u.status='committed' then return jsonb_build_object('cancelled',false);end if;update public.portal_foundation_uploads set status='cancelled' where id=u.id;return jsonb_build_object('cancelled',true);end if;
  if u.status='committed' then return u.result;end if;
  if u.status='cancelled' then raise exception using errcode='40001',message='foundation upload cancelled';end if;
  select * into d from public.portal_foundation_items where project_id=p_project_id and id=u.item_id for update;
  if (u.expected_revision=0 and found) or (u.expected_revision>0 and (not found or d.revision<>u.expected_revision)) then raise exception using errcode='40001',message='foundation revision conflict';end if;
  info:=portal_private.foundation_storage_info(u.path);
  if info is null or info->>'owner' is distinct from a::text or info->>'size' is distinct from u.size::text or info->>'mime' is distinct from u.mime then raise exception using errcode='22023',message='foundation object metadata mismatch';end if;
  if u.expected_revision=0 then
   insert into public.portal_foundation_items(project_id,id,filename,mime,size,revision,original_version_id,current_version_id,metadata,created_by) values(p_project_id,u.item_id,u.filename,u.mime,u.size,1,u.id,u.id,u.metadata,a) returning * into d;
  else
   update public.portal_foundation_items set filename=u.filename,mime=u.mime,size=u.size,revision=revision+1,current_version_id=u.id,metadata=u.metadata,review_state='draft',submitted_by=null,approved_by=null,approved_revision=null,updated_at=statement_timestamp() where project_id=p_project_id and id=u.item_id returning * into d;
  end if;
  insert into public.portal_foundation_versions(project_id,item_id,id,version,filename,mime,size,sha256,path,metadata,created_by) values(p_project_id,u.item_id,u.id,d.revision,u.filename,u.mime,u.size,u.sha256,u.path,u.metadata,a);
  update public.portal_foundation_uploads set status='committed',result=portal_private.foundation_record(d) where id=u.id;
  return portal_private.foundation_record(d);
 elsif op in ('submit','approve') then
  if (select count(*) from jsonb_object_keys(p_command))<>3 or exists(select 1 from jsonb_object_keys(p_command) k where k not in ('type','itemId','expectedRevision')) or jsonb_typeof(p_command->'expectedRevision') is distinct from 'number' then raise exception using errcode='22023',message='unexpected review fields';end if;
  begin doc:=(p_command->>'itemId')::uuid;expected:=(p_command->>'expectedRevision')::integer;exception when others then raise exception using errcode='22023',message='invalid review identity';end;
  select * into d from public.portal_foundation_items where project_id=p_project_id and id=doc for update;
  if not found then raise exception using errcode='42501',message='foundation item unavailable';end if;
  if expected is null or expected not between 1 and 1000 or d.revision<>expected then raise exception using errcode='40001',message='foundation revision conflict';end if;
  if op='approve' and not portal_private.foundation_approver(p_project_id) then raise exception using errcode='42501',message='foundation approver required';end if;
  if op='submit' then
   if d.review_state='draft' then update public.portal_foundation_items set review_state='submitted',submitted_by=a,updated_at=statement_timestamp() where project_id=p_project_id and id=doc returning * into d;
   elsif d.review_state='approved' then raise exception using errcode='40001',message='approved revision is immutable';end if;
  elsif d.review_state='submitted' then update public.portal_foundation_items set review_state='approved',approved_by=a,approved_revision=d.revision,updated_at=statement_timestamp() where project_id=p_project_id and id=doc returning * into d;
  elsif d.review_state<>'approved' then raise exception using errcode='40001',message='submit revision before approval';end if;
  insert into public.portal_foundation_reviews(project_id,item_id,revision,version_id,action,actor_id) values(p_project_id,doc,d.revision,d.current_version_id,case when op='submit' then 'submitted' else 'approved' end,a) on conflict do nothing;
  return portal_private.foundation_record(d);
 end if;
 raise exception using errcode='22023',message='unknown foundation command';end;$$;
alter function portal_private.foundation_command(uuid,uuid,uuid,jsonb) owner to portal_foundation_executor;
create function public.portal_foundation_read(p_project_id uuid,p_expected_actor_id uuid,p_item_id uuid default null) returns jsonb language sql stable security invoker set search_path='' as $$select portal_private.foundation_read(p_project_id,p_expected_actor_id,p_item_id);$$;
alter function public.portal_foundation_read(uuid,uuid,uuid) owner to portal_foundation_executor;
create function public.portal_foundation_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.foundation_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
alter function public.portal_foundation_command(uuid,uuid,uuid,jsonb) owner to portal_foundation_executor;
-- Revoke inherited/default PUBLIC and service privileges, retaining only entrypoint execution.
do $$ declare original_role text:=current_user;f record;allowed boolean;begin
 set local role portal_foundation_executor;
 for f in select p.oid,p.oid::regprocedure as signature,p.proname from pg_proc p where p.proowner='portal_foundation_executor'::regrole loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  allowed:=f.proname in ('foundation_storage_allowed','foundation_read','foundation_command','portal_foundation_read','portal_foundation_command');
  if allowed then execute format('grant execute on function %s to authenticated',f.signature);end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>allowed or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'foundation function ACL postcondition failed';end if;
 end loop;
 execute format('set local role %I',original_role);
 end;$$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

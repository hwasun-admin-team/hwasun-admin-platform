-- Approved target: hwasun-admin-dev / gbqmrsyjxdoyusfcjlna only.
-- Actual user-selected documents, private immutable objects; no seed records or membership changes.
begin;
create role portal_document_executor nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant portal_document_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_document_executor;
create function portal_private.document_actor() returns uuid language sql stable security invoker set search_path='' begin atomic
 select auth.uid();
end;
alter function portal_private.document_actor() owner to portal_document_executor;
grant select on public.portal_memberships to portal_document_executor;
-- PostgreSQL row-lock clauses require UPDATE privilege. Only user_id may be
-- assigned, and both predicates force it to remain the authenticated actor.
-- Project/role updates and membership creation/deletion remain unavailable.
grant update(user_id) on public.portal_memberships to portal_document_executor;
create policy document_executor_membership_lock on public.portal_memberships for update to portal_document_executor
 using(user_id=(select portal_private.document_actor())) with check(user_id=(select portal_private.document_actor()));
create policy document_executor_membership on public.portal_memberships for select to portal_document_executor
 using(user_id=(select portal_private.document_actor()));
create function portal_private.document_role(p_project uuid) returns text language sql stable security invoker set search_path='' as $$
 select role from public.portal_memberships where project_id=p_project and user_id=(select portal_private.document_actor());
$$;
alter function portal_private.document_role(uuid) owner to portal_document_executor;

create table public.portal_documents (
 project_id uuid not null references public.portal_projects(id), id uuid not null,
 filename text not null check(length(filename) between 1 and 200 and filename !~ '[/\\\x00-\x1f]'),
 mime text not null check(mime in ('application/pdf','application/vnd.hancom.hwpx','application/x-hwp')),
 size integer not null check(size between 1 and 20971520), revision integer not null check(revision between 1 and 1000),
 original_version_id uuid not null,current_version_id uuid not null,
 created_by uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),updated_at timestamptz not null default statement_timestamp(),
 primary key(project_id,id)
);
create index portal_documents_created_by on public.portal_documents(created_by);
create index portal_documents_updated on public.portal_documents(project_id,updated_at desc,id);
create table public.portal_document_uploads (
 project_id uuid not null references public.portal_projects(id),id uuid primary key,document_id uuid not null,
 actor_id uuid not null references auth.users(id),expected_revision integer not null check(expected_revision between 0 and 999),
 filename text not null check(length(filename) between 1 and 200 and filename !~ '[/\\\x00-\x1f]'),
 mime text not null check(mime in ('application/pdf','application/vnd.hancom.hwpx','application/x-hwp')),
 size integer not null check(size between 1 and 20971520),sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 path text not null unique, status text not null default 'pending' check(status in ('pending','committed','cancelled')),
 created_at timestamptz not null default statement_timestamp(),result jsonb,unique(project_id,document_id,id)
);
create index portal_document_uploads_actor on public.portal_document_uploads(actor_id);
create table public.portal_document_versions (
 project_id uuid not null,document_id uuid not null,id uuid not null,version integer not null check(version between 1 and 1000),
 filename text not null,mime text not null,size integer not null,sha256 text not null,path text not null unique,
 created_by uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,document_id,id),unique(project_id,document_id,version),
 foreign key(project_id,document_id) references public.portal_documents(project_id,id),
 foreign key(project_id,document_id,id) references public.portal_document_uploads(project_id,document_id,id)
);
create index portal_document_versions_actor on public.portal_document_versions(created_by);
alter table public.portal_documents add constraint portal_document_original_fk foreign key(project_id,id,original_version_id) references public.portal_document_versions(project_id,document_id,id) deferrable initially deferred,
 add constraint portal_document_current_fk foreign key(project_id,id,current_version_id) references public.portal_document_versions(project_id,document_id,id) deferrable initially deferred;
alter table public.portal_documents enable row level security;
alter table public.portal_document_uploads enable row level security;
alter table public.portal_document_versions enable row level security;
revoke all on public.portal_documents,public.portal_document_uploads,public.portal_document_versions from public,anon,authenticated,service_role;
grant select,insert on public.portal_documents,public.portal_document_uploads,public.portal_document_versions to portal_document_executor;
grant update(filename,mime,size,revision,current_version_id,updated_at) on public.portal_documents to portal_document_executor;
grant update(status,result) on public.portal_document_uploads to portal_document_executor;
create policy document_executor_read on public.portal_documents for select to portal_document_executor using(portal_private.document_role(project_id) in ('coordinator','developer','reviewer'));
create policy document_executor_insert on public.portal_documents for insert to portal_document_executor with check(portal_private.document_role(project_id) in ('coordinator','developer') and created_by=(select portal_private.document_actor()));
create policy document_executor_update on public.portal_documents for update to portal_document_executor using(portal_private.document_role(project_id) in ('coordinator','developer')) with check(portal_private.document_role(project_id) in ('coordinator','developer'));
create policy document_version_read on public.portal_document_versions for select to portal_document_executor using(portal_private.document_role(project_id) in ('coordinator','developer','reviewer'));
create policy document_version_insert on public.portal_document_versions for insert to portal_document_executor with check(portal_private.document_role(project_id) in ('coordinator','developer') and created_by=(select portal_private.document_actor()));
create policy document_upload_read on public.portal_document_uploads for select to portal_document_executor using(portal_private.document_role(project_id) in ('coordinator','developer','reviewer'));
create policy document_upload_insert on public.portal_document_uploads for insert to portal_document_executor with check(portal_private.document_role(project_id) in ('coordinator','developer') and actor_id=(select portal_private.document_actor()));
create policy document_upload_update on public.portal_document_uploads for update to portal_document_executor using(actor_id=(select portal_private.document_actor()) and portal_private.document_role(project_id) in ('coordinator','developer')) with check(actor_id=(select portal_private.document_actor()) and portal_private.document_role(project_id) in ('coordinator','developer'));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('hwasun-documents','hwasun-documents',false,20971520,array['application/pdf','application/vnd.hancom.hwpx','application/x-hwp']);
-- SQL-standard body resolves the protected storage schema at migration time. The executor
-- has SELECT only; it is never storage/table owner or BYPASSRLS and cannot rewrite files.
grant select on storage.objects to portal_document_executor;
create function portal_private.document_storage_info(p_path text) returns jsonb language sql stable security invoker set search_path='' begin atomic
 select pg_catalog.jsonb_build_object('size',metadata->>'size','mime',metadata->>'mimetype','owner',owner_id) from storage.objects where bucket_id='hwasun-documents' and name=p_path;
end;
alter function portal_private.document_storage_info(text) owner to portal_document_executor;
create policy document_executor_object_read on storage.objects for select to portal_document_executor using(bucket_id='hwasun-documents' and exists(select 1 from public.portal_document_uploads u where u.path=name and u.actor_id=(select portal_private.document_actor())));
create function portal_private.document_storage_allowed(p_bucket text,p_path text,p_operation text) returns boolean language plpgsql stable security definer set search_path='' set row_security=on as $$
declare u public.portal_document_uploads; r text;
begin
 if p_bucket<>'hwasun-documents' or portal_private.document_actor() is null then return false; end if;
 select * into u from public.portal_document_uploads where path=p_path;
 if not found then return false; end if;
 r:=portal_private.document_role(u.project_id);
 if r is null then return false; end if;
 if p_operation='select' then return (u.status='committed' and r in ('coordinator','developer','reviewer')) or (u.actor_id=portal_private.document_actor() and u.status in ('pending','cancelled') and r in ('coordinator','developer')); end if;
 if p_operation='insert' then return u.status='pending' and u.actor_id=portal_private.document_actor() and r in ('coordinator','developer'); end if;
 if p_operation='delete' then return u.status='cancelled' and u.actor_id=portal_private.document_actor() and r in ('coordinator','developer'); end if;
 return false;
end;
$$;
alter function portal_private.document_storage_allowed(text,text,text) owner to portal_document_executor;
create policy document_private_select on storage.objects for select to authenticated using(portal_private.document_storage_allowed(bucket_id,name,'select'));
create policy document_private_insert on storage.objects for insert to authenticated with check(owner_id=(select auth.uid()::text) and portal_private.document_storage_allowed(bucket_id,name,'insert'));
-- Cancellation locks the reservation and makes commit permanently impossible before DELETE.
-- No UPDATE policy exists: upsert/replace/move cannot overwrite an original or saved version.
create policy document_private_delete on storage.objects for delete to authenticated using(portal_private.document_storage_allowed(bucket_id,name,'delete'));

create function portal_private.document_record(p public.portal_documents) returns jsonb language sql immutable security invoker set search_path='' as $$
 select pg_catalog.jsonb_build_object('id',p.id,'projectId',p.project_id,'filename',p.filename,'mime',p.mime,'size',p.size,'revision',p.revision,'originalVersionId',p.original_version_id,'currentVersionId',p.current_version_id,'createdBy',p.created_by,'createdAt',p.created_at,'updatedAt',p.updated_at);
$$;
alter function portal_private.document_record(public.portal_documents) owner to portal_document_executor;
create function portal_private.document_read(p_project_id uuid,p_expected_actor_id uuid,p_document_id uuid) returns jsonb language plpgsql stable security definer set search_path='' set row_security=on as $$
declare r text; result jsonb;
begin
 if portal_private.document_actor() is null or portal_private.document_actor() is distinct from p_expected_actor_id then raise exception using errcode='42501',message='document authentication changed'; end if;
 r:=portal_private.document_role(p_project_id);
 if r is null or r not in ('coordinator','developer','reviewer') then raise exception using errcode='42501',message='document membership required'; end if;
 select pg_catalog.jsonb_build_object('contractVersion','document-library-1','projectId',p_project_id,'role',r,
 'documents',coalesce((select jsonb_agg(portal_private.document_record(d) order by d.updated_at desc,d.id) from public.portal_documents d where d.project_id=p_project_id and (p_document_id is null or d.id=p_document_id)),'[]'::jsonb),
 'versions',case when p_document_id is null then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'documentId',v.document_id,'version',v.version,'filename',v.filename,'mime',v.mime,'size',v.size,'sha256',v.sha256,'path',v.path,'createdAt',v.created_at,'createdBy',v.created_by) order by v.version) from public.portal_document_versions v where v.project_id=p_project_id and v.document_id=p_document_id),'[]'::jsonb) end) into result;
 return result;
end;
$$;
alter function portal_private.document_read(uuid,uuid,uuid) owner to portal_document_executor;
create function portal_private.document_command(p_project_id uuid,p_expected_actor_id uuid,p_upload_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a uuid:=portal_private.document_actor();r text;op text:=p_command->>'type';u public.portal_document_uploads;d public.portal_documents;info jsonb;doc uuid;expected integer;
begin
 if a is null or a is distinct from p_expected_actor_id then raise exception using errcode='42501',message='document authentication changed'; end if;
 -- Keep a membership share lock through commit. A concurrent revocation either
 -- wins first and denies this command, or waits for this already-authorized operation.
 select role into r from public.portal_memberships where project_id=p_project_id and user_id=a for share;
 if r is null or r not in ('coordinator','developer') then raise exception using errcode='42501',message='document write role required'; end if;
 if p_upload_id is null or jsonb_typeof(p_command)<>'object' then raise exception using errcode='22023',message='invalid document command'; end if;
 if op='prepare' then
  if (select count(*) from jsonb_object_keys(p_command))<>7 or not(p_command ?& array['type','documentId','expectedRevision','filename','mime','size','sha256']) then raise exception using errcode='22023',message='invalid upload fields'; end if;
  begin doc:=(p_command->>'documentId')::uuid;expected:=(p_command->>'expectedRevision')::integer; exception when others then raise exception using errcode='22023',message='invalid upload identity'; end;
  if doc is null or expected is null or expected<0 or expected>999 or (p_command->>'size') !~ '^[1-9][0-9]{0,7}$' or (p_command->>'size')::bigint>20971520 or (p_command->>'sha256') !~ '^[a-f0-9]{64}$' or length(p_command->>'filename') not between 1 and 200 or p_command->>'filename' ~ '[/\\\x00-\x1f]' or (p_command->>'mime') not in ('application/pdf','application/vnd.hancom.hwpx','application/x-hwp') then raise exception using errcode='22023',message='invalid document metadata'; end if;
  if (p_command->>'filename') !~* '\.(pdf|hwpx|hwp)$' or (case lower(substring(p_command->>'filename' from '\.([^.]+)$')) when 'pdf' then 'application/pdf' when 'hwpx' then 'application/vnd.hancom.hwpx' when 'hwp' then 'application/x-hwp' end) is distinct from p_command->>'mime' then raise exception using errcode='22023',message='document extension mismatch'; end if;
  select * into u from public.portal_document_uploads where id=p_upload_id for update;
  if found then
   if u.project_id<>p_project_id or u.actor_id<>a or u.document_id<>doc or u.expected_revision<>expected or u.filename<>p_command->>'filename' or u.mime<>p_command->>'mime' or u.size<>(p_command->>'size')::integer or u.sha256<>p_command->>'sha256' or u.status='cancelled' then raise exception using errcode='40001',message='upload identity already used'; end if;
   return jsonb_build_object('uploadId',u.id,'path',u.path);
  end if;
  select * into d from public.portal_documents where project_id=p_project_id and id=doc;
  if (expected=0 and found) or (expected>0 and (not found or d.revision<>expected)) then raise exception using errcode='40001',message='document revision conflict'; end if;
  insert into public.portal_document_uploads(project_id,id,document_id,actor_id,expected_revision,filename,mime,size,sha256,path) values(p_project_id,p_upload_id,doc,a,expected,p_command->>'filename',p_command->>'mime',(p_command->>'size')::integer,p_command->>'sha256',p_project_id::text||'/'||a::text||'/'||doc::text||'/'||p_upload_id::text) returning * into u;
  return jsonb_build_object('uploadId',u.id,'path',u.path);
 elsif op in ('commit','cancel') then
  if (select count(*) from jsonb_object_keys(p_command))<>1 then raise exception using errcode='22023',message='unexpected upload fields'; end if;
  select * into u from public.portal_document_uploads where id=p_upload_id and project_id=p_project_id and actor_id=a for update;
  if not found then raise exception using errcode='42501',message='upload unavailable'; end if;
  if op='cancel' then
   if u.status='committed' then return jsonb_build_object('cancelled',false); end if;
   update public.portal_document_uploads set status='cancelled' where id=u.id;
   return jsonb_build_object('cancelled',true);
  end if;
  if u.status='cancelled' then raise exception using errcode='40001',message='upload cancelled'; end if;
  select * into d from public.portal_documents where project_id=p_project_id and id=u.document_id for update;
  if u.status='committed' then
   -- Replaying the same receipt never advances revision or replaces current content.
   return u.result;
  end if;
  if (u.expected_revision=0 and found) or (u.expected_revision>0 and (not found or d.revision<>u.expected_revision)) then raise exception using errcode='40001',message='document revision conflict'; end if;
  info:=portal_private.document_storage_info(u.path);
  if info is null or info->>'owner' is distinct from a::text or info->>'size' is distinct from u.size::text or info->>'mime' is distinct from u.mime then raise exception using errcode='22023',message='uploaded object metadata mismatch'; end if;
  if u.expected_revision=0 then
   insert into public.portal_documents(project_id,id,filename,mime,size,revision,original_version_id,current_version_id,created_by) values(p_project_id,u.document_id,u.filename,u.mime,u.size,1,u.id,u.id,a) returning * into d;
  else
   update public.portal_documents set filename=u.filename,mime=u.mime,size=u.size,revision=revision+1,current_version_id=u.id,updated_at=statement_timestamp() where project_id=p_project_id and id=u.document_id returning * into d;
  end if;
  insert into public.portal_document_versions(project_id,document_id,id,version,filename,mime,size,sha256,path,created_by) values(p_project_id,u.document_id,u.id,d.revision,u.filename,u.mime,u.size,u.sha256,u.path,a);
  update public.portal_document_uploads set status='committed',result=portal_private.document_record(d) where id=u.id;
  return portal_private.document_record(d);
 end if;
 raise exception using errcode='22023',message='unknown document command';
end;
$$;
alter function portal_private.document_command(uuid,uuid,uuid,jsonb) owner to portal_document_executor;
create function public.portal_document_read(p_project_id uuid,p_expected_actor_id uuid,p_document_id uuid default null) returns jsonb language sql stable security invoker set search_path='' as $$select portal_private.document_read(p_project_id,p_expected_actor_id,p_document_id);$$;
alter function public.portal_document_read(uuid,uuid,uuid) owner to portal_document_executor;
create function public.portal_document_command(p_project_id uuid,p_expected_actor_id uuid,p_upload_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.document_command(p_project_id,p_expected_actor_id,p_upload_id,p_command);$$;
alter function public.portal_document_command(uuid,uuid,uuid,jsonb) owner to portal_document_executor;
-- Set the actual function owner before ACL mutations; NOINHERIT migration creators must
-- not assume ALTER OWNER leaves them authorized to REVOKE. Fail atomically on any gap.
do $$
declare original_role text:=current_user;f record;allowed boolean;
begin
 set local role portal_document_executor;
 for f in select p.oid,p.oid::regprocedure as signature,n.nspname,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proowner='portal_document_executor'::regrole loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  allowed:=f.proname in ('document_storage_allowed','document_read','document_command','portal_document_read','portal_document_command');
  if allowed then execute format('grant execute on function %s to authenticated',f.signature); end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>allowed or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'document function ACL postcondition failed'; end if;
  if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where p.oid=f.oid and (x.grantee not in ('portal_document_executor'::regrole,case when allowed then 'authenticated'::regrole else 'portal_document_executor'::regrole end) or x.grantor<>'portal_document_executor'::regrole or x.is_grantable or x.privilege_type<>'EXECUTE')) or (select count(*) from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where p.oid=f.oid)<>(case when allowed then 2 else 1 end) then raise exception 'document raw ACL postcondition failed'; end if;
 end loop;
 execute format('set local role %I',original_role);
end;
$$;
revoke create on schema public,portal_private from portal_document_executor;
grant portal_document_executor to current_user with inherit false,set false;
commit;

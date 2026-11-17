-- Instructor contract and payment preparation vault. No actual documents/people seeded.
begin;
-- Match the foundation migrations: allow ownership changes only inside this
-- transaction, then close role switching and schema creation before commit.
-- A failed transaction rolls these temporary grants back with the vault DDL.
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
create table public.portal_instructor_vault (
 project_id uuid not null references public.portal_projects(id), id uuid not null,
 instructor_id uuid not null, kind text not null check(kind in ('contract','session','file')),
 revision integer not null check(revision>0), data jsonb not null check(jsonb_typeof(data)='object' and octet_length(data::text)<64000),
 updated_by uuid not null, updated_at timestamptz not null default statement_timestamp(),
 primary key(project_id,id), foreign key(project_id,instructor_id) references public.portal_people_records(project_id,id)
);
create table public.portal_instructor_vault_requests(project_id uuid not null,actor_id uuid not null,request_id uuid not null,command jsonb not null,result jsonb not null,primary key(project_id,actor_id,request_id));
create table public.portal_instructor_vault_audit(project_id uuid not null,id bigint generated always as identity,actor_id uuid not null,record_id uuid not null,action text not null,at timestamptz not null default statement_timestamp());
-- Initial rollout is limited to existing verified full administrators. No project-wide document ACL.
create function portal_private.instructor_vault_allowed(p uuid) returns boolean language sql stable security definer set search_path='' set row_security=on as $$
 select portal_private.foundation_actor() is not null and portal_private.access_admin(p);
$$;
alter function portal_private.instructor_vault_allowed(uuid) owner to portal_foundation_executor;
grant select,insert,update on public.portal_instructor_vault to portal_foundation_executor;
grant select,insert on public.portal_instructor_vault_requests to portal_foundation_executor;
grant insert on public.portal_instructor_vault_audit to portal_foundation_executor;
grant usage on sequence public.portal_instructor_vault_audit_id_seq to portal_foundation_executor;
alter table public.portal_instructor_vault enable row level security;
alter table public.portal_instructor_vault force row level security;
create policy instructor_vault_executor on public.portal_instructor_vault to portal_foundation_executor using(portal_private.instructor_vault_allowed(project_id)) with check(portal_private.instructor_vault_allowed(project_id));
alter table public.portal_instructor_vault_requests enable row level security;
create policy instructor_vault_request_executor on public.portal_instructor_vault_requests to portal_foundation_executor using(portal_private.instructor_vault_allowed(project_id) and actor_id=portal_private.foundation_actor()) with check(portal_private.instructor_vault_allowed(project_id) and actor_id=portal_private.foundation_actor());
alter table public.portal_instructor_vault_audit enable row level security;
create policy instructor_vault_audit_executor on public.portal_instructor_vault_audit for insert to portal_foundation_executor with check(portal_private.instructor_vault_allowed(project_id) and actor_id=portal_private.foundation_actor());
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('hwasun-instructor-vault','hwasun-instructor-vault',false,20971520,array['application/pdf','image/png','image/jpeg','application/x-hwp','application/vnd.hancom.hwpx']);
create function portal_private.instructor_vault_storage(b text,n text,op text) returns boolean language sql stable security definer set search_path='' set row_security=on as $$
 select b='hwasun-instructor-vault' and exists(select 1 from public.portal_instructor_vault r where r.kind='file' and r.data->>'path'=n and portal_private.instructor_vault_allowed(r.project_id) and ((op='read' and r.data->>'state'='committed') or (op='insert' and r.data->>'state'='pending' and r.updated_by=portal_private.foundation_actor())));
$$;
alter function portal_private.instructor_vault_storage(text,text,text) owner to portal_foundation_executor;
create policy instructor_vault_object_read on storage.objects for select to authenticated using(portal_private.instructor_vault_storage(bucket_id,name,'read'));
create policy instructor_vault_object_insert on storage.objects for insert to authenticated with check(owner_id=portal_private.foundation_actor()::text and portal_private.instructor_vault_storage(bucket_id,name,'insert'));
-- Metadata verification only; this executor cannot modify storage objects.
grant usage on schema storage to portal_foundation_executor;
grant select on storage.objects to portal_foundation_executor;
create policy instructor_vault_metadata on storage.objects for select to portal_foundation_executor using(bucket_id='hwasun-instructor-vault' and exists(select 1 from public.portal_instructor_vault r where r.kind='file' and r.data->>'path'=name and portal_private.instructor_vault_allowed(r.project_id)));
grant select on public.portal_documents,public.portal_document_versions to portal_foundation_executor;
create policy instructor_journal_document_lookup on public.portal_documents for select to portal_foundation_executor using(portal_private.instructor_vault_allowed(project_id));
create policy instructor_journal_version_lookup on public.portal_document_versions for select to portal_foundation_executor using(portal_private.instructor_vault_allowed(project_id));
create function public.portal_instructor_vault_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql security definer set search_path='' set row_security=on as $$
begin
 if portal_private.foundation_actor() is distinct from p_expected_actor_id or not portal_private.instructor_vault_allowed(p_project_id) then raise exception using errcode='42501',message='instructor vault access required';end if;
 return jsonb_build_object('version','instructor-vault-1','projectId',p_project_id,'records',coalesce((select jsonb_agg(to_jsonb(r) order by r.updated_at) from public.portal_instructor_vault r where project_id=p_project_id),'[]'::jsonb));
end;$$;
alter function public.portal_instructor_vault_read(uuid,uuid) owner to portal_foundation_executor;
create function public.portal_instructor_vault_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql security definer set search_path='' set row_security=on as $$
declare a uuid:=portal_private.foundation_actor();old public.portal_instructor_vault;r public.portal_instructor_vault;prior public.portal_instructor_vault_requests;d jsonb:=p_command->'data';doc uuid:=(p_command->>'id')::uuid;person uuid:=(p_command->>'instructorId')::uuid;k text:=p_command->>'kind';op text:=p_command->>'type';n int;obj storage.objects;result jsonb;
begin
 if a is null or a is distinct from p_expected_actor_id or not portal_private.instructor_vault_allowed(p_project_id) then raise exception using errcode='42501',message='instructor vault access required';end if;
 if p_request_id is null or doc is null then raise exception using errcode='22023',message='request and record required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,371));
 select * into prior from public.portal_instructor_vault_requests where project_id=p_project_id and actor_id=a and request_id=p_request_id;
 if found then if prior.command<>p_command then raise exception using errcode='22023',message='request reused';end if;return prior.result;end if;
 select * into old from public.portal_instructor_vault where project_id=p_project_id and id=doc for update;
 if coalesce(old.revision,0) is distinct from (p_command->>'expectedRevision')::int then raise exception using errcode='40001',message='instructor vault conflict';end if;
 if old.id is not null and (old.kind<>k or old.instructor_id<>person) then raise exception using errcode='22023',message='immutable identity';end if;
 if not exists(select 1 from public.portal_people_records where project_id=p_project_id and id=person and kind='instructor' and data->>'engagementType'='external') or portal_private.access_person_deleted(p_project_id,person) then raise exception using errcode='22023',message='active instructor required';end if;
 if op='save' and k in ('contract','session') then
  if jsonb_typeof(d) is distinct from 'object' or coalesce((d->>'year')::int,0) not between 2000 and 2200 or coalesce((d->>'semester')::int,0) not in(1,2) then raise exception using errcode='22023',message='term required';end if;
  if k='contract' then
   if coalesce(d->>'incomeType','business') not in ('business','other') or coalesce(d->>'taxMode','automatic') not in ('automatic','manual') then raise exception using errcode='22023',message='tax settings invalid';end if;
   if exists(select 1 from public.portal_instructor_vault v where v.project_id=p_project_id and v.instructor_id=person and v.kind='contract' and v.id<>doc and v.data->>'year'=d->>'year' and v.data->>'semester'=d->>'semester') then raise exception using errcode='23505',message='term contract already exists';end if;
   if coalesce(d->>'firstRate','') !~ '^[0-9]+$' or coalesce(d->>'extraRate','') !~ '^[0-9]+$' or coalesce(d->>'bank','')='' or coalesce(d->>'account','')='' or coalesce(d->>'holder','')='' then raise exception using errcode='22023',message='contract rates and account required';end if;
   if (d->>'firstRate')::numeric>1000000000 or (d->>'extraRate')::numeric>1000000000 then raise exception using errcode='22023',message='rate limit';end if;
   if coalesce(d->>'start','') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(d->>'end','') !~ '^\d{4}-\d{2}-\d{2}$' or (d->>'start')::date>(d->>'end')::date or coalesce(d->>'state','') not in ('draft','active','ended') or jsonb_typeof(d->'programIds') is distinct from 'array' then raise exception using errcode='22023',message='contract fields invalid';end if;
   if jsonb_array_length(d->'programIds')=0 then raise exception using errcode='22023',message='program required';end if;
   if exists(select 1 from jsonb_array_elements_text(d->'programIds') x where not exists(select 1 from public.portal_people_assignments pa where pa.project_id=p_project_id and pa.program_id=x::uuid and pa.instructor_id=person)) then raise exception using errcode='22023',message='program assignment mismatch';end if;
  else
   if coalesce(d->>'incomeTax','') !~ '^[0-9]+$' or coalesce(d->>'localTax','') !~ '^[0-9]+$' or length(trim(coalesce(d->>'content','')))=0 then raise exception using errcode='22023',message='confirmed deductions and content required';end if;
   if coalesce(d->>'date','') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce((d->>'minutes')::int,0) not between 1 and 1440 or coalesce(d->>'programId','')='' or jsonb_typeof(d->'confirmed') is distinct from 'boolean' or coalesce(d->>'journalFileId','')='' then raise exception using errcode='22023',message='session fields invalid';end if;
   if not exists(select 1 from public.portal_people_assignments where project_id=p_project_id and instructor_id=person and program_id=(d->>'programId')::uuid) then raise exception using errcode='22023',message='session assignment mismatch';end if;
   if not exists(select 1 from public.portal_instructor_vault f where f.project_id=p_project_id and f.instructor_id=person and f.id::text=d->>'journalFileId' and f.kind='file' and f.data->>'category'='journal' and f.data->>'state'='committed' and f.data->>'review'='accepted' and coalesce(f.data->>'programId',d->>'programId')=d->>'programId' and f.data->>'year'=d->>'year' and f.data->>'semester'=d->>'semester') then raise exception using errcode='22023',message='reviewed course journal required';end if;
   if exists(select 1 from public.portal_instructor_vault where project_id=p_project_id and id<>doc and instructor_id=person and kind='session' and data->>'programId'=d->>'programId' and data->>'date'=d->>'date') then raise exception using errcode='23505',message='duplicate session date';end if;
  end if;
 elsif op='linkJournal' and k='file' and old.id is null then
  if coalesce((d->>'year')::int,0) not between 2000 and 2200 or coalesce((d->>'semester')::int,0) not in(1,2) or not exists(select 1 from public.portal_people_assignments where project_id=p_project_id and instructor_id=person and program_id=(d->>'programId')::uuid) then raise exception using errcode='22023',message='journal assignment required';end if;
  select jsonb_build_object('year',d->'year','semester',d->'semester','programId',d->>'programId','category','journal','source','document-library','sourceDocumentId',v.document_id,'sourceVersionId',v.id,'filename',v.filename,'mime',v.mime,'size',v.size,'sha256',v.sha256,'path','','state','committed','review','pending') into d from public.portal_document_versions v where v.project_id=p_project_id and v.document_id=(d->>'documentId')::uuid and v.id=(d->>'versionId')::uuid;
  if d is null then raise exception using errcode='22023',message='saved journal version required';end if;
 elsif op='reserve' and k='file' and old.id is null then
  if coalesce((d->>'year')::int,0) not between 2000 and 2200 or coalesce((d->>'semester')::int,0) not in(1,2) then raise exception using errcode='22023',message='file term required';end if;
  if coalesce(d->>'category','') not in ('contract','consent','identity','bank','residence','journal') or coalesce(d->>'mime','') not in ('application/pdf','image/png','image/jpeg','application/x-hwp','application/vnd.hancom.hwpx') or coalesce((d->>'size')::int,0) not between 1 and 20971520 or coalesce(d->>'sha256','') !~ '^[a-f0-9]{64}$' then raise exception using errcode='22023',message='file invalid';end if;
  d:=d||jsonb_build_object('state','pending','review','pending','path',p_project_id::text||'/'||person::text||'/'||doc::text);
 elsif op='commit' and k='file' and old.data->>'state'='pending' then
  select * into obj from storage.objects where bucket_id='hwasun-instructor-vault' and name=old.data->>'path';
  if obj.id is null or obj.owner_id<>a::text or (obj.metadata->>'size')::int<>(old.data->>'size')::int or obj.metadata->>'mimetype'<>old.data->>'mime' then raise exception using errcode='22023',message='file storage verification failed';end if;
  d:=old.data||jsonb_build_object('state','committed');
 elsif op='review' and k='file' and old.data->>'state'='committed' then
  if coalesce(d->>'review','') not in ('accepted','revision') or (d->>'review'='revision' and length(trim(coalesce(d->>'reason','')))=0) then raise exception using errcode='22023',message='review reason required';end if;
  d:=old.data||jsonb_build_object('review',d->>'review','reason',left(d->>'reason',1000),'reviewedBy',a,'reviewedAt',statement_timestamp());
 else raise exception using errcode='22023',message='unsupported vault command';end if;
 n:=coalesce(old.revision,0)+1;
 insert into public.portal_instructor_vault values(p_project_id,doc,person,k,n,d,a,statement_timestamp()) on conflict(project_id,id) do update set revision=n,data=d,updated_by=a,updated_at=statement_timestamp() returning * into r;
 result:=to_jsonb(r);
 insert into public.portal_instructor_vault_audit(project_id,actor_id,record_id,action) values(p_project_id,a,doc,op);
 insert into public.portal_instructor_vault_requests values(p_project_id,a,p_request_id,p_command,result);
 return result;
end;$$;
alter function public.portal_instructor_vault_command(uuid,uuid,uuid,jsonb) owner to portal_foundation_executor;
revoke all on public.portal_instructor_vault,public.portal_instructor_vault_requests,public.portal_instructor_vault_audit from public,anon,authenticated;
do $migration$ declare original_role text:=current_user;begin
 set local role portal_foundation_executor;
revoke all on function public.portal_instructor_vault_read(uuid,uuid),public.portal_instructor_vault_command(uuid,uuid,uuid,jsonb),portal_private.instructor_vault_allowed(uuid),portal_private.instructor_vault_storage(text,text,text) from public,anon;
grant execute on function public.portal_instructor_vault_read(uuid,uuid),public.portal_instructor_vault_command(uuid,uuid,uuid,jsonb),portal_private.instructor_vault_allowed(uuid),portal_private.instructor_vault_storage(text,text,text) to authenticated;
 execute format('set local role %I',original_role);
end;$migration$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;


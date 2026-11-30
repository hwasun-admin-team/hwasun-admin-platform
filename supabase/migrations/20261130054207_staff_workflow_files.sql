begin;

create table portal_private.staff_workflow_files (
  project_id uuid not null,
  case_id uuid not null,
  id uuid not null,
  step_key text,
  kind text not null check (kind in ('material','final')),
  filename text not null check (char_length(filename) between 1 and 200 and filename !~ '[/\\[:cntrl:]]'),
  mime text not null check (mime = case lower(substring(filename from '[.]([[:alnum:]]+)$'))
    when 'pdf' then 'application/pdf' when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg'
    when 'png' then 'image/png' when 'webp' then 'image/webp' when 'csv' then 'text/csv'
    when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' when 'txt' then 'text/plain' else '' end and mime <> ''),
  size_bytes integer not null check (size_bytes between 1 and 20971520),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  uploader uuid not null references auth.users(id),
  uploader_name text not null,
  prepared_at timestamptz not null default now(),
  committed_at timestamptz,
  object_path text generated always as (project_id::text || '/' || case_id::text || '/' || id::text) stored unique,
  primary key (project_id,case_id,id),
  foreign key (project_id,case_id) references portal_private.staff_workflow_cases(project_id,id),
  foreign key (project_id,case_id,step_key) references portal_private.staff_workflow_steps(project_id,case_id,step_key)
);
create index staff_workflow_files_uploader on portal_private.staff_workflow_files(uploader);
alter table portal_private.staff_workflow_files enable row level security;
revoke all on portal_private.staff_workflow_files from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_workflow_files to portal_foundation_executor;
grant update(committed_at) on portal_private.staff_workflow_files to portal_foundation_executor;
create policy workflow_file_metadata_read on portal_private.staff_workflow_files for select to portal_foundation_executor using (true);
create policy workflow_file_reserve on portal_private.staff_workflow_files for insert to portal_foundation_executor
  with check (uploader = portal_private.foundation_actor() and committed_at is null);
create policy workflow_file_confirm on portal_private.staff_workflow_files for update to portal_foundation_executor
  using (uploader = portal_private.foundation_actor() and committed_at is null)
  with check (uploader = portal_private.foundation_actor() and committed_at is not null);

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('hwasun-staff-workflow','hwasun-staff-workflow',false,20971520,
  array['application/pdf','image/jpeg','image/png','image/webp','text/csv','text/plain','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public,portal_private to portal_foundation_executor;
-- The executor already has SELECT on objects. The commit RPC needs schema
-- usage to resolve that relation under the reservation-scoped policy.
grant usage on schema storage to portal_foundation_executor;
grant trigger on portal_private.staff_workflow_cases to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_workflow_file_json(f portal_private.staff_workflow_files)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',f.id,'caseId',f.case_id,'stepKey',f.step_key,'kind',f.kind,'name',f.filename,
    'mime',f.mime,'size',f.size_bytes,'sha256',f.sha256,'uploadedAt',f.committed_at,'uploaderName',f.uploader_name);
$$;

-- Final evidence remains restricted even on a team-shared case.
create function portal_private.staff_workflow_can_read_final(p_project uuid,p_case uuid,p_actor uuid,p_manager boolean)
returns boolean language sql stable security invoker set search_path='' set row_security=on as $$
  select p_manager or exists(select from portal_private.staff_duty_tasks t
    where (t.project_id,t.id,t.assignee_id)=(p_project,p_case,p_actor));
$$;

-- Pending bytes are visible only to the active assignee who reserved them.
-- Checking the exact reservation first also avoids accepting arbitrary names or paths.
create function portal_private.staff_workflow_object_allowed(p_bucket text,p_path text,p_insert boolean)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  f portal_private.staff_workflow_files;
  actor uuid;
  scope record;
begin
  if p_bucket is distinct from 'hwasun-staff-workflow' then return false; end if;
  actor := portal_private.foundation_actor();
  if actor is null then return false; end if;
  select * into f from portal_private.staff_workflow_files where object_path = p_path;
  if not found then return false; end if;
  if f.committed_at is null and f.uploader <> actor then return false; end if;
  if p_insert and f.committed_at is not null then return false; end if;
  select * into strict scope from portal_private.staff_workflow_scope(f.project_id,actor,f.case_id,false);
  if f.committed_at is null then return scope.can_edit; end if;
  return f.kind='material' or portal_private.staff_workflow_can_read_final(f.project_id,f.case_id,actor,scope.can_manage);
exception when insufficient_privilege then return false;
end;
$$;

create function portal_private.staff_workflow_file_list(p_project uuid,p_actor uuid,p_case uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb; finals boolean;
begin
  select portal_private.staff_workflow_can_read_final(p_project,p_case,p_actor,s.can_manage) into strict finals
    from portal_private.staff_workflow_scope(p_project,p_actor,p_case,false) s;
  select coalesce(jsonb_agg(portal_private.staff_workflow_file_json(f) order by f.committed_at,f.id),'[]'::jsonb)
    into result from portal_private.staff_workflow_files f where f.project_id=p_project and f.case_id=p_case and f.committed_at is not null
      and (f.kind='material' or finals);
  return result;
end;
$$;

create function portal_private.staff_workflow_file_prepare(p_project uuid,p_actor uuid,p_case uuid,p_id uuid,p_kind text,
  p_step text,p_name text,p_mime text,p_size integer,p_sha text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  f portal_private.staff_workflow_files;
  actor record;
begin
  -- An acknowledged original can be recovered after closing. A new upload
  -- takes the same exclusive project/case lock as closing or reassigning.
  select * into f from portal_private.staff_workflow_files where (project_id,case_id,id)=(p_project,p_case,p_id);
  select * into strict actor from portal_private.staff_workflow_scope(p_project,p_actor,p_case,f.committed_at is null);
  select * into f from portal_private.staff_workflow_files where (project_id,case_id,id)=(p_project,p_case,p_id);
  if found then
    if f.uploader <> p_actor or (f.committed_at is null and not actor.can_edit) then
      raise exception using errcode='42501',message='staff_workflow_unavailable';
    end if;
    if f.kind='final' and not portal_private.staff_workflow_can_read_final(p_project,p_case,p_actor,actor.can_manage) then
      raise exception using errcode='42501',message='staff_workflow_unavailable';
    end if;
    if (f.kind,f.step_key,f.filename,f.mime,f.size_bytes,f.sha256)
      is distinct from (p_kind,p_step,p_name,p_mime,p_size,p_sha) then
      raise exception using errcode='22023',message='staff_workflow_file_request_mismatch';
    end if;
  end if;
  if f.committed_at is null then
    if not actor.can_edit then raise exception using errcode='42501',message='staff_workflow_assignee_required'; end if;
    if f.id is null then
      if p_step is not null and not exists (select from portal_private.staff_workflow_steps
        where (project_id,case_id,step_key)=(p_project,p_case,p_step)) then
        raise exception using errcode='22023',message='staff_workflow_invalid_step';
      end if;
      insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,step_key,filename,mime,size_bytes,sha256,uploader,uploader_name)
        values(p_project,p_case,p_id,p_kind,p_step,p_name,p_mime,p_size,p_sha,p_actor,actor.name) returning * into f;
    end if;
  end if;
  return jsonb_build_object('path',f.object_path,'file',case when f.committed_at is not null then portal_private.staff_workflow_file_json(f) end);
end;
$$;

create function portal_private.staff_workflow_file_commit(p_project uuid,p_actor uuid,p_case uuid,p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  f portal_private.staff_workflow_files;
  actor record;
begin
  select * into f from portal_private.staff_workflow_files where (project_id,case_id,id)=(p_project,p_case,p_id);
  select * into strict actor from portal_private.staff_workflow_scope(p_project,p_actor,p_case,f.committed_at is null);
  select * into f from portal_private.staff_workflow_files where (project_id,case_id,id)=(p_project,p_case,p_id);
  if not found or f.uploader <> p_actor then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
  if f.committed_at is not null and f.kind='final' and
     not portal_private.staff_workflow_can_read_final(p_project,p_case,p_actor,actor.can_manage) then
    raise exception using errcode='42501',message='staff_workflow_unavailable';
  end if;
  if f.committed_at is null then
    if not actor.can_edit then raise exception using errcode='42501',message='staff_workflow_assignee_required'; end if;
    if not exists (select from storage.objects o where o.bucket_id='hwasun-staff-workflow' and o.name=f.object_path and o.owner_id=p_actor::text
      and (o.metadata->>'size')=f.size_bytes::text and lower(split_part(o.metadata->>'mimetype',';',1))=f.mime) then
      raise exception using errcode='55000',message='staff_workflow_file_not_uploaded';
    end if;
    update portal_private.staff_workflow_files set committed_at=clock_timestamp() where (project_id,case_id,id)=(p_project,p_case,p_id)
      returning * into f;
  end if;
  return portal_private.staff_workflow_file_json(f);
end;
$$;

create function portal_private.staff_workflow_inspection_evidence() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if not exists (select from portal_private.staff_workflow_files f where (f.project_id,f.case_id)=(new.project_id,new.id)
    and f.kind='final' and f.committed_at is not null) then
    raise exception using errcode='22023',message='staff_workflow_evidence_required';
  end if;
  return new;
end;
$$;
create trigger staff_workflow_inspection_evidence before update of status on portal_private.staff_workflow_cases
  for each row when (new.category='inspection' and old.status='open' and new.status='closed')
  execute function portal_private.staff_workflow_inspection_evidence();

create function public.portal_staff_workflow_file_list_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_file_list(p_project_id,p_expected_actor_id,p_case_id);
$$;
create function public.portal_staff_workflow_file_prepare_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_file_id uuid,
  p_kind text,p_step_key text,p_name text,p_mime text,p_size integer,p_sha256 text)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_file_prepare(p_project_id,p_expected_actor_id,p_case_id,p_file_id,p_kind,p_step_key,p_name,p_mime,p_size,p_sha256);
$$;
create function public.portal_staff_workflow_file_commit_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_file_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_file_commit(p_project_id,p_expected_actor_id,p_case_id,p_file_id);
$$;

revoke all on function portal_private.staff_workflow_can_read_final(uuid,uuid,uuid,boolean),
  portal_private.staff_workflow_file_json(portal_private.staff_workflow_files),
  portal_private.staff_workflow_object_allowed(text,text,boolean),portal_private.staff_workflow_inspection_evidence(),
  portal_private.staff_workflow_file_list(uuid,uuid,uuid),portal_private.staff_workflow_file_commit(uuid,uuid,uuid,uuid),
  portal_private.staff_workflow_file_prepare(uuid,uuid,uuid,uuid,text,text,text,text,integer,text),
  public.portal_staff_workflow_file_list_v1(uuid,uuid,uuid),public.portal_staff_workflow_file_commit_v1(uuid,uuid,uuid,uuid),
  public.portal_staff_workflow_file_prepare_v1(uuid,uuid,uuid,uuid,text,text,text,text,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_object_allowed(text,text,boolean),
  portal_private.staff_workflow_file_list(uuid,uuid,uuid),portal_private.staff_workflow_file_commit(uuid,uuid,uuid,uuid),
  portal_private.staff_workflow_file_prepare(uuid,uuid,uuid,uuid,text,text,text,text,integer,text),
  public.portal_staff_workflow_file_list_v1(uuid,uuid,uuid),public.portal_staff_workflow_file_commit_v1(uuid,uuid,uuid,uuid),
  public.portal_staff_workflow_file_prepare_v1(uuid,uuid,uuid,uuid,text,text,text,text,integer,text)
  to authenticated;
reset role;
revoke trigger on portal_private.staff_workflow_cases from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;

-- If the optional instructor vault is installed, PostgreSQL can evaluate its
-- INSERT policy for other buckets too. Use its identical subject check without
-- requiring authenticated clients to execute the private actor helper.
do $legacy_vault$
begin
  if exists (select from pg_policy where polrelid='storage.objects'::regclass
             and polname='instructor_vault_object_insert') then
    alter policy instructor_vault_object_insert on storage.objects with check (
      bucket_id='hwasun-instructor-vault' and owner_id=(select auth.uid())::text
      and portal_private.instructor_vault_storage(bucket_id,name,'insert')
    );
  end if;
end;
$legacy_vault$;

-- The executor can verify object metadata for this caller's own reservations only.
create policy workflow_object_confirm on storage.objects for select to portal_foundation_executor using (
  bucket_id='hwasun-staff-workflow' and exists(select from portal_private.staff_workflow_files f
    where f.object_path=name and f.uploader=portal_private.foundation_actor())
);
create policy workflow_object_read on storage.objects for select to authenticated using (
  bucket_id='hwasun-staff-workflow' and portal_private.staff_workflow_object_allowed(bucket_id,name,false)
);
create policy workflow_object_insert on storage.objects for insert to authenticated with check (
  bucket_id='hwasun-staff-workflow' and owner_id=(select auth.uid())::text
  and portal_private.staff_workflow_object_allowed(bucket_id,name,true)
);
-- Retain these boundaries when another storage module later adds permissive policies.
create policy workflow_object_read_guard on storage.objects as restrictive for select to authenticated using (
  bucket_id<>'hwasun-staff-workflow' or portal_private.staff_workflow_object_allowed(bucket_id,name,false)
);
create policy workflow_object_insert_guard on storage.objects as restrictive for insert to authenticated with check (
  bucket_id<>'hwasun-staff-workflow' or (owner_id=(select auth.uid())::text and portal_private.staff_workflow_object_allowed(bucket_id,name,true))
);
create policy workflow_object_update_guard on storage.objects as restrictive for update to authenticated
  using(bucket_id<>'hwasun-staff-workflow') with check(bucket_id<>'hwasun-staff-workflow');
create policy workflow_object_delete_guard on storage.objects as restrictive for delete to authenticated using(bucket_id<>'hwasun-staff-workflow');
create policy workflow_object_anon_guard on storage.objects as restrictive for all to anon
  using(bucket_id<>'hwasun-staff-workflow') with check(bucket_id<>'hwasun-staff-workflow');

notify pgrst, 'reload schema';
commit;

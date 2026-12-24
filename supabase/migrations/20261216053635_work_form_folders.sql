begin;

-- A NULL owner denotes an institution-wide folder. Folder ownership, a file's
-- folder and its object path are immutable. No existing document is imported.
create table portal_private.work_form_folders (
  project_id uuid not null references public.portal_projects(id),
  id uuid not null,
  owner_id uuid references auth.users(id),
  created_by uuid not null references auth.users(id),
  name text not null check (length(name) between 1 and 60),
  revision integer not null default 1 check (revision>0),
  archived_at timestamptz,
  primary key (project_id,id),
  check (owner_id is null or owner_id=created_by)
);
create unique index work_form_folder_name on portal_private.work_form_folders
  (project_id,owner_id,lower(name)) nulls not distinct where archived_at is null;
create index work_form_folder_creator on portal_private.work_form_folders(created_by);
create index work_form_folder_owner on portal_private.work_form_folders(owner_id);

create table portal_private.work_form_files (
  project_id uuid not null,
  folder_id uuid not null,
  id uuid not null,
  uploader uuid not null references auth.users(id),
  title text not null check (length(title) between 1 and 120),
  filename text not null check (length(filename) between 1 and 200 and filename !~ '[/\\[:cntrl:]]'),
  mime text not null,
  size_bytes integer not null check (size_bytes between 1 and 20971520),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  object_path text generated always as (project_id::text||'/'||id::text) stored unique,
  revision integer not null default 1 check (revision>0),
  committed_at timestamptz,
  cancelled_at timestamptz,
  archived_at timestamptz,
  primary key (project_id,id),
  foreign key (project_id,folder_id) references portal_private.work_form_folders(project_id,id),
  check (cancelled_at is null or committed_at is null),
  check (archived_at is null or committed_at is not null)
);
create index work_form_files_folder on portal_private.work_form_files(project_id,folder_id);
create index work_form_files_uploader on portal_private.work_form_files(uploader);

alter table portal_private.work_form_folders enable row level security;
alter table portal_private.work_form_files enable row level security;
revoke all on portal_private.work_form_folders,portal_private.work_form_files from public,anon,authenticated,service_role;
grant select,insert,update(name,revision,archived_at) on portal_private.work_form_folders to portal_foundation_executor;
grant select,insert,update(title,revision,committed_at,cancelled_at,archived_at)
  on portal_private.work_form_files to portal_foundation_executor;

-- In addition to the RPC checks, even the non-login executor cannot read
-- another person's folder or grant itself ownership through an UPDATE.
create policy form_folders_read on portal_private.work_form_folders for select to portal_foundation_executor
  using (owner_id is null or owner_id=(select portal_private.foundation_actor()));
create policy form_folders_insert on portal_private.work_form_folders for insert to portal_foundation_executor
  with check (created_by=(select portal_private.foundation_actor()) and
    (owner_id is not null or portal_private.access_admin(project_id)));
create policy form_folders_change on portal_private.work_form_folders for update to portal_foundation_executor
  using (owner_id=(select portal_private.foundation_actor()) or owner_id is null and portal_private.access_admin(project_id))
  with check (owner_id=(select portal_private.foundation_actor()) or owner_id is null and portal_private.access_admin(project_id));

create policy form_files_read on portal_private.work_form_files for select to portal_foundation_executor
  using (exists(select from portal_private.work_form_folders d
    where (d.project_id,d.id)=(work_form_files.project_id,work_form_files.folder_id)));
create policy form_files_insert on portal_private.work_form_files for insert to portal_foundation_executor
  with check (uploader=(select portal_private.foundation_actor()) and
    exists(select from portal_private.work_form_folders d
      where (d.project_id,d.id)=(work_form_files.project_id,work_form_files.folder_id) and d.archived_at is null
        and (d.owner_id is not null or portal_private.access_admin(d.project_id))));
create policy form_files_change on portal_private.work_form_files for update to portal_foundation_executor
  using (exists(select from portal_private.work_form_folders d
    where (d.project_id,d.id)=(work_form_files.project_id,work_form_files.folder_id)
      and (d.owner_id is not null or portal_private.access_admin(d.project_id))))
  with check (exists(select from portal_private.work_form_folders d
    where (d.project_id,d.id)=(work_form_files.project_id,work_form_files.folder_id)
      and (d.owner_id is not null or portal_private.access_admin(d.project_id))));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('hwasun-work-forms','hwasun-work-forms',false,20971520,array[
  'application/x-hwp','application/vnd.hancom.hwpx','application/pdf',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv','image/jpeg','image/png','image/webp','image/heic'
]);

-- Resolve the Storage namespace at creation time, without granting the
-- executor new schema privileges. Its existing SELECT grant is subject to RLS.
create policy form_object_commit on storage.objects for select to portal_foundation_executor
  using (bucket_id='hwasun-work-forms' and owner_id=(select portal_private.foundation_actor())::text
    and exists(select from portal_private.work_form_files f where f.object_path=storage.objects.name
      and f.uploader=(select portal_private.foundation_actor()) and f.committed_at is null and f.cancelled_at is null));
create function portal_private.work_form_uploaded(p_path text,p_owner uuid,p_bytes integer,p_mime text)
returns boolean language sql stable security invoker set search_path='' set row_security=on
begin atomic
  select exists(select from storage.objects o where o.bucket_id='hwasun-work-forms' and o.name=p_path
    and o.owner_id=p_owner::text and o.metadata->>'size'=p_bytes::text
    and lower(split_part(o.metadata->>'mimetype',';',1))=p_mime);
end;
revoke all on function portal_private.work_form_uploaded(text,uuid,integer,text) from public,anon,authenticated,service_role;
grant execute on function portal_private.work_form_uploaded(text,uuid,integer,text) to portal_foundation_executor;

-- Use the established NOLOGIN / NOBYPASSRLS owner. Preserve the migrator's
-- original membership and options, including a pre-existing SET FALSE.
do $enter$
declare membership record;
begin
  select set_option into membership from pg_auth_members where roleid='portal_foundation_executor'::regrole
    and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('work_forms.membership', case when membership.set_option then 'retain'
    when membership.set_option is false then 'restore' else 'absent' end,true);
  if membership.set_option is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not membership.set_option then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('work_forms.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- A menu exception alone cannot grant data access. Only active staff with
-- document read rights, or an active coordinator with approval rights, qualify.
create function portal_private.work_form_manager(p_project uuid,p_actor uuid,p_write boolean)
returns boolean language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare snap jsonb; manager boolean;
begin
  if p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode='42501',message='work_form_access_required';
  end if;
  perform portal_private.access_lock(p_project,p_write);
  snap:=portal_private.role_page_read_v5(p_project,p_actor,5);
  manager:=portal_private.access_admin(p_project);
  if snap ? 'workScope' or (snap->'allowedPages' ? 'documents-templates') is not true
    or (snap->>'role' in ('operator','deputy','education-lead','education','admin','staff')) is not true
    or portal_private.access_can(p_project,'documents','read') is not true
    or (not manager and not portal_private.access_staff_active(p_project))
    or (manager and exists(select from public.portal_operator_records where project_id=p_project
          and user_id=p_actor and status='revoked')) then
    raise exception using errcode='42501',message='work_form_access_required';
  end if;
  return manager;
end;
$$;

create function portal_private.work_form_text(v jsonb,n integer)
returns boolean language sql immutable security invoker set search_path='' as $$
  select portal_private.ops_text(v,n,true) and s !~ U&'[\0001-\001F\007F-\009F\2028-\202E\2066-\2069]'
    and s !~ U&'^[ \00A0\1680\2000-\200A\202F\205F\3000\FEFF]|[ \00A0\1680\2000-\200A\202F\205F\3000\FEFF]$'
    from (select v#>>'{}' as s) line;
$$;

create function portal_private.work_form_folder_json(d portal_private.work_form_folders)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('id',d.id,'scope',case when d.owner_id is null then 'shared' else 'private' end,
    'name',d.name,'revision',d.revision);
$$;
create function portal_private.work_form_file_json(f portal_private.work_form_files)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',f.id,'folderId',f.folder_id,'title',f.title,'name',f.filename,'mime',f.mime,
    'size',f.size_bytes,'sha256',f.sha256,'path',f.object_path,'uploadedAt',f.committed_at,'revision',f.revision);
$$;

create function portal_private.work_forms(p_project uuid,p_actor uuid,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on set timezone='UTC' as $$
declare
  op text:=cmd->>'op';
  manager boolean;
  item uuid;
  target uuid;
  keys text[];
  folder portal_private.work_form_folders;
  file portal_private.work_form_files;
  owner_ uuid;
  wanted_mime text;
begin
  manager:=portal_private.work_form_manager(p_project,p_actor,op is distinct from 'list');
  keys:=case op
    when 'list' then array['op']
    when 'createFolder' then array['op','id','name','scope']
    when 'renameFolder' then array['op','id','name','expectedRevision']
    when 'deleteFolder' then array['op','id','expectedRevision']
    when 'prepare' then array['op','id','folderId','name','mime','size','sha256','title']
    when 'commit' then array['op','id']
    when 'cancel' then array['op','id']
    when 'renameFile' then array['op','id','title','expectedRevision']
    when 'archiveFile' then array['op','id','expectedRevision']
    end;
  if keys is null or not portal_private.ops_keys(cmd,keys)
    or cmd ? 'id' and portal_private.ops_uuid(cmd->'id') is not true
    or cmd ? 'folderId' and portal_private.ops_uuid(cmd->'folderId') is not true
    or cmd ? 'expectedRevision' and portal_private.ops_integer(cmd->'expectedRevision',1,2147483646) is not true
    or cmd ? 'name' and portal_private.work_form_text(cmd->'name',case when op='prepare' then 200 else 60 end) is not true
    or cmd ? 'title' and portal_private.work_form_text(cmd->'title',120) is not true
    or cmd ? 'scope' and (cmd->>'scope' in ('shared','private')) is not true then
    raise exception using errcode='22023',message='work_form_invalid';
  end if;

  if op='list' then
    return jsonb_build_object('canManage',manager,
      'folders',coalesce((select jsonb_agg(portal_private.work_form_folder_json(d) order by d.name,d.id)
        from portal_private.work_form_folders d where d.project_id=p_project and d.archived_at is null
          and (d.owner_id is null or d.owner_id=p_actor)),'[]'::jsonb),
      'files',coalesce((select jsonb_agg(portal_private.work_form_file_json(f) order by f.committed_at desc,f.id)
        from portal_private.work_form_files f join portal_private.work_form_folders d
          on (d.project_id,d.id)=(f.project_id,f.folder_id)
        where f.project_id=p_project and f.committed_at is not null and f.archived_at is null
          and d.archived_at is null and (d.owner_id is null or d.owner_id=p_actor)),'[]'::jsonb));
  end if;

  item:=(cmd->>'id')::uuid;
  if op='createFolder' then
    owner_:=case when cmd->>'scope'='private' then p_actor end;
    if owner_ is null and not manager then raise exception using errcode='42501',message='work_form_denied'; end if;
    select * into folder from portal_private.work_form_folders where project_id=p_project and id=item;
    if found then
      if folder.created_by<>p_actor or folder.owner_id is distinct from owner_ or folder.archived_at is not null
        or folder.name<>cmd->>'name' then raise exception using errcode='40001',message='work_form_conflict'; end if;
    else
      insert into portal_private.work_form_folders(project_id,id,owner_id,created_by,name)
        values(p_project,item,owner_,p_actor,cmd->>'name') returning * into folder;
    end if;
    return portal_private.work_form_folder_json(folder);
  end if;

  if op in ('renameFolder','deleteFolder') then
    target:=item;
  else
    select * into file from portal_private.work_form_files where project_id=p_project and id=item;
    if op='prepare' then
      target:=(cmd->>'folderId')::uuid;
    else
      target:=file.folder_id;
    end if;
  end if;
  select * into folder from portal_private.work_form_folders where project_id=p_project and id=target;
  if not found or folder.archived_at is not null or
    (case when folder.owner_id is null then manager else folder.owner_id=p_actor end) is not true then
    raise exception using errcode='42501',message='work_form_denied';
  end if;
  if op in ('renameFolder','deleteFolder') then
    if folder.revision<>(cmd->>'expectedRevision')::numeric then
      raise exception using errcode='40001',message='work_form_conflict';
    end if;
    if op='renameFolder' then
      update portal_private.work_form_folders set name=cmd->>'name',revision=revision+1
        where project_id=p_project and id=item returning * into strict folder;
      return portal_private.work_form_folder_json(folder);
    end if;
    if exists(select from portal_private.work_form_files where project_id=p_project and folder_id=item
      and committed_at is not null and archived_at is null) then
      raise exception using errcode='23503',message='work_form_folder_not_empty';
    end if;
    -- A failed upload cannot permanently block deletion of an empty folder.
    -- Its bytes remain removable by the uploader and can never be committed.
    update portal_private.work_form_files set cancelled_at=clock_timestamp()
      where project_id=p_project and folder_id=item and committed_at is null and cancelled_at is null;
    update portal_private.work_form_folders set archived_at=clock_timestamp(),revision=revision+1
      where project_id=p_project and id=item;
    return jsonb_build_object('id',item);
  end if;

  if op in ('prepare','commit','cancel') and file.id is not null and file.uploader<>p_actor then
    raise exception using errcode='42501',message='work_form_denied';
  end if;
  if file.archived_at is not null or (file.cancelled_at is not null and op<>'cancel') then
    raise exception using errcode='40001',message='work_form_conflict';
  end if;
  if op='prepare' then
    wanted_mime:=case lower(substring(cmd->>'name' from '[.]([[:alnum:]]+)$'))
      when 'hwp' then 'application/x-hwp' when 'hwpx' then 'application/vnd.hancom.hwpx'
      when 'xls' then 'application/vnd.ms-excel'
      when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      when 'pdf' then 'application/pdf' when 'csv' then 'text/csv'
      when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg'
      when 'png' then 'image/png' when 'webp' then 'image/webp' when 'heic' then 'image/heic' end;
    if wanted_mime is null or wanted_mime is distinct from cmd->>'mime' or cmd->>'name' ~ '[/\\]'
      or portal_private.ops_integer(cmd->'size',1,20971520) is not true
      or (jsonb_typeof(cmd->'sha256')='string' and cmd->>'sha256' ~ '^[0-9a-f]{64}$') is not true then
      raise exception using errcode='22023',message='work_form_invalid_file';
    end if;
    if file.id is null then
      insert into portal_private.work_form_files(project_id,folder_id,id,uploader,title,filename,mime,size_bytes,sha256)
      values(p_project,target,item,p_actor,cmd->>'title',cmd->>'name',wanted_mime,(cmd->>'size')::numeric::integer,cmd->>'sha256')
      returning * into file;
    elsif (file.folder_id,file.title,file.filename,file.mime,file.size_bytes,file.sha256) is distinct from
      (target,cmd->>'title',cmd->>'name',wanted_mime,(cmd->>'size')::numeric::integer,cmd->>'sha256') then
      raise exception using errcode='40001',message='work_form_conflict';
    end if;
    return jsonb_build_object('path',file.object_path,
      'file',case when file.committed_at is not null then portal_private.work_form_file_json(file) end);
  end if;

  if op='cancel' then
    if file.committed_at is not null then raise exception using errcode='40001',message='work_form_conflict'; end if;
    update portal_private.work_form_files set cancelled_at=clock_timestamp()
      where project_id=p_project and id=item and cancelled_at is null;
    return jsonb_build_object('id',item);
  end if;
  if op='commit' then
    if file.committed_at is null then
      if not portal_private.work_form_uploaded(file.object_path,p_actor,file.size_bytes,file.mime) then
        raise exception using errcode='55000',message='work_form_upload_pending';
      end if;
      update portal_private.work_form_files set committed_at=clock_timestamp()
        where project_id=p_project and id=item returning * into strict file;
    end if;
    return portal_private.work_form_file_json(file);
  end if;
  if file.committed_at is null or file.revision<>(cmd->>'expectedRevision')::numeric then
    raise exception using errcode='40001',message='work_form_conflict';
  end if;
  if op='renameFile' then
    update portal_private.work_form_files set title=cmd->>'title',revision=revision+1
      where project_id=p_project and id=item returning * into strict file;
    return portal_private.work_form_file_json(file);
  end if;
  update portal_private.work_form_files set archived_at=clock_timestamp(),revision=revision+1
    where project_id=p_project and id=item;
  return jsonb_build_object('id',item);
end;
$$;

-- Look up a never-reused opaque path. Always revalidate the live account and
-- menu, including when the caller already knows a file's storage key.
create function portal_private.work_form_object(bucket text,path text,operation text)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor uuid:=portal_private.foundation_actor();
  project uuid;
  manager boolean;
  row_ record;
begin
  if bucket is distinct from 'hwasun-work-forms' or actor is null then return false; end if;
  select project_id into project from portal_private.work_form_files where object_path=path;
  if not found then return false; end if;
  manager:=portal_private.work_form_manager(project,actor,false);
  select f.uploader,f.committed_at,f.cancelled_at,d.archived_at as removed,d.owner_id
    into row_ from portal_private.work_form_files f join portal_private.work_form_folders d
      on (d.project_id,d.id)=(f.project_id,f.folder_id)
    where f.object_path=path and f.archived_at is null and (d.owner_id is null or d.owner_id=actor);
  if not found then return false; end if;
  if row_.committed_at is not null then return operation in ('read','download') and row_.removed is null; end if;
  if row_.uploader<>actor or row_.owner_id is null and not manager then return false; end if;
  -- The Storage remove API requires both SELECT and DELETE. A cancellation
  -- permanently disables INSERT and commit for this path, even after cleanup.
  if row_.cancelled_at is not null then return operation in ('read','remove'); end if;
  -- A retry may verify the bytes of this uploader's own unfinished request
  -- after a lost upload response. Nobody else can see that pending object.
  return row_.removed is null and operation in ('read','download','upload');
exception when insufficient_privilege then return false;
end;
$$;

revoke all on function portal_private.work_form_manager(uuid,uuid,boolean),portal_private.work_form_text(jsonb,integer),
  portal_private.work_form_folder_json(portal_private.work_form_folders),
  portal_private.work_form_file_json(portal_private.work_form_files),
  portal_private.work_forms(uuid,uuid,jsonb),portal_private.work_form_object(text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.work_forms(uuid,uuid,jsonb),portal_private.work_form_object(text,text,text)
  to authenticated;
reset role;
do $leave$
begin
  if current_setting('work_forms.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('work_forms.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('work_forms.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_work_forms_v1(p_project_id uuid,p_expected_actor_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.work_forms(p_project_id,p_expected_actor_id,p_command);
$$;
revoke all on function public.portal_work_forms_v1(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.portal_work_forms_v1(uuid,uuid,jsonb) to authenticated;

-- Positive policies and independent restrictive guards protect against
-- unrelated permissive Storage policies, without changing another bucket.
create policy form_object_read on storage.objects for select to authenticated
  using (portal_private.work_form_object(bucket_id,name,'read'));
create policy form_object_insert on storage.objects for insert to authenticated
  with check (owner_id=(select auth.uid())::text and portal_private.work_form_object(bucket_id,name,'upload'));
create policy form_object_remove on storage.objects for delete to authenticated
  using (owner_id=(select auth.uid())::text and portal_private.work_form_object(bucket_id,name,'remove'));
-- Supabase also uses SELECT for listing, copying and signing. Only direct
-- authenticated downloads of published files or one's own unfinished upload
-- are allowed. Cancelled bytes are visible only within the remove operation.
create policy form_read_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id<>'hwasun-work-forms' or case
    when storage.allow_only_operation('storage.object.get_authenticated') then portal_private.work_form_object(bucket_id,name,'download')
    when storage.allow_only_operation('storage.object.upload') then portal_private.work_form_object(bucket_id,name,'upload')
    when storage.allow_only_operation('storage.object.delete_many') then portal_private.work_form_object(bucket_id,name,'remove')
    else false end);
create policy form_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id<>'hwasun-work-forms' or
    (storage.allow_only_operation('storage.object.upload') and owner_id=(select auth.uid())::text
      and portal_private.work_form_object(bucket_id,name,'upload')));
create policy form_remove_guard on storage.objects as restrictive for delete to authenticated
  using (bucket_id<>'hwasun-work-forms' or
    (storage.allow_only_operation('storage.object.delete_many') and owner_id=(select auth.uid())::text
      and portal_private.work_form_object(bucket_id,name,'remove')));
create policy form_update_guard on storage.objects as restrictive for update to authenticated
  using (bucket_id<>'hwasun-work-forms') with check (bucket_id<>'hwasun-work-forms');
create policy form_anon_guard on storage.objects as restrictive for all to anon
  using (bucket_id<>'hwasun-work-forms') with check (bucket_id<>'hwasun-work-forms');

notify pgrst,'reload schema';
commit;

begin;

-- The staging folder shares the existing private Storage bucket, never the
-- generic folder list. Only a successful template publication makes a file
-- available to staff. No existing shared or private file becomes a version.
alter table portal_private.work_form_folders add column catalog boolean not null default false;
alter table portal_private.work_form_folders add constraint work_catalog_shared
  check (not catalog or (owner_id is null and archived_at is null));
create unique index work_catalog_one_folder on portal_private.work_form_folders(project_id) where catalog;
create policy work_catalog_folder_guard on portal_private.work_form_folders as restrictive
  for update to portal_foundation_executor using (not catalog) with check (not catalog);

-- Metadata edits and publishing are optimistic operations on the same card.
-- A position/title change does not create a new file version.
create table portal_private.work_catalog_items (
  project_id uuid not null references public.portal_projects(id),
  id text not null check (length(id) between 1 and 60),
  title text not null check (length(title) between 1 and 120),
  category text not null check (length(category) between 1 and 60),
  description text not null check (length(description)<=300),
  position_ integer not null check (position_ between 0 and 1000000),
  revision integer not null check (revision>0),
  latest integer not null check (latest between 0 and revision),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (project_id,id)
);
create index work_catalog_items_actor on portal_private.work_catalog_items(updated_by);

create table portal_private.work_catalog_versions (
  project_id uuid not null,
  template_id text not null,
  version integer not null check (version>0),
  file_id uuid not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default statement_timestamp(),
  removed_by uuid references auth.users(id),
  removed_at timestamptz,
  primary key (project_id,template_id,version),
  unique (project_id,file_id),
  foreign key (project_id,template_id) references portal_private.work_catalog_items(project_id,id),
  foreign key (project_id,file_id) references portal_private.work_form_files(project_id,id),
  check ((removed_at is null)=(removed_by is null))
);
create index work_catalog_version_creator on portal_private.work_catalog_versions(created_by);
create index work_catalog_version_remover on portal_private.work_catalog_versions(removed_by);
alter table portal_private.work_catalog_items enable row level security;
alter table portal_private.work_catalog_versions enable row level security;
revoke all on portal_private.work_catalog_items,portal_private.work_catalog_versions
  from public,anon,authenticated,service_role;
grant select,insert,update(title,category,description,position_,revision,latest,updated_by,updated_at)
  on portal_private.work_catalog_items to portal_foundation_executor;
grant select,insert,update(removed_at,removed_by)
  on portal_private.work_catalog_versions to portal_foundation_executor;

create policy catalog_items_read on portal_private.work_catalog_items for select to portal_foundation_executor
  using (portal_private.access_can(project_id,'documents','read')
    and (portal_private.access_admin(project_id) or portal_private.access_staff_active(project_id)));
create policy catalog_items_create on portal_private.work_catalog_items for insert to portal_foundation_executor
  with check (portal_private.access_admin(project_id) and revision=1
    and updated_by=(select portal_private.foundation_actor()));
create policy catalog_items_edit on portal_private.work_catalog_items for update to portal_foundation_executor
  using (portal_private.access_admin(project_id))
  with check (portal_private.access_admin(project_id) and updated_by=(select portal_private.foundation_actor()));
create policy catalog_versions_read on portal_private.work_catalog_versions for select to portal_foundation_executor
  using (portal_private.access_can(project_id,'documents','read')
    and (portal_private.access_admin(project_id) or portal_private.access_staff_active(project_id)));
create policy catalog_versions_add on portal_private.work_catalog_versions for insert to portal_foundation_executor
  with check (portal_private.access_admin(project_id) and created_by=(select portal_private.foundation_actor())
    and removed_at is null and exists (select from portal_private.work_catalog_items i
      where (i.project_id,i.id,i.latest)=(work_catalog_versions.project_id,work_catalog_versions.template_id,work_catalog_versions.version)));
create policy catalog_versions_hide on portal_private.work_catalog_versions for update to portal_foundation_executor
  using (portal_private.access_admin(project_id) and removed_at is null and exists (
    select from portal_private.work_catalog_items i
    where (i.project_id,i.id)=(work_catalog_versions.project_id,work_catalog_versions.template_id)
      and i.latest>work_catalog_versions.version))
  with check (portal_private.access_admin(project_id) and removed_at is not null and
    removed_by=(select portal_private.foundation_actor()));

-- work_form_object already checks the current institution, menu, credentials
-- and exact Storage operation. Its metadata lookup also runs this restrictive
-- policy, so even a previously known download path dies with its version.
create policy catalog_file_visibility on portal_private.work_form_files as restrictive
  for select to portal_foundation_executor using (
    not exists (select from portal_private.work_form_folders d
      where (d.project_id,d.id)=(work_form_files.project_id,work_form_files.folder_id) and d.catalog)
    or exists (select from portal_private.work_catalog_versions v
      where (v.project_id,v.file_id)=(work_form_files.project_id,work_form_files.id) and v.removed_at is null)
    or (uploader=(select portal_private.foundation_actor()) and portal_private.access_admin(project_id)
      and not exists (select from portal_private.work_catalog_versions v
        where (v.project_id,v.file_id)=(work_form_files.project_id,work_form_files.id)))
  );
create policy catalog_file_immutable on portal_private.work_form_files as restrictive
  for update to portal_foundation_executor using (
    not exists (select from portal_private.work_catalog_versions v
      where (v.project_id,v.file_id)=(work_form_files.project_id,work_form_files.id)))
  with check (not exists (select from portal_private.work_catalog_versions v
    where (v.project_id,v.file_id)=(work_form_files.project_id,work_form_files.id)));

-- Store functions under the existing restricted executor. Restore both the
-- grantor-specific membership options and schema privileges before commit.
do $enter$
declare membership record;
begin
  select set_option into membership from pg_auth_members where roleid='portal_foundation_executor'::regrole
    and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('work_catalog.membership',case when membership.set_option then 'retain'
    when membership.set_option is false then 'restore' else 'absent' end,true);
  if membership.set_option is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not membership.set_option then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('work_catalog.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;


create function portal_private.work_catalog_json(i portal_private.work_catalog_items)
returns jsonb language sql stable security invoker set search_path='' set row_security=on as $$
  select jsonb_build_object('id',i.id,'title',i.title,'group',i.category,'description',i.description,
    'rank',i.position_,'revision',i.revision,
    'versions',coalesce((select jsonb_agg(jsonb_build_object('version',v.version,
        'file',portal_private.work_form_file_json(f)) order by v.version desc)
      from portal_private.work_catalog_versions v
      join portal_private.work_form_files f on (f.project_id,f.id)=(v.project_id,v.file_id)
      where v.project_id=i.project_id and v.template_id=i.id and v.removed_at is null
        and f.archived_at is null and f.committed_at is not null),'[]'::jsonb));
$$;

-- Only the approved work-forms entrypoint can call this invoker. Reuse its
-- transaction lock so an archive, upload or competing edit cannot race a save.
create function portal_private.work_catalog_command(p_project uuid,p_actor uuid,cmd jsonb,manager boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare
  action text:=cmd->>'op';
  key_ text:=cmd->>'id';
  folder portal_private.work_form_folders;
  item portal_private.work_catalog_items;
  expected integer;
  sort_position integer;
  version_ integer;
  file_ uuid;
  custom boolean;
begin
  if action<>'catalog' and manager is not true then
    raise exception using errcode='42501',message='work_form_denied';
  end if;
  if octet_length(cmd::text)>8192 or not portal_private.ops_keys(cmd,case action
    when 'saveTemplate' then array['op','id','expectedRevision','title','group','description','rank','fileId']
    when 'removeVersion' then array['op','id','expectedRevision','version']
    else array['op'] end)
    then raise exception using errcode='22023',message='work_form_invalid'; end if;
  if action='catalog' then
    return jsonb_build_object('items',coalesce((select jsonb_agg(portal_private.work_catalog_json(i)
      order by i.position_,i.id) from portal_private.work_catalog_items i where i.project_id=p_project),'[]'::jsonb));
  end if;
  if action='catalogFolder' then
    select * into folder from portal_private.work_form_folders d where d.project_id=p_project and d.catalog;
    if not found then
      insert into portal_private.work_form_folders(project_id,id,created_by,name,catalog)
        values(p_project,gen_random_uuid(),p_actor,'서식 판본 '||gen_random_uuid()::text,true) returning * into strict folder;
    end if;
    return portal_private.work_form_folder_json(folder);
  end if;

  -- Only known bundled templates can have metadata without a published file.
  custom:=portal_private.ops_uuid(cmd->'id') is true;
  if (not custom and (key_=any(array[
    'leave','trip','expense','course','supplies','attendance','lesson',
    'teaching','payment','assistant','budget','inventory','plan','meals',
    'meals-request','volunteer','safety','monitoring','survey','evidence','official',
    'event','meal-reconcile','edition','indicator','handoff','document-review','performance',
    'submission','assignment','substitute','amendment','pay-review','ledger','overview',
    'settlement','rules','recovery','approval'
  ])) is not true) or portal_private.ops_integer(cmd->'expectedRevision',0,2147483646) is not true then
    raise exception using errcode='22023',message='work_form_invalid';
  end if;
  expected:=(cmd->>'expectedRevision')::numeric::integer;
  select * into item from portal_private.work_catalog_items i where i.project_id=p_project and i.id=key_;

  if action='removeVersion' then
    if portal_private.ops_integer(cmd->'version',1,2147483647) is not true then
      raise exception using errcode='22023',message='work_form_invalid';
    end if;
    version_:=(cmd->>'version')::numeric::integer;
    if item.id is null or item.revision<>expected or version_>=item.latest then
      raise exception using errcode='40001',message='work_form_conflict';
    end if;
    update portal_private.work_catalog_versions v set removed_at=clock_timestamp(),removed_by=p_actor
      where v.project_id=p_project and v.template_id=key_ and v.version=version_ and v.removed_at is null;
    if not found then raise exception using errcode='40001',message='work_form_conflict'; end if;
    update portal_private.work_catalog_items i set revision=i.revision+1,updated_by=p_actor,updated_at=clock_timestamp()
      where i.project_id=p_project and i.id=key_ returning * into strict item;
    return portal_private.work_catalog_json(item);
  end if;

  if action<>'saveTemplate' or portal_private.work_form_text(cmd->'title',120) is not true
    or portal_private.work_form_text(cmd->'group',60) is not true
    or (cmd->'description'<>'""'::jsonb and portal_private.work_form_text(cmd->'description',300) is not true)
    or portal_private.ops_integer(cmd->'rank',0,1000000) is not true
    or (cmd->'fileId'<>'null'::jsonb and portal_private.ops_uuid(cmd->'fileId') is not true)
    then raise exception using errcode='22023',message='work_form_invalid'; end if;
  file_:=(cmd->>'fileId')::uuid;
  sort_position:=(cmd->>'rank')::numeric::integer;
  if coalesce(item.revision,0)<>expected then
    -- Recover a lost publication acknowledgement without issuing version N+1.
    if item.revision=expected+1 and item.updated_by=p_actor and file_ is not null
      and (item.title,item.category,item.description,item.position_)=
        (cmd->>'title',cmd->>'group',cmd->>'description',sort_position) and exists (
        select from portal_private.work_catalog_versions v where (v.project_id,v.template_id,v.version)=
          (p_project,key_,item.latest) and v.file_id=file_ and v.removed_at is null) then
      return portal_private.work_catalog_json(item);
    end if;
    raise exception using errcode='40001',message='work_form_conflict';
  end if;
  if custom and expected=0 and file_ is null then
    raise exception using errcode='22023',message='work_form_file_required';
  end if;
  if file_ is not null and not exists (
    select from portal_private.work_form_files f join portal_private.work_form_folders d
      on (d.project_id,d.id)=(f.project_id,f.folder_id)
    where f.project_id=p_project and f.id=file_ and f.uploader=p_actor
      and d.catalog and d.owner_id is null and d.archived_at is null
      and f.committed_at is not null and f.archived_at is null
      and not exists(select from portal_private.work_catalog_versions v
        where (v.project_id,v.file_id)=(p_project,file_))) then
    raise exception using errcode='42501',message='work_form_denied';
  end if;

  version_:=coalesce(item.latest,0)+case when file_ is null then 0 else 1 end;
  if expected=0 then
    insert into portal_private.work_catalog_items(project_id,id,title,category,description,position_,revision,latest,updated_by)
      values(p_project,key_,cmd->>'title',cmd->>'group',cmd->>'description',sort_position,1,version_,p_actor)
      returning * into strict item;
  else
    update portal_private.work_catalog_items i set title=cmd->>'title',category=cmd->>'group',
      description=cmd->>'description',position_=sort_position,revision=expected+1,latest=version_,
      updated_by=p_actor,updated_at=clock_timestamp()
      where i.project_id=p_project and i.id=key_ and i.revision=expected returning * into strict item;
  end if;
  if file_ is not null then
    insert into portal_private.work_catalog_versions(project_id,template_id,version,file_id,created_by)
      values(p_project,key_,version_,file_,p_actor);
  end if;
  return portal_private.work_catalog_json(item);
end;
$$;

create or replace function portal_private.work_forms(p_project uuid,p_actor uuid,cmd jsonb)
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
  manager:=portal_private.work_form_manager(p_project,p_actor,op not in ('list','catalog'));
  if op in ('catalog','catalogFolder','saveTemplate','removeVersion') then
    return portal_private.work_catalog_command(p_project,p_actor,cmd,manager);
  end if;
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
        from portal_private.work_form_folders d where d.project_id=p_project and not d.catalog and d.archived_at is null
          and (d.owner_id is null or d.owner_id=p_actor)),'[]'::jsonb),
      'files',coalesce((select jsonb_agg(portal_private.work_form_file_json(f) order by f.committed_at desc,f.id)
        from portal_private.work_form_files f join portal_private.work_form_folders d
          on (d.project_id,d.id)=(f.project_id,f.folder_id)
        where f.project_id=p_project and f.committed_at is not null and f.archived_at is null
          and not d.catalog and d.archived_at is null and (d.owner_id is null or d.owner_id=p_actor)),'[]'::jsonb));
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
  if folder.catalog and (op in ('renameFolder','deleteFolder','renameFile')
      or (op='archiveFile' and (file.uploader<>p_actor or exists (
        select from portal_private.work_catalog_versions v
        where (v.project_id,v.file_id)=(p_project,file.id))))) then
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

revoke all on function portal_private.work_catalog_command(uuid,uuid,jsonb,boolean),
  portal_private.work_catalog_json(portal_private.work_catalog_items)
  from public,anon,authenticated,service_role;
reset role;
do $leave$
begin
  if current_setting('work_catalog.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('work_catalog.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('work_catalog.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

notify pgrst,'reload schema';
commit;

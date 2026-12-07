begin;

-- Duty-level originals also belong to plain calendar entries with no procedure.
create table portal_private.staff_duty_originals (
  project_id uuid not null, duty_id uuid not null, id uuid not null, uploader uuid not null references auth.users(id),
  filename text not null check (length(filename) between 1 and 200 and filename !~ '[/\\\\[:cntrl:]]'),
  mime text not null check (mime <> '' and mime = case lower(substring(filename from '[.]([[:alnum:]]+)$'))
    when 'hwp' then 'application/x-hwp' when 'hwpx' then 'application/vnd.hancom.hwpx' when 'xls' then 'application/vnd.ms-excel'
    when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' when 'pdf' then 'application/pdf'
    when 'txt' then 'text/plain' when 'csv' then 'text/csv' when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg'
    when 'png' then 'image/png' when 'webp' then 'image/webp' when 'heic' then 'image/heic' else '' end),
  size_bytes integer not null check (size_bytes between 1 and 20971520),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  committed_at timestamptz,
  object_path text generated always as (project_id::text || '/' || duty_id::text || '/' || id::text) stored unique,
  primary key (project_id,duty_id,id),
  foreign key (project_id,duty_id) references portal_private.staff_duty_tasks(project_id,id)
);
create index staff_duty_originals_uploader on portal_private.staff_duty_originals(uploader);
alter table portal_private.staff_duty_originals enable row level security;
revoke all on portal_private.staff_duty_originals from public,anon,authenticated,service_role;
grant select,insert,update(committed_at) on portal_private.staff_duty_originals to portal_foundation_executor;
create policy duty_original_read on portal_private.staff_duty_originals for select to portal_foundation_executor using(true);
create policy duty_original_prepare on portal_private.staff_duty_originals for insert to portal_foundation_executor
with check (uploader=portal_private.foundation_actor() and committed_at is null);
create policy duty_original_commit on portal_private.staff_duty_originals for update to portal_foundation_executor
using (uploader=portal_private.foundation_actor() and committed_at is null) with check (uploader=portal_private.foundation_actor() and committed_at is not null);

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
select 'hwasun-staff-duty','hwasun-staff-duty',false,file_size_limit,allowed_mime_types from storage.buckets where id='hwasun-staff-workflow';

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private,public to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_duty_original_access(p_project uuid,p_actor uuid,p_duty uuid,p_write boolean)
returns boolean language sql volatile security invoker set search_path='' set row_security=on as $$
  select exists(select from portal_private.staff_duty_actor(p_project,p_actor,p_write) a
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p_project,p_duty)
    where t.deleted_at is null and case when p_write then (a.can_manage or t.assignee_id=p_actor) and t.completed_at is null
      and not exists(select from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,p_duty) and c.status='closed')
    else portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,a.team,a.can_manage) end);
$$;

create function portal_private.staff_duty_original_object(p_path text,p_insert boolean)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare f portal_private.staff_duty_originals; actor uuid:=portal_private.foundation_actor();
begin
  select * into f from portal_private.staff_duty_originals where object_path=p_path;
  if not found or actor is null then return false; end if;
  if f.committed_at is null then
    return f.uploader=actor and portal_private.staff_duty_original_access(f.project_id,actor,f.duty_id,true);
  end if;
  return not p_insert and portal_private.staff_duty_original_access(f.project_id,actor,f.duty_id,false);
exception when insufficient_privilege then return false;
end;
$$;

create function portal_private.staff_duty_original_json(f portal_private.staff_duty_originals)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('id',f.id,'name',f.filename,'mime',f.mime,'size',f.size_bytes,'sha256',f.sha256,'uploadedAt',f.committed_at);
$$;

create function portal_private.staff_duty_originals_request(p_project uuid,p_actor uuid,p_duty uuid,op text,meta jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare f portal_private.staff_duty_originals; fid uuid; items jsonb;
begin
  -- Acquire the correct lock before inspecting visibility or task status.
  perform portal_private.staff_duty_actor(p_project,p_actor,op is distinct from 'list');
  if not portal_private.staff_duty_original_access(p_project,p_actor,p_duty,false) then
    raise exception using errcode='42501',message='staff_duty_unavailable';
  end if;
  if op='list' then
    select coalesce(jsonb_agg(portal_private.staff_duty_original_json(o) order by committed_at,id),'[]'::jsonb)
      into items from portal_private.staff_duty_originals o where (project_id,duty_id)=(p_project,p_duty) and committed_at is not null;
    return items;
  end if;
  if op is null or op not in ('prepare','commit') or not coalesce(portal_private.ops_uuid(meta->'id'),false) then
    raise exception using errcode='22023',message='staff_duty_invalid_file';
  end if;
  fid:=(meta->>'id')::uuid;
  select * into f from portal_private.staff_duty_originals where (project_id,duty_id,id)=(p_project,p_duty,fid);
  if found and f.uploader<>p_actor then raise exception using errcode='42501',message='staff_duty_unavailable'; end if;
  if f.committed_at is null and not portal_private.staff_duty_original_access(p_project,p_actor,p_duty,true) then
    raise exception using errcode='42501',message='staff_duty_unavailable';
  end if;
  if op='prepare' then
    if f.id is null then
      insert into portal_private.staff_duty_originals(project_id,duty_id,id,uploader,filename,mime,size_bytes,sha256)
        values(p_project,p_duty,fid,p_actor,meta->>'name',meta->>'mime',(meta->>'size')::integer,meta->>'sha256') returning * into f;
    elsif (f.filename,f.mime,f.size_bytes,f.sha256) is distinct from (meta->>'name',meta->>'mime',(meta->>'size')::integer,meta->>'sha256') then
      raise exception using errcode='22023',message='staff_duty_file_mismatch';
    end if;
    return jsonb_build_object('path',f.object_path,'file',case when f.committed_at is not null then portal_private.staff_duty_original_json(f) end);
  end if;
  if f.id is null then raise exception using errcode='42501',message='staff_duty_unavailable'; end if;
  if f.committed_at is null then
    if not exists(select from storage.objects o where o.bucket_id='hwasun-staff-duty' and o.name=f.object_path and o.owner_id=p_actor::text
      and o.metadata->>'size'=f.size_bytes::text and lower(split_part(o.metadata->>'mimetype',';',1))=f.mime) then
      raise exception using errcode='55000',message='staff_duty_original_pending';
    end if;
    update portal_private.staff_duty_originals set committed_at=clock_timestamp() where (project_id,duty_id,id)=(p_project,p_duty,fid) returning * into f;
  end if;
  return portal_private.staff_duty_original_json(f);
end;
$$;
create function public.portal_staff_duty_originals_v1(p_project_id uuid,p_expected_actor_id uuid,p_duty_id uuid,p_op text,p_file jsonb default '{}')
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_duty_originals_request(p_project_id,p_expected_actor_id,p_duty_id,p_op,p_file);
$$;
revoke all on function portal_private.staff_duty_original_access(uuid,uuid,uuid,boolean),
  portal_private.staff_duty_original_json(portal_private.staff_duty_originals),portal_private.staff_duty_original_object(text,boolean),
  portal_private.staff_duty_originals_request(uuid,uuid,uuid,text,jsonb),public.portal_staff_duty_originals_v1(uuid,uuid,uuid,text,jsonb)
from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_original_object(text,boolean),portal_private.staff_duty_originals_request(uuid,uuid,uuid,text,jsonb),
  public.portal_staff_duty_originals_v1(uuid,uuid,uuid,text,jsonb) to authenticated;
reset role;

create policy duty_original_storage_commit on storage.objects for select to portal_foundation_executor using (
  bucket_id='hwasun-staff-duty' and exists(select from portal_private.staff_duty_originals f where f.object_path=name
    and f.uploader=portal_private.foundation_actor() and f.committed_at is null));
create policy duty_original_storage_read on storage.objects for select to authenticated
  using (bucket_id='hwasun-staff-duty' and portal_private.staff_duty_original_object(name,false));
create policy duty_original_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id='hwasun-staff-duty' and owner_id=(select auth.uid())::text and portal_private.staff_duty_original_object(name,true));
create policy duty_original_read_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id<>'hwasun-staff-duty' or portal_private.staff_duty_original_object(name,false));
create policy duty_original_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id<>'hwasun-staff-duty' or (owner_id=(select auth.uid())::text and portal_private.staff_duty_original_object(name,true)));
create policy duty_original_update_guard on storage.objects as restrictive for update to authenticated
  using (bucket_id<>'hwasun-staff-duty') with check (bucket_id<>'hwasun-staff-duty');
create policy duty_original_delete_guard on storage.objects as restrictive for delete to authenticated using (bucket_id<>'hwasun-staff-duty');
create policy duty_original_anon_guard on storage.objects as restrictive for all to anon
  using (bucket_id<>'hwasun-staff-duty') with check (bucket_id<>'hwasun-staff-duty');
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

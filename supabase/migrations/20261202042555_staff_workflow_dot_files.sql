begin;

alter table portal_private.staff_workflow_files add column dot_key text
  check (dot_key is null or (step_key is not null and kind='material' and dot_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'));
create index staff_workflow_dot_file_lookup on portal_private.staff_workflow_files(project_id,case_id,step_key,dot_key)
  where dot_key is not null;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private,public to portal_foundation_executor;
grant trigger on portal_private.staff_workflow_steps to portal_foundation_executor;
set local role portal_foundation_executor;

create or replace function portal_private.staff_workflow_file_json(f portal_private.staff_workflow_files)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',f.id,'caseId',f.case_id,'dotKey',f.dot_key,'stepKey',f.step_key,'kind',f.kind,'name',f.filename,
    'mime',f.mime,'size',f.size_bytes,'sha256',f.sha256,'uploadedAt',f.committed_at,'uploaderName',f.uploader_name);
$$;

create function portal_private.staff_workflow_file_prepare_at(p_project uuid,p_actor uuid,p_case uuid,p_id uuid,p_kind text,
  p_step text,p_dot text,p_name text,p_mime text,p_size integer,p_sha text)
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
    if (f.kind,f.step_key,f.dot_key,f.filename,f.mime,f.size_bytes,f.sha256)
      is distinct from (p_kind,p_step,p_dot,p_name,p_mime,p_size,p_sha) then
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
      if p_dot is not null and (p_kind is distinct from 'material' or not exists (
        select from portal_private.staff_workflow_steps s, jsonb_array_elements(s.timeline->'subtasks') d
        where (s.project_id,s.case_id,s.step_key)=(p_project,p_case,p_step) and d->>'key'=p_dot
      )) then
        raise exception using errcode='22023',message='staff_workflow_invalid_dot';
      end if;
      insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,step_key,dot_key,filename,mime,size_bytes,sha256,uploader,uploader_name)
        values(p_project,p_case,p_id,p_kind,p_step,p_dot,p_name,p_mime,p_size,p_sha,p_actor,actor.name) returning * into f;
    end if;
  end if;
  return jsonb_build_object('path',f.object_path,'file',case when f.committed_at is not null then portal_private.staff_workflow_file_json(f) end);
end;
$$;

-- Keep prior upload clients on their existing stage-level contract.
create or replace function portal_private.staff_workflow_file_prepare(p_project uuid,p_actor uuid,p_case uuid,p_id uuid,p_kind text,
  p_step text,p_name text,p_mime text,p_size integer,p_sha text)
returns jsonb language sql volatile security definer set search_path='' set row_security=on as $$
  select portal_private.staff_workflow_file_prepare_at(p_project,p_actor,p_case,p_id,p_kind,p_step,null,p_name,p_mime,p_size,p_sha);
$$;

create function public.portal_staff_workflow_dot_file_prepare_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_file_id uuid,
  p_kind text,p_step_key text,p_dot_key text,p_name text,p_mime text,p_size integer,p_sha256 text)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_file_prepare_at(p_project_id,p_expected_actor_id,p_case_id,p_file_id,
    p_kind,p_step_key,p_dot_key,p_name,p_mime,p_size,p_sha256);
$$;

-- A renamed DOT retains its evidence. Removing a DOT with a file or outstanding
-- upload would orphan that evidence, including between reserve and commit.
create function portal_private.staff_workflow_preserve_dot_files() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if exists (
    select from portal_private.staff_workflow_files f
    where (f.project_id,f.case_id,f.step_key)=(old.project_id,old.case_id,old.step_key)
      and f.dot_key is not null and not exists (
        select from jsonb_array_elements(new.timeline->'subtasks') d where d->>'key'=f.dot_key
      )
  ) then raise exception using errcode='22023',message='staff_workflow_dot_has_evidence'; end if;
  return new;
end;
$$;
create trigger staff_workflow_keep_dot_evidence before update of timeline on portal_private.staff_workflow_steps
  for each row when (new.timeline is distinct from old.timeline)
  execute function portal_private.staff_workflow_preserve_dot_files();

revoke all on function portal_private.staff_workflow_preserve_dot_files(),
  portal_private.staff_workflow_file_prepare_at(uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text),
  public.portal_staff_workflow_dot_file_prepare_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_file_prepare_at(uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text),
  public.portal_staff_workflow_dot_file_prepare_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text)
  to authenticated;
reset role;
revoke trigger on portal_private.staff_workflow_steps from portal_foundation_executor;
revoke create on schema portal_private,public from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

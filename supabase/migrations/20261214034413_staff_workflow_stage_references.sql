begin;

-- A placement is not a publication. File metadata and Storage access remain
-- governed by the original task and the evidence and recall policies.
do $policies$
begin
  if (select count(*) from pg_catalog.pg_policy
      where polrelid='portal_private.staff_workflow_files'::regclass and not polpermissive
      and polname in ('workflow_file_evidence_scope','workflow_recalled_original_hidden'))<>2 then
    raise exception 'Workflow evidence and recall policies are required';
  end if;
end;
$policies$;

create table portal_private.staff_workflow_stage_references (
  project_id uuid not null,
  case_id uuid not null,
  step_key text not null,
  source_case_id uuid not null,
  file_id uuid not null,
  selected_by uuid not null references auth.users(id),
  selected_at timestamptz not null default statement_timestamp(),
  primary key(project_id,case_id,step_key,source_case_id,file_id),
  foreign key(project_id,case_id,step_key)
    references portal_private.staff_workflow_steps(project_id,case_id,step_key) on delete cascade,
  foreign key(project_id,source_case_id,file_id)
    references portal_private.staff_workflow_files(project_id,case_id,id)
);
create index workflow_stage_references_source on portal_private.staff_workflow_stage_references(project_id,source_case_id,file_id);
create index workflow_stage_references_actor on portal_private.staff_workflow_stage_references(selected_by);
alter table portal_private.staff_workflow_stage_references enable row level security;
revoke all on portal_private.staff_workflow_stage_references from public,anon,authenticated,service_role;
grant select,insert,delete on portal_private.staff_workflow_stage_references to portal_foundation_executor;
create policy workflow_stage_reference_read on portal_private.staff_workflow_stage_references
  for select to portal_foundation_executor using (true);
create policy workflow_stage_reference_write on portal_private.staff_workflow_stage_references
  for insert to portal_foundation_executor with check (selected_by=(select portal_private.foundation_actor()));
create policy workflow_stage_reference_remove on portal_private.staff_workflow_stage_references
  for delete to portal_foundation_executor using (exists (
    select from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(staff_workflow_stage_references.project_id,staff_workflow_stage_references.case_id)
      and t.deleted_at is null and (t.assignee_id=(select portal_private.foundation_actor()) or portal_private.access_admin(t.project_id))
  ));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_workflow_stage_reference_command(
  p_project uuid,p_actor uuid,p_case uuid,p_request uuid,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  operation text:=cmd->>'op';
  refs jsonb:=cmd->'files';
  editor boolean;
  assigned boolean;
  closed boolean;
  provider jsonb;
  fingerprint bytea;
  receipt portal_private.staff_workflow_flow_receipts;
  items jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,operation in ('link','unlink'));
  select t.assignee_id=p_actor,t.completed_at is not null or c.status='closed'
    into assigned,closed
    from portal_private.staff_duty_tasks t join portal_private.staff_workflow_cases c
      on (c.project_id,c.id)=(t.project_id,t.id)
    where (t.project_id,t.id)=(p_project,p_case) and t.deleted_at is null
      and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage);
  if not found then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
  editor:=assigned or actor.can_manage;
  if operation in ('link','unlink') and not editor then
    raise exception using errcode='42501',message='staff_workflow_unavailable';
  end if;

  if operation='provider' then
    if p_request is not null or not portal_private.ops_keys(cmd,array['op','fileId'])
      or portal_private.ops_uuid(cmd->'fileId') is not true then
      raise exception using errcode='22023',message='staff_workflow_invalid_files';
    end if;
    -- Never infer a recipient from a display name, a similar DOT or a new
    -- assignee. A committed DOT upload is itself the submission. A stage
    -- upload is delivered only on answer. A forwarder is not the uploader.
    select case when count(*)=1 then jsonb_agg(jsonb_build_object('id',person.id,'name',person.name))->0 end
      into provider
      from portal_private.staff_workflow_files f
      join lateral portal_private.staff_duty_people(p_project,f.uploader) person on person.id=f.uploader
      where (f.project_id,f.case_id,f.id)=(p_project,p_case,(cmd->>'fileId')::uuid)
        and f.uploader<>p_actor and f.kind='material' and f.committed_at is not null
        and case
          when f.help_request_id is not null then exists (
            select from portal_private.staff_workflow_stage_help h
            where (h.project_id,h.case_id,h.id,h.sender_id,h.recipient_id)=
                  (f.project_id,f.case_id,f.help_request_id,p_actor,f.uploader)
              and h.answered_at is not null and h.state in ('answered','resolved'))
          when f.dot_plan_id is not null then assigned and f.evidence_requester=p_actor
            and f.dot_plan_recipient=f.uploader and exists (
              select from portal_private.staff_workflow_dot_plans p
              where (p.project_id,p.case_id,p.id,p.step_key,p.dot_key,p.assignee_id)=
                    (f.project_id,f.case_id,f.dot_plan_id,f.step_key,f.dot_key,f.uploader))
          else exists (
            select from portal_private.staff_workflow_handoff_files hf
            join portal_private.staff_workflow_handoffs h on (h.project_id,h.id)=(hf.project_id,hf.handoff_id)
            where (hf.project_id,hf.case_id,hf.file_id)=(f.project_id,f.case_id,f.id)
              and h.sender_id=f.uploader and h.recipient_id=p_actor and h.state in ('sent','accepted'))
        end;
    return jsonb_build_object('provider',provider);
  elsif operation='list' then
    if p_request is not null or not portal_private.ops_keys(cmd,array['op']) then
      raise exception using errcode='22023',message='staff_workflow_invalid_files';
    end if;
  else
    if closed then raise exception using errcode='22023',message='staff_workflow_case_closed'; end if;
    if operation is null or operation not in ('link','unlink') or p_request is null
      or not portal_private.ops_keys(cmd,array['op','files']) or jsonb_typeof(refs) is distinct from 'array' then
      raise exception using errcode='22023',message='staff_workflow_invalid_files';
    end if;
    if jsonb_array_length(refs) not between 1 and 100 or exists(select from jsonb_array_elements(refs) j
      where not portal_private.ops_keys(j,array['sourceCaseId','fileId','stepKey'])
        or portal_private.ops_uuid(j->'sourceCaseId') is not true or portal_private.ops_uuid(j->'fileId') is not true
        or jsonb_typeof(j->'stepKey') is distinct from 'string' or j->>'stepKey' !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$') then
      raise exception using errcode='22023',message='staff_workflow_invalid_files';
    end if;

    select jsonb_agg(distinct j order by j) into refs from jsonb_array_elements(refs) j;
    fingerprint:=sha256(convert_to(jsonb_build_array('stage-reference',p_case,operation,refs)::text,'UTF8'));
    select r.* into receipt from portal_private.staff_workflow_flow_receipts r
      where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
    if found and receipt.command_hash<>fingerprint then
      raise exception using errcode='40001',message='staff_workflow_request_conflict';
    end if;
    if exists(select from jsonb_array_elements(refs) j where not exists (
      select from portal_private.staff_workflow_steps s
      where (s.project_id,s.case_id,s.step_key)=(p_project,p_case,j->>'stepKey')
        and (operation='unlink' or s.status not in ('skipped','not_applicable'))
    )) then raise exception using errcode='22023',message='staff_workflow_invalid_step'; end if;

    -- Revalidate even on retries. Unsubmitted help uploads are drafts, including
    -- for an administrator who can inspect a draft under existing file RLS.
    if exists(select from jsonb_to_recordset(refs) r("sourceCaseId" uuid,"fileId" uuid) where not exists (
      select from portal_private.staff_workflow_files f join portal_private.staff_duty_tasks t
        on (t.project_id,t.id)=(f.project_id,f.case_id)
      where (f.project_id,f.case_id,f.id)=(p_project,r."sourceCaseId",r."fileId")
        and t.deleted_at is null and f.committed_at is not null
        and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
        and (f.help_request_id is null or exists(select from portal_private.staff_workflow_stage_help h
          where (h.project_id,h.case_id,h.id)=(f.project_id,f.case_id,f.help_request_id)
            and h.answered_at is not null and h.state in ('answered','resolved')))
    )) then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;

    -- An old retry must never recreate a removed placement or undo a relink.
    if receipt.request_id is null then
      if operation='link' then
        insert into portal_private.staff_workflow_stage_references(project_id,case_id,step_key,source_case_id,file_id,selected_by)
          select p_project,p_case,r."stepKey",r."sourceCaseId",r."fileId",p_actor
          from jsonb_to_recordset(refs) r("stepKey" text,"sourceCaseId" uuid,"fileId" uuid)
          on conflict do nothing;
      else
        delete from portal_private.staff_workflow_stage_references l
          using jsonb_to_recordset(refs) r("stepKey" text,"sourceCaseId" uuid,"fileId" uuid)
          where (l.project_id,l.case_id,l.step_key,l.source_case_id,l.file_id)=
            (p_project,p_case,r."stepKey",r."sourceCaseId",r."fileId");
      end if;
      insert into portal_private.staff_workflow_flow_receipts(project_id,actor_id,request_id,command_hash,result_id)
        values(p_project,p_actor,p_request,fingerprint,p_case);
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'stepKey',l.step_key,'sourceTitle',t.title,'file',portal_private.staff_workflow_file_json(f)
    ) order by s.position,l.selected_at,l.source_case_id,l.file_id),'[]'::jsonb) into items
    from portal_private.staff_workflow_stage_references l
    join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(l.project_id,l.case_id,l.step_key)
    join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(l.project_id,l.source_case_id,l.file_id)
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(f.project_id,f.case_id)
    where (l.project_id,l.case_id)=(p_project,p_case) and t.deleted_at is null and f.committed_at is not null
      and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage);
  return jsonb_build_object('canEdit',editor and not closed,'items',items);
end;
$$;

create function public.portal_staff_workflow_stage_references_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_stage_reference_command(p_project_id,p_expected_actor_id,p_case_id,p_request_id,p_command);
$$;
revoke all on function portal_private.staff_workflow_stage_reference_command(uuid,uuid,uuid,uuid,jsonb),
  public.portal_staff_workflow_stage_references_v1(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_stage_reference_command(uuid,uuid,uuid,uuid,jsonb),
  public.portal_staff_workflow_stage_references_v1(uuid,uuid,uuid,uuid,jsonb) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

begin;

alter table portal_private.staff_workflow_cases add column attached_section text
  check (char_length(attached_section) between 1 and 100);
create index staff_workflow_procedure_section on portal_private.staff_workflow_procedures(project_id,section);

-- Keep the case and its original bytes for audit. All application entry points,
-- including prior-case reuse and Storage RLS, read cases under this policy.
create policy staff_workflow_active_duty on portal_private.staff_workflow_cases as restrictive
  for select to portal_foundation_executor using (
    exists (select from portal_private.staff_duty_tasks t
      where (t.project_id,t.id)=(staff_workflow_cases.project_id,staff_workflow_cases.id) and t.deleted_at is null)
  );

-- One existing task can be opened from two browser tabs. A second request
-- records a receipt without adding a history entry or changing the case.
alter table portal_private.staff_duty_requests drop constraint staff_duty_requests_operation_check,
  add constraint staff_duty_requests_operation_check
    check (operation in ('create','complete','edit','addSubtask','renameSubtask','delete','completeSubtask','attachWorkflow'));

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public,portal_private to portal_foundation_executor;
grant trigger on portal_private.staff_workflow_events to portal_foundation_executor;
set local role portal_foundation_executor;

-- An existing case can produce an attach receipt without a new workflow
-- event. Reserve that ID for the same command across subsequent mutations.
create function portal_private.staff_workflow_guard_attach_receipt()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if exists (select from portal_private.staff_duty_requests r where
    (r.project_id,r.actor_id,r.request_id)=(new.project_id,new.actor_id,new.request_id) and r.operation='attachWorkflow') then
    raise exception using errcode='40001',message='staff_workflow_request_conflict';
  end if;
  return new;
end;
$$;
revoke all on function portal_private.staff_workflow_guard_attach_receipt() from public,anon,authenticated,service_role;
create trigger staff_workflow_guard_attach_receipt before insert on portal_private.staff_workflow_events
  for each row execute function portal_private.staff_workflow_guard_attach_receipt();

create function portal_private.staff_workflow_attach(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $attach$
declare
  actor record;
  duty portal_private.staff_duty_tasks%rowtype;
  receipt portal_private.staff_duty_requests%rowtype;
  published portal_private.staff_workflow_procedures%rowtype;
  target uuid;
  chosen text := p_command->>'category';
  section_ text;
  steps_ jsonb;
  rev integer;
  started boolean;
  fingerprint bytea := sha256(convert_to(p_command::text,'UTF8'));
  recorded timestamptz := statement_timestamp();
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or not portal_private.ops_keys(p_command,array['op','dutyId','category','year'])
    or p_command->>'op' is distinct from 'attach' or portal_private.ops_uuid(p_command->'dutyId') is not true
    or (chosen in ('general','inspection','event')) is not true or portal_private.ops_integer(p_command->'year',1900,2200) is not true then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  target := (p_command->>'dutyId')::uuid;
  select * into duty from portal_private.staff_duty_tasks t where t.project_id=p_project and t.id=target
    and t.assignee_id=p_actor and t.deleted_at is null;
  if not found then raise exception using errcode='42501',message='staff_workflow_assignee_required'; end if;
  select * into receipt from portal_private.staff_duty_requests r
    where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
  if found then
    if receipt.operation <> 'attachWorkflow' or receipt.command_hash <> fingerprint then
      raise exception using errcode='40001',message='staff_workflow_request_conflict';
    end if;
    return jsonb_build_object('id',target,'revision',receipt.change_details->'revision');
  end if;
  if exists (select from portal_private.staff_workflow_events e
    where (e.project_id,e.actor_id,e.request_id)=(p_project,p_actor,p_request)) then
    raise exception using errcode='40001',message='staff_workflow_request_conflict';
  end if;
  select c.revision into rev from portal_private.staff_workflow_cases c where c.project_id=p_project and c.id=target;
  started := not found;
  if started then
    section_ := nullif(btrim(duty.structure->>'section'),'');
    select p.* into published from portal_private.staff_workflow_procedures p
      where p.project_id=p_project and p.section=section_
        and not exists (select from portal_private.staff_workflow_procedures other
          where other.project_id=p.project_id and other.section=p.section and other.id<>p.id);
    if found then
      chosen := published.category;
      steps_ := published.steps;
    else
      -- The same complete v1 definitions used by the normal calendar composer.
      steps_ := case chosen
        when 'inspection' then '[
          {"key":"prepare","title":"발주·납품자료 준비","requirement":"required"},
          {"key":"inspect","title":"수량·규격·상태 확인","requirement":"required"},
          {"key":"exceptions","title":"미납·파손 등 차이와 조치 기록","requirement":"conditional"},
          {"key":"evidence","title":"검수 결과와 최종 증빙 정리","requirement":"required"}]'::jsonb
        when 'event' then '[
          {"key":"plan","title":"행사 계획과 역할 확인","requirement":"required"},
          {"key":"notify","title":"안내·신청 또는 참가자 확인","requirement":"conditional"},
          {"key":"prepare","title":"장소·자료·운영 준비","requirement":"required"},
          {"key":"run","title":"행사 운영과 현장 기록","requirement":"required"},
          {"key":"publicity","title":"추가 홍보 자료 정리","requirement":"optional"},
          {"key":"evidence","title":"결과와 필요한 증빙 정리","requirement":"required"}]'::jsonb
        else '[
          {"key":"prepare","title":"이번 업무의 기준과 준비 자료 확인","requirement":"required"},
          {"key":"run","title":"업무 진행과 중간 기록 저장","requirement":"required"},
          {"key":"evidence","title":"결과와 필요한 자료 정리","requirement":"required"}]'::jsonb end;
    end if;
    rev := 1;
    insert into portal_private.staff_workflow_cases(project_id,id,category,year,mode,basis_version,
      template_id,template_revision,template_section,attached_section,updated_at)
    values (p_project,target,chosen,(p_command->>'year')::numeric::integer,
      case when published.id is null then 'new' else 'template' end,
      case when published.id is null then chosen||'-v1' else 'board-v1' end,
      published.id,published.revision,published.section,
      coalesce(section_,case chosen when 'inspection' then '구매·검수' when 'event' then '행사·홍보' else '공통 업무' end),recorded);
    insert into portal_private.staff_workflow_steps(project_id,case_id,step_key,position,title,requirement,hint)
      select p_project,target,s->>'key',n,s->>'title',s->>'requirement',s->>'hint'
      from jsonb_array_elements(steps_) with ordinality e(s,n);
    insert into portal_private.staff_workflow_events(project_id,case_id,actor_id,actor_name,request_id,command_hash,action,revision,recorded_at)
      values(p_project,target,p_actor,actor.name,p_request,fingerprint,'create',rev,recorded);
  end if;
  insert into portal_private.staff_duty_requests(project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at,change_details)
    values(p_project,p_actor,p_request,target,'attachWorkflow',fingerprint,started,recorded,jsonb_build_object('revision',rev));
  return jsonb_build_object('id',target,'revision',rev);
end;
$attach$;

create or replace function portal_private.staff_workflow_summary(
  c portal_private.staff_workflow_cases,t portal_private.staff_duty_tasks,p_actor uuid,p_team text,p_manager boolean
) returns jsonb language sql volatile security invoker set search_path = '' as $summary$
  select jsonb_build_object(
    'id',c.id,'dutyId',t.id,'title',t.title,'assigneeId',t.assignee_id,'assigneeName',t.assignee_name,
    'dueOn',t.due_on,'category',c.category,'year',c.year,'mode',c.mode,'basisVersion',c.basis_version,'status',c.status,'revision',c.revision,
    'completedAt',case when c.status='closed' then c.updated_at end,
    'sourceCaseId',(select s.id from portal_private.staff_duty_tasks s
      where s.project_id=c.project_id and s.id=c.source_case_id and s.deleted_at is null
        and portal_private.staff_workflow_visible(c.project_id,s.assignee_id,s.shared_team,p_actor,p_team,p_manager))
  ) || jsonb_strip_nulls(jsonb_build_object('section',coalesce(c.attached_section,c.template_section,nullif(btrim(t.structure->>'section'),'')),
    'templateId',c.template_id,'templateRevision',c.template_revision,'templateSection',c.template_section));
$summary$;

create or replace function public.portal_staff_workflow_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_command->>'op'='attach' then
    return portal_private.staff_workflow_attach(p_project_id,p_expected_actor_id,p_request_id,p_command);
  elsif p_command->>'op'='create' and p_command->>'mode'='template' then
    return portal_private.staff_workflow_from_procedure(p_project_id,p_expected_actor_id,p_request_id,p_command);
  end if;
  return portal_private.staff_workflow_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
end;
$$;
revoke all on function portal_private.staff_workflow_attach(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_attach(uuid,uuid,uuid,jsonb) to authenticated;
reset role;
revoke trigger on portal_private.staff_workflow_events from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst, 'reload schema';
commit;

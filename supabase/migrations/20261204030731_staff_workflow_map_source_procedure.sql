begin;

-- The definition a case publishes and the definition from which it originally
-- started are independent. Binding a source must not rewrite its audit trail.
alter table portal_private.staff_workflow_cases
  add column map_procedure_id uuid,
  add column map_source_section text,
  add foreign key(project_id,map_procedure_id) references portal_private.staff_workflow_procedures(project_id,id),
  add check ((map_procedure_id is null)=(map_source_section is null));
create index staff_workflow_map_source_procedure on portal_private.staff_workflow_cases(project_id,map_procedure_id)
  where map_procedure_id is not null;
grant update(map_procedure_id,map_source_section) on portal_private.staff_workflow_cases to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_workflow_map_source_section(t portal_private.staff_duty_tasks,c portal_private.staff_workflow_cases)
returns text language sql immutable security invoker set search_path='' as $$
  select coalesce(nullif(btrim(t.structure->>'section'),''),nullif(btrim(c.attached_section),''),nullif(btrim(c.template_section),''),
    case c.category when 'inspection' then '구매·검수' when 'event' then '행사·홍보' when 'general' then '공통 업무' else '미지정' end)
$$;

create or replace function portal_private.staff_workflow_case_domain_key(p_project uuid,p_duty uuid)
returns text language sql stable security invoker set search_path='' as $$
  select case
    when coalesce(t.board_source->>'taskId',a.source->>'taskId') is not null then
      portal_private.staff_workflow_map_domain_key(null,null,coalesce(t.board_source->>'taskId',a.source->>'taskId'))
    when published.id is not null and c.map_source_section=portal_private.staff_workflow_map_source_section(t,c) then published.domain_key
    when published.id is not null then
      portal_private.staff_workflow_map_domain_key(portal_private.staff_workflow_map_source_section(t,c),published.middle_title,null)
    when original.id is not null then original.domain_key
    else portal_private.staff_workflow_map_domain_key(portal_private.staff_workflow_map_source_section(t,c),t.title,null)
  end
  from portal_private.staff_duty_tasks t
  left join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(t.project_id,t.id)
  left join portal_private.staff_workflow_procedures published on (published.project_id,published.id)=(c.project_id,c.map_procedure_id)
  left join portal_private.staff_workflow_procedures original on (original.project_id,original.id)=(c.project_id,c.template_id)
    and original.middle_title is not null
  left join lateral (
    select a.source from portal_private.staff_duty_board_associations a
    where (a.project_id,a.duty_id)=(t.project_id,t.id) order by a.revision desc limit 1
  ) a on t.board_source is null
  where (t.project_id,t.id)=(p_project,p_duty) and t.deleted_at is null
$$;

create function portal_private.staff_workflow_publish_source(p_project uuid,p_actor uuid,p_procedure jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; source_id uuid; prior_id uuid; expected_id uuid; source_section text;
  revision_ integer; target portal_private.staff_workflow_procedures; result jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if not actor.can_manage then raise exception using errcode='42501',message='staff_duty_manager_required'; end if;
  if portal_private.ops_uuid(p_procedure->'sourceCaseId') is not true
    or portal_private.ops_integer(p_procedure->'sourceRevision',1,2147483647) is not true
    or portal_private.ops_integer(p_procedure->'expectedRevision',0,2147483646) is not true
    or not (p_procedure ? 'expectedSourceProcedureId') or
    (p_procedure->'expectedSourceProcedureId'<>'null'::jsonb and portal_private.ops_uuid(p_procedure->'expectedSourceProcedureId') is not true)
  then raise exception using errcode='22023',message='staff_workflow_invalid_procedure'; end if;
  source_id:=(p_procedure->>'sourceCaseId')::uuid;
  expected_id:=(p_procedure->>'expectedSourceProcedureId')::uuid;
  -- A manager can publish a readable completed case without editing its completion.
  perform 1 from portal_private.staff_workflow_scope(p_project,p_actor,source_id,false);
  select c.map_procedure_id,c.revision,portal_private.staff_workflow_map_source_section(t,c)
    into strict prior_id,revision_,source_section from portal_private.staff_workflow_cases c
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(c.project_id,c.id)
    where (c.project_id,c.id)=(p_project,source_id) for update of c;
  if revision_<>(p_procedure->>'sourceRevision')::numeric then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  if prior_id is distinct from expected_id then
    -- Accept an exact retransmission after a lost response. The procedure save
    -- below also compares the expected revision and the complete step payload.
    select * into target from portal_private.staff_workflow_procedures p where (p.project_id,p.id)=(p_project,prior_id);
    if not found or target.domain_key is distinct from portal_private.staff_workflow_map_domain_key(
        p_procedure->>'section',p_procedure->>'middleTitle',p_procedure->>'boardTaskId')
      or target.revision<>(p_procedure->>'expectedRevision')::numeric+1 then
      raise exception using errcode='40001',message='staff_workflow_revision_conflict';
    end if;
  end if;
  result:=portal_private.staff_workflow_map_procedure_save(p_project,p_actor,
    p_procedure-array['sourceCaseId','sourceRevision','expectedSourceProcedureId']);
  update portal_private.staff_workflow_cases c set map_procedure_id=(result->>'id')::uuid,map_source_section=source_section
    where (c.project_id,c.id)=(p_project,source_id)
      and (c.map_procedure_id,c.map_source_section) is distinct from ((result->>'id')::uuid,source_section);
  return result;
end;
$$;

create or replace function public.portal_staff_workflow_map_procedure_save_v1(p_project_id uuid,p_expected_actor_id uuid,p_procedure jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select case when p_procedure ? 'sourceCaseId' then portal_private.staff_workflow_publish_source(p_project_id,p_expected_actor_id,p_procedure)
    else portal_private.staff_workflow_map_procedure_save(p_project_id,p_expected_actor_id,p_procedure) end
$$;

-- Only callers already authorized to see the source case receive its binding.
do $summary$
declare body text; anchor constant text:='''templateId'',c.template_id';
begin
  body:=pg_get_functiondef('portal_private.staff_workflow_summary(portal_private.staff_workflow_cases,portal_private.staff_duty_tasks,uuid,text,boolean)'::regprocedure);
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected staff_workflow_summary definition'; end if;
  execute replace(body,anchor,'''mapProcedureId'',c.map_procedure_id,'||anchor);
end;
$summary$;

revoke all on function portal_private.staff_workflow_map_source_section(portal_private.staff_duty_tasks,portal_private.staff_workflow_cases),
  portal_private.staff_workflow_publish_source(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_publish_source(uuid,uuid,jsonb) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

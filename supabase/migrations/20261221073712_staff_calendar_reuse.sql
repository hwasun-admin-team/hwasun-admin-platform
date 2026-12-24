begin;

-- Keep the existing non-login, RLS-constrained workflow executor. Preserve
-- membership options for environments where this role has already been set up.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('calendar_reuse.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('calendar_reuse.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

create function portal_private.staff_calendar_reuse(p_project uuid,p_actor uuid,p_request uuid,
  p_source uuid,p_revision integer,target uuid,p_duty_revision integer,p_plan jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  prior portal_private.staff_calendar_copies;
  duty portal_private.staff_duty_tasks;
  fingerprint bytea;
  source_revision integer;
  steps jsonb:=p_plan->'steps';
  chosen text:=p_plan->>'category';
  recorded timestamptz:=statement_timestamp();
  saved jsonb;
  placement record;
  refs jsonb:='[]'::jsonb;
begin
  -- Acquire the same project lock as normal creation, assignment and recalls.
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_source is null or target is null or target=p_source
    or p_revision is null or p_revision<1 or p_duty_revision is null or p_duty_revision<1
    or jsonb_typeof(p_plan) is distinct from 'object'
    or portal_private.ops_keys(p_plan,array['category','year','mode','basisVersion','sourceCaseId','steps']) is not true
    or p_plan->>'mode' is distinct from 'new' or p_plan->'sourceCaseId' is distinct from 'null'::jsonb
    or (chosen in ('inspection','event','general')) is not true
    or p_plan->>'basisVersion' is distinct from chosen||'-v1'
    or portal_private.ops_integer(p_plan->'year',1900,2200) is not true then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  fingerprint:=sha256(convert_to(jsonb_build_array('reuse',p_source,p_revision,target,p_duty_revision,p_plan)::text,'UTF8'));
  select * into prior from portal_private.staff_calendar_copies
    where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if prior.command_hash<>fingerprint then
      raise exception using errcode='40001',message='staff_workflow_request_conflict';
    end if;
    perform portal_private.staff_workflow_scope(p_project,p_actor,prior.case_id,false);
    return prior.result;
  end if;
  -- Do not retrofit a successful standalone creation with references.
  if exists(select from portal_private.staff_duty_requests where (project_id,actor_id,request_id)=(p_project,p_actor,p_request))
    or exists(select from portal_private.staff_workflow_events where (project_id,actor_id,request_id)=(p_project,p_actor,p_request)) then
    raise exception using errcode='40001',message='staff_workflow_request_conflict';
  end if;

  -- This is an attachment to a private, unfinished task created by its
  -- current owner. An assignee change, a shared task or a second attach
  -- must never turn this into an overwrite or a disclosure to another user.
  select * into duty from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(p_project,target) and t.assignee_id=p_actor and t.assigned_by=p_actor
      and t.shared_team is null and t.deleted_at is null and t.completed_at is null
      and not exists(select from portal_private.staff_duty_coassignees co where (co.project_id,co.duty_id)=(p_project,target))
      and not exists(select from portal_private.staff_workflow_dot_links l where (l.project_id,l.duty_id)=(p_project,target))
    for update;
  if not found then
    raise exception using errcode='42501',message='staff_workflow_assignee_required';
  end if;
  if duty.revision<>p_duty_revision or exists(select from portal_private.staff_workflow_cases c
      where (c.project_id,c.id)=(p_project,target)) then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  select revision into strict source_revision from portal_private.staff_workflow_scope(p_project,p_actor,p_source,false);
  if not exists(select from portal_private.staff_duty_tasks t
      join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(t.project_id,t.id)
      where (t.project_id,t.id)=(p_project,p_source) and t.deleted_at is null and t.assignee_id=p_actor
        and c.category=chosen) then
    raise exception using errcode='42501',message='staff_workflow_unavailable';
  end if;
  if source_revision<>p_revision then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  -- Canonical authoring validator rejects unknown fields, invalid keys,
  -- completed DOTs and duplicate identifiers. Enforce the same baseline
  -- as regular new-workflow creation, including steps omitted by older cases.
  if portal_private.staff_workflow_map_plan_valid(steps) is not true then
    raise exception using errcode='22023',message='staff_workflow_invalid_steps';
  end if;
  if exists(select from unnest(case chosen
        when 'inspection' then array['prepare','inspect','evidence']
        when 'event' then array['plan','prepare','run','evidence']
        else array['prepare','run','evidence'] end) required(step_key)
      where not exists(select from jsonb_array_elements(steps) s
        where s->>'key'=required.step_key and s->>'requirement'='required')) then
    raise exception using errcode='22023',message='staff_workflow_baseline_required';
  end if;

  -- Follow staff_workflow_attach's insert path (including ordinary triggers,
  -- history and duty receipts) but retain the selected outline in place of
  -- the default template. Do not recreate or reschedule the duty.
  insert into portal_private.staff_workflow_cases(project_id,id,category,year,mode,basis_version,attached_section,updated_at)
    values(p_project,target,chosen,(p_plan->>'year')::numeric::integer,'new',p_plan->>'basisVersion',
      nullif(btrim(duty.structure->>'section'),''),recorded);
  insert into portal_private.staff_workflow_steps(project_id,case_id,step_key,position,title,requirement,hint,timeline)
    select p_project,target,s->>'key',n,btrim(s->>'title'),s->>'requirement',s->>'hint',
      s-array['key','title','requirement','hint']
      from jsonb_array_elements(steps) with ordinality x(s,n);
  insert into portal_private.staff_workflow_events(project_id,case_id,actor_id,actor_name,request_id,command_hash,action,revision,recorded_at)
    values(p_project,target,p_actor,actor.name,p_request,fingerprint,'create',1,recorded);
  insert into portal_private.staff_duty_requests(project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at,change_details)
    values(p_project,p_actor,p_request,target,'attachWorkflow',fingerprint,true,recorded,jsonb_build_object('revision',1));
  saved:=jsonb_build_object('id',target,'revision',1);

  -- Read through file-level RLS, following older placements directly to
  -- their originals. Only material on retained step and DOT keys belongs in
  -- the new plan. A help upload isn't submitted until the reply is sent.
  for placement in
    with candidates as (
      select f.step_key,f.dot_key,f.case_id source_id,f.id file_id
        from portal_private.staff_workflow_files f
        where (f.project_id,f.case_id)=(p_project,p_source) and f.step_key is not null
      union
      select l.step_key,l.dot_key,l.source_case_id,l.file_id
        from portal_private.staff_workflow_material_links l where (l.project_id,l.case_id)=(p_project,p_source)
      union
      select r.step_key,null::text,r.source_case_id,r.file_id
        from portal_private.staff_workflow_stage_references r where (r.project_id,r.case_id)=(p_project,p_source)
      union
      -- Calendar links become independent DOTs. Copy only files explicitly
      -- selected in the original link and visible in this actor's flow.
      select l->>'stepKey','linked_'||(l->>'id'),(l->>'sourceCaseId')::uuid,(m->>'id')::uuid
        from jsonb_array_elements(public.portal_staff_workflow_flow_v1(p_project,p_actor,p_source,null)->'links') l
        cross join lateral jsonb_array_elements(l->'files') m
        where l->>'wholeCase'='false' and m->>'kind'='material'
    )
    select a.* from candidates a
      join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(p_project,a.source_id,a.file_id)
      join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p_project,a.source_id)
      join portal_private.staff_workflow_steps dst on (dst.project_id,dst.case_id,dst.step_key)=(p_project,target,a.step_key)
      where f.kind='material' and f.committed_at is not null and t.deleted_at is null
        and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
        and (f.help_request_id is null or exists(select from portal_private.staff_workflow_stage_help h
          where (h.project_id,h.case_id,h.id)=(f.project_id,f.case_id,f.help_request_id)
            and h.answered_at is not null and h.state in ('answered','resolved')))
        and (a.dot_key is null or exists(select from jsonb_array_elements(dst.timeline->'subtasks') d where d->>'key'=a.dot_key))
  loop
    if placement.dot_key is not null then
      perform public.portal_staff_workflow_link_material_v1(p_project,p_actor,target,
        placement.step_key,placement.dot_key,placement.source_id,placement.file_id);
    else
      refs:=refs||jsonb_build_object('stepKey',placement.step_key,'sourceCaseId',placement.source_id,'fileId',placement.file_id);
      if jsonb_array_length(refs)=100 then
        perform public.portal_staff_workflow_stage_references_v1(p_project,p_actor,target,gen_random_uuid(),
          jsonb_build_object('op','link','files',refs));
        refs:='[]'::jsonb;
      end if;
    end if;
  end loop;
  if jsonb_array_length(refs)>0 then
    perform public.portal_staff_workflow_stage_references_v1(p_project,p_actor,target,gen_random_uuid(),
      jsonb_build_object('op','link','files',refs));
  end if;
  insert into portal_private.staff_calendar_copies(project_id,actor_id,request_id,case_id,source_case_id,command_hash,result)
    values(p_project,p_actor,p_request,target,p_source,fingerprint,saved);
  return saved;
end;
$$;


revoke all on function portal_private.staff_calendar_reuse(uuid,uuid,uuid,uuid,integer,uuid,integer,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_calendar_reuse(uuid,uuid,uuid,uuid,integer,uuid,integer,jsonb) to authenticated;
reset role;
do $leave$
begin
  if current_setting('calendar_reuse.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('calendar_reuse.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('calendar_reuse.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;


create function public.portal_staff_calendar_reuse_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,
  p_source_id uuid,p_source_revision integer,p_duty_id uuid,p_duty_revision integer,p_plan jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_calendar_reuse(p_project_id,p_expected_actor_id,p_request_id,
    p_source_id,p_source_revision,p_duty_id,p_duty_revision,p_plan);
$$;
revoke all on function public.portal_staff_calendar_reuse_v1(uuid,uuid,uuid,uuid,integer,uuid,integer,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_calendar_reuse_v1(uuid,uuid,uuid,uuid,integer,uuid,integer,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

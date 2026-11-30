begin;

-- A board domain has one published procedure per institution. Each calendar
-- occurrence keeps its own ordered steps and section as they were at creation.
create table portal_private.staff_workflow_procedures (
  project_id uuid not null references public.portal_projects(id),
  id uuid not null default gen_random_uuid(),
  domain_key text not null check (domain_key ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'),
  section text not null check (char_length(section) between 1 and 100),
  category text not null check (category in ('inspection','event','general')),
  revision integer not null check (revision > 0),
  steps jsonb not null check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) between 1 and 30),
  primary key (project_id,id),
  unique (project_id,domain_key)
);
alter table portal_private.staff_workflow_procedures enable row level security;
revoke all on portal_private.staff_workflow_procedures from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_workflow_procedures to portal_foundation_executor;
grant update (section,category,revision,steps) on portal_private.staff_workflow_procedures to portal_foundation_executor;
create policy staff_workflow_procedure_executor on portal_private.staff_workflow_procedures
  to portal_foundation_executor using (true) with check (true);

alter table portal_private.staff_workflow_cases
  drop constraint staff_workflow_cases_mode_check,
  drop constraint staff_workflow_cases_check,
  add column template_id uuid,
  add column template_revision integer check (template_revision > 0),
  add column template_section text check (char_length(template_section) between 1 and 100),
  add foreign key (project_id,template_id) references portal_private.staff_workflow_procedures(project_id,id),
  add check (mode in ('repeat','adapt','new','template')),
  add check ((mode in ('new','template')) = (source_case_id is null)),
  add check ((mode = 'template') = (template_id is not null)
         and (mode = 'template') = (template_revision is not null)
         and (mode = 'template') = (template_section is not null));
create index staff_workflow_cases_procedure on portal_private.staff_workflow_cases(project_id,template_id)
  where template_id is not null;
alter table portal_private.staff_workflow_steps add column hint text check (char_length(hint) between 1 and 500);

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_workflow_procedure_json(p portal_private.staff_workflow_procedures)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('id',p.id,'domainKey',p.domain_key,'section',p.section,'category',p.category,
    'revision',p.revision,'steps',p.steps)
$$;

create function portal_private.staff_workflow_procedure_list(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  return jsonb_build_object('procedures',(
    select coalesce(jsonb_agg(portal_private.staff_workflow_procedure_json(p) order by p.section,p.domain_key),'[]'::jsonb)
    from portal_private.staff_workflow_procedures p where p.project_id=p_project
  ));
end;
$$;

create function portal_private.staff_workflow_procedure_save(p_project uuid,p_actor uuid,p_procedure jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  published portal_private.staff_workflow_procedures%rowtype;
  domain_key_ text := p_procedure->>'domainKey';
  section_ text := btrim(p_procedure->>'section');
  category_ text := p_procedure->>'category';
  expected integer;
  steps_ jsonb := p_procedure->'steps';
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if not actor.can_manage then
    raise exception using errcode='42501',message='staff_duty_manager_required';
  end if;
  if not portal_private.ops_keys(p_procedure,array['domainKey','section','category','expectedRevision','steps'])
    or portal_private.ops_text(p_procedure->'domainKey',100,true) is not true
    or domain_key_ !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'
    or portal_private.ops_text(p_procedure->'section',100,true) is not true or section_ ~ '^[[:space:]]*$|[[:cntrl:]]'
    or (category_ in ('inspection','event','general')) is not true
    or portal_private.ops_integer(p_procedure->'expectedRevision',0,2147483646) is not true
    or jsonb_typeof(steps_) is distinct from 'array' then
    raise exception using errcode='22023',message='staff_workflow_invalid_procedure';
  end if;
  expected := (p_procedure->>'expectedRevision')::numeric::integer;
  if jsonb_array_length(steps_) not between 1 and 30 or exists (
    select from jsonb_array_elements(steps_) e(s)
    where not (portal_private.ops_keys(s,array['key','title','requirement'])
            or portal_private.ops_keys(s,array['key','title','requirement','hint']))
      or portal_private.ops_text(s->'key',64,true) is not true or (s->>'key') !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
      or portal_private.ops_text(s->'title',200,true) is not true or (s->>'title') ~ '^[[:space:]]*$|[[:cntrl:]]'
      or ((s->>'requirement') in ('required','conditional','optional')) is not true
      or (s ? 'hint' and (portal_private.ops_text(s->'hint',500,false) is not true or (s->>'hint') ~ '\x7f'))
  ) or (select count(distinct s->>'key') from jsonb_array_elements(steps_) e(s)) <> jsonb_array_length(steps_) then
    raise exception using errcode='22023',message='staff_workflow_invalid_steps';
  end if;
  select jsonb_agg((s - 'hint') || jsonb_strip_nulls(jsonb_build_object('hint',nullif(btrim(s->>'hint',E' \t\r\n'),''))) order by ord)
    into steps_ from jsonb_array_elements(steps_) with ordinality e(s,ord);

  select * into published from portal_private.staff_workflow_procedures p
    where p.project_id=p_project and p.domain_key=domain_key_ for update;
  if found then
    -- A lost response may be retried with the same revision and exact payload.
    if published.revision = expected+1 and published.section=section_ and published.category=category_ and published.steps=steps_ then
      return portal_private.staff_workflow_procedure_json(published);
    end if;
    if expected <> published.revision then
      raise exception using errcode='40001',message='staff_workflow_revision_conflict';
    end if;
    update portal_private.staff_workflow_procedures p set section=section_,category=category_,steps=steps_,revision=p.revision+1
      where p.project_id=p_project and p.id=published.id returning p.* into strict published;
  else
    if expected <> 0 then
      raise exception using errcode='40001',message='staff_workflow_revision_conflict';
    end if;
    insert into portal_private.staff_workflow_procedures(project_id,domain_key,section,category,steps,revision)
      values(p_project,domain_key_,section_,category_,steps_,1) returning * into strict published;
  end if;
  return portal_private.staff_workflow_procedure_json(published);
end;
$$;

-- Leave the built-in and previous-occurrence command paths intact. Only a
-- template creation takes this branch, under the same project write lock.
create function portal_private.staff_workflow_from_procedure(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  previous portal_private.staff_workflow_events%rowtype;
  published portal_private.staff_workflow_procedures%rowtype;
  task jsonb := p_command->'task';
  fingerprint bytea := sha256(convert_to(p_command::text,'UTF8'));
  target uuid;
  recorded timestamptz := statement_timestamp();
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or not portal_private.ops_keys(p_command,
      array['op','task','category','year','mode','basisVersion','sourceCaseId','steps','templateId','templateRevision'])
     or p_command->>'op' is distinct from 'create' or p_command->>'mode' is distinct from 'template'
     or p_command->>'basisVersion' is distinct from 'board-v1' or p_command->'sourceCaseId' is distinct from 'null'::jsonb
     or portal_private.ops_uuid(p_command->'templateId') is not true
     or portal_private.ops_integer(p_command->'templateRevision',1,2147483647) is not true
     or portal_private.ops_integer(p_command->'year',1900,2200) is not true
     or task->>'op' is distinct from 'create' or portal_private.ops_uuid(task->'assigneeId') is not true then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  select * into previous from portal_private.staff_workflow_events e
   where e.project_id=p_project and e.actor_id=p_actor and e.request_id=p_request;
  if found then
    if previous.command_hash <> fingerprint then
      raise exception using errcode='40001',message='staff_workflow_request_conflict';
    end if;
    perform portal_private.staff_workflow_scope(p_project,p_actor,previous.case_id,false);
    return jsonb_build_object('id',previous.case_id,'revision',previous.revision);
  end if;

  select * into published from portal_private.staff_workflow_procedures p
    where p.project_id=p_project and p.id=(p_command->>'templateId')::uuid;
  if not found or published.revision <> (p_command->>'templateRevision')::numeric::integer
     or published.category is distinct from p_command->>'category' or published.steps is distinct from p_command->'steps' then
    raise exception using errcode='22023',message='staff_workflow_procedure_unavailable';
  end if;
  if exists (select from portal_private.staff_duty_requests r where r.project_id=p_project and r.actor_id=p_actor and r.request_id=p_request) then
    raise exception using errcode='40001',message='staff_workflow_request_conflict';
  end if;
  target := (portal_private.staff_duty_command(p_project,p_actor,p_request,task)->>'id')::uuid;
  insert into portal_private.staff_workflow_cases(project_id,id,category,year,mode,basis_version,template_id,template_revision,template_section,updated_at)
    values (p_project,target,published.category,(p_command->>'year')::numeric::integer,'template','board-v1',
      published.id,published.revision,published.section,recorded);
  insert into portal_private.staff_workflow_steps(project_id,case_id,step_key,position,title,requirement,hint)
    select p_project,target,s->>'key',ord,s->>'title',s->>'requirement',s->>'hint'
    from jsonb_array_elements(published.steps) with ordinality e(s,ord);
  insert into portal_private.staff_workflow_events(project_id,case_id,actor_id,actor_name,request_id,command_hash,action,revision,recorded_at)
    values(p_project,target,p_actor,actor.name,p_request,fingerprint,'create',1,recorded);
  return jsonb_build_object('id',target,'revision',1);
end;
$$;

create function public.portal_staff_workflow_procedure_list_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_procedure_list(p_project_id,p_expected_actor_id);
$$;
create function public.portal_staff_workflow_procedure_save_v1(p_project_id uuid,p_expected_actor_id uuid,p_procedure jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_procedure_save(p_project_id,p_expected_actor_id,p_procedure);
$$;
create or replace function public.portal_staff_workflow_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_command->>'mode'='template' and p_command->>'op'='create' then
    return portal_private.staff_workflow_from_procedure(p_project_id,p_expected_actor_id,p_request_id,p_command);
  end if;
  return portal_private.staff_workflow_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
end;
$$;

create or replace function portal_private.staff_workflow_summary(
  c portal_private.staff_workflow_cases,t portal_private.staff_duty_tasks,p_actor uuid,p_team text,p_manager boolean
) returns jsonb language sql volatile security invoker set search_path = '' as $summary$
  select jsonb_build_object(
    'id',c.id,'dutyId',t.id,'title',t.title,'assigneeId',t.assignee_id,'assigneeName',t.assignee_name,
    'dueOn',t.due_on,'category',c.category,'year',c.year,'mode',c.mode,'basisVersion',c.basis_version,'status',c.status,'revision',c.revision,
    'sourceCaseId',(select s.id from portal_private.staff_duty_tasks s
      where s.project_id = c.project_id and s.id = c.source_case_id
        and portal_private.staff_workflow_visible(c.project_id,s.assignee_id,s.shared_team,p_actor,p_team,p_manager))
  ) || case when c.template_id is null then '{}'::jsonb else jsonb_build_object(
    'templateId',c.template_id,'templateRevision',c.template_revision,'templateSection',c.template_section) end;
$summary$;

create or replace function portal_private.staff_workflow_get(p_project uuid,p_actor uuid,p_case uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $get$
declare
  scope record;
  actor record;
  details jsonb;
  completed_at timestamptz;
  history jsonb;
begin
  select * into strict scope from portal_private.staff_workflow_scope(p_project,p_actor,p_case,false);
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  select portal_private.staff_workflow_summary(c,t,p_actor,actor.team,scope.can_manage)
      || jsonb_build_object('outcome',coalesce(c.outcome,''),'steps',(
        select coalesce(jsonb_agg(jsonb_build_object(
          'key',s.step_key,'title',s.title,'requirement',s.requirement,'status',s.status,'note',s.note,'followUpOn',s.follow_up_on
        ) || jsonb_strip_nulls(jsonb_build_object('hint',s.hint)) order by s.position),'[]'::jsonb)
          from portal_private.staff_workflow_steps s where s.project_id = p_project and s.case_id = p_case
      )),t.completed_at into strict details,completed_at
    from portal_private.staff_workflow_cases c
    join portal_private.staff_duty_tasks t on (t.project_id,t.id) = (c.project_id,c.id)
   where c.project_id = p_project and c.id = p_case;
  select coalesce(jsonb_agg(jsonb_build_object(
    'action',e.action,'actorName',e.actor_name,'recordedAt',e.recorded_at,'stepKey',e.step_key,'note',coalesce(e.note,''),
    'previousStatus',e.previous_status,'resultingStatus',e.resulting_status
  ) order by e.revision),'[]'::jsonb) into history
    from portal_private.staff_workflow_events e where e.project_id = p_project and e.case_id = p_case;
  return jsonb_build_object('case',details,'history',history,'canEdit',scope.can_edit,'canManage',scope.can_manage,
    'workCompletedAt',completed_at);
end;
$get$;

revoke all on function portal_private.staff_workflow_procedure_json(portal_private.staff_workflow_procedures),
  portal_private.staff_workflow_procedure_list(uuid,uuid),portal_private.staff_workflow_procedure_save(uuid,uuid,jsonb),
  portal_private.staff_workflow_from_procedure(uuid,uuid,uuid,jsonb),
  public.portal_staff_workflow_procedure_list_v1(uuid,uuid),public.portal_staff_workflow_procedure_save_v1(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_procedure_list(uuid,uuid),portal_private.staff_workflow_procedure_save(uuid,uuid,jsonb),
  portal_private.staff_workflow_from_procedure(uuid,uuid,uuid,jsonb),
  public.portal_staff_workflow_procedure_list_v1(uuid,uuid),public.portal_staff_workflow_procedure_save_v1(uuid,uuid,jsonb)
  to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst, 'reload schema';
commit;

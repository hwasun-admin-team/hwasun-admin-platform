begin;

-- Each explicitly started workflow belongs to exactly one shared duty. The
-- three snapshots below are distinct from the browser-local planning board.
create table portal_private.staff_workflow_cases (
  project_id uuid not null,
  id uuid not null,
  category text not null check (category in ('inspection','event','general')),
  year integer not null check (year between 1900 and 2200),
  mode text not null check (mode in ('repeat','adapt','new')),
  basis_version text not null check (char_length(basis_version) between 1 and 120),
  source_case_id uuid,
  status text not null default 'open' check (status in ('open','closed')),
  outcome text check (char_length(outcome) between 1 and 2000),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null,
  primary key (project_id,id),
  foreign key (project_id,id) references portal_private.staff_duty_tasks(project_id,id),
  foreign key (project_id,source_case_id) references portal_private.staff_workflow_cases(project_id,id),
  check ((mode = 'new') = (source_case_id is null)),
  check (source_case_id is distinct from id),
  check ((status = 'closed') = (outcome is not null))
);

create index staff_workflow_cases_source on portal_private.staff_workflow_cases(project_id,source_case_id)
  where source_case_id is not null;
create index staff_workflow_cases_updated on portal_private.staff_workflow_cases(project_id,updated_at desc,id);

create table portal_private.staff_workflow_steps (
  project_id uuid not null,
  case_id uuid not null,
  step_key text not null check (step_key ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$'),
  position integer not null check (position between 1 and 30),
  title text not null check (char_length(title) between 1 and 200),
  requirement text not null check (requirement in ('required','conditional','optional')),
  status text not null default 'pending'
    check (status in ('pending','active','waiting','done','not_applicable','skipped')),
  note text not null default '' check (char_length(note) <= 2000),
  follow_up_on date,
  primary key (project_id,case_id,step_key),
  unique (project_id,case_id,position),
  foreign key (project_id,case_id) references portal_private.staff_workflow_cases(project_id,id),
  check (status = 'waiting' or follow_up_on is null),
  check (status <> 'not_applicable' or requirement = 'conditional')
);

create table portal_private.staff_workflow_events (
  project_id uuid not null,
  case_id uuid not null,
  actor_id uuid not null references auth.users(id),
  actor_name text not null,
  request_id uuid not null,
  command_hash bytea not null,
  action text not null check (action in ('create','step','approveSkip','finish')),
  step_key text,
  previous_status text,
  resulting_status text,
  note text check (char_length(note) <= 2000),
  revision integer not null check (revision > 0),
  recorded_at timestamptz not null,
  primary key (project_id,actor_id,request_id),
  unique (project_id,case_id,revision),
  foreign key (project_id,case_id) references portal_private.staff_workflow_cases(project_id,id),
  foreign key (project_id,case_id,step_key) references portal_private.staff_workflow_steps(project_id,case_id,step_key)
);

alter table portal_private.staff_workflow_cases enable row level security;
alter table portal_private.staff_workflow_steps enable row level security;
alter table portal_private.staff_workflow_events enable row level security;
revoke all on portal_private.staff_workflow_cases, portal_private.staff_workflow_steps, portal_private.staff_workflow_events
  from public, anon, authenticated, service_role;
grant select, insert on portal_private.staff_workflow_cases, portal_private.staff_workflow_steps, portal_private.staff_workflow_events
  to portal_foundation_executor;
grant update (status,outcome,revision,updated_at) on portal_private.staff_workflow_cases to portal_foundation_executor;
grant update (status,note,follow_up_on) on portal_private.staff_workflow_steps to portal_foundation_executor;

-- RPCs check the current institution, membership, and assignment with a
-- non-login executor. Clients have no direct table grants.
create policy staff_workflow_case_executor on portal_private.staff_workflow_cases
  for all to portal_foundation_executor using (true) with check (true);
create policy staff_workflow_step_executor on portal_private.staff_workflow_steps
  for all to portal_foundation_executor using (true) with check (true);
create policy staff_workflow_event_read on portal_private.staff_workflow_events
  for select to portal_foundation_executor using (true);
create policy staff_workflow_event_insert on portal_private.staff_workflow_events
  for insert to portal_foundation_executor with check (actor_id = portal_private.foundation_actor());

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_workflow_visible(
  p_project uuid, p_assignee uuid, p_shared_team text, p_actor uuid, p_team text, p_manager boolean
) returns boolean language sql volatile security invoker set search_path = '' as $visible$
  select p_manager or p_actor = p_assignee or coalesce(
    p_shared_team = p_team and exists (
      select from portal_private.staff_duty_people(p_project,p_assignee) p where p.team = p_team
    ), false
  );
$visible$;

-- File commands use the same auth and, on writes, the same case lock as closure.
create function portal_private.staff_workflow_scope(p_project uuid,p_actor uuid,p_case uuid,p_write boolean)
returns table (name text,can_manage boolean,can_edit boolean,status text,revision integer)
language plpgsql volatile security invoker set search_path = '' set row_security = on as $scope$
declare
  actor record;
  task_actor uuid;
  task_team text;
  case_status text;
  case_revision integer;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,p_write);
  select t.assignee_id,t.shared_team,c.status,c.revision into task_actor,task_team,case_status,case_revision
    from portal_private.staff_workflow_cases c
    join portal_private.staff_duty_tasks t on (t.project_id,t.id) = (c.project_id,c.id)
   where c.project_id = p_project and c.id = p_case;
  if not found or not portal_private.staff_workflow_visible(p_project,task_actor,task_team,p_actor,actor.team,actor.can_manage) then
    raise exception using errcode = '42501', message = 'staff_workflow_unavailable';
  end if;
  if p_write then
    if task_actor <> p_actor and not actor.can_manage then
      raise exception using errcode = '42501', message = 'staff_workflow_assignee_required';
    end if;
    select c.status,c.revision into strict case_status,case_revision from portal_private.staff_workflow_cases c
     where c.project_id = p_project and c.id = p_case for update;
    if case_status <> 'open' then
      raise exception using errcode = '22023', message = 'staff_workflow_case_closed';
    end if;
  end if;
  return query select actor.name,actor.can_manage,(task_actor = p_actor and case_status = 'open'),case_status,case_revision;
end;
$scope$;

create function portal_private.staff_workflow_summary(
  c portal_private.staff_workflow_cases,t portal_private.staff_duty_tasks,p_actor uuid,p_team text,p_manager boolean
) returns jsonb language sql volatile security invoker set search_path = '' as $summary$
  select jsonb_build_object(
    'id',c.id,'dutyId',t.id,'title',t.title,'assigneeId',t.assignee_id,'assigneeName',t.assignee_name,
    'dueOn',t.due_on,'category',c.category,'year',c.year,'mode',c.mode,'basisVersion',c.basis_version,'status',c.status,'revision',c.revision,
    'sourceCaseId',(select s.id from portal_private.staff_duty_tasks s
      where s.project_id = c.project_id and s.id = c.source_case_id
        and portal_private.staff_workflow_visible(c.project_id,s.assignee_id,s.shared_team,p_actor,p_team,p_manager))
  );
$summary$;

create function portal_private.staff_workflow_list(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $list$
declare
  actor record;
  cases jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  -- Restrict by project before retrieving histories or file details. Keep
  -- the archive summary ordered by the last workflow action.
  select coalesce(jsonb_agg(p.summary order by p.updated_at desc,p.id),'[]'::jsonb) into cases
  from (
    select c.id,c.updated_at,portal_private.staff_workflow_summary(c,t,p_actor,actor.team,actor.can_manage) as summary
      from portal_private.staff_workflow_cases c
      join portal_private.staff_duty_tasks t on (t.project_id,t.id) = (c.project_id,c.id)
     where c.project_id = p_project
       and portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
  ) p;
  return jsonb_build_object('cases',cases);
end;
$list$;

create function portal_private.staff_workflow_get(p_project uuid,p_actor uuid,p_case uuid)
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
        ) order by s.position),'[]'::jsonb)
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

create function portal_private.staff_workflow_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $command$
declare
  actor record;
  scope record;
  operation text := p_command->>'op';
  target uuid;
  assigned_to uuid;
  assigned_team text;
  source_id uuid;
  source_actor uuid;
  source_team text;
  task jsonb := p_command->'task';
  steps jsonb := p_command->'steps';
  previous portal_private.staff_workflow_events%rowtype;
  current_step portal_private.staff_workflow_steps%rowtype;
  step_id text := p_command->>'stepKey';
  new_status text;
  note_text text;
  follow_up date;
  new_revision integer;
  fingerprint bytea;
  recorded timestamptz := statement_timestamp();
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or operation is null or operation not in ('create','step','approveSkip','finish') then
    raise exception using errcode = '22023', message = 'staff_workflow_invalid_command';
  end if;
  fingerprint := sha256(convert_to(p_command::text,'UTF8'));
  select * into previous from portal_private.staff_workflow_events e
   where e.project_id = p_project and e.actor_id = p_actor and e.request_id = p_request;
  if found then
    if previous.command_hash <> fingerprint then
      raise exception using errcode = '40001', message = 'staff_workflow_request_conflict';
    end if;
    perform portal_private.staff_workflow_scope(p_project,p_actor,previous.case_id,false);
    return jsonb_build_object('id',previous.case_id,'revision',previous.revision);
  end if;

  if operation = 'create' then
    if not portal_private.ops_keys(p_command,array['op','task','category','year','mode','basisVersion','sourceCaseId','steps'])
       or jsonb_typeof(task) is distinct from 'object' or task->>'op' is distinct from 'create'
       or portal_private.ops_uuid(task->'assigneeId') is not true
       or ((p_command->>'category') in ('inspection','event','general')) is not true
       or portal_private.ops_integer(p_command->'year',1900,2200) is not true
       or ((p_command->>'mode') in ('repeat','adapt','new')) is not true
       or portal_private.ops_text(p_command->'basisVersion',120,true) is not true
       or (p_command->>'basisVersion') ~ '^[[:space:]]*$|[[:cntrl:]]'
       or (case when p_command->>'mode' = 'new' then p_command->'sourceCaseId' = 'null'::jsonb
                else portal_private.ops_uuid(p_command->'sourceCaseId') end) is not true
       or jsonb_typeof(steps) is distinct from 'array' then
      raise exception using errcode = '22023', message = 'staff_workflow_invalid_command';
    end if;
    if jsonb_array_length(steps) not between 1 and 30 or exists (
      select from jsonb_array_elements(steps) s(value)
       where not portal_private.ops_keys(s.value,array['key','title','requirement'])
          or ((s.value->>'key') ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$') is not true
          or portal_private.ops_text(s.value->'key',64,true) is not true
          or portal_private.ops_text(s.value->'title',200,true) is not true
          or (s.value->>'title') ~ '^[[:space:]]*$|[[:cntrl:]]'
          or ((s.value->>'requirement') in ('required','conditional','optional')) is not true
    ) or (select count(distinct s.value->>'key') from jsonb_array_elements(steps) s(value)) <> jsonb_array_length(steps) then
      raise exception using errcode = '22023', message = 'staff_workflow_invalid_steps';
    end if;

    if (p_command->>'basisVersion') is distinct from ((p_command->>'category') || '-v1') then
      raise exception using errcode = '22023', message = 'staff_workflow_basis_unavailable';
    end if;
    -- Keep the pilot's required keys in sync with the current workflow catalog.
    -- Users may reorder or add steps without weakening this minimum.
    if exists (
      select from unnest(case p_command->>'category'
        when 'inspection' then array['prepare','inspect','evidence']
        when 'event' then array['plan','prepare','run','evidence']
        else array['prepare','run','evidence'] end
      ) required(step_key)
      where not exists (
        select from jsonb_array_elements(steps) s(value)
         where s.value->>'key' = required.step_key and s.value->>'requirement' = 'required'
      )
    ) then
      raise exception using errcode = '22023', message = 'staff_workflow_baseline_required';
    end if;

    assigned_to := (task->>'assigneeId')::uuid;
    if assigned_to <> p_actor and not actor.can_manage then
      raise exception using errcode = '42501', message = 'staff_duty_manager_required';
    end if;
    source_id := (p_command->>'sourceCaseId')::uuid;
    if source_id is not null then
      select t.assignee_id,t.shared_team into source_actor,source_team from portal_private.staff_workflow_cases c
        join portal_private.staff_duty_tasks t on (t.project_id,t.id) = (c.project_id,c.id)
       where c.project_id = p_project and c.id = source_id and c.status = 'closed'
         and c.category = p_command->>'category'
         and portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage);
      if not found then
        raise exception using errcode = '22023', message = 'staff_workflow_source_unavailable';
      end if;
      if assigned_to <> p_actor or task->>'visibility' = 'team' then
        select p.team into assigned_team from portal_private.staff_duty_people(p_project,assigned_to) p;
        if not found then
          raise exception using errcode = '22023', message = 'staff_duty_assignee_unavailable';
        end if;
        -- A requester who can read a private source cannot copy it to a
        -- recipient or team that could not independently read that source.
        if (assigned_to <> p_actor and not portal_private.staff_workflow_visible(
              p_project,source_actor,source_team,assigned_to,assigned_team,false))
           or (task->>'visibility' = 'team' and (
             assigned_team is null or source_team is distinct from assigned_team
             or not exists (select from portal_private.staff_duty_people(p_project,source_actor) p where p.team = assigned_team)
           )) then
          raise exception using errcode = '22023', message = 'staff_workflow_source_unavailable';
        end if;
      end if;
      if p_command->>'mode' = 'repeat' then
        if exists (
          with prior_steps as (
            select s.step_key,s.position,s.requirement from portal_private.staff_workflow_steps s
             where s.project_id = p_project and s.case_id = source_id
          ), next_steps as (
            select s.value->>'key' as key,s.value->>'requirement' as requirement,s.ordinality
              from jsonb_array_elements(steps) with ordinality s(value,ordinality)
          ), retained as (
            select p.position,lag(p.position) over (order by n.ordinality) as earlier
              from prior_steps p join next_steps n on p.step_key = n.key
          )
          select from retained r where r.earlier > r.position
          union all
          select from prior_steps p left join next_steps n on p.step_key = n.key
            where p.requirement = 'required' and n.requirement is distinct from 'required'
        ) then
          raise exception using errcode = '22023', message = 'staff_workflow_source_unavailable';
        end if;
      end if;
    end if;

    if exists (select from portal_private.staff_duty_requests r where r.project_id = p_project
      and r.actor_id = p_actor and r.request_id = p_request) then
      raise exception using errcode = '40001', message = 'staff_workflow_request_conflict';
    end if;
    target := (portal_private.staff_duty_command(p_project,p_actor,p_request,task)->>'id')::uuid;
    insert into portal_private.staff_workflow_cases (project_id,id,category,year,mode,basis_version,source_case_id,updated_at)
    values (p_project,target,p_command->>'category',(p_command->>'year')::numeric::integer,
      p_command->>'mode',p_command->>'basisVersion',source_id,recorded);
    insert into portal_private.staff_workflow_steps (project_id,case_id,step_key,position,title,requirement)
      select p_project,target,s.value->>'key',s.ordinality,s.value->>'title',s.value->>'requirement'
        from jsonb_array_elements(steps) with ordinality s(value,ordinality);
    new_revision := 1;
  else
    if portal_private.ops_uuid(p_command->'id') is not true
       or portal_private.ops_integer(p_command->'expectedRevision',1,2147483646) is not true then
      raise exception using errcode = '22023', message = 'staff_workflow_invalid_command';
    end if;
    target := (p_command->>'id')::uuid;
    select * into strict scope from portal_private.staff_workflow_scope(p_project,p_actor,target,true);
    if (operation = 'approveSkip' and not scope.can_manage) or (operation <> 'approveSkip' and not scope.can_edit) then
      raise exception using errcode = '42501', message = 'staff_workflow_action_forbidden';
    end if;
    if scope.revision <> (p_command->>'expectedRevision')::numeric::integer then
      raise exception using errcode = '40001', message = 'staff_workflow_revision_conflict';
    end if;
    new_revision := scope.revision + 1;

    if operation = 'finish' then
      if not portal_private.ops_keys(p_command,array['op','id','expectedRevision','outcome'])
         or portal_private.ops_text(p_command->'outcome',2000,true) is not true
         or (p_command->>'outcome') ~ '^[[:space:]]*$|\x7f' then
        raise exception using errcode = '22023', message = 'staff_workflow_invalid_command';
      end if;
      if not exists (select from portal_private.staff_duty_tasks t
        where t.project_id = p_project and t.id = target and t.completed_at is not null) then
        raise exception using errcode = '22023', message = 'staff_workflow_work_incomplete';
      end if;
      if exists (select from portal_private.staff_workflow_steps s where s.project_id = p_project and s.case_id = target
        and (s.status = 'waiting' or (s.requirement = 'required' and s.status not in ('done','skipped')))) then
        raise exception using errcode = '22023', message = 'staff_workflow_unresolved';
      end if;
      note_text := p_command->>'outcome';
      update portal_private.staff_workflow_cases set status = 'closed',outcome = note_text,revision = new_revision,updated_at = recorded
       where project_id = p_project and id = target;
    else
      if portal_private.ops_text(p_command->'stepKey',64,true) is not true
         or step_id !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$'
         or portal_private.ops_text(p_command->'note',2000,false) is not true
         or (p_command->>'note') ~ '\x7f' then
        raise exception using errcode = '22023', message = 'staff_workflow_invalid_command';
      end if;
      note_text := p_command->>'note';
      select * into current_step from portal_private.staff_workflow_steps s
       where s.project_id = p_project and s.case_id = target and s.step_key = step_id;
      if not found then
        raise exception using errcode = '22023', message = 'staff_workflow_invalid_steps';
      end if;

      if operation = 'approveSkip' then
        if not portal_private.ops_keys(p_command,array['op','id','expectedRevision','stepKey','note'])
           or current_step.requirement <> 'required' or current_step.status in ('done','skipped')
           or note_text ~ '^[[:space:]]*$' then
          raise exception using errcode = '22023', message = 'staff_workflow_invalid_step_status';
        end if;
        new_status := 'skipped';
      else
        new_status := p_command->>'status';
        if not portal_private.ops_keys(p_command,array['op','id','expectedRevision','stepKey','status','note','followUpOn'])
           or (new_status in ('pending','active','waiting','done','not_applicable','skipped')) is not true
           or (new_status in ('waiting','not_applicable','skipped') and note_text ~ '^[[:space:]]*$')
           or (new_status = 'not_applicable' and current_step.requirement <> 'conditional')
           or (new_status = 'skipped' and current_step.requirement = 'required')
           or ((p_command->'followUpOn') = 'null'::jsonb
              or (new_status = 'waiting' and portal_private.ops_date(p_command->'followUpOn'))) is not true then
          raise exception using errcode = '22023', message = 'staff_workflow_invalid_step_status';
        end if;
        follow_up := (p_command->>'followUpOn')::date;
      end if;
      update portal_private.staff_workflow_steps set status = new_status,note = note_text,follow_up_on = follow_up
       where project_id = p_project and case_id = target and step_key = step_id;
      update portal_private.staff_workflow_cases set revision = new_revision,updated_at = recorded
       where project_id = p_project and id = target;
    end if;
  end if;

  insert into portal_private.staff_workflow_events (
    project_id,case_id,actor_id,actor_name,request_id,command_hash,action,step_key,previous_status,resulting_status,note,revision,recorded_at
  ) values (
    p_project,target,p_actor,actor.name,p_request,fingerprint,operation,step_id,current_step.status,new_status,note_text,new_revision,recorded
  );
  return jsonb_build_object('id',target,'revision',new_revision);
end;
$command$;

create function public.portal_staff_workflow_list_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path = '' as $api$
  select portal_private.staff_workflow_list(p_project_id,p_expected_actor_id);
$api$;
create function public.portal_staff_workflow_get_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid)
returns jsonb language sql volatile security invoker set search_path = '' as $api$
  select portal_private.staff_workflow_get(p_project_id,p_expected_actor_id,p_case_id);
$api$;
create function public.portal_staff_workflow_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path = '' as $api$
  select portal_private.staff_workflow_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$api$;

revoke all on function portal_private.staff_workflow_visible(uuid,uuid,text,uuid,text,boolean),
  portal_private.staff_workflow_scope(uuid,uuid,uuid,boolean),
  portal_private.staff_workflow_summary(portal_private.staff_workflow_cases,portal_private.staff_duty_tasks,uuid,text,boolean),
  portal_private.staff_workflow_list(uuid,uuid),portal_private.staff_workflow_get(uuid,uuid,uuid),
  portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb),
  public.portal_staff_workflow_list_v1(uuid,uuid),public.portal_staff_workflow_get_v1(uuid,uuid,uuid),
  public.portal_staff_workflow_command_v1(uuid,uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function portal_private.staff_workflow_list(uuid,uuid),
  portal_private.staff_workflow_get(uuid,uuid,uuid),portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb),
  public.portal_staff_workflow_list_v1(uuid,uuid),public.portal_staff_workflow_get_v1(uuid,uuid,uuid),
  public.portal_staff_workflow_command_v1(uuid,uuid,uuid,jsonb)
  to authenticated;

reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

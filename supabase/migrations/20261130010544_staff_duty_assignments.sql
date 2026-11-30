begin;

create table portal_private.staff_duty_tasks (
  project_id uuid not null references public.portal_projects(id),
  id uuid not null default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  assignee_id uuid not null references auth.users(id),
  assignee_name text not null,
  assigned_by uuid not null references auth.users(id),
  assigned_by_name text not null,
  assigned_at timestamptz not null,
  due_on date,
  shared_team text check (shared_team in ('교육팀','행정팀')),
  completed_by uuid references auth.users(id),
  completed_by_name text,
  completed_at timestamptz,
  primary key (project_id,id),
  check (
    (completed_at is null and completed_by is null and completed_by_name is null)
    or (completed_at is not null and completed_by is not null
        and completed_by = assignee_id and completed_by_name is not null)
  )
);

create index staff_duty_tasks_assignee on portal_private.staff_duty_tasks(project_id,assignee_id);
create index staff_duty_tasks_team on portal_private.staff_duty_tasks(project_id,shared_team)
  where shared_team is not null;

-- An immutable receipt records who sent each command and when. A repeat
-- completion under a second request ID keeps the original completion event.
create table portal_private.staff_duty_requests (
  project_id uuid not null,
  actor_id uuid not null references auth.users(id),
  request_id uuid not null,
  task_id uuid not null,
  operation text not null check (operation in ('create','complete')),
  command_hash bytea not null,
  changed boolean not null,
  recorded_at timestamptz not null,
  primary key (project_id,actor_id,request_id),
  foreign key (project_id,task_id) references portal_private.staff_duty_tasks(project_id,id)
);

alter table portal_private.staff_duty_tasks enable row level security;
alter table portal_private.staff_duty_requests enable row level security;
revoke all on portal_private.staff_duty_tasks, portal_private.staff_duty_requests
  from public, anon, authenticated, service_role;
grant select, insert on portal_private.staff_duty_tasks, portal_private.staff_duty_requests
  to portal_foundation_executor;
grant update (completed_by,completed_by_name,completed_at) on portal_private.staff_duty_tasks
  to portal_foundation_executor;
create policy staff_duty_task_read on portal_private.staff_duty_tasks for select to portal_foundation_executor
  using (true);
create policy staff_duty_task_insert on portal_private.staff_duty_tasks for insert to portal_foundation_executor
  with check (assigned_by = portal_private.foundation_actor() and completed_at is null);
create policy staff_duty_task_complete on portal_private.staff_duty_tasks for update to portal_foundation_executor
  using (assignee_id = portal_private.foundation_actor() and completed_at is null)
  with check (completed_by = portal_private.foundation_actor() and completed_at is not null);
create policy staff_duty_request_actor on portal_private.staff_duty_requests to portal_foundation_executor
  using (actor_id = portal_private.foundation_actor())
  with check (actor_id = portal_private.foundation_actor());

grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Cohorts are based on roles established by the institution. A generic staff
-- role is not a team. Missing, suspended or blocked accounts have no identity.
-- Membership and managed-account triggers make the two roster sources exclusive.
-- Reject an inconsistent overlap so a suspended account cannot inherit administrator access.
create function portal_private.staff_duty_people(p_project uuid, p_user uuid default null)
returns table (id uuid, name text, team text)
language sql volatile security invoker set search_path = '' set row_security = on as $people$
  with candidates as (
    select a.user_id, nullif(btrim(a.name),'') as name, '직원' as fallback
      from public.portal_access_accounts a
     where a.project_id = p_project and a.kind = 'staff' and a.status = 'active' and not a.personal_pages_only
       and (p_user is null or a.user_id = p_user)
       and not exists (select from public.portal_memberships m where m.project_id = p_project and m.user_id = a.user_id)
    union all
    select m.user_id, nullif(btrim(r.name),''), '관리자'
      from public.portal_memberships m
      join public.portal_foundation_operators o using (project_id,user_id)
      left join public.portal_operator_records r on r.project_id = m.project_id and r.user_id = m.user_id
     where m.project_id = p_project and m.role = 'coordinator' and o.can_approve
       and (p_user is null or m.user_id = p_user)
       and r.status is distinct from 'revoked'
       and not exists (select from public.portal_access_accounts a where a.project_id = p_project and a.user_id = m.user_id)
  ), approved as materialized (
    select c.user_id, c.name, c.fallback, portal_private.role_page_role(p_project,c.user_id) as role
      from candidates c
     where not exists (select from portal_private.inventory_tester_accounts t where t.user_id = c.user_id)
  )
  select a.user_id, case when a.name !~ '[@[:cntrl:]]' and a.name !~ '^[+0-9 ()-]+$'
                           and lower(a.name) <> a.user_id::text then left(a.name,120) else a.fallback end,
         case when a.role in ('education-lead','education') then '교육팀' when a.role = 'admin' then '행정팀' end
    from approved a
    left join public.portal_role_page_settings s on s.project_id = p_project
   where a.role in ('operator','deputy','education-lead','education','admin','staff')
     and not coalesce((s.blocked_pages->a.role) ? 'common-staff-duties',false);
$people$;

create function portal_private.staff_duty_actor(p_project uuid, p_actor uuid, p_write boolean)
returns table (name text, team text, can_manage boolean)
language plpgsql volatile security invoker set search_path = '' set row_security = on as $actor$
begin
  if p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode = '42501', message = 'staff_duty_access_required';
  end if;
  perform portal_private.access_lock(p_project,p_write);
  return query
    select p.name, p.team, portal_private.access_admin(p_project)
      from portal_private.staff_duty_people(p_project,p_actor) p;
  if not found then
    raise exception using errcode = '42501', message = 'staff_duty_access_required';
  end if;
end;
$actor$;

create function portal_private.staff_duty_list(p_project uuid, p_actor uuid, p_view text)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $list$
declare
  actor record;
  assignees jsonb := '[]'::jsonb;
  tasks jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_view is null or p_view not in ('mine','institution') then
    raise exception using errcode = '22023', message = 'staff_duty_invalid_view';
  end if;
  if p_view = 'institution' then
    if not actor.can_manage then
      raise exception using errcode = '42501', message = 'staff_duty_manager_required';
    end if;
    select coalesce(jsonb_agg(to_jsonb(p) order by p.name,p.id),'[]'::jsonb)
      into assignees from portal_private.staff_duty_people(p_project) p;
  end if;

  with same_team as materialized (
    select p.id from portal_private.staff_duty_people(p_project) p
     where p_view = 'mine' and actor.team is not null and p.team = actor.team
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',t.id,'title',t.title,'assigneeId',t.assignee_id,'assigneeName',t.assignee_name,
    'assignedByName',t.assigned_by_name,'assignedAt',t.assigned_at,'dueOn',t.due_on,
    'visibility',case when t.shared_team is null then 'private' else 'team' end,
    'completedByName',t.completed_by_name,'completedAt',t.completed_at
  ) order by t.due_on nulls last,t.assigned_at desc,t.id),'[]'::jsonb)
    into tasks
    from portal_private.staff_duty_tasks t
   where t.project_id = p_project and (
     p_view = 'institution' or t.assignee_id = p_actor
     or (t.shared_team = actor.team and t.assignee_id in (select id from same_team))
   );
  return jsonb_build_object('canManage',actor.can_manage,'actorName',actor.name,'actorTeam',actor.team,
    'assignees',assignees,'tasks',tasks);
end;
$list$;

create function portal_private.staff_duty_command(p_project uuid, p_actor uuid, p_request uuid, p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $command$
declare
  actor record;
  target record;
  prior portal_private.staff_duty_requests%rowtype;
  operation text := p_command->>'op';
  assignee uuid;
  task_id uuid;
  fingerprint bytea;
  changed boolean;
  changed_at timestamptz := statement_timestamp();
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or operation is null or operation not in ('create','complete') then
    raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
  end if;
  if operation = 'create' then
    if not portal_private.ops_keys(p_command,array['op','title','assigneeId','dueOn','visibility'])
      or portal_private.ops_uuid(p_command->'assigneeId') is not true
      or portal_private.ops_text(p_command->'title',200,true) is not true
      or (p_command->>'title') ~ '[[:cntrl:]]|^[[:space:]]*$'
      or ((p_command->>'visibility') in ('private','team')) is not true
      or ((p_command->'dueOn') = 'null'::jsonb or portal_private.ops_date(p_command->'dueOn')) is not true then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
    end if;
    assignee := (p_command->>'assigneeId')::uuid;
    if assignee <> p_actor and not actor.can_manage then
      raise exception using errcode = '42501', message = 'staff_duty_manager_required';
    end if;
  elsif not portal_private.ops_keys(p_command,array['op','id']) or portal_private.ops_uuid(p_command->'id') is not true then
    raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
  end if;

  fingerprint := sha256(convert_to(p_command::text,'UTF8'));
  select * into prior from portal_private.staff_duty_requests r
   where r.project_id = p_project and r.actor_id = p_actor and r.request_id = p_request;
  if found then
    if prior.command_hash <> fingerprint then
      raise exception using errcode = '40001', message = 'staff_duty_request_conflict';
    end if;
    return jsonb_build_object('id',prior.task_id);
  end if;

  if operation = 'create' then
    select * into target from portal_private.staff_duty_people(p_project,assignee);
    if not found then
      raise exception using errcode = '22023', message = 'staff_duty_assignee_unavailable';
    end if;
    if p_command->>'visibility' = 'team' and target.team is null then
      raise exception using errcode = '22023', message = 'staff_duty_team_unavailable';
    end if;
    insert into portal_private.staff_duty_tasks (
      project_id,title,assignee_id,assignee_name,assigned_by,assigned_by_name,assigned_at,due_on,shared_team
    ) values (
      p_project,btrim(p_command->>'title'),assignee,target.name,p_actor,actor.name,changed_at,
      (p_command->>'dueOn')::date,case when p_command->>'visibility' = 'team' then target.team end
    ) returning id into task_id;
    changed := true;
  else
    task_id := (p_command->>'id')::uuid;
    if not exists (select from portal_private.staff_duty_tasks t
        where t.project_id = p_project and t.id = task_id and t.assignee_id = p_actor) then
      raise exception using errcode = '42501', message = 'staff_duty_task_unavailable';
    end if;
    update portal_private.staff_duty_tasks
       set completed_by = p_actor, completed_by_name = actor.name, completed_at = changed_at
     where project_id = p_project and id = task_id and assignee_id = p_actor and completed_at is null;
    changed := found;
  end if;
  insert into portal_private.staff_duty_requests (
    project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at
  ) values (p_project,p_actor,p_request,task_id,operation,fingerprint,changed,changed_at);
  return jsonb_build_object('id',task_id);
end;
$command$;

create function public.portal_staff_duty_list_v1(p_project_id uuid, p_expected_actor_id uuid, p_view text)
returns jsonb language sql volatile security invoker set search_path = '' as $api$
  select portal_private.staff_duty_list(p_project_id,p_expected_actor_id,p_view);
$api$;

create function public.portal_staff_duty_command_v1(
  p_project_id uuid, p_expected_actor_id uuid, p_request_id uuid, p_command jsonb
) returns jsonb language sql volatile security invoker set search_path = '' as $api$
  select portal_private.staff_duty_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$api$;

revoke all on function portal_private.staff_duty_people(uuid,uuid), portal_private.staff_duty_actor(uuid,uuid,boolean),
  portal_private.staff_duty_list(uuid,uuid,text), portal_private.staff_duty_command(uuid,uuid,uuid,jsonb),
  public.portal_staff_duty_list_v1(uuid,uuid,text), public.portal_staff_duty_command_v1(uuid,uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function portal_private.staff_duty_list(uuid,uuid,text), portal_private.staff_duty_command(uuid,uuid,uuid,jsonb),
  public.portal_staff_duty_list_v1(uuid,uuid,text), public.portal_staff_duty_command_v1(uuid,uuid,uuid,jsonb)
  to authenticated;

reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

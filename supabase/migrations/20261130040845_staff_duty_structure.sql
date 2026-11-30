begin;

-- Snapshot a board task's labels at the explicit assignment. Existing tasks keep
-- their original data and response shape. A browser draft is never imported.
-- Table validation also runs as the migration owner, outside the RPC executor.
create function portal_private.staff_duty_structure_valid(p_structure jsonb)
returns boolean language sql immutable security invoker set search_path = '' as $structure$
  select case
    when p_structure is null then true
    when jsonb_typeof(p_structure) is distinct from 'object' then false
    when p_structure - array['section','workType','checklist'] <> '{}'::jsonb then false
    when jsonb_typeof(p_structure->'section') is distinct from 'string'
      or char_length(p_structure->>'section') > 100
      or (p_structure->>'section') ~ '^[[:space:]]*$|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]' then false
    when ((p_structure->'workType') = 'null'::jsonb or (p_structure->>'workType') in ('primary','secondary')) is not true then false
    when jsonb_typeof(p_structure->'checklist') is distinct from 'array' then false
    when jsonb_array_length(p_structure->'checklist') > 100 then false
    else not exists (
      select from jsonb_array_elements(p_structure->'checklist') as c(item)
      where case
        when jsonb_typeof(c.item) is distinct from 'object' then true
        else c.item - array['title','workType'] <> '{}'::jsonb
          or jsonb_typeof(c.item->'title') is distinct from 'string'
          or char_length(c.item->>'title') > 1000
          or (c.item->>'title') ~ '^[[:space:]]*$|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]'
          or ((c.item->'workType') = 'null'::jsonb or (c.item->>'workType') in ('primary','secondary')) is not true
      end
    )
  end;
$structure$;

revoke all on function portal_private.staff_duty_structure_valid(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function portal_private.staff_duty_structure_valid(jsonb) to portal_foundation_executor;

alter table portal_private.staff_duty_tasks
  add column structure jsonb,
  drop constraint staff_duty_tasks_title_check,
  add constraint staff_duty_tasks_title_check
    check (char_length(title) between 1 and case when structure is null then 200 else 1000 end),
  add constraint staff_duty_tasks_structure_check
    check (portal_private.staff_duty_structure_valid(structure));

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create or replace function portal_private.staff_duty_list(p_project uuid, p_actor uuid, p_view text)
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
  ) || case when t.structure is null then '{}'::jsonb else jsonb_build_object('structure',t.structure) end
    order by t.due_on nulls last,t.assigned_at desc,t.id),'[]'::jsonb)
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

create or replace function portal_private.staff_duty_command(p_project uuid, p_actor uuid, p_request uuid, p_command jsonb)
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
    if not portal_private.ops_keys(p_command,array['op','title','assigneeId','dueOn','visibility'] ||
      case when p_command ? 'structure' then array['structure'] else array[]::text[] end)
      or portal_private.ops_uuid(p_command->'assigneeId') is not true
      or portal_private.ops_text(p_command->'title',case when p_command ? 'structure' then 1000 else 200 end,true) is not true
      or (p_command->>'title') ~ '^[[:space:]]*$'
      or (case when p_command ? 'structure' then strpos(p_command->>'title',chr(127)) > 0
               else (p_command->>'title') ~ '[[:cntrl:]]' end)
      or ((p_command->>'visibility') in ('private','team')) is not true
      or ((p_command->'dueOn') = 'null'::jsonb or portal_private.ops_date(p_command->'dueOn')) is not true then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
    end if;
    if not portal_private.staff_duty_structure_valid(p_command->'structure') then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_structure';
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
      project_id,title,assignee_id,assignee_name,assigned_by,assigned_by_name,assigned_at,due_on,shared_team,structure
    ) values (
      p_project,btrim(p_command->>'title'),assignee,target.name,p_actor,actor.name,changed_at,
      (p_command->>'dueOn')::date,case when p_command->>'visibility' = 'team' then target.team end,
      p_command->'structure'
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

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

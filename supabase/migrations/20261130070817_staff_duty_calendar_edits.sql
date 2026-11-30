begin;

alter table portal_private.staff_duty_tasks
  add column revision integer not null default 1 check (revision > 0);

alter table portal_private.staff_duty_requests
  add column change_details jsonb,
  drop constraint staff_duty_requests_operation_check,
  add constraint staff_duty_requests_operation_check
    check (operation in ('create','complete','edit','addSubtask')),
  add constraint staff_duty_requests_change_details_check
    check ((operation in ('edit','addSubtask')) = (change_details is not null));

grant update (title,due_on,structure,revision) on portal_private.staff_duty_tasks
  to portal_foundation_executor;
create policy staff_duty_task_calendar_update on portal_private.staff_duty_tasks
  for update to portal_foundation_executor
  using (
    completed_at is null
    and (assignee_id = (select portal_private.foundation_actor()) or portal_private.access_admin(project_id))
  )
  with check (
    completed_at is null
    and (assignee_id = (select portal_private.foundation_actor()) or portal_private.access_admin(project_id))
  );

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_duty_calendar_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $calendar$
declare
  actor record;
  task portal_private.staff_duty_tasks%rowtype;
  prior portal_private.staff_duty_requests%rowtype;
  operation text := p_command->>'op';
  task_id uuid;
  fingerprint bytea;
  item_title text;
  new_due_on date;
  content jsonb;
  child jsonb;
  checklist_count integer;
  before_value jsonb;
  after_value jsonb;
  changed boolean;
  next_revision integer;
  changed_at timestamptz := statement_timestamp();
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or operation is null or operation not in ('edit','addSubtask')
    or portal_private.ops_uuid(p_command->'id') is not true
    or portal_private.ops_integer(p_command->'expectedRevision',1,2147483646) is not true
    or portal_private.ops_text(p_command->'title',1000,true) is not true
    or (p_command->>'title') ~ '^[[:space:]]*$|\x7f' then
    raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
  end if;
  if operation = 'edit' then
    if not portal_private.ops_keys(p_command,array['op','id','title','dueOn','expectedRevision'])
      or ((p_command->'dueOn') = 'null'::jsonb or portal_private.ops_date(p_command->'dueOn')) is not true then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
    end if;
  elsif not portal_private.ops_keys(p_command,array['op','id','title','workType','expectedRevision'])
    or ((p_command->'workType') = 'null'::jsonb or (p_command->>'workType') in ('primary','secondary')) is not true then
    raise exception using errcode = '22023', message = 'staff_duty_invalid_structure';
  end if;

  task_id := (p_command->>'id')::uuid;
  select * into task from portal_private.staff_duty_tasks t where t.project_id = p_project and t.id = task_id;
  if not found or (task.assignee_id <> p_actor and not actor.can_manage) then
    raise exception using errcode = '42501', message = 'staff_duty_task_unavailable';
  end if;

  fingerprint := sha256(convert_to(p_command::text,'UTF8'));
  select * into prior from portal_private.staff_duty_requests r
   where r.project_id = p_project and r.actor_id = p_actor and r.request_id = p_request;
  if found then
    if prior.command_hash <> fingerprint then
      raise exception using errcode = '40001', message = 'staff_duty_request_conflict';
    end if;
    return jsonb_build_object('id',prior.task_id,'revision',prior.change_details->'revision');
  end if;

  -- A closed workflow case requires completion of this same shared duty. The
  -- existing project write lock also serializes old completion RPC calls.
  if task.completed_at is not null then
    raise exception using errcode = '22023', message = 'staff_duty_already_completed';
  end if;
  if task.revision <> (p_command->>'expectedRevision')::numeric::integer then
    raise exception using errcode = '40001', message = 'staff_duty_revision_conflict';
  end if;

  item_title := btrim(p_command->>'title');
  if operation = 'edit' then
    if task.structure is null and (char_length(p_command->>'title') > 200 or item_title ~ '[[:cntrl:]]') then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
    end if;
    new_due_on := (p_command->>'dueOn')::date;
    before_value := jsonb_build_object('title',task.title,'dueOn',task.due_on);
    after_value := jsonb_build_object('title',item_title,'dueOn',new_due_on);
    changed := before_value is distinct from after_value;
  else
    content := coalesce(task.structure,jsonb_build_object('section','기타','workType',null,'checklist','[]'::jsonb));
    checklist_count := jsonb_array_length(content->'checklist');
    if checklist_count >= 100 then
      raise exception using errcode = '22023', message = 'staff_duty_checklist_full';
    end if;
    child := jsonb_build_object('title',item_title,'workType',p_command->'workType');
    content := jsonb_set(content,'{checklist}',(content->'checklist') || jsonb_build_array(child));
    if not portal_private.staff_duty_structure_valid(content) then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_structure';
    end if;
    before_value := 'null'::jsonb;
    after_value := child || jsonb_build_object('position',checklist_count+1);
    changed := true;
  end if;

  next_revision := task.revision;
  if changed then
    if operation = 'edit' then
      update portal_private.staff_duty_tasks t set title = item_title,due_on = new_due_on,revision = t.revision+1
       where t.project_id = p_project and t.id = task_id and t.revision = task.revision and t.completed_at is null
       returning t.revision into next_revision;
    else
      update portal_private.staff_duty_tasks t set structure = content,revision = t.revision+1
       where t.project_id = p_project and t.id = task_id and t.revision = task.revision and t.completed_at is null
       returning t.revision into next_revision;
    end if;
    if not found then
      raise exception using errcode = '40001', message = 'staff_duty_revision_conflict';
    end if;
  end if;

  insert into portal_private.staff_duty_requests (
    project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at,change_details
  ) values (
    p_project,p_actor,p_request,task_id,operation,fingerprint,changed,changed_at,
    jsonb_build_object('actorName',actor.name,'before',before_value,'after',after_value,'revision',next_revision)
  );
  return jsonb_build_object('id',task_id,'revision',next_revision);
end;
$calendar$;

revoke all on function portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb) to authenticated;

create or replace function public.portal_staff_duty_command_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb
) returns jsonb language sql volatile security invoker set search_path = '' as $api$
  select case when p_command->>'op' in ('edit','addSubtask')
    then portal_private.staff_duty_calendar_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
    else portal_private.staff_duty_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
  end;
$api$;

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
    'completedByName',t.completed_by_name,'completedAt',t.completed_at,'revision',t.revision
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


reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

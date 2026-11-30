begin;

-- Use only PostgreSQL built-ins here, since CHECK validates existing rows as
-- the table owner as well as application writes as the RPC executor.
create function portal_private.staff_duty_calendar_valid(p_calendar jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $valid$
declare
  day_label text := p_calendar->>'startOn';
begin
  if p_calendar is null then
    return true;
  end if;
  if jsonb_typeof(p_calendar) is distinct from 'object' then
    return false;
  end if;
  if p_calendar - array['startOn','importance','color','recurring'] <> '{}'::jsonb
     or not (p_calendar ?& array['startOn','importance','color','recurring'])
     or ((p_calendar->>'importance') in ('normal','high','low')) is not true
     or jsonb_typeof(p_calendar->'recurring') is distinct from 'boolean'
     or ((p_calendar->'color') = 'null'::jsonb or (jsonb_typeof(p_calendar->'color') = 'string'
          and (p_calendar->>'color') ~ '^#[0-9a-fA-F]{6}$')) is not true then
    return false;
  end if;
  if day_label is not null then
    if jsonb_typeof(p_calendar->'startOn') is distinct from 'string'
       or day_label !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or day_label < '1900-01-01' or day_label > '2200-12-31' then
      return false;
    end if;
    perform make_date(substring(day_label,1,4)::integer,substring(day_label,6,2)::integer,substring(day_label,9,2)::integer);
  end if;
  return true;
exception when datetime_field_overflow then
  return false;
end;
$valid$;

revoke all on function portal_private.staff_duty_calendar_valid(jsonb) from public, anon, authenticated, service_role;
grant execute on function portal_private.staff_duty_calendar_valid(jsonb) to portal_foundation_executor;

alter table portal_private.staff_duty_tasks
  add column calendar jsonb,
  add constraint staff_duty_tasks_calendar_check check (
    case when portal_private.staff_duty_calendar_valid(calendar)
      then due_on is null or calendar->>'startOn' is null or (calendar->>'startOn')::date <= due_on
      else false end
  );

alter table portal_private.staff_duty_requests
  drop constraint staff_duty_requests_operation_check,
  add constraint staff_duty_requests_operation_check
    check (operation in ('create','complete','edit','addSubtask','renameSubtask','delete','completeSubtask','attachWorkflow','setCalendar'));

grant update (calendar) on portal_private.staff_duty_tasks to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create or replace function portal_private.staff_duty_calendar_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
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
  child_index integer;
  checklist_count integer;
  completions jsonb;
  child_completion jsonb;
  deleted_on timestamptz;
  calendar_settings jsonb;
  finishes_parent boolean := false;
  before_value jsonb;
  after_value jsonb;
  changed boolean;
  next_revision integer;
  changed_at timestamptz := statement_timestamp();
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or operation is null or operation not in ('edit','addSubtask','renameSubtask','delete','completeSubtask','setCalendar')
    or portal_private.ops_uuid(p_command->'id') is not true
    or portal_private.ops_integer(p_command->'expectedRevision',1,2147483646) is not true then
    raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
  end if;
  if operation in ('edit','addSubtask','renameSubtask') and (
    portal_private.ops_text(p_command->'title',1000,true) is not true or (p_command->>'title') ~ '^[[:space:]]*$|\x7f'
  ) then
    raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
  end if;
  if operation = 'edit' then
    if not portal_private.ops_keys(p_command,array['op','id','title','dueOn','expectedRevision'])
      or ((p_command->'dueOn') = 'null'::jsonb or portal_private.ops_date(p_command->'dueOn')) is not true then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
    end if;
  elsif operation = 'addSubtask' then
    if not portal_private.ops_keys(p_command,array['op','id','title','workType','expectedRevision'])
      or ((p_command->'workType') = 'null'::jsonb or (p_command->>'workType') in ('primary','secondary')) is not true then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_structure';
    end if;
  elsif operation = 'setCalendar' then
    if not portal_private.ops_keys(p_command,array['op','id','calendar','expectedRevision'])
       or not portal_private.staff_duty_calendar_valid(p_command->'calendar') then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_calendar';
    end if;
  else
    if not portal_private.ops_keys(p_command,array['op','id','childIndex','expectedRevision'] ||
      case when operation = 'renameSubtask' then array['title'] else array[]::text[] end)
      or ((operation = 'delete' and p_command->'childIndex' = 'null'::jsonb)
        or portal_private.ops_integer(p_command->'childIndex',0,99)) is not true then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
    end if;
    child_index := (p_command->>'childIndex')::numeric::integer;
  end if;

  task_id := (p_command->>'id')::uuid;
  select * into task from portal_private.staff_duty_tasks t where t.project_id = p_project and t.id = task_id;
  if not found or (task.assignee_id <> p_actor and (operation = 'completeSubtask' or not actor.can_manage)) then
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

  if task.deleted_at is not null then
    raise exception using errcode = '42501', message = 'staff_duty_task_unavailable';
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
  content := task.structure;
  completions := task.completed_subtasks;
  new_due_on := task.due_on;
  calendar_settings := task.calendar;
  if operation = 'edit' then
    if task.structure is null and (char_length(p_command->>'title') > 200 or item_title ~ '[[:cntrl:]]') then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
    end if;
    new_due_on := (p_command->>'dueOn')::date;
    if new_due_on < (calendar_settings->>'startOn')::date then
      raise exception using errcode = '22023', message = 'staff_duty_calendar_range_invalid';
    end if;
    before_value := jsonb_build_object('title',task.title,'dueOn',task.due_on);
    after_value := jsonb_build_object('title',item_title,'dueOn',new_due_on);
    changed := before_value is distinct from after_value;
  elsif operation = 'addSubtask' then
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
  elsif operation = 'setCalendar' then
    calendar_settings := jsonb_set(p_command->'calendar','{color}',
      coalesce(to_jsonb(upper(p_command->'calendar'->>'color')),'null'::jsonb));
    if task.due_on < (calendar_settings->>'startOn')::date then
      raise exception using errcode = '22023', message = 'staff_duty_calendar_range_invalid';
    end if;
    before_value := coalesce(task.calendar,'null'::jsonb);
    after_value := calendar_settings;
    changed := before_value is distinct from after_value;
  elsif operation = 'delete' and child_index is null then
    deleted_on := changed_at;
    before_value := jsonb_build_object('title',task.title,'dueOn',task.due_on);
    after_value := jsonb_build_object('deletedAt',deleted_on);
    changed := true;
  else
    checklist_count := coalesce(jsonb_array_length(content->'checklist'),0);
    if child_index >= checklist_count then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_structure';
    end if;
    if exists (select from jsonb_array_elements(completions) v(value) where (v.value->>'index')::integer = child_index) then
      raise exception using errcode = '22023', message = 'staff_duty_subtask_completed';
    end if;
    child := (content->'checklist')->child_index;
    before_value := child || jsonb_build_object('index',child_index);
    if operation = 'renameSubtask' then
      child := jsonb_set(child,'{title}',to_jsonb(item_title));
      content := jsonb_set(content,array['checklist',child_index::text],child);
      if not portal_private.staff_duty_structure_valid(content) then
        raise exception using errcode = '22023', message = 'staff_duty_invalid_structure';
      end if;
      after_value := child || jsonb_build_object('index',child_index);
    elsif operation = 'delete' then
      content := jsonb_set(content,'{checklist}',(content->'checklist') - child_index);
      -- Preserve completions when an earlier unfinished subtask is removed.
      select coalesce(jsonb_agg(
        case when (v.value->>'index')::integer > child_index
          then jsonb_set(v.value,'{index}',to_jsonb((v.value->>'index')::integer - 1))
          else v.value end order by v.position
      ),'[]'::jsonb) into completions from jsonb_array_elements(completions) with ordinality v(value,position);
      after_value := 'null'::jsonb;
    else
      child_completion := jsonb_build_object('index',child_index,'completedAt',changed_at,'completedByName',actor.name);
      completions := completions || jsonb_build_array(child_completion);
      finishes_parent := jsonb_array_length(completions) = checklist_count;
      after_value := before_value || child_completion || jsonb_build_object('parentCompleted',finishes_parent);
    end if;
    changed := before_value is distinct from after_value;
  end if;

  next_revision := task.revision;
  if changed then
    update portal_private.staff_duty_tasks t
       set title = case when operation = 'edit' then item_title else task.title end,
           due_on = new_due_on,
           calendar = calendar_settings,
           structure = content,
           completed_subtasks = completions,
           completed_by = case when finishes_parent then p_actor end,
           completed_by_name = case when finishes_parent then actor.name end,
           completed_at = case when finishes_parent then changed_at end,
           deleted_at = deleted_on,
           revision = t.revision+1
     where t.project_id = p_project and t.id = task_id and t.revision = task.revision
       and t.completed_at is null and t.deleted_at is null
     returning t.revision into next_revision;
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

create or replace function public.portal_staff_duty_command_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb
) returns jsonb language sql volatile security invoker set search_path = '' as $api$
  select case when p_command->>'op' in ('edit','addSubtask','renameSubtask','delete','completeSubtask','setCalendar')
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
    'completedByName',t.completed_by_name,'completedAt',t.completed_at,'revision',t.revision,
    'completedSubtasks',t.completed_subtasks
  ) || case when t.structure is null then '{}'::jsonb else jsonb_build_object('structure',t.structure) end
    || case when t.calendar is null then '{}'::jsonb else jsonb_build_object('calendar',t.calendar) end
    order by t.due_on nulls last,t.assigned_at desc,t.id),'[]'::jsonb)
    into tasks
    from portal_private.staff_duty_tasks t
   where t.project_id = p_project and t.deleted_at is null and (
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
  calendar_settings jsonb;
  changed boolean;
  changed_at timestamptz := statement_timestamp();
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or operation is null or operation not in ('create','complete') then
    raise exception using errcode = '22023', message = 'staff_duty_invalid_command';
  end if;
  if operation = 'create' then
    if not portal_private.ops_keys(p_command,array['op','title','assigneeId','dueOn','visibility'] ||
      case when p_command ? 'structure' then array['structure'] else array[]::text[] end ||
      case when p_command ? 'calendar' then array['calendar'] else array[]::text[] end)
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
    calendar_settings := p_command->'calendar';
    if not portal_private.staff_duty_calendar_valid(calendar_settings) then
      raise exception using errcode = '22023', message = 'staff_duty_invalid_calendar';
    end if;
    if calendar_settings is not null then
      if (p_command->>'dueOn')::date < (calendar_settings->>'startOn')::date then
        raise exception using errcode = '22023', message = 'staff_duty_calendar_range_invalid';
      end if;
      calendar_settings := jsonb_set(calendar_settings,'{color}',
        coalesce(to_jsonb(upper(calendar_settings->>'color')),'null'::jsonb));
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
      project_id,title,assignee_id,assignee_name,assigned_by,assigned_by_name,assigned_at,due_on,shared_team,structure,calendar
    ) values (
      p_project,btrim(p_command->>'title'),assignee,target.name,p_actor,actor.name,changed_at,
      (p_command->>'dueOn')::date,case when p_command->>'visibility' = 'team' then target.team end,
      p_command->'structure',calendar_settings
    ) returning id into task_id;
    changed := true;
  else
    task_id := (p_command->>'id')::uuid;
    if not exists (select from portal_private.staff_duty_tasks t
        where t.project_id = p_project and t.id = task_id and t.assignee_id = p_actor and t.deleted_at is null) then
      raise exception using errcode = '42501', message = 'staff_duty_task_unavailable';
    end if;
    if exists (select from portal_private.staff_duty_tasks t
        where t.project_id = p_project and t.id = task_id and t.completed_at is null
          and jsonb_array_length(t.completed_subtasks) < coalesce(jsonb_array_length(t.structure->'checklist'),0)) then
      raise exception using errcode = '22023', message = 'staff_duty_subtasks_required';
    end if;
    update portal_private.staff_duty_tasks
       set completed_by = p_actor, completed_by_name = actor.name, completed_at = changed_at
     where project_id = p_project and id = task_id and assignee_id = p_actor and completed_at is null and deleted_at is null;
    changed := found;
  end if;
  insert into portal_private.staff_duty_requests (
    project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at
  ) values (p_project,p_actor,p_request,task_id,operation,fingerprint,changed,changed_at);
  return jsonb_build_object('id',task_id);
end;
$command$;


reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

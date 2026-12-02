begin;

-- The existing date range and recurrence remain intact when one date changes.
-- Board links use published IDs so changing a title never changes its identity.
alter table portal_private.staff_duty_tasks
  add column date_presence jsonb not null default '[]'::jsonb check (jsonb_typeof(date_presence) = 'array'),
  add column board_source jsonb check (board_source is null or jsonb_typeof(board_source) = 'object');

create unique index staff_duty_active_quick_board_source
  on portal_private.staff_duty_tasks (project_id, assignee_id, (board_source->>'taskId'),
    (coalesce(board_source->>'itemId','')))
  where completed_at is null and deleted_at is null and board_source->'quickPlacement' = 'true'::jsonb;

alter table portal_private.staff_duty_requests
  drop constraint staff_duty_requests_operation_check,
  add constraint staff_duty_requests_operation_check check (operation in
    ('create','complete','edit','addSubtask','renameSubtask','delete','completeSubtask','attachWorkflow',
     'setCalendar','editDetails','setSchedule','setDatePresence'));

grant update (date_presence, board_source) on portal_private.staff_duty_tasks to portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Keep the classification and text supplied by the worker, but verify every
-- reference against the institution's current published board before linking.
create function portal_private.staff_duty_board_link_valid(p_project uuid,p_source jsonb,p_checklist jsonb)
returns boolean language plpgsql volatile security invoker set search_path='' set row_security=on as $link$
declare
  plan jsonb;
  board_task jsonb;
  child_links jsonb := p_source->'childItemIds';
begin
  if not portal_private.ops_keys(p_source,array['taskId','itemId'] ||
        case when p_source ? 'quickPlacement' then array['quickPlacement'] else array[]::text[] end ||
        case when p_source ? 'childItemIds' then array['childItemIds'] else array[]::text[] end)
      or (jsonb_typeof(p_source->'taskId') = 'string' and
        p_source->>'taskId' ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$') is not true
      or (p_source->'itemId' = 'null'::jsonb or (jsonb_typeof(p_source->'itemId') = 'string' and
        p_source->>'itemId' ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$')) is not true
      or (p_source ? 'quickPlacement' and p_source->'quickPlacement' <> 'true'::jsonb) then
    return false;
  end if;
  select b.plan into plan from portal_private.staff_duty_boards b where b.project_id=p_project;
  if not found then return false; end if;
  board_task := portal_private.staff_duty_board_source(plan,p_source->>'taskId',null);
  if board_task is null then return false; end if;
  if p_source->>'itemId' is not null and not exists (
    select from jsonb_array_elements(board_task->'checklist') v(item) where v.item->>'id'=p_source->>'itemId'
  ) then return false; end if;
  if child_links is not null then
    if p_source->>'itemId' is not null or jsonb_typeof(child_links) is distinct from 'array' then return false; end if;
    if jsonb_array_length(child_links) <> coalesce(jsonb_array_length(p_checklist),0)
        or exists (
          select from jsonb_array_elements(child_links) link(value)
          where link.value <> 'null'::jsonb and (jsonb_typeof(link.value) <> 'string' or not exists (
            select from jsonb_array_elements(board_task->'checklist') v(item)
            where v.item->'id'=link.value
          ))
        ) or exists (
          select from jsonb_array_elements(child_links) link(value) where link.value <> 'null'::jsonb
          group by link.value having count(*)>1
        ) then return false; end if;
  end if;
  return true;
end;
$link$;
revoke all on function portal_private.staff_duty_board_link_valid(uuid,jsonb,jsonb)
  from public,anon,authenticated,service_role;

-- The caller has acquired the project write lock and checked the task.
-- Updating the same task revision also protects positional child indexes.
create function portal_private.staff_duty_write_date_presence(
  p_task portal_private.staff_duty_tasks,p_index integer,p_date date,p_visible boolean
) returns integer language plpgsql volatile security invoker set search_path='' set row_security=on as $write$
declare
  entry jsonb := jsonb_build_object('childIndex',p_index,'date',p_date,'visible',p_visible);
  next_presence jsonb;
  next_revision integer;
begin
  if p_task.date_presence @> jsonb_build_array(entry) then return p_task.revision; end if;
  select coalesce(jsonb_agg(v.value order by v.position),'[]'::jsonb) || jsonb_build_array(entry)
    into next_presence
    from jsonb_array_elements(p_task.date_presence) with ordinality v(value,position)
    where (v.value->>'date')::date <> p_date
      or (v.value->>'childIndex')::integer is distinct from p_index;
  update portal_private.staff_duty_tasks t
    set date_presence=next_presence,revision=t.revision+1
    where t.project_id=p_task.project_id and t.id=p_task.id and t.revision=p_task.revision
      and t.completed_at is null and t.deleted_at is null
    returning t.revision into next_revision;
  if not found then
    raise exception using errcode='40001',message='staff_duty_revision_conflict';
  end if;
  return next_revision;
end;
$write$;
revoke all on function portal_private.staff_duty_write_date_presence(portal_private.staff_duty_tasks,integer,date,boolean)
  from public,anon,authenticated,service_role;

create function portal_private.staff_duty_set_date_presence(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $presence$
declare
  actor record;
  task portal_private.staff_duty_tasks%rowtype;
  prior portal_private.staff_duty_requests%rowtype;
  fingerprint bytea;
  child_index integer;
  placement_date date;
  date_visible boolean;
  next_revision integer;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_command->>'op' is distinct from 'setDatePresence'
      or not portal_private.ops_keys(p_command,array['op','id','childIndex','date','visible','expectedRevision'])
      or portal_private.ops_uuid(p_command->'id') is not true
      or portal_private.ops_integer(p_command->'expectedRevision',1,2147483646) is not true
      or (p_command->'childIndex' = 'null'::jsonb or portal_private.ops_integer(p_command->'childIndex',0,99)) is not true
      or portal_private.ops_date(p_command->'date') is not true
      or jsonb_typeof(p_command->'visible') is distinct from 'boolean' then
    raise exception using errcode='22023',message='staff_duty_invalid_command';
  end if;
  select * into task from portal_private.staff_duty_tasks t
    where t.project_id=p_project and t.id=(p_command->>'id')::uuid;
  if not found or (task.assignee_id <> p_actor and not actor.can_manage) then
    raise exception using errcode='42501',message='staff_duty_task_unavailable';
  end if;

  fingerprint := sha256(convert_to(p_command::text,'UTF8'));
  select * into prior from portal_private.staff_duty_requests r
    where r.project_id=p_project and r.actor_id=p_actor and r.request_id=p_request;
  if found then
    if prior.command_hash <> fingerprint then
      raise exception using errcode='40001',message='staff_duty_request_conflict';
    end if;
    return jsonb_build_object('id',prior.task_id,'revision',prior.change_details->'revision');
  end if;
  if task.deleted_at is not null then
    raise exception using errcode='42501',message='staff_duty_task_unavailable';
  end if;
  if task.revision <> (p_command->>'expectedRevision')::numeric::integer then
    raise exception using errcode='40001',message='staff_duty_revision_conflict';
  end if;
  if task.completed_at is not null then
    raise exception using errcode='22023',message='staff_duty_already_completed';
  end if;
  child_index := (p_command->>'childIndex')::numeric::integer;
  if child_index is not null then
    if task.structure->'checklist'->child_index is null then
      raise exception using errcode='22023',message='staff_duty_invalid_structure';
    end if;
    if exists (
      select from jsonb_array_elements(task.completed_subtasks) v(value) where (v.value->>'index')::integer=child_index
    ) then
      raise exception using errcode='22023',message='staff_duty_subtask_completed';
    end if;
  end if;

  placement_date := (p_command->>'date')::date;
  date_visible := (p_command->>'visible')::boolean;
  next_revision := portal_private.staff_duty_write_date_presence(task,child_index,placement_date,date_visible);
  insert into portal_private.staff_duty_requests
    (project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at,change_details)
    values (p_project,p_actor,p_request,task.id,'setDatePresence',fingerprint,next_revision<>task.revision,
      statement_timestamp(),jsonb_build_object('actorName',actor.name,'childIndex',child_index,
        'date',placement_date,'visible',date_visible,'revision',next_revision));
  return jsonb_build_object('id',task.id,'revision',next_revision);
end;
$presence$;
revoke all on function portal_private.staff_duty_set_date_presence(uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_set_date_presence(uuid,uuid,uuid,jsonb) to authenticated;

-- Extend the normal create path, including workflow creates, without changing
-- existing command fingerprints or requiring a second, non-atomic link write.
do $create_link$
declare
  definition text := pg_get_functiondef('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  declaration constant text := $old$  calendar_settings jsonb;$old$;
  allowed_keys constant text := $old$      case when p_command ? 'calendar' then array['calendar'] else array[]::text[] end)$old$;
  create_begin constant text := $old$  if operation = 'create' then
    select * into target$old$;
  receipt constant text := $old$      project_id,title,assignee_id,assignee_name,assigned_by,assigned_by_name,assigned_at,due_on,shared_team,structure,calendar$old$;
  payload constant text := $old$      p_command->'structure',calendar_settings$old$;
begin
  if cardinality(string_to_array(definition,declaration)) <> 2
      or cardinality(string_to_array(definition,allowed_keys)) <> 2
      or cardinality(string_to_array(definition,create_begin)) <> 2
      or cardinality(string_to_array(definition,receipt)) <> 2
      or cardinality(string_to_array(definition,payload)) <> 2 then
    raise exception 'Unexpected staff duty create definition';
  end if;
  definition := replace(definition,declaration,declaration || $new$
  board_link jsonb := p_command->'boardSource';
  quick_placement boolean;
  quick_date date;
  linked_task portal_private.staff_duty_tasks%rowtype;$new$);
  definition := replace(definition,allowed_keys,$new$      case when p_command ? 'calendar' then array['calendar'] else array[]::text[] end ||
      case when p_command ? 'boardSource' then array['boardSource'] else array[]::text[] end)$new$);
  definition := replace(definition,create_begin,$new$  if operation = 'create' then
    if board_link is not null and not portal_private.staff_duty_board_link_valid(p_project,board_link,p_command->'structure'->'checklist') then
      raise exception using errcode='22023',message='staff_duty_board_source_unavailable';
    end if;
    quick_placement := coalesce(board_link->'quickPlacement' = 'true'::jsonb,false);
    quick_date := (p_command->>'dueOn')::date;
    if quick_placement and (quick_date is null or coalesce(jsonb_array_length(p_command->'structure'->'checklist'),0) <> 0) then
      raise exception using errcode='22023',message='staff_duty_invalid_schedule';
    end if;
    select * into target$new$);
  definition := replace(definition,receipt,$new$      project_id,title,assignee_id,assignee_name,assigned_by,assigned_by_name,assigned_at,due_on,shared_team,structure,calendar,
      board_source,date_presence$new$);
  definition := replace(definition,payload,$new$      p_command->'structure',calendar_settings,board_link,
      case when quick_placement then
        jsonb_build_array(jsonb_build_object('childIndex',null,'date',quick_date,'visible',true))
      else '[]'::jsonb end$new$);
  -- Every writer uses the project write lock. The partial unique index also
  -- protects the active source invariant if another authorized writer is added.
  if cardinality(string_to_array(definition,$old$    insert into portal_private.staff_duty_tasks ($old$)) <> 2 then
    raise exception 'Unexpected staff duty insert definition';
  end if;
  definition := replace(definition,$old$    insert into portal_private.staff_duty_tasks ($old$,$new$    if quick_placement then
      select * into linked_task from portal_private.staff_duty_tasks t
        where t.project_id=p_project and t.assignee_id=assignee and t.completed_at is null and t.deleted_at is null
          and t.board_source->'quickPlacement'='true'::jsonb
          and t.board_source->>'taskId'=board_link->>'taskId'
          and coalesce(t.board_source->>'itemId','')=coalesce(board_link->>'itemId','');
      if found then
        changed := portal_private.staff_duty_write_date_presence(linked_task,null,quick_date,true) <> linked_task.revision;
        insert into portal_private.staff_duty_requests
          (project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at)
          values (p_project,p_actor,p_request,linked_task.id,'create',fingerprint,changed,changed_at);
        return jsonb_build_object('id',linked_task.id);
      end if;
    end if;
    insert into portal_private.staff_duty_tasks ($new$);
  execute definition;
end;
$create_link$;

-- Child positions can change only through checklist insertion and deletion.
-- Update selected-date entries and published child IDs in the same statement
-- as the checklist, so a different child cannot take over an old exception.
do $checklist_links$
declare
  definition text := pg_get_functiondef('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  added constant text := $old$    after_value := child || jsonb_build_object('position',checklist_count+1);$old$;
  removed constant text := $old$      -- Preserve completions when an earlier unfinished subtask is removed.$old$;
  writeback constant text := $old$           completed_subtasks = completions,$old$;
begin
  if cardinality(string_to_array(definition,added)) <> 2
      or cardinality(string_to_array(definition,removed)) <> 2
      or cardinality(string_to_array(definition,writeback)) <> 2 then
    raise exception 'Unexpected staff duty checklist definition';
  end if;
  definition := replace(definition,added,added || $new$
    if task.board_source ? 'childItemIds' then
      task.board_source := jsonb_set(task.board_source,'{childItemIds}',(task.board_source->'childItemIds') || '[null]'::jsonb);
    end if;$new$);
  definition := replace(definition,removed,$new$      if task.board_source ? 'childItemIds' then
        task.board_source := jsonb_set(task.board_source,'{childItemIds}',(task.board_source->'childItemIds') - child_index);
      end if;
      select coalesce(jsonb_agg(
        case when (v.value->>'childIndex')::integer > child_index
          then jsonb_set(v.value,'{childIndex}',to_jsonb((v.value->>'childIndex')::integer - 1))
          else v.value end order by v.position
      ),'[]'::jsonb) into task.date_presence
      from jsonb_array_elements(task.date_presence) with ordinality v(value,position)
      where (v.value->>'childIndex')::integer is distinct from child_index;
$new$ || removed);
  definition := replace(definition,writeback,writeback || $new$
           date_presence = task.date_presence,
           board_source = task.board_source,$new$);
  execute definition;
end;
$checklist_links$;

-- Add fields to the already filtered duty row projection. Older clients
-- ignore them and can still perform their existing commands.
do $list_presence$
declare
  definition text := pg_get_functiondef('portal_private.staff_duty_list(uuid,uuid,text)'::regprocedure);
  anchor constant text := $old$    || case when t.calendar is null then '{}'::jsonb else jsonb_build_object('calendar',t.calendar) end$old$;
begin
  if cardinality(string_to_array(definition,anchor)) <> 2 then
    raise exception 'Unexpected staff duty list definition';
  end if;
  execute replace(definition,anchor,anchor || $new$
    || case when t.date_presence='[]'::jsonb then '{}'::jsonb else jsonb_build_object('datePresence',t.date_presence) end
    || case when t.board_source is null then '{}'::jsonb else jsonb_build_object('boardSource',t.board_source) end$new$);
end;
$list_presence$;

create or replace function public.portal_staff_duty_command_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb
) returns jsonb language sql volatile security invoker set search_path='' as $api$
  select case when p_command->>'op'='editDetails'
    then portal_private.staff_duty_edit_details(p_project_id,p_expected_actor_id,p_request_id,p_command)
    when p_command->>'op'='setSchedule'
    then portal_private.staff_duty_set_schedule(p_project_id,p_expected_actor_id,p_request_id,p_command)
    when p_command->>'op'='setDatePresence'
    then portal_private.staff_duty_set_date_presence(p_project_id,p_expected_actor_id,p_request_id,p_command)
    when p_command->>'op' in ('edit','addSubtask','renameSubtask','delete','completeSubtask','setCalendar')
    then portal_private.staff_duty_calendar_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
    else portal_private.staff_duty_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
  end;
$api$;

reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

begin;

-- An omitted child schedule inherits its parent. A saved object with null dates
-- explicitly leaves this child undated. Existing rows need no backfill.
create function portal_private.staff_duty_date_plan_valid(p_schedule jsonb)
returns boolean language sql immutable security invoker set search_path='' as $valid$
  select (
    portal_private.ops_keys(p_schedule,array['startOn','dueOn','recurring'] ||
      case when p_schedule ? 'repeat' then array['repeat'] else array[]::text[] end)
    and ((p_schedule->'startOn') = 'null'::jsonb or portal_private.ops_date(p_schedule->'startOn'))
    and ((p_schedule->'dueOn') = 'null'::jsonb or portal_private.ops_date(p_schedule->'dueOn'))
    and jsonb_typeof(p_schedule->'recurring') = 'boolean'
    and (p_schedule->>'startOn' is null or p_schedule->>'dueOn' is null or p_schedule->>'startOn' <= p_schedule->>'dueOn')
    and (not (p_schedule ? 'repeat') or (
      p_schedule->'recurring' = 'true'::jsonb and p_schedule->>'repeat' in ('daily','weekly','monthly')
      and (p_schedule->>'startOn' is not null or p_schedule->>'dueOn' is not null)
    ))
  ) is true;
$valid$;
revoke all on function portal_private.staff_duty_date_plan_valid(jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_date_plan_valid(jsonb) to portal_foundation_executor;

create or replace function portal_private.staff_duty_calendar_valid(p_calendar jsonb)
returns boolean language sql immutable security invoker set search_path='' as $calendar_valid$
  select case
    when p_calendar is null then true
    when jsonb_typeof(p_calendar) is distinct from 'object' then false
    else (
      p_calendar - array['startOn','importance','color','recurring','defaultColor','repeat'] = '{}'::jsonb
      and p_calendar ?& array['startOn','importance','color','recurring']
      and p_calendar->>'importance' in ('normal','high','low')
      and jsonb_typeof(p_calendar->'recurring') = 'boolean'
      and (p_calendar->'startOn' = 'null'::jsonb or portal_private.ops_date(p_calendar->'startOn'))
      and (p_calendar->'color' = 'null'::jsonb or (
        jsonb_typeof(p_calendar->'color') = 'string' and p_calendar->>'color' ~ '^#[0-9a-fA-F]{6}$'
      ))
      and (not (p_calendar ? 'defaultColor') or (
        jsonb_typeof(p_calendar->'defaultColor') = 'string' and p_calendar->>'defaultColor' ~ '^#[0-9a-fA-F]{6}$'
      ))
      and (not (p_calendar ? 'repeat') or (
        p_calendar->'recurring' = 'true'::jsonb and p_calendar->>'repeat' in ('daily','weekly','monthly')
      ))
    ) is true
  end;
$calendar_valid$;

alter table portal_private.staff_duty_tasks
  add constraint staff_duty_tasks_repeat_anchor_check check (
    calendar is null or not (calendar ? 'repeat') or due_on is not null or calendar->>'startOn' is not null
  );

-- Older date-edit callers can clear a due date without sending the calendar.
-- If that was the last date, the legacy repeat marker survives without cadence.
create function portal_private.staff_duty_clear_unanchored_repeat()
returns trigger language plpgsql security invoker set search_path='' as $anchor$
begin
  new.calendar := new.calendar - 'repeat';
  return new;
end;
$anchor$;
revoke all on function portal_private.staff_duty_clear_unanchored_repeat() from public,anon,authenticated,service_role;
create trigger staff_duty_clear_unanchored_repeat before update of due_on on portal_private.staff_duty_tasks
  for each row when (old.due_on is not null and new.due_on is null
    and new.calendar ? 'repeat' and new.calendar->>'startOn' is null)
  execute function portal_private.staff_duty_clear_unanchored_repeat();

create or replace function portal_private.staff_duty_structure_valid(p_structure jsonb)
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
        else c.item - array['title','workType','section','schedule'] <> '{}'::jsonb
          or (c.item ? 'section' and (
            jsonb_typeof(c.item->'section') is distinct from 'string'
            or char_length(c.item->>'section') not between 1 and 100
            or (c.item->>'section') ~ '^[[:space:]]*$|[[:cntrl:]]'
          ))
          or (c.item ? 'schedule' and not portal_private.staff_duty_date_plan_valid(c.item->'schedule'))
          or jsonb_typeof(c.item->'title') is distinct from 'string'
          or char_length(c.item->>'title') > 1000
          or (c.item->>'title') ~ '^[[:space:]]*$|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]'
          or ((c.item->'workType') = 'null'::jsonb or (c.item->>'workType') in ('primary','secondary')) is not true
      end
    )
  end;
$structure$;

alter table portal_private.staff_duty_requests
  drop constraint staff_duty_requests_operation_check,
  add constraint staff_duty_requests_operation_check check (operation in
    ('create','complete','edit','addSubtask','renameSubtask','delete','completeSubtask','attachWorkflow','setCalendar','editDetails','setSchedule'));

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Merge an older client's appearance edit after taking its original request
-- fingerprint. Identical retries keep matching the saved request receipt.
do $appearance$
declare
  definition text := pg_get_functiondef('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor constant text := $old$    if task.due_on < (calendar_settings->>'startOn')::date then$old$;
  addition constant text := $new$    if calendar_settings ? 'repeat' then
      if task.due_on is null and calendar_settings->>'startOn' is null then
        raise exception using errcode='22023',message='staff_duty_invalid_schedule';
      end if;
    elsif task.calendar ? 'repeat' and calendar_settings->'recurring' = 'true'::jsonb
      and (task.due_on is not null or calendar_settings->>'startOn' is not null) then
      calendar_settings := jsonb_set(calendar_settings,'{repeat}',task.calendar->'repeat');
    end if;
$new$;
begin
  if cardinality(string_to_array(definition,anchor)) <> 2 then
    raise exception 'Unexpected calendar command definition';
  end if;
  execute replace(definition,anchor,addition || anchor);
end;
$appearance$;

create function portal_private.staff_duty_set_schedule(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $schedule$
declare
  actor record;
  task portal_private.staff_duty_tasks%rowtype;
  prior portal_private.staff_duty_requests%rowtype;
  date_plan jsonb := p_command->'schedule';
  child_index integer;
  child jsonb;
  content jsonb;
  calendar_settings jsonb;
  next_due date;
  before_value jsonb;
  fingerprint bytea;
  next_revision integer;
  changed boolean;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_command->>'op' is distinct from 'setSchedule'
     or not portal_private.ops_keys(p_command,array['op','id','childIndex','schedule','expectedRevision'])
     or portal_private.ops_uuid(p_command->'id') is not true
     or portal_private.ops_integer(p_command->'expectedRevision',1,2147483646) is not true
     or (p_command->'childIndex' = 'null'::jsonb or portal_private.ops_integer(p_command->'childIndex',0,99)) is not true then
    raise exception using errcode='22023',message='staff_duty_invalid_command';
  end if;
  if not portal_private.staff_duty_date_plan_valid(date_plan) then
    raise exception using errcode='22023',message='staff_duty_invalid_schedule';
  end if;
  child_index := (p_command->>'childIndex')::numeric::integer;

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

  content := task.structure;
  calendar_settings := task.calendar;
  next_due := task.due_on;
  if child_index is null then
    before_value := jsonb_build_object('startOn',task.calendar->'startOn','dueOn',task.due_on,
      'recurring',coalesce((task.calendar->>'recurring')::boolean,false));
    if task.calendar ? 'repeat' then
      before_value := jsonb_set(before_value,'{repeat}',task.calendar->'repeat');
    end if;
    next_due := (date_plan->>'dueOn')::date;
    calendar_settings := coalesce(task.calendar - 'repeat',jsonb_build_object('importance','normal','color',null))
      || (date_plan - 'dueOn');
  else
    child := content->'checklist'->child_index;
    if child is null then
      raise exception using errcode='22023',message='staff_duty_invalid_structure';
    end if;
    if exists (
      select from jsonb_array_elements(task.completed_subtasks) as entry(value)
      where (entry.value->>'index')::integer=child_index
    ) then
      raise exception using errcode='22023',message='staff_duty_subtask_completed';
    end if;
    before_value := child->'schedule';
    content := jsonb_set(content,array['checklist',child_index::text,'schedule'],date_plan);
  end if;

  changed := before_value is distinct from date_plan;
  next_revision := task.revision;
  if changed then
    update portal_private.staff_duty_tasks t
      set due_on=next_due,calendar=calendar_settings,structure=content,revision=t.revision+1
      where t.project_id=p_project and t.id=task.id and t.revision=task.revision
        and t.completed_at is null and t.deleted_at is null
      returning t.revision into next_revision;
    if not found then
      raise exception using errcode='40001',message='staff_duty_revision_conflict';
    end if;
  end if;
  insert into portal_private.staff_duty_requests
    (project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at,change_details)
    values (p_project,p_actor,p_request,task.id,'setSchedule',fingerprint,changed,statement_timestamp(),
      jsonb_build_object('actorName',actor.name,'childIndex',child_index,
        'before',before_value,'after',date_plan,'revision',next_revision));
  return jsonb_build_object('id',task.id,'revision',next_revision);
end;
$schedule$;
revoke all on function portal_private.staff_duty_set_schedule(uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_set_schedule(uuid,uuid,uuid,jsonb) to authenticated;

create or replace function public.portal_staff_duty_command_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb
) returns jsonb language sql volatile security invoker set search_path='' as $api$
  select case when p_command->>'op'='editDetails'
    then portal_private.staff_duty_edit_details(p_project_id,p_expected_actor_id,p_request_id,p_command)
    when p_command->>'op'='setSchedule'
    then portal_private.staff_duty_set_schedule(p_project_id,p_expected_actor_id,p_request_id,p_command)
    when p_command->>'op' in ('edit','addSubtask','renameSubtask','delete','completeSubtask','setCalendar')
    then portal_private.staff_duty_calendar_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
    else portal_private.staff_duty_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
  end;
$api$;

reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

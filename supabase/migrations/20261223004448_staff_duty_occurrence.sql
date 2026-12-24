begin;

-- One timestamp per completed day. Preserve history across calendar edits,
-- final completion, reopening and trash recovery. Copies start empty.
alter table portal_private.staff_duty_tasks
  add column completed_occurrences jsonb not null default '{}'::jsonb
    check (jsonb_typeof(completed_occurrences)='object');
grant update(completed_occurrences) on portal_private.staff_duty_tasks to portal_foundation_executor;
alter table portal_private.staff_duty_requests drop constraint staff_duty_requests_operation_check,
  add constraint staff_duty_requests_operation_check check (operation in (
    'create','complete','edit','addSubtask','renameSubtask','delete','completeSubtask','attachWorkflow',
    'setCalendar','editDetails','setSchedule','setDatePresence','reopen','setOccurrenceDone'));

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('duty_day.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('duty_day.private_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
  if not has_schema_privilege('portal_foundation_executor','public','create') then
    perform set_config('duty_day.public_create','yes',true);
    grant create on schema public to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

create function portal_private.staff_duty_set_occurrence_done(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $day$
declare
  actor record;
  task portal_private.staff_duty_tasks%rowtype;
  prior portal_private.staff_duty_requests%rowtype;
  fingerprint bytea;
  day_ date; anchor_ date; visible_ boolean; checked_ boolean;
  next_revision integer;
begin
  -- The same actor and project write lock as the other calendar commands.
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_command->>'op' is distinct from 'setOccurrenceDone'
      or not portal_private.ops_keys(p_command,array['op','id','date','done','expectedRevision'])
      or portal_private.ops_uuid(p_command->'id') is not true
      or portal_private.ops_integer(p_command->'expectedRevision',1,2147483646) is not true
      or portal_private.ops_date(p_command->'date') is not true
      or jsonb_typeof(p_command->'done') is distinct from 'boolean' then
    raise exception using errcode='22023',message='staff_duty_invalid_command';
  end if;
  select * into task from portal_private.staff_duty_tasks t
    where (t.project_id,t.id,t.assignee_id)=(p_project,(p_command->>'id')::uuid,p_actor) and t.deleted_at is null;
  if not found then
    raise exception using errcode='42501',message='staff_duty_task_unavailable';
  end if;
  fingerprint:=sha256(convert_to(p_command::text,'UTF8'));
  select * into prior from portal_private.staff_duty_requests r
    where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
  if found then
    if prior.command_hash<>fingerprint then
      raise exception using errcode='40001',message='staff_duty_request_conflict';
    end if;
    return jsonb_build_object('id',prior.task_id,'revision',prior.change_details->'revision');
  end if;
  if task.revision<>(p_command->>'expectedRevision')::numeric::integer then
    raise exception using errcode='40001',message='staff_duty_revision_conflict';
  end if;
  if task.completed_at is not null then
    raise exception using errcode='22023',message='staff_duty_already_completed';
  end if;
  day_:=(p_command->>'date')::date;
  anchor_:=coalesce(task.due_on,(task.calendar->>'startOn')::date);
  checked_:=(p_command->>'done')::boolean;
  -- Only standalone dots. Timeline DOTs and checklists have their own checks.
  if (task.calendar->'recurring'='true'::jsonb and task.calendar->>'repeat' in ('daily','weekly','monthly')
      and (task.calendar->>'importance'='low' or (task.calendar->>'importance'='normal'
        and task.shared_team is null and coalesce((task.calendar->>'startOn')::date,anchor_)=anchor_))
      and anchor_ is not null and coalesce(jsonb_array_length(task.structure->'checklist'),0)=0) is not true
      or exists (select from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,task.id)) then
    raise exception using errcode='22023',message='staff_duty_occurrence_unavailable';
  end if;
  select (d->>'visible')::boolean into visible_ from jsonb_array_elements(task.date_presence) d
    where d->>'childIndex' is null and (d->>'date')::date=day_;
  if coalesce(visible_,day_=anchor_ or day_=(task.calendar->>'startOn')::date or
      (day_>anchor_ and coalesce(day_<=(task.calendar#>>'{repeatRule,until}')::date,true)
        and case task.calendar->>'repeat'
          when 'daily' then true
          when 'weekly' then (day_-anchor_)%7=0 or
            coalesce((task.calendar#>'{repeatRule,days}') @> jsonb_build_array(extract(isodow from day_)::int),false)
          when 'monthly' then extract(day from day_)=least(extract(day from anchor_),
            extract(day from date_trunc('month',day_)+interval '1 month - 1 day'))
          else false end)) is not true then
    raise exception using errcode='22023',message='staff_duty_occurrence_unavailable';
  end if;
  next_revision:=task.revision;
  if (task.completed_occurrences ? (p_command->>'date'))<>checked_ then
    update portal_private.staff_duty_tasks t
      set completed_occurrences=case when checked_
        then t.completed_occurrences||jsonb_build_object(p_command->>'date',statement_timestamp())
        else t.completed_occurrences-(p_command->>'date') end,revision=t.revision+1
      where (t.project_id,t.id,t.assignee_id,t.revision)=(p_project,task.id,p_actor,task.revision)
        and t.completed_at is null and t.deleted_at is null returning t.revision into next_revision;
    if not found then
      raise exception using errcode='40001',message='staff_duty_revision_conflict';
    end if;
  end if;
  insert into portal_private.staff_duty_requests
    (project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at,change_details)
    values(p_project,p_actor,p_request,task.id,'setOccurrenceDone',fingerprint,next_revision<>task.revision,
      statement_timestamp(),jsonb_build_object('actorName',actor.name,'date',day_,'done',checked_,'revision',next_revision));
  return jsonb_build_object('id',task.id,'revision',next_revision);
end;
$day$;
revoke all on function portal_private.staff_duty_set_occurrence_done(uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_set_occurrence_done(uuid,uuid,uuid,jsonb) to authenticated;

do $patch$
declare body text; needle text;
begin
  body:=pg_get_functiondef('portal_private.staff_duty_list(uuid,uuid,text)'::regprocedure);
  needle:=$old$|| case when t.date_presence='[]'::jsonb$old$;
  if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected duty list'; end if;
  execute replace(body,needle,$new$|| case when t.calendar ? 'repeat' and
    (t.calendar->>'importance'='low' or (t.calendar->>'importance'='normal' and t.shared_team is null
      and (t.due_on is null or coalesce((t.calendar->>'startOn')::date,t.due_on)=t.due_on))) and
    coalesce(jsonb_array_length(t.structure->'checklist'),0)=0 and not exists
      (select from portal_private.staff_workflow_cases wc where wc.project_id=t.project_id and wc.id=t.id)
    then jsonb_build_object('completedOccurrences',t.completed_occurrences) else '{}'::jsonb end
    $new$||needle);
  body:=pg_get_functiondef('public.portal_staff_duty_command_v1(uuid,uuid,uuid,jsonb)'::regprocedure);
  needle:=$old$when p_command->>'op'='setDatePresence'$old$;
  if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected duty command'; end if;
  execute replace(body,needle,$new$when p_command->>'op'='setOccurrenceDone'
    then portal_private.staff_duty_set_occurrence_done(p_project_id,p_expected_actor_id,p_request_id,p_command)
    $new$||needle);
end;
$patch$;
reset role;
do $leave$
begin
  if current_setting('duty_day.private_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('duty_day.public_create',true)='yes' then
    revoke create on schema public from portal_foundation_executor;
  end if;
  if current_setting('duty_day.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('duty_day.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
commit;

begin;

-- The server clock records each checked item on its own calendar day.
-- Legacy completions, workflow DOTs, and separately scheduled children are independent.
alter table portal_private.staff_duty_tasks
  add column occurrence_checks jsonb not null default '{}'::jsonb check(jsonb_typeof(occurrence_checks)='object');
grant update(occurrence_checks) on portal_private.staff_duty_tasks to portal_foundation_executor;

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

create function portal_private.staff_check_day_eligible(t portal_private.staff_duty_tasks)
returns boolean language sql stable security invoker set search_path='' set row_security=on as $eligible$
  select (t.calendar->'recurring'='true'::jsonb and t.calendar->>'repeat' in ('daily','weekly','monthly')
    and coalesce(t.due_on,(t.calendar->>'startOn')::date) is not null
    and (t.calendar->>'importance'='low' or (t.calendar->>'importance'='normal' and t.shared_team is null
      and (t.due_on is null or coalesce((t.calendar->>'startOn')::date,t.due_on)=t.due_on)))
    and not exists(select from jsonb_array_elements(t.structure->'checklist') c
      where c->>'childKind' is distinct from 'dot' or c ? 'schedule')
    and not exists(select from jsonb_array_elements(t.date_presence) x where x->>'childIndex' is not null)
    and not exists(select from portal_private.staff_workflow_cases wc where wc.project_id=t.project_id and wc.id=t.id)
  ) is true
$eligible$;
revoke all on function portal_private.staff_check_day_eligible(portal_private.staff_duty_tasks)
  from public,anon,authenticated,service_role;

create or replace function portal_private.staff_duty_set_occurrence_done(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $day$
declare
  actor record;
  task portal_private.staff_duty_tasks%rowtype;
  prior portal_private.staff_duty_requests%rowtype;
  fingerprint bytea;
  day_ date; anchor_ date; visible_ boolean; checked_ boolean;
  next_revision integer;
  item_ integer; count_ integer;
  checks_ jsonb; history_ jsonb; dates_ jsonb;
begin
  -- The same actor and project write lock as the other calendar commands.
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_command->>'op' is distinct from 'setOccurrenceDone'
      or not portal_private.ops_keys(p_command-'checkIndex',array['op','id','date','done','expectedRevision'])
      or (p_command ? 'checkIndex' and portal_private.ops_integer(p_command->'checkIndex',0,99) is not true)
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
  if not portal_private.staff_check_day_eligible(task) then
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
  history_:=task.occurrence_checks;
  dates_:=task.completed_occurrences;
  checks_:=coalesce(history_->(p_command->>'date'),'{}');
  count_:=coalesce(jsonb_array_length(task.structure->'checklist'),0);
  item_:=(p_command->>'checkIndex')::numeric::integer;
  if item_ is not null then
    if item_>=count_ or dates_ ? (p_command->>'date') then
      raise exception using errcode='22023',message='staff_duty_occurrence_unavailable';
    end if;
    if (checks_ ? item_::text)<>checked_ then
      checks_:=case when checked_ then checks_||jsonb_build_object(item_,statement_timestamp())
        else checks_-item_::text end;
      history_:=case when checks_='{}' then history_-(p_command->>'date')
        else history_||jsonb_build_object(p_command->>'date',checks_) end;
    end if;
  elsif (dates_ ? (p_command->>'date'))<>checked_ then
    if checked_ and exists(select from generate_series(0,count_-1) i where not (checks_ ? i::text)) then
      raise exception using errcode='22023',message='staff_duty_subtasks_required';
    end if;
    dates_:=case when checked_ then dates_||jsonb_build_object(p_command->>'date',statement_timestamp())
        else dates_-(p_command->>'date') end;
  end if;
  next_revision:=task.revision;
  if (dates_,history_) is distinct from (task.completed_occurrences,task.occurrence_checks) then
    update portal_private.staff_duty_tasks t
      set completed_occurrences=dates_,occurrence_checks=history_,revision=t.revision+1
      where (t.project_id,t.id,t.assignee_id,t.revision)=(p_project,task.id,p_actor,task.revision)
        and t.completed_at is null and t.deleted_at is null returning t.revision into next_revision;
    if not found then
      raise exception using errcode='40001',message='staff_duty_revision_conflict';
    end if;
  end if;
  insert into portal_private.staff_duty_requests
    (project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at,change_details)
    values(p_project,p_actor,p_request,task.id,'setOccurrenceDone',fingerprint,next_revision<>task.revision,
      statement_timestamp(),jsonb_build_object('actorName',actor.name,'date',day_,'done',checked_,'revision',next_revision)
      ||case when item_ is null then '{}'::jsonb else jsonb_build_object('checkIndex',item_) end);
  return jsonb_build_object('id',task.id,'revision',next_revision);
end;
$day$;

-- Indexes in checklist arrays shift on child deletion / undo. Keep each timestamp
-- with its original item, including untouched days to which the user returns.
create function portal_private.staff_check_day_shift(history jsonb, pos integer, restore jsonb)
returns jsonb language sql immutable security invoker set search_path='' as $shift$
  with originals as (
    select d.key as day, c.key::integer as idx, c.value as at_
    from jsonb_each(history) d, lateral jsonb_each(d.value) c
  ), shifted as (
    select day, case when idx<pos then idx when restore is null then idx-1 else idx+1 end as idx, at_
      from originals where restore is not null or idx<>pos
    union all
    select key, pos, value from jsonb_each(restore)
  ), grouped as (
    select day, jsonb_object_agg(idx,at_) as items from shifted group by day
  ) select coalesce(jsonb_object_agg(day,items),'{}') from grouped
$shift$;
revoke all on function portal_private.staff_check_day_shift(jsonb,integer,jsonb)
  from public,anon,authenticated,service_role;

do $patch$
declare body text; needle text; fix record;
begin
  for fix in select * from (values
  ('portal_private.staff_duty_list(uuid,uuid,text)',
    $old$|| case when t.calendar ? 'repeat' and
    (t.calendar->>'importance'='low' or (t.calendar->>'importance'='normal' and t.shared_team is null
      and (t.due_on is null or coalesce((t.calendar->>'startOn')::date,t.due_on)=t.due_on))) and
    coalesce(jsonb_array_length(t.structure->'checklist'),0)=0 and not exists
      (select from portal_private.staff_workflow_cases wc where wc.project_id=t.project_id and wc.id=t.id)
    then jsonb_build_object('completedOccurrences',t.completed_occurrences)$old$,
    $new$|| case when portal_private.staff_check_day_eligible(t)
    then jsonb_build_object('completedOccurrences',t.completed_occurrences,'occurrenceChecks',t.occurrence_checks)$new$),
  ('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)',
    $old$  completions := task.completed_subtasks;$old$,
    $new$  if operation='completeSubtask' and portal_private.staff_check_day_eligible(task) then
    raise exception using errcode='22023',message='staff_duty_occurrence_required';
  end if;
  completions := task.completed_subtasks;$new$),
  ('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)',
    $old$completed_subtasks = completions,$old$,
    $new$completed_subtasks = completions,
           occurrence_checks = case when operation='delete' and child_index is not null
             then portal_private.staff_check_day_shift(task.occurrence_checks,child_index,null)
             else task.occurrence_checks end,$new$),
  ('portal_private.staff_trash_capture_task(portal_private.staff_duty_tasks,uuid,integer,timestamp with time zone)',
    $old$'checklistAfter',(t.structure->'checklist')-p_index,$old$,
    $new$'checklistAfter',(t.structure->'checklist')-p_index,
      'checkDays',(select coalesce(jsonb_object_agg(key,value->p_index::text),'{}')
        from jsonb_each(t.occurrence_checks) where value ? p_index::text),$new$),
  ('public.portal_staff_duty_restore_v1(uuid,uuid,uuid)',
    $old$completed_subtasks=completions,$old$,
    $new$completed_subtasks=completions,
      occurrence_checks=portal_private.staff_check_day_shift(task.occurrence_checks,pos,coalesce(bin.payload->'checkDays','{}')),$new$)
  ) as changes(signature,before_,after_) loop
    body:=replace(pg_get_functiondef(fix.signature::regprocedure),chr(13),'');
    needle:=replace(fix.before_,chr(13),'');
    if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected body %',fix.signature; end if;
    execute replace(body,needle,fix.after_);
  end loop;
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

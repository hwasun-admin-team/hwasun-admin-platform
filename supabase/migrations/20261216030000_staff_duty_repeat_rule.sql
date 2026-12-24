begin;

-- Optional extra weekdays (ISO Mon=1) and an inclusive last day. The first
-- occurrence anchors the schedule. Individual date overrides remain independent.
create function portal_private.staff_repeat_rule_valid(plan jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $rule$
declare
  r jsonb := plan->'repeatRule';
  d jsonb := r->'days';
begin
  if r is null then return true; end if;
  if r='{}'::jsonb then return (plan->'recurring'='true'::jsonb) is true; end if;
  if jsonb_typeof(r) is distinct from 'object' or not (plan ? 'repeat') or
      r - array['days','until'] <> '{}'::jsonb then return false; end if;
  if r ? 'until' and (portal_private.ops_date(r->'until') is not true or
      r->>'until' < coalesce(plan->>'dueOn',plan->>'startOn')) then return false; end if;
  if d is null then return true; end if;
  if plan->>'repeat' is distinct from 'weekly' or jsonb_typeof(d) is distinct from 'array' then return false; end if;
  return jsonb_array_length(d) between 1 and 7
    and not exists (select from jsonb_array_elements(d) v where v::text !~ '^[1-7]$')
    and jsonb_array_length(d)=(select count(distinct v) from jsonb_array_elements(d) v);
end;
$rule$;
revoke all on function portal_private.staff_repeat_rule_valid(jsonb) from public, anon, authenticated, service_role;
grant execute on function portal_private.staff_repeat_rule_valid(jsonb) to portal_foundation_executor;

-- Extend the two existing allowlists without replacing checks added by other releases.
do $patch$
declare body text;
begin
  body := pg_get_functiondef('portal_private.staff_duty_calendar_valid(jsonb)'::regprocedure);
  if strpos(body,'p_calendar - array[')=0 then raise exception 'calendar validator has changed'; end if;
  execute replace(body,'p_calendar - array[', $v$portal_private.staff_repeat_rule_valid(p_calendar)
      and p_calendar - array['repeatRule',$v$);
  body := pg_get_functiondef('portal_private.staff_duty_date_plan_valid(jsonb)'::regprocedure);
  if strpos(body,'portal_private.ops_keys(p_schedule,array[')=0 then raise exception 'plan validator has changed'; end if;
  execute replace(body,'portal_private.ops_keys(p_schedule,array[',
    $v$portal_private.staff_repeat_rule_valid(p_schedule)
    and portal_private.ops_keys(p_schedule - 'repeatRule',array[$v$);
  body := pg_get_functiondef('portal_private.staff_duty_clear_unanchored_repeat()'::regprocedure);
  if strpos(body,$v$new.calendar - 'repeat'$v$)=0 then raise exception 'anchor trigger has changed'; end if;
  execute replace(body,$v$new.calendar - 'repeat'$v$,$v$new.calendar - 'repeat' - 'repeatRule'$v$);
end;
$patch$;

-- The first deadline is a column outside the parent calendar JSON.
alter table portal_private.staff_duty_tasks add constraint staff_duty_repeat_until_valid
  check (calendar#>>'{repeatRule,until}' is null or
    (calendar#>>'{repeatRule,until}')::date >= coalesce(due_on,(calendar->>'startOn')::date)) not valid;

-- Restore pre-existing grants exactly, including Supabase's non-settable
-- membership. Only replace definitions as their existing owner.
do $enter$
declare membership record;
begin
  select inherit_option, set_option into membership from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('duty_repeat.membership', case when membership.set_option then 'retain'
    when membership.set_option is false then 'restore' else 'absent' end, true);
  if membership.set_option is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not membership.set_option then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('duty_repeat.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;
do $patch$
declare body text;
begin
  body := pg_get_functiondef('portal_private.staff_duty_set_schedule(uuid,uuid,uuid,jsonb)'::regprocedure);
  if strpos(body,$v$task.calendar - 'repeat',$v$)=0 or strpos(body,$v$if task.calendar ? 'repeat' then$v$)=0
    then raise exception 'set schedule has changed'; end if;
  body := replace(body,$v$if task.calendar ? 'repeat' then$v$,$v$if task.calendar ? 'repeatRule' then
      before_value := jsonb_set(before_value,'{repeatRule}',task.calendar->'repeatRule');
    end if;
    if task.calendar ? 'repeat' then$v$);
  execute replace(body,$v$task.calendar - 'repeat',$v$,$v$task.calendar - 'repeat' - 'repeatRule',$v$);

  -- A missing rule from an older form means "unchanged". An explicit empty
  -- rule clears extras or switches back to manual placement. Never persist
  -- that marker when merging an edit.
  body := pg_get_functiondef('portal_private.staff_duty_merge_calendar(jsonb,jsonb)'::regprocedure);
  if strpos(body,$v$if result ? 'defaultColor' then$v$)=0 then raise exception 'calendar merge has changed'; end if;
  execute replace(body,$v$if result ? 'defaultColor' then$v$,$v$if desired->'repeatRule'='{}'::jsonb then
    result:=result-'repeatRule';
  elsif previous ? 'repeatRule' and not (desired ? 'repeatRule') and previous->>'repeat'=desired->>'repeat' then
    result:=jsonb_set(result,'{repeatRule}',previous->'repeatRule');
  end if;
  if result ? 'defaultColor' then$v$);

  body := pg_get_functiondef('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  if strpos(body,$v$jsonb_set(calendar_settings,'{repeat}',task.calendar->'repeat')$v$)=0
    or strpos(body,$v$elsif task.calendar ? 'repeat' and calendar_settings$v$)=0
    then raise exception 'calendar command has changed'; end if;
  body := replace(body,$v$elsif task.calendar ? 'repeat' and calendar_settings$v$,
    $v$elsif not (p_command->'calendar' ? 'repeatRule') and task.calendar ? 'repeat' and calendar_settings$v$);
  execute replace(body,$v$jsonb_set(calendar_settings,'{repeat}',task.calendar->'repeat')$v$,
    $v$jsonb_set(calendar_settings,'{repeat}',task.calendar->'repeat') ||
      case when task.calendar ? 'repeatRule' then jsonb_build_object('repeatRule',task.calendar->'repeatRule') else '{}'::jsonb end$v$);
  body := pg_get_functiondef('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)'::regprocedure);
  if strpos(body,$v$jsonb_set(next_cal,'{repeat}',task.calendar->'repeat')$v$)=0
    or strpos(body,$v$and not (next_cal ? 'repeat')$v$)=0
    then raise exception 'details command has changed'; end if;
  body := replace(body,$v$and not (next_cal ? 'repeat')$v$,
    $v$and not (next_cal ? 'repeat') and not (patch->'calendar' ? 'repeatRule')$v$);
  execute replace(body,$v$jsonb_set(next_cal,'{repeat}',task.calendar->'repeat')$v$,
    $v$jsonb_set(next_cal,'{repeat}',task.calendar->'repeat') ||
      case when task.calendar ? 'repeatRule' then jsonb_build_object('repeatRule',task.calendar->'repeatRule') else '{}'::jsonb end$v$);

  -- Match the client projection for task-map links and day-specific DOTs.
  -- Explicitly hidden/placed dates still take precedence over the automatic rule.
  body := pg_get_functiondef('portal_private.staff_map_resolve_node(uuid,uuid,text,boolean,text)'::regprocedure);
  if strpos(body,$v$(day_-anchor_)%7=0$v$)=0 or strpos(body,$v$and (plan->>'repeat'='daily'$v$)=0
    then raise exception 'map occurrence guard has changed'; end if;
  body := replace(body,$v$and (plan->>'repeat'='daily'$v$,
    $v$and coalesce(day_<=(plan#>>'{repeatRule,until}')::date,true) and (plan->>'repeat'='daily'$v$);
  execute replace(body,$v$(day_-anchor_)%7=0$v$,
    $v$((day_-anchor_)%7=0 or coalesce((plan#>'{repeatRule,days}') @> jsonb_build_array(extract(isodow from day_)::int),false))$v$);
  body := pg_get_functiondef('portal_private.staff_dot_occurrence_stage(uuid,uuid,uuid,jsonb)'::regprocedure);
  if strpos(body,$v$(day_-due_)%7=0$v$)=0 or strpos(body,$v$day_>due_ and case$v$)=0
    then raise exception 'dot occurrence guard has changed'; end if;
  body := replace(body,$v$day_>due_ and case$v$,
    $v$day_>due_ and coalesce(day_<=(calendar_#>>'{repeatRule,until}')::date,true) and case$v$);
  execute replace(body,$v$(day_-due_)%7=0$v$,
    $v$((day_-due_)%7=0 or coalesce((calendar_#>'{repeatRule,days}') @> jsonb_build_array(extract(isodow from day_)::int),false))$v$);
end;
$patch$;
reset role;
do $leave$
begin
  if current_setting('duty_repeat.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('duty_repeat.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('duty_repeat.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
commit;

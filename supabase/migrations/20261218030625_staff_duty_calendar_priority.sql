begin;

-- "importance" still drives the legacy band/DOT projection. An optional
-- priority records the user's explicit choice without rewriting old tasks.
do $validator$
declare
  body text := pg_get_functiondef('portal_private.staff_duty_calendar_valid(jsonb)'::regprocedure);
  anchor constant text := $old$p_calendar - array[$old$;
begin
  if cardinality(string_to_array(body,anchor)) <> 2 then
    raise exception 'Unexpected duty calendar validator';
  end if;
  execute replace(body,anchor,$new$(not (p_calendar ? 'priority') or (
        jsonb_typeof(p_calendar->'priority') = 'string' and p_calendar->>'priority' in ('high','normal','low')))
      and p_calendar - array['priority',$new$);
end;
$validator$;

-- Replace the existing private functions as their owner. Keep their ACLs
-- and restore any temporary membership/schema rights before commit.
do $enter$
declare
  may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('duty_priority.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('duty_priority.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

do $patch$
declare
  edit record;
  body text;
begin
  for edit in select * from (values
    -- setCalendar and editDetails share this merge. Omitted keys from
    -- older clients leave an explicit priority untouched.
    ('portal_private.staff_duty_merge_calendar(jsonb,jsonb)',
     $old$array['defaultColor','startTime','endTime','bandScope']$old$,
     $new$array['defaultColor','startTime','endTime','bandScope','priority']$new$),
    -- Copy whole duties only, not their unrelated individual stage/DOT leaves.
    ('portal_private.staff_map_register(uuid,uuid,uuid,text[],text,date,jsonb)',
     $old$if source.calendar ? 'bandScope' then task:=jsonb_set(task,'{calendar,bandScope}',source.calendar->'bandScope'); end if;$old$,
     $new$if source.calendar ? 'bandScope' then task:=jsonb_set(task,'{calendar,bandScope}',source.calendar->'bandScope'); end if;
      if source.calendar ? 'priority' then task:=jsonb_set(task,'{calendar,priority}',source.calendar->'priority'); end if;$new$)
  ) changes(signature,anchor,replacement) loop
    body:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(body,edit.anchor)) <> 2 then
      raise exception 'Unexpected duty calendar priority dependency: %', edit.signature;
    end if;
    execute replace(body,edit.anchor,edit.replacement);
  end loop;
end;
$patch$;

reset role;
do $leave$
begin
  if current_setting('duty_priority.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('duty_priority.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('duty_priority.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
commit;

begin;

-- The optional default belongs to the duty itself and is independent of its current color override.
create or replace function portal_private.staff_duty_calendar_valid(p_calendar jsonb)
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
  if p_calendar - array['startOn','importance','color','recurring','defaultColor'] <> '{}'::jsonb
     or not (p_calendar ?& array['startOn','importance','color','recurring'])
     or ((p_calendar->>'importance') in ('normal','high','low')) is not true
     or jsonb_typeof(p_calendar->'recurring') is distinct from 'boolean'
     or (p_calendar ? 'defaultColor' and (
          jsonb_typeof(p_calendar->'defaultColor') is distinct from 'string'
          or (p_calendar->>'defaultColor') !~ '^#[0-9a-fA-F]{6}$'))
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

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Keep the existing authorization, optimistic revision and idempotency rules.
-- Merge before computing the change receipt so an older client can resend
-- four-field settings without clearing the saved default or advancing revision.
do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)',
     $anchor$      calendar_settings := jsonb_set(calendar_settings,'{color}',$anchor$,
     $addition$      if calendar_settings ? 'defaultColor' then
        calendar_settings := jsonb_set(calendar_settings,'{defaultColor}',to_jsonb(upper(calendar_settings->>'defaultColor')));
      end if;
$addition$),
    ('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)',
     $anchor$    if task.due_on < (calendar_settings->>'startOn')::date then$anchor$,
     $addition$    if calendar_settings ? 'defaultColor' then
      calendar_settings := jsonb_set(calendar_settings,'{defaultColor}',to_jsonb(upper(calendar_settings->>'defaultColor')));
    elsif task.calendar ? 'defaultColor' then
      calendar_settings := jsonb_set(calendar_settings,'{defaultColor}',task.calendar->'defaultColor');
    end if;
$addition$)
  ) edits(signature,anchor,addition)
  loop
    definition := pg_get_functiondef(change.signature::regprocedure);
    if cardinality(string_to_array(definition,change.anchor)) <> 2 then
      raise exception 'Unexpected calendar command definition: %',change.signature;
    end if;
    execute replace(definition,change.anchor,change.addition || change.anchor);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

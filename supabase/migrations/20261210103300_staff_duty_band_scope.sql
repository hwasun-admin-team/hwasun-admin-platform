begin;

-- A calendar color category belongs to the task. Its value never determines
-- who may read the task or which team receives it.
do $band_scope$
declare
  body text := pg_get_functiondef('portal_private.staff_duty_calendar_valid(jsonb)'::regprocedure);
  anchor constant text := $old$p_calendar - array['startOn','importance','color','recurring','defaultColor','repeat','startTime','endTime'] = '{}'::jsonb$old$;
begin
  if cardinality(string_to_array(body,anchor))<>2 then
    raise exception 'Unexpected calendar validator';
  end if;
  execute replace(body,anchor,$new$p_calendar - array['startOn','importance','color','recurring','defaultColor','repeat','startTime','endTime','bandScope'] = '{}'::jsonb
      and (not (p_calendar ? 'bandScope') or p_calendar->'bandScope' = 'null'::jsonb
        or (jsonb_typeof(p_calendar->'bandScope') = 'string'
          and p_calendar->>'bandScope' in ('institution','administration','education','personal')))$new$);
end;
$band_scope$;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

do $compatibility$
declare
  edit record;
  body text;
begin
  for edit in select * from (values
    ('portal_private.staff_duty_merge_calendar(jsonb,jsonb)',
      $old$array['defaultColor','startTime','endTime']$old$,
      $new$array['defaultColor','startTime','endTime','bandScope']$new$),
    ('portal_private.staff_map_register(uuid,uuid,uuid,text[],text,date,jsonb)',
      $old$if source.calendar ? 'defaultColor' then task:=jsonb_set(task,'{calendar,defaultColor}',source.calendar->'defaultColor'); end if;$old$,
      $new$if source.calendar ? 'defaultColor' then task:=jsonb_set(task,'{calendar,defaultColor}',source.calendar->'defaultColor'); end if;
      if source.calendar ? 'bandScope' then task:=jsonb_set(task,'{calendar,bandScope}',source.calendar->'bandScope'); end if;$new$)
  ) edits(signature,anchor,replacement) loop
    body:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(body,edit.anchor))<>2 then
      raise exception 'Unexpected calendar band scope dependency: %',edit.signature;
    end if;
    execute replace(body,edit.anchor,edit.replacement);
  end loop;
end;
$compatibility$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

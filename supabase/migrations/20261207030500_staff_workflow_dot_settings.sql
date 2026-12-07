begin;

-- The shared plan validator accepts display settings on both case and template DOTs.
create or replace function portal_private.staff_workflow_timeline_valid(meta jsonb, plan boolean)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare
  children jsonb := meta->'subtasks';
  minutes_ numeric;
begin
  if jsonb_typeof(meta) is distinct from 'object' then return false; end if;
  if meta-array['estimatedMinutes','subtasks']<>'{}'::jsonb then return false; end if;
  if meta ? 'estimatedMinutes' and meta->'estimatedMinutes'<>'null'::jsonb then
    if jsonb_typeof(meta->'estimatedMinutes')<>'number' then return false; end if;
    minutes_ := (meta->>'estimatedMinutes')::numeric;
    if minutes_ not between 1 and 10080 or minutes_<>trunc(minutes_) then return false; end if;
  end if;
  if children is null then return true; end if;
  if jsonb_typeof(children) is distinct from 'array' then return false; end if;
  if jsonb_array_length(children)>20 then return false; end if;
  return not exists (
    select from jsonb_array_elements(children) x(c)
    where case when jsonb_typeof(c) is distinct from 'object' then true else
      c-array['key','title','important','done','evidenceHint','color','recurrence']<>'{}'::jsonb
      or jsonb_typeof(c->'key') is distinct from 'string' or c->>'key' !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
      or jsonb_typeof(c->'title') is distinct from 'string' or char_length(c->>'title') not between 1 and 200
      or c->>'title' ~ '^[[:space:]]*$|[[:cntrl:]]'
      or jsonb_typeof(c->'important') is distinct from 'boolean' or jsonb_typeof(c->'done') is distinct from 'boolean'
      or (c ? 'evidenceHint' and (jsonb_typeof(c->'evidenceHint') is distinct from 'string'
        or char_length(c->>'evidenceHint')>200 or c->>'evidenceHint' ~ '[[:cntrl:]]'))
      or (c ? 'color' and (jsonb_typeof(c->'color') is distinct from 'string' or c->>'color' !~ '^#[A-Fa-f0-9]{6}$'))
      or (c ? 'recurrence' and (jsonb_typeof(c->'recurrence') is distinct from 'string' or c->>'recurrence' not in ('once','repeat')))
      or (plan and c->'done'<>'false'::jsonb) end
  ) and (select count(distinct c->>'key') from jsonb_array_elements(children) x(c))=jsonb_array_length(children);
end;
$$;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Older clients omit newer fields when writing a complete stage. Only inherit
-- optional properties from the matching DOT, never its title or execution state.
create or replace function portal_private.staff_workflow_preserve_dot_hints(plan jsonb, previous jsonb)
returns jsonb language sql immutable security invoker set search_path = '' as $$
  select case when jsonb_typeof(plan->'subtasks') = 'array' then jsonb_set(plan, '{subtasks}', (
    select coalesce(jsonb_agg(
      jsonb_strip_nulls(jsonb_build_object('evidenceHint', prior.dot->'evidenceHint',
        'color', prior.dot->'color', 'recurrence', prior.dot->'recurrence')) || current.dot order by current.position
    ), '[]'::jsonb)
    from jsonb_array_elements(plan->'subtasks') with ordinality as current(dot, position)
    left join jsonb_array_elements(previous->'subtasks') as prior(dot)
      on prior.dot->>'key' = current.dot->>'key'
  )) else plan end
$$;

do $migration$
declare
  change record;
  body text;
begin
  for change in select * from (values
    ('portal_private.staff_map_overview_mode(uuid,uuid,boolean)',
      $old$'important',d.item->'important','materialCount'$old$,
      $new$'important',d.item->'important','color',d.item->'color','recurrence',d.item->'recurrence','materialCount'$new$),
    ('portal_private.staff_workflow_from_procedure(uuid,uuid,uuid,jsonb)',
      $old$from jsonb_array_elements(case when published.middle_title is null then published.steps else p_command->'steps' end) with ordinality$old$,
      $new$from jsonb_array_elements(case when published.middle_title is null then published.steps else (
        select jsonb_agg(portal_private.staff_workflow_preserve_dot_hints(current.step, prior.step) order by current.position)
        from jsonb_array_elements(p_command->'steps') with ordinality current(step,position)
        left join jsonb_array_elements(published.steps) prior(step) on prior.step->>'key'=current.step->>'key'
      ) end) with ordinality$new$)
  ) edits(target, anchor, replacement) loop
    body := pg_get_functiondef(change.target::regprocedure);
    if cardinality(string_to_array(body, change.anchor)) <> 2 then raise exception 'Unexpected definition of %',change.target; end if;
    execute replace(body, change.anchor, change.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

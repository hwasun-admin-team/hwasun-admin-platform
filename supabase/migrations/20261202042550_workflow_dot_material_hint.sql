begin;

-- Existing timeline plans retain their keys and submit via the same authorized case command.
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
      c-array['key','title','important','done','evidenceHint']<>'{}'::jsonb
      or jsonb_typeof(c->'key') is distinct from 'string' or c->>'key' !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
      or jsonb_typeof(c->'title') is distinct from 'string' or char_length(c->>'title') not between 1 and 200
      or c->>'title' ~ '^[[:space:]]*$|[[:cntrl:]]'
      or jsonb_typeof(c->'important') is distinct from 'boolean' or jsonb_typeof(c->'done') is distinct from 'boolean'
      or (c ? 'evidenceHint' and (jsonb_typeof(c->'evidenceHint') is distinct from 'string'
        or char_length(c->>'evidenceHint')>200 or c->>'evidenceHint' ~ '[[:cntrl:]]'))
      or (plan and c->'done'<>'false'::jsonb) end
  ) and (select count(distinct c->>'key') from jsonb_array_elements(children) x(c))=jsonb_array_length(children);
end;
$$;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- An older client rewrites the subtask array without evidenceHint. Inherit
-- requirements only for retained keys; an explicit empty string clears one.
create function portal_private.staff_workflow_preserve_dot_hints(plan jsonb, previous jsonb)
returns jsonb language sql immutable security invoker set search_path = '' as $$
  select case when jsonb_typeof(plan->'subtasks') = 'array' then jsonb_set(plan, '{subtasks}', (
    select coalesce(jsonb_agg(
      case when prior.dot ? 'evidenceHint' and not current.dot ? 'evidenceHint'
        then current.dot || jsonb_build_object('evidenceHint', prior.dot->'evidenceHint')
        else current.dot end order by current.position
    ), '[]'::jsonb)
    from jsonb_array_elements(plan->'subtasks') with ordinality as current(dot, position)
    left join jsonb_array_elements(previous->'subtasks') as prior(dot)
      on prior.dot->>'key' = current.dot->>'key'
  )) else plan end
$$;
revoke all on function portal_private.staff_workflow_preserve_dot_hints(jsonb,jsonb) from public, anon, authenticated, service_role;

do $migration$
declare
  change record;
  body text;
begin
  for change in select * from (values
    ('portal_private.staff_workflow_edit_timeline(uuid,uuid,uuid,jsonb)',
     '      update portal_private.staff_workflow_steps set title=title_,timeline=meta',
     '      meta := portal_private.staff_workflow_preserve_dot_hints(meta,stage.timeline);' || chr(10) ||
     '      update portal_private.staff_workflow_steps set title=title_,timeline=meta'),
    ('portal_private.staff_workflow_merge_plan(jsonb,jsonb)',
     'coalesce(old.meta,''{}''::jsonb)||n.step order by n.pos',
     'portal_private.staff_workflow_preserve_dot_hints(coalesce(old.meta,''{}''::jsonb)||n.step, old.meta) order by n.pos')
  ) as edits(target, anchor, replacement) loop
    body := pg_get_functiondef(change.target::regprocedure);
    if cardinality(string_to_array(body,change.anchor)) <> 2 then
      raise exception 'Unexpected definition of %', change.target;
    end if;
    execute replace(body,change.anchor,change.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

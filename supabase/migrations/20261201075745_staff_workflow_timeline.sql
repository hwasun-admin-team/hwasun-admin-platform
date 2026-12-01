begin;

-- Live cases and procedure templates share the same step metadata. Templates
-- describe future work, so completion flags cannot be carried into them.
create function portal_private.staff_workflow_timeline_valid(meta jsonb, plan boolean)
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
      c-array['key','title','important','done']<>'{}'::jsonb
      or jsonb_typeof(c->'key') is distinct from 'string' or c->>'key' !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
      or jsonb_typeof(c->'title') is distinct from 'string' or char_length(c->>'title') not between 1 and 200
      or c->>'title' ~ '^[[:space:]]*$|[[:cntrl:]]'
      or jsonb_typeof(c->'important') is distinct from 'boolean' or jsonb_typeof(c->'done') is distinct from 'boolean'
      or (plan and c->'done'<>'false'::jsonb) end
  ) and (select count(distinct c->>'key') from jsonb_array_elements(children) x(c))=jsonb_array_length(children);
end;
$$;
revoke all on function portal_private.staff_workflow_timeline_valid(jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_timeline_valid(jsonb,boolean) to portal_foundation_executor;

alter table portal_private.staff_workflow_steps add column timeline jsonb not null default '{}'::jsonb
  check (portal_private.staff_workflow_timeline_valid(timeline,false));
alter table portal_private.staff_workflow_events
  add column timeline_change jsonb,
  drop constraint staff_workflow_events_action_check,
  add constraint staff_workflow_events_action_check check (action in ('create','step','approveSkip','finish','editTimeline')),
  add check ((action='editTimeline')=(timeline_change is not null));
grant update (position,title,timeline) on portal_private.staff_workflow_steps to portal_foundation_executor;
grant delete on portal_private.staff_workflow_steps to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- When an older client omits a new field, inherit it from the same stable
-- step key. An explicit null estimate or empty subtask array clears that field.
create function portal_private.staff_workflow_merge_plan(steps jsonb,source_steps jsonb)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select case when jsonb_typeof(steps)='array' then (
    select coalesce(jsonb_agg(coalesce(old.meta,'{}'::jsonb)||n.step order by n.pos),'[]'::jsonb)
    from jsonb_array_elements(steps) with ordinality n(step,pos)
    left join lateral (
      select (s-'subtasks'-array['key','title','requirement','hint'])
        || case when s ? 'subtasks' then jsonb_build_object('subtasks',(
          select coalesce(jsonb_agg(c||jsonb_build_object('done',false) order by ord),'[]'::jsonb)
          from jsonb_array_elements(s->'subtasks') with ordinality child(c,ord)
        )) else '{}'::jsonb end as meta
      from jsonb_array_elements(source_steps) old(s) where s->>'key'=n.step->>'key'
    ) old on true
  ) end;
$$;
revoke all on function portal_private.staff_workflow_merge_plan(jsonb,jsonb) from public,anon,authenticated,service_role;

create function portal_private.staff_workflow_edit_timeline(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  scope record;
  op text := p_command->>'action';
  target uuid;
  step_id text := p_command->>'stepKey';
  title_ text := btrim(p_command->>'title');
  meta jsonb := p_command-array['op','id','expectedRevision','action','stepKey','title'];
  prior portal_private.staff_workflow_events%rowtype;
  stage portal_private.staff_workflow_steps%rowtype;
  before_ jsonb;
  after_ jsonb;
  next_rev integer;
  fingerprint bytea := sha256(convert_to(p_command::text,'UTF8'));
  recorded timestamptz := statement_timestamp();
  stage_count integer;
  later integer;
begin
  -- staff_duty_actor(..., true) acquires the project's exclusive transaction
  -- advisory lock before reading any receipt, including for concurrent retries.
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_command->>'op' is distinct from 'editTimeline' or op not in ('add','update','remove') or op is null
    or portal_private.ops_uuid(p_command->'id') is not true or portal_private.ops_integer(p_command->'expectedRevision',1,2147483646) is not true
    or jsonb_typeof(p_command->'stepKey') is distinct from 'string' or step_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
    or not portal_private.ops_keys(p_command,array['op','id','expectedRevision','action','stepKey'] ||
      case when op='remove' then array[]::text[] else array['title','estimatedMinutes','subtasks'] end) then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  if op<>'remove' and (portal_private.ops_text(p_command->'title',200,true) is not true or title_ ~ '^[[:space:]]*$|[[:cntrl:]]'
    or not portal_private.staff_workflow_timeline_valid(meta,false)) then
    raise exception using errcode='22023',message='staff_workflow_invalid_steps';
  end if;
  target := (p_command->>'id')::uuid;
  select * into prior from portal_private.staff_workflow_events e
    where (e.project_id,e.actor_id,e.request_id)=(p_project,p_actor,p_request);
  if found then
    if prior.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    perform portal_private.staff_workflow_scope(p_project,p_actor,target,false);
    return jsonb_build_object('id',target,'revision',prior.revision);
  end if;
  select * into strict scope from portal_private.staff_workflow_scope(p_project,p_actor,target,true);
  if not scope.can_edit then raise exception using errcode='42501',message='staff_workflow_assignee_required'; end if;
  if scope.revision<>(p_command->>'expectedRevision')::numeric::integer then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  select * into stage from portal_private.staff_workflow_steps s
    where (s.project_id,s.case_id,s.step_key)=(p_project,target,step_id);
  select count(*) into stage_count from portal_private.staff_workflow_steps s where (s.project_id,s.case_id)=(p_project,target);
  if op='add' then
    if stage.step_key is not null or stage_count>=30 or exists (select from portal_private.staff_workflow_events e where
      (e.project_id,e.case_id)=(p_project,target) and e.timeline_change->>'action'='remove' and e.timeline_change->>'stepKey'=step_id) then
      raise exception using errcode='22023',message='staff_workflow_invalid_steps';
    end if;
    insert into portal_private.staff_workflow_steps(project_id,case_id,step_key,position,title,requirement,timeline)
      values(p_project,target,step_id,stage_count+1,title_,'optional',meta);
  else
    if stage.step_key is null then raise exception using errcode='22023',message='staff_workflow_invalid_steps'; end if;
    before_ := stage.timeline||jsonb_build_object('title',stage.title);
    if op='update' then
      update portal_private.staff_workflow_steps set title=title_,timeline=meta
        where (project_id,case_id,step_key)=(p_project,target,step_id);
    else
      if stage_count<=1 or stage.requirement='required' or stage.status<>'pending' or stage.note<>'' or stage.follow_up_on is not null
        or exists (select from jsonb_array_elements(stage.timeline->'subtasks') x(c) where c->>'done'='true')
        or exists (select from portal_private.staff_workflow_events e where (e.project_id,e.case_id,e.step_key)=(p_project,target,step_id))
        or exists (select from portal_private.staff_workflow_files f where (f.project_id,f.case_id,f.step_key)=(p_project,target,step_id)) then
        raise exception using errcode='22023',message='staff_workflow_timeline_protected';
      end if;
      delete from portal_private.staff_workflow_steps where (project_id,case_id,step_key)=(p_project,target,step_id);
      -- Compact in ascending order to satisfy the immediate unique position constraint.
      for later in select s.position from portal_private.staff_workflow_steps s
        where (s.project_id,s.case_id)=(p_project,target) and s.position>stage.position order by s.position
      loop
        update portal_private.staff_workflow_steps set position=later-1 where (project_id,case_id,position)=(p_project,target,later);
      end loop;
    end if;
  end if;
  if op<>'remove' then after_ := meta||jsonb_build_object('title',title_); end if;
  next_rev := scope.revision+1;
  update portal_private.staff_workflow_cases set revision=next_rev,updated_at=recorded where (project_id,id)=(p_project,target);
  -- Structural events retain the key as an audit snapshot. Operational
  -- records and file reservations retain their original foreign keys.
  insert into portal_private.staff_workflow_events(project_id,case_id,actor_id,actor_name,request_id,command_hash,
    action,note,revision,recorded_at,timeline_change) values(p_project,target,p_actor,actor.name,p_request,fingerprint,
    'editTimeline',(case op when 'add' then '단계 추가' when 'update' then '단계 수정' else '단계 제거' end)||' · '||coalesce(title_,stage.title),
    next_rev,recorded,jsonb_build_object('action',op,'stepKey',step_id,'before',before_,'after',after_));
  return jsonb_build_object('id',target,'revision',next_rev);
end;
$$;
revoke all on function portal_private.staff_workflow_edit_timeline(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_edit_timeline(uuid,uuid,uuid,jsonb) to authenticated;

-- Extend the established command, template and read paths in place. Each
-- replacement has exactly one checked anchor and keeps the existing grants.
do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
     $src$where not portal_private.ops_keys(s.value,array['key','title','requirement'])$src$,
     $dst$where case when jsonb_typeof(s.value) is distinct from 'object' then true else
         not portal_private.ops_keys(s.value-array['estimatedMinutes','subtasks'],array['key','title','requirement'])
         or not portal_private.staff_workflow_timeline_valid(s.value-array['key','title','requirement'],true) end$dst$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
     $src$      if p_command->>'mode' = 'repeat' then$src$,
     $dst$      select portal_private.staff_workflow_merge_plan(steps,coalesce(jsonb_agg(s.timeline||jsonb_build_object('key',s.step_key)),'[]'::jsonb))
        into steps from portal_private.staff_workflow_steps s where s.project_id=p_project and s.case_id=source_id;
      if p_command->>'mode' = 'repeat' then$dst$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
     $src$(project_id,case_id,step_key,position,title,requirement)
      select p_project,target,s.value->>'key',s.ordinality,s.value->>'title',s.value->>'requirement'$src$,
     $dst$(project_id,case_id,step_key,position,title,requirement,timeline)
      select p_project,target,s.value->>'key',s.ordinality,s.value->>'title',s.value->>'requirement',s.value-array['key','title','requirement']$dst$),
    ('portal_private.staff_workflow_procedure_save(uuid,uuid,jsonb)',
     $src$where not (portal_private.ops_keys(s,array['key','title','requirement'])
            or portal_private.ops_keys(s,array['key','title','requirement','hint']))$src$,
     $dst$where case when jsonb_typeof(s) is distinct from 'object' then true else
        not portal_private.ops_keys(s-array['estimatedMinutes','subtasks','hint'],array['key','title','requirement'])
        or not portal_private.staff_workflow_timeline_valid(s-array['key','title','requirement','hint'],true) end$dst$),
    ('portal_private.staff_workflow_procedure_save(uuid,uuid,jsonb)',
     $src$    -- A lost response may be retried$src$,
     $dst$    steps_ := portal_private.staff_workflow_merge_plan(steps_,published.steps);
    -- A lost response may be retried$dst$),
    ('portal_private.staff_workflow_from_procedure(uuid,uuid,uuid,jsonb)',
     $src$published.steps is distinct from p_command->'steps'$src$,
     $dst$published.steps is distinct from portal_private.staff_workflow_merge_plan(p_command->'steps',published.steps)$dst$),
    ('portal_private.staff_workflow_from_procedure(uuid,uuid,uuid,jsonb)',
     $src$(project_id,case_id,step_key,position,title,requirement,hint)
    select p_project,target,s->>'key',ord,s->>'title',s->>'requirement',s->>'hint'$src$,
     $dst$(project_id,case_id,step_key,position,title,requirement,hint,timeline)
    select p_project,target,s->>'key',ord,s->>'title',s->>'requirement',s->>'hint',s-array['key','title','requirement','hint']$dst$),
    ('portal_private.staff_workflow_attach(uuid,uuid,uuid,jsonb)',
     $src$(project_id,case_id,step_key,position,title,requirement,hint)
      select p_project,target,s->>'key',n,s->>'title',s->>'requirement',s->>'hint'$src$,
     $dst$(project_id,case_id,step_key,position,title,requirement,hint,timeline)
      select p_project,target,s->>'key',n,s->>'title',s->>'requirement',s->>'hint',s-array['key','title','requirement','hint']$dst$),
    ('portal_private.staff_workflow_get(uuid,uuid,uuid)',
     $src$) || jsonb_strip_nulls(jsonb_build_object('hint',s.hint)) order by s.position$src$,
     $dst$) || jsonb_strip_nulls(jsonb_build_object('hint',s.hint) || s.timeline) order by s.position$dst$),
    ('portal_private.staff_workflow_get(uuid,uuid,uuid)',
     $src$'stepKey',e.step_key,'note'$src$,
     $dst$'stepKey',coalesce(e.step_key,e.timeline_change->>'stepKey'),'note'$dst$),
    ('public.portal_staff_workflow_command_v1(uuid,uuid,uuid,jsonb)',
     $src$  if p_command->>'op'='attach' then$src$,
     $dst$  if p_command->>'op'='editTimeline' then
    return portal_private.staff_workflow_edit_timeline(p_project_id,p_expected_actor_id,p_request_id,p_command);
  elsif p_command->>'op'='attach' then$dst$)
  ) edits(signature,anchor,replacement)
  loop
    definition := pg_get_functiondef(change.signature::regprocedure);
    if cardinality(string_to_array(definition,change.anchor))<>2 then
      raise exception 'Unexpected timeline function definition: %',change.signature;
    end if;
    execute replace(definition,change.anchor,change.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

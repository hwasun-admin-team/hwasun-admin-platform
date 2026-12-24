begin;

-- Remember only the checks made by this particular manual completion.
-- Existing completed stages and individual checks require no backfill.
alter table portal_private.staff_workflow_steps add column stage_checked_keys text[];
alter table portal_private.staff_workflow_dot_plans add column checked_with_stage boolean not null default false;
grant update(stage_checked_keys) on portal_private.staff_workflow_steps to portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
grant trigger on portal_private.staff_workflow_steps to portal_foundation_executor;
set local role portal_foundation_executor;

-- Only the existing actor-checked, revision-locked step command writes both
-- columns together. Naming timeline also invokes the usual DOT plan sync.
do $patch$
declare
  def text := pg_get_functiondef('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor text := 'set status = new_status,note = note_text,follow_up_on = follow_up,dot_completion_origin = null';
begin
  if cardinality(string_to_array(def,anchor))<>2 then raise exception 'Unexpected staff workflow step command'; end if;
  execute replace(def,anchor,anchor || ',timeline = timeline');
end;
$patch$;

create function portal_private.staff_workflow_stage_checks()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare
  keys_ text[];
  dots jsonb := new.timeline->'subtasks';
begin
  -- Individual checks continue to drive the automatic completion marker.
  if new.dot_completion_origin is not null or old.dot_completion_origin is not null then return new; end if;
  if old.status<>'done' and new.status='done' and old.timeline is not distinct from new.timeline then
    select array_agg(d->>'key') into keys_ from jsonb_array_elements(dots) d
      where d->'done' is distinct from 'true'::jsonb;
    new.stage_checked_keys := keys_;
  elsif old.stage_checked_keys is not null and new.status<>'done' then
    keys_ := old.stage_checked_keys;
    new.stage_checked_keys := null;
  elsif old.stage_checked_keys is not null and old.timeline is distinct from new.timeline then
    -- Respect independent edits and removals made since this stage was checked.
    select array_agg(d->>'key') into new.stage_checked_keys from jsonb_array_elements(dots) d
      where d->>'key'=any(old.stage_checked_keys) and d->'done'='true'::jsonb;
  end if;
  if keys_ is not null then
    select jsonb_agg(case when d->>'key'=any(keys_) then jsonb_set(d,'{done}',to_jsonb(new.status='done'))
        else d end order by pos) into dots from jsonb_array_elements(dots) with ordinality x(d,pos);
    new.timeline := jsonb_set(new.timeline,'{subtasks}',dots);
  end if;
  return new;
end;
$$;
revoke all on function portal_private.staff_workflow_stage_checks() from public,anon,authenticated,service_role;
create trigger staff_workflow_stage_checks before update of status,timeline on portal_private.staff_workflow_steps
  for each row when (old.status is distinct from new.status or old.stage_checked_keys is not null)
  execute function portal_private.staff_workflow_stage_checks();

-- A stage-wide request gets one completion. An explicit DOT request still
-- gets the matching check, even when it was made by the stage action.
create or replace function portal_private.staff_help_step_checks()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare change_ record;
begin
  if not exists(select from portal_private.staff_workflow_stage_help h
    where (h.project_id,h.case_id,h.step_key)=(new.project_id,new.case_id,new.step_key)) then return new; end if;
  if (old.status='done')<>(new.status='done') and new.dot_completion_origin is null then
    perform portal_private.staff_help_check_changed(new.project_id,new.case_id,new.step_key,'step',null,null,new.title,new.status='done');
  end if;
  if old.timeline->'subtasks' is distinct from new.timeline->'subtasks' then
    for change_ in
      select prev.key,nxt->>'title' as title,coalesce(nxt->'done'='true'::jsonb,false) as checked
      from jsonb_each(portal_private.staff_workflow_dot_flags(old.timeline->'subtasks')) prev
      left join jsonb_array_elements(new.timeline->'subtasks') nxt on nxt->>'key'=prev.key
      where (prev.value='true'::jsonb)<>coalesce(nxt->'done'='true'::jsonb,false)
    loop
      if old.status<>'done' and new.status='done' and change_.key=any(new.stage_checked_keys) then
        insert into portal_private.staff_help_completions(project_id,help_id,kind,dot_key,title)
        select h.project_id,h.id,'dot',change_.key,change_.title from portal_private.staff_workflow_stage_help h
          where (h.project_id,h.case_id,h.step_key,h.dot_key)=(new.project_id,new.case_id,new.step_key,change_.key)
            and h.recipient_id=portal_private.foundation_actor() and h.state='requested'
        on conflict do nothing;
      else
        perform portal_private.staff_help_check_changed(new.project_id,new.case_id,new.step_key,'dot',change_.key,null,change_.title,change_.checked);
      end if;
    end loop;
  end if;
  return new;
end;
$$;

-- A selected repeat date has its own checklist. Do not change the shared
-- stage, another occurrence, or the assignment and evidence on existing rows.
create function portal_private.staff_dot_occurrence_stage(
  p_project uuid,p_actor uuid,p_request uuid,cmd jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare
  scope_ record;
  source_ uuid;
  step_ text := cmd->>'stepKey';
  day_ date;
  checked_ boolean;
  dots_ jsonb;
  hash_ bytea := sha256(convert_to(jsonb_build_array('dotPlan',cmd)::text,'UTF8'));
  prior_ portal_private.staff_workflow_flow_receipts;
  versions_ jsonb;
  missing_ jsonb;
  calendar_ jsonb;
  due_ date;
  start_ date;
  visible_ boolean;
begin
  if p_request is null or not portal_private.ops_keys(cmd,array['op','caseId','stepKey','occurrenceOn','expectedRevision','done','revisions'])
    or portal_private.ops_uuid(cmd->'caseId') is not true or portal_private.ops_text(cmd->'stepKey',64,true) is not true
    or portal_private.ops_date(cmd->'occurrenceOn') is not true or jsonb_typeof(cmd->'done') is distinct from 'boolean'
    or jsonb_typeof(cmd->'revisions') is distinct from 'object'
    or portal_private.ops_integer(cmd->'expectedRevision',1,2147483646) is not true then
    raise exception using errcode='22023',message='staff_dot_plan_invalid';
  end if;
  source_:=(cmd->>'caseId')::uuid;
  day_:=(cmd->>'occurrenceOn')::date;
  checked_:=(cmd->>'done')::boolean;
  select * into strict scope_ from portal_private.staff_workflow_scope(p_project,p_actor,source_,true);
  if not scope_.can_edit then raise exception using errcode='42501',message='staff_workflow_action_forbidden'; end if;
  select * into prior_ from portal_private.staff_workflow_flow_receipts
    where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if prior_.command_hash<>hash_ then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return jsonb_build_object('id',prior_.result_id);
  end if;
  select s.timeline->'subtasks',t.calendar,coalesce(t.due_on,(t.calendar->>'startOn')::date),
    coalesce((t.calendar->>'startOn')::date,t.due_on),
    (select (d->>'visible')::boolean from jsonb_array_elements(t.date_presence) d
      where d->>'childIndex' is null and (d->>'date')::date=day_)
    into dots_,calendar_,due_,start_,visible_ from portal_private.staff_workflow_steps s
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(s.project_id,s.case_id)
    where (s.project_id,s.case_id,s.step_key)=(p_project,source_,step_) and t.completed_at is null and t.deleted_at is null
      and s.status not in ('skipped','not_applicable');
  if coalesce(jsonb_array_length(dots_),0)=0 then raise exception using errcode='22023',message='staff_dot_plan_locked'; end if;
  -- A repeat may also have an explicitly placed or hidden day. An ordinary
  -- plan without an occurrence must never be changed through this route.
  if calendar_->'recurring' is distinct from 'true'::jsonb or coalesce(visible_,
    day_ between start_ and due_ or (day_>due_ and case calendar_->>'repeat'
      when 'daily' then true
      when 'weekly' then (day_-due_)%7=0
      when 'monthly' then extract(day from day_)=least(extract(day from due_),
        extract(day from date_trunc('month',day_::timestamp)+interval '1 month - 1 day'))
      else false end),false) is not true then
    raise exception using errcode='22023',message='staff_dot_plan_occurrence';
  end if;
  select coalesce(jsonb_object_agg(p.id::text,p.revision),'{}') into versions_
    from portal_private.staff_workflow_dot_plans p
    where (p.project_id,p.case_id,p.step_key,p.occurrence_on)=(p_project,source_,step_,day_);
  if scope_.revision<>(cmd->>'expectedRevision')::integer or versions_<>cmd->'revisions' then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  if checked_ then
    -- Reuse the ordinary plan creation guards, including repeat eligibility.
    for missing_ in select d from jsonb_array_elements(dots_) d where not exists(
      select from portal_private.staff_workflow_dot_plans p where
        (p.project_id,p.case_id,p.step_key,p.dot_key,p.occurrence_on)=(p_project,source_,step_,d->>'key',day_)
    ) loop
      perform portal_private.staff_dot_plan_change(p_project,p_actor,gen_random_uuid(),jsonb_build_object(
        'op','save','caseId',source_,'stepKey',step_,'dotKey',missing_->>'key','occurrenceOn',day_,
        'expectedRevision',0,'startOn',null,'dueOn',null,'assigneeId',null,'note','','sharedFileIds','[]'::jsonb));
    end loop;
  end if;
  update portal_private.staff_workflow_dot_plans p
    set occurrence_done=checked_,checked_with_stage=checked_,revision=p.revision+1
    where (p.project_id,p.case_id,p.step_key,p.occurrence_on)=(p_project,source_,step_,day_)
      and p.occurrence_done<>checked_ and (checked_ or p.checked_with_stage);
  if not found then raise exception using errcode='22023',message='staff_dot_plan_locked'; end if;
  insert into portal_private.staff_workflow_flow_receipts values(p_project,p_actor,p_request,hash_,source_);
  return jsonb_build_object('id',source_);
end;
$$;
revoke all on function portal_private.staff_dot_occurrence_stage(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

do $dated$
declare
  def text:=pg_get_functiondef('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)'::regprocedure);
  projection text:=pg_get_functiondef('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure);
  flag text:='''done'',case when p.occurrence_on is null';
  routing text:='required_keys:=case op';
  individual text:='set occurrence_done=(cmd->>''done'')::boolean,revision=p.revision+1';
begin
  if cardinality(string_to_array(def,routing))<>2 or cardinality(string_to_array(def,individual))<>2 then
    raise exception 'Unexpected workflow occurrence command';
  end if;
  def:=replace(def,routing,$new$if op='setStageDone' then
    return portal_private.staff_dot_occurrence_stage(p_project,p_actor,p_request,cmd);
  end if;
  required_keys:=case op$new$);
  execute replace(def,individual,individual || ',checked_with_stage=false');
  if cardinality(string_to_array(projection,flag))<>2 then raise exception 'Unexpected workflow occurrence projection'; end if;
  execute replace(projection,flag,'''checkedWithStage'',p.checked_with_stage,' || flag);
end;
$dated$;

reset role;
revoke trigger on portal_private.staff_workflow_steps from portal_foundation_executor;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

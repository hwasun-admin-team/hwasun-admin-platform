begin;
-- The calendar already has an occurrence ID, evidence scope, receipt and
-- assignee per day. Explicit daily series own a contiguous set of those IDs.
alter table portal_private.staff_workflow_dot_plans
  add column is_daily boolean not null default false,
  add constraint staff_daily_exact_day check (not is_daily or
    (occurrence_on is not null and start_on is not distinct from occurrence_on and due_on is not distinct from occurrence_on));
create index staff_dot_daily_stage on portal_private.staff_workflow_dot_plans
  (project_id,case_id,step_key,dot_key,occurrence_on) where is_daily;

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('stage_day.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('stage_day.private_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;


create function portal_private.staff_dot_save_daily(p_project uuid,p_actor uuid,p_request uuid,cmd jsonb)
returns jsonb language plpgsql security definer set search_path='' set row_security=on as $daily$
declare
  actor_ record; band_ portal_private.staff_duty_tasks; base_ portal_private.staff_workflow_dot_plans;
  prior_ portal_private.staff_workflow_flow_receipts; dot_ jsonb;
  hash_ bytea:=sha256(convert_to(jsonb_build_array('dotPlan',cmd)::text,'UTF8'));
  who_ uuid; case_ uuid; step_ text:=cmd->>'stepKey'; key_ text:=cmd->>'dotKey';
  first_ date; last_ date; first_id uuid;
  fields_ text[]:=array['op','caseId','stepKey','dotKey','expectedRevision','startOn','dueOn','assigneeId','note'];
begin
  select * into strict actor_ from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or cmd->>'op' is distinct from 'saveDaily' or not portal_private.ops_keys(cmd,fields_)
      or not (cmd ?& fields_) or portal_private.ops_uuid(cmd->'caseId') is not true
      or portal_private.ops_text(cmd->'stepKey',64,true) is not true or portal_private.ops_text(cmd->'dotKey',64,true) is not true
      or portal_private.ops_integer(cmd->'expectedRevision',0,2147483646) is not true
      or portal_private.ops_date(cmd->'startOn') is not true or portal_private.ops_date(cmd->'dueOn') is not true
      or (cmd->'assigneeId'<>'null' and portal_private.ops_uuid(cmd->'assigneeId') is not true)
      or portal_private.ops_text(cmd->'note',2000,cmd->'assigneeId'<>'null') is not true then
    raise exception using errcode='22023',message='staff_dot_plan_invalid';
  end if;
  case_:=(cmd->>'caseId')::uuid;
  first_:=(cmd->>'startOn')::date; last_:=(cmd->>'dueOn')::date; who_:=(cmd->>'assigneeId')::uuid;
  select * into band_ from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,case_) and t.deleted_at is null;
  if not found or not (band_.assignee_id=p_actor or actor_.can_manage) then
    raise exception using errcode='42501',message='staff_dot_plan_unavailable';
  end if;
  select * into prior_ from portal_private.staff_workflow_flow_receipts
    where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if prior_.command_hash<>hash_ then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return jsonb_build_object('id',prior_.result_id);
  end if;
  if last_-first_ not between 0 and 365 or first_<coalesce((band_.calendar->>'startOn')::date,band_.due_on)
     or last_>band_.due_on or band_.calendar->>'importance'='low' then
    raise exception using errcode='22023',message='staff_dot_daily_range';
  end if;
  select d into dot_ from portal_private.staff_workflow_steps s
    join portal_private.staff_workflow_cases c on (s.project_id,s.case_id)=(c.project_id,c.id)
    cross join lateral jsonb_array_elements(s.timeline->'subtasks') d
    where (s.project_id,s.case_id,s.step_key)=(p_project,case_,step_) and d->>'key'=key_
      and c.status='open' and s.status not in ('skipped','not_applicable','done');
  if dot_ is null or dot_->'done'='true' or band_.completed_at is not null then
    raise exception using errcode='22023',message='staff_dot_plan_locked';
  end if;
  if who_ is not null and (who_ in (p_actor,band_.assignee_id) or not exists(
       select from portal_private.staff_duty_people(p_project,who_))) then
    raise exception using errcode='22023',message='staff_workflow_invalid_recipient';
  end if;
  select p.* into base_ from portal_private.staff_workflow_dot_plans p
    where (p.project_id,p.case_id,p.step_key,p.dot_key)=(p_project,case_,step_,key_) and p.occurrence_on is null;
  if coalesce(base_.revision,0)<>(cmd->>'expectedRevision')::integer then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  if base_.assignee_id is not null or base_.note<>'' or base_.response<>'' or cardinality(base_.shared_file_ids)>0
    or exists(select from portal_private.staff_workflow_files f where (f.project_id,f.dot_plan_id)=(p_project,base_.id))
    or exists(select from portal_private.staff_workflow_dot_plans p
      where (p.project_id,p.case_id,p.step_key,p.dot_key)=(p_project,case_,step_,key_) and p.occurrence_on is not null) then
    raise exception using errcode='22023',message='staff_dot_daily_existing';
  end if;
  first_id:=coalesce(base_.id,gen_random_uuid());
  if base_.id is not null then
    update portal_private.staff_workflow_dot_plans p set occurrence_on=first_,start_on=first_,due_on=first_,
      assignee_id=who_,note=btrim(cmd->>'note'),is_daily=true,revision=p.revision+1
      where (p.project_id,p.id,p.revision)=(p_project,base_.id,base_.revision);
    if not found then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
  end if;
  insert into portal_private.staff_workflow_dot_plans
    (project_id,id,case_id,step_key,dot_key,occurrence_on,start_on,due_on,assignee_id,note,is_daily)
    select p_project,case when i=0 then first_id else gen_random_uuid() end,case_,step_,key_,first_+i,first_+i,first_+i,
      who_,btrim(cmd->>'note'),true from generate_series(case when base_.id is null then 0 else 1 end,last_-first_) i;
  insert into portal_private.staff_workflow_flow_receipts values(p_project,p_actor,p_request,hash_,first_id);
  return jsonb_build_object('id',first_id);
end;
$daily$;
revoke all on function portal_private.staff_dot_save_daily(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

do $patch$
declare body text; needle text;
begin
  body:=pg_get_functiondef('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)'::regprocedure);
  -- A one-off dot may have been converted to daily. Only an existing daily
  -- row may bypass the old repeat flag when editing that day's assignment.
  needle:=$old$if occurrence is not null and coalesce(dot->>'recurrence','once')<>'repeat'$old$;
  if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected date edit guard'; end if;
  body:=replace(body,needle,needle||' and not coalesce(plan.is_daily,false)');
  needle:='required_keys:=case op';
  if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected plan command'; end if;
  execute replace(body,needle,$new$if op='saveDaily' then
    return portal_private.staff_dot_save_daily(p_project,p_actor,p_request,cmd);
  end if;
  $new$||needle);

  body:=pg_get_functiondef('portal_private.staff_workflow_create_with_dot_plans(uuid,uuid,uuid,jsonb)'::regprocedure);
  needle:=$old$for entry in select jsonb_array_elements(cmd->'dotPlans') loop$old$;
  if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected initial plans'; end if;
  execute replace(body,needle,needle||$new$
    if entry->'daily'='true' then
      if entry->'occurrenceOn' is distinct from 'null'::jsonb
        or not portal_private.ops_keys(entry,array['daily','stepKey','dotKey','occurrenceOn','startOn','dueOn','assigneeId','note']) then
        raise exception using errcode='22023',message='staff_dot_plan_invalid'; end if;
      perform portal_private.staff_dot_save_daily(p_project,p_actor,gen_random_uuid(),
        (entry-'daily'-'occurrenceOn')||jsonb_build_object('op','saveDaily','caseId',result->'id','expectedRevision',0));
      continue;
    end if;
  $new$);

  body:=pg_get_functiondef('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure);
  needle:=$old$'occurrenceOn',p.occurrence_on$old$;
  if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected plan list'; end if;
  execute replace(body,needle,$new$'daily',p.is_daily,$new$||needle);
end;
$patch$;
reset role;
do $leave$
begin
  if current_setting('stage_day.private_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('stage_day.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('stage_day.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

-- Editing a single occurrence must not detach its date. Reject a second
-- base schedule for the same dot, including old clients and stage actions.
create function portal_private.staff_daily_plan_guard()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if new.is_daily then
    if new.occurrence_on is null or new.start_on is distinct from new.occurrence_on
       or new.due_on is distinct from new.occurrence_on then
      raise exception using errcode='22023',message='staff_dot_daily_fixed';
    end if;
    if new.occurrence_done and new.occurrence_on>(statement_timestamp() at time zone 'Asia/Seoul')::date then
      raise exception using errcode='22023',message='staff_dot_daily_future';
    end if;
  elsif tg_op='INSERT' and exists(select from portal_private.staff_workflow_dot_plans p
    where (p.project_id,p.case_id,p.step_key,p.dot_key)=(new.project_id,new.case_id,new.step_key,new.dot_key) and p.is_daily) then
    raise exception using errcode='22023',message='staff_dot_daily_existing';
  end if;
  return new;
end;
$$;
revoke all on function portal_private.staff_daily_plan_guard() from public,anon,authenticated,service_role;
create trigger staff_daily_plan_guard before insert or update on portal_private.staff_workflow_dot_plans
  for each row execute function portal_private.staff_daily_plan_guard();

-- Only the last check (or first undo) changes the timeline flag. The existing
-- stage progress trigger handles stage completion without ending the duty.
create function portal_private.staff_daily_plan_progress()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare all_checked boolean;
begin
  select bool_and(p.occurrence_done) into all_checked from portal_private.staff_workflow_dot_plans p
    where (p.project_id,p.case_id,p.step_key,p.dot_key)=(new.project_id,new.case_id,new.step_key,new.dot_key) and p.is_daily;
  update portal_private.staff_workflow_steps s set timeline=jsonb_set(s.timeline,'{subtasks}',
    (select jsonb_agg(case when d->>'key'=new.dot_key then jsonb_set(d,'{done}',to_jsonb(all_checked)) else d end order by pos)
     from jsonb_array_elements(s.timeline->'subtasks') with ordinality el(d,pos)))
    where (s.project_id,s.case_id,s.step_key)=(new.project_id,new.case_id,new.step_key) and exists(
      select from jsonb_array_elements(s.timeline->'subtasks') val where val->>'key'=new.dot_key
        and coalesce((val->>'done')::boolean,false)<>all_checked);
  if found then
    update portal_private.staff_workflow_cases set revision=revision+1,updated_at=statement_timestamp()
      where (project_id,id)=(new.project_id,new.case_id);
  end if;
  return null;
end;
$$;
revoke all on function portal_private.staff_daily_plan_progress() from public,anon,authenticated,service_role;
create trigger staff_daily_plan_progress after update of occurrence_done on portal_private.staff_workflow_dot_plans
  for each row when (new.is_daily and new.occurrence_done is distinct from old.occurrence_done)
  execute function portal_private.staff_daily_plan_progress();

-- A stale whole-step action must never overwrite independent daily history.
create function portal_private.staff_daily_step_guard()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare series record; flag boolean;
begin
  if tg_op='DELETE' and not exists(select from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(old.project_id,old.case_id) and t.deleted_at is null) then
    return old;
  end if;
  for series in
    select p.dot_key,bool_and(p.occurrence_done) as all_checked,bool_or(p.occurrence_done or p.assignee_id is not null) as protected
    from portal_private.staff_workflow_dot_plans p
      where (p.project_id,p.case_id,p.step_key)=(old.project_id,old.case_id,old.step_key) and p.is_daily
      group by p.dot_key
  loop
    select coalesce((d->>'done')::boolean,false) into flag from jsonb_array_elements(new.timeline->'subtasks') d
      where d->>'key'=series.dot_key;
    if (flag is null and series.protected) or (flag is not null and flag<>series.all_checked)
       or (not series.all_checked and flag is not null and new.status='done') then
      raise exception using errcode='22023',message='staff_dot_daily_progress';
    end if;
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function portal_private.staff_daily_step_guard() from public,anon,authenticated,service_role;
create trigger zz_staff_daily_step_guard before update or delete on portal_private.staff_workflow_steps
  for each row execute function portal_private.staff_daily_step_guard();

create function portal_private.staff_daily_band_guard()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if exists(select from portal_private.staff_workflow_dot_plans p
    where (p.project_id,p.case_id)=(new.project_id,new.id) and p.is_daily and
      (p.occurrence_on<coalesce((new.calendar->>'startOn')::date,new.due_on) or p.occurrence_on>new.due_on)) then
    raise exception using errcode='22023',message='staff_dot_daily_range';
  end if;
  return new;
end;
$$;
revoke all on function portal_private.staff_daily_band_guard() from public,anon,authenticated,service_role;
create trigger staff_daily_band_guard before update of calendar,due_on on portal_private.staff_duty_tasks
  for each row when (old.due_on is distinct from new.due_on or old.calendar->>'startOn' is distinct from new.calendar->>'startOn')
  execute function portal_private.staff_daily_band_guard();
commit;

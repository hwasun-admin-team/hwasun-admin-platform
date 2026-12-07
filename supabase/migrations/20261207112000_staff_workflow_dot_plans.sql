begin;

create table portal_private.staff_workflow_dot_plans (
  project_id uuid not null, id uuid not null default gen_random_uuid(), case_id uuid not null, step_key text not null,
  dot_key text not null, occurrence_on date, start_on date, due_on date,
  assignee_id uuid references auth.users(id), note text not null default '' check(length(note)<=2000),
  response text not null default '' check(length(response)<=2000), shared_file_ids uuid[] not null default '{}',
  occurrence_done boolean not null default false, revision integer not null default 1 check(revision>0),
  primary key(project_id,id), unique(project_id,case_id,id),
  unique nulls not distinct (project_id,case_id,step_key,dot_key,occurrence_on),
  foreign key(project_id,case_id,step_key) references portal_private.staff_workflow_steps(project_id,case_id,step_key) on delete cascade,
  check ((start_on is null)=(due_on is null) and start_on<=due_on),
  check (cardinality(shared_file_ids)<=50), check (assignee_id is not null or (response='' and cardinality(shared_file_ids)=0))
);
create index workflow_dot_plans_recipient on portal_private.staff_workflow_dot_plans(project_id,assignee_id,id) where assignee_id is not null;
alter table portal_private.staff_workflow_files add column dot_plan_id uuid, add column dot_plan_recipient uuid references auth.users(id),
  add foreign key(project_id,case_id,dot_plan_id) references portal_private.staff_workflow_dot_plans(project_id,case_id,id),
  add check (dot_plan_id is null or (help_request_id is null and dot_key is not null and kind='material'));
create index workflow_dot_plan_files on portal_private.staff_workflow_files(project_id,dot_plan_id) where dot_plan_id is not null;
alter table portal_private.staff_workflow_dot_plans enable row level security;
revoke all on portal_private.staff_workflow_dot_plans from public,anon,authenticated,service_role;
grant select, insert, update, delete on portal_private.staff_workflow_dot_plans to portal_foundation_executor;
create policy workflow_dot_plans_executor on portal_private.staff_workflow_dot_plans for all to portal_foundation_executor using(true) with check(true);

-- A bundled workflow creation may itself carry a link receipt. Keep its complete
-- creation intent independently so a retry cannot switch, append or omit DOT plans.
create table portal_private.staff_dot_initial_receipts (
  project_id uuid not null, actor_id uuid not null references auth.users(id), request_id uuid not null,
  case_id uuid not null, command_hash bytea not null, result jsonb not null,
  primary key(project_id,actor_id,request_id),foreign key(project_id,case_id) references portal_private.staff_workflow_cases(project_id,id)
);
alter table portal_private.staff_dot_initial_receipts enable row level security;
revoke all on portal_private.staff_dot_initial_receipts from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_dot_initial_receipts to portal_foundation_executor;
create policy initial_dot_receipt_read on portal_private.staff_dot_initial_receipts for select to portal_foundation_executor using(actor_id=portal_private.foundation_actor());
create policy initial_dot_receipt_insert on portal_private.staff_dot_initial_receipts for insert to portal_foundation_executor with check(actor_id=portal_private.foundation_actor());

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- A regular calendar reader can see the schedule, never delegated correspondence or files.
create function portal_private.staff_dot_plans_read(p_project uuid,p_actor uuid,p_mode text,p_case uuid,p_id uuid,p_after uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; rows_ jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_mode not in ('mine','calendar','case','one') or p_mode is null or
    (p_mode='case')<>(p_case is not null) or (p_mode='one')<>(p_id is not null) then
    raise exception using errcode='22023',message='staff_dot_plan_scope';
  end if;
  select coalesce(jsonb_agg(r.payload order by r.id),'[]'::jsonb) into rows_ from (
    select p.id,jsonb_build_object(
      'id',p.id,'revision',p.revision,'caseId',p.case_id,'dutyId',t.id,'caseTitle',t.title,
      'stepKey',p.step_key,'stepTitle',s.title,'dotKey',p.dot_key,'dotTitle',dot.val->>'title',
      'occurrenceOn',p.occurrence_on,'startOn',p.start_on,'dueOn',p.due_on,'color',coalesce(t.calendar->>'color',t.calendar->>'defaultColor'),
      'metadata',portal_private.staff_duty_metadata(t)-'memo'-'amount',
      'requesterId',t.assignee_id,'requesterName',t.assignee_name,'assigneeId',p.assignee_id,'assigneeName',recipient.name,
      'note',case when rights.party then p.note else '' end,'response',case when rights.party then p.response else '' end,
      'done',case when p.occurrence_on is null then coalesce((dot.val->>'done')::boolean,false) else p.occurrence_done end,
      'canManage',rights.manager and rights.editable,'canWork',rights.party and rights.editable,
      'files',case when p_mode in ('one','case') and rights.party then coalesce((select jsonb_agg(portal_private.staff_workflow_file_json(f) order by f.committed_at,f.id)
        from portal_private.staff_workflow_files f where (f.project_id,f.case_id,f.step_key,f.dot_key,f.dot_plan_id)=(p.project_id,p.case_id,p.step_key,p.dot_key,p.id)
        and f.committed_at is not null and (rights.manager or f.dot_plan_recipient=p_actor)),'[]'::jsonb) else '[]'::jsonb end,
      'sharedFiles',case when p_mode in ('one','case') and rights.party then coalesce((select jsonb_agg(portal_private.staff_workflow_file_json(f) order by f.committed_at,f.id)
        from portal_private.staff_workflow_files f where (f.project_id,f.case_id,f.step_key,f.dot_key)=(p.project_id,p.case_id,p.step_key,p.dot_key)
        and f.id=any(p.shared_file_ids) and f.kind='material' and f.committed_at is not null),'[]'::jsonb) else '[]'::jsonb end
    ) payload
    from portal_private.staff_workflow_dot_plans p join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p.project_id,p.case_id) and t.deleted_at is null
    join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(p.project_id,p.case_id)
    join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(p.project_id,p.case_id,p.step_key)
    join lateral jsonb_array_elements(s.timeline->'subtasks') dot(val) on dot.val->>'key'=p.dot_key
    left join lateral portal_private.staff_duty_people(p_project,p.assignee_id) recipient on p.assignee_id is not null and recipient.id=p.assignee_id
    cross join lateral (select (t.assignee_id=p_actor or actor.can_manage) manager,
      (t.assignee_id=p_actor or actor.can_manage or coalesce(p.assignee_id=p_actor,false)) party,
      (c.status='open' and t.completed_at is null and not(s.requirement='required' and s.status='skipped')) editable) rights
    where p.project_id=p_project and (p_after is null or p.id>p_after)
      and (p_case is null or p.case_id=p_case) and (p_id is null or p_id=p.id)
      and case when p_mode='mine' then t.assignee_id=p_actor or p.assignee_id=p_actor
        else p.assignee_id=p_actor or portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage) end
    order by p.id limit 100
  ) r;
  if p_mode='one' and rows_='[]'::jsonb then raise exception using errcode='42501', message='staff_dot_plan_unavailable'; end if;
  return jsonb_build_object('rows',rows_);
end;
$$;

create function public.portal_staff_workflow_dot_plans_v1(p_project_id uuid,p_expected_actor_id uuid,p_mode text,p_case_id uuid default null,
  p_plan_id uuid default null,p_after uuid default null) returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_dot_plans_read(p_project_id,p_expected_actor_id,p_mode,p_case_id,p_plan_id,p_after);
$$;

-- Routing and deletion are performed in the canonical timeline transaction. A reorder
-- within one stage keeps the natural key, while a cross-stage move can rename a colliding key.
do $integrate$
declare fn text:=pg_get_functiondef('portal_private.staff_workflow_move_dot(uuid,uuid,uuid,jsonb)'::regprocedure);
 anchor text:='    perform portal_private.staff_dot_route_evidence(p_project,target,src_key,dot_key,dest_key,dest_dot,dest.title);';
begin
 if cardinality(string_to_array(fn,anchor))<>2 then raise exception 'Unexpected DOT route definition'; end if;
 execute replace(fn,anchor,anchor||$patch$
    update portal_private.staff_workflow_dot_plans p set step_key=dest_key,dot_key=dest_dot,revision=p.revision+1
      where (p.project_id,p.case_id,p.step_key,p.dot_key)=(p_project,target,src_key,cmd->>'dotKey');
$patch$);
end;
$integrate$;

create function portal_private.staff_dot_plan_timeline_sync() returns trigger language plpgsql security definer
set search_path='' set row_security=on as $$
begin
  delete from portal_private.staff_workflow_dot_plans p where (p.project_id,p.case_id,p.step_key)=(new.project_id,new.case_id,new.step_key)
    and not exists(select from jsonb_array_elements(new.timeline->'subtasks') x where x->>'key'=p.dot_key);
  update portal_private.staff_workflow_dot_plans p set revision=p.revision+1
    from jsonb_array_elements(old.timeline->'subtasks') previous,jsonb_array_elements(new.timeline->'subtasks') current_
    where (p.project_id,p.case_id,p.step_key)=(new.project_id,new.case_id,new.step_key) and p.occurrence_on is null
      and p.dot_key=previous->>'key' and p.dot_key=current_->>'key'
      and coalesce(previous->'done','false')<>coalesce(current_->'done','false');
  return new;
end;
$$;
reset role;
create trigger staff_dot_plan_timeline_sync after update of timeline on portal_private.staff_workflow_steps
 for each row when(old.timeline is distinct from new.timeline) execute function portal_private.staff_dot_plan_timeline_sync();
set local role portal_foundation_executor;

create function portal_private.staff_dot_plan_change(p_project uuid,p_actor uuid,p_request uuid,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record; task portal_private.staff_duty_tasks; workflow portal_private.staff_workflow_cases; stage portal_private.staff_workflow_steps;
  plan portal_private.staff_workflow_dot_plans; prior portal_private.staff_workflow_flow_receipts;
  fingerprint bytea:=sha256(convert_to(jsonb_build_array('dotPlan',cmd)::text,'UTF8'));
  op text:=cmd->>'op'; target uuid; who uuid; manager boolean; dot jsonb; new_dots jsonb; snapshot_before jsonb; occurrence date; first_day date; last_day date;
  step_ text; dot_ text; selected uuid[]; required_keys text[];
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  required_keys:=case op
    when 'save' then array['op','caseId','stepKey','dotKey','occurrenceOn','expectedRevision','startOn','dueOn','assigneeId','note','sharedFileIds']
    when 'reschedule' then array['op','id','expectedRevision','startOn','dueOn']
    when 'setDone' then array['op','id','expectedRevision','done']
    when 'respond' then array['op','id','expectedRevision','response']
    when 'cancel' then array['op','id','expectedRevision'] end;
  if p_request is null or required_keys is null or not portal_private.ops_keys(cmd,required_keys)
    or not (cmd ?& required_keys) or portal_private.ops_integer(cmd->'expectedRevision',0,2147483646) is not true then
    raise exception using errcode='22023',message='staff_dot_plan_invalid';
  end if;
  if op in ('save','reschedule') then
    if (cmd->'startOn'='null')<>(cmd->'dueOn'='null')
      or (cmd->'startOn'<>'null' and (portal_private.ops_date(cmd->'startOn') is not true or portal_private.ops_date(cmd->'dueOn') is not true))
      or cmd->>'startOn'>cmd->>'dueOn' then raise exception using errcode='22023',message='staff_dot_plan_dates'; end if;
    first_day:=(cmd->>'startOn')::date; last_day:=(cmd->>'dueOn')::date;
  end if;
  if op='save' then
    if portal_private.ops_uuid(cmd->'caseId') is not true or portal_private.ops_text(cmd->'stepKey',64,true) is not true
      or portal_private.ops_text(cmd->'dotKey',64,true) is not true or portal_private.ops_text(cmd->'note',2000) is not true
      or (cmd->'assigneeId'<>'null' and portal_private.ops_uuid(cmd->'assigneeId') is not true)
      or (cmd->'occurrenceOn'<>'null' and portal_private.ops_date(cmd->'occurrenceOn') is not true)
      or jsonb_typeof(cmd->'sharedFileIds')<>'array' then raise exception using errcode='22023',message='staff_dot_plan_invalid'; end if;
    target:=(cmd->>'caseId')::uuid; step_:=cmd->>'stepKey'; dot_:=cmd->>'dotKey'; occurrence:=(cmd->>'occurrenceOn')::date;
    select p.* into plan from portal_private.staff_workflow_dot_plans p where (p.project_id,p.case_id,p.step_key,p.dot_key)=(p_project,target,step_,dot_)
      and p.occurrence_on is not distinct from occurrence;
  else
    if portal_private.ops_uuid(cmd->'id') is not true then raise exception using errcode='22023',message='staff_dot_plan_invalid'; end if;
    select p.* into plan from portal_private.staff_workflow_dot_plans p where (p.project_id,p.id)=(p_project,(cmd->>'id')::uuid);
    target:=plan.case_id; step_:=plan.step_key; dot_:=plan.dot_key; occurrence:=plan.occurrence_on;
  end if;
  select t.* into task from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,target) and t.deleted_at is null;
  manager:=coalesce(task.assignee_id=p_actor or actor.can_manage,false);
  if task.id is null or not (manager or coalesce(plan.assignee_id=p_actor,false)) or (op='save' and not manager)
    or (op='respond' and plan.assignee_id is distinct from p_actor) then
    raise exception using errcode='42501',message='staff_dot_plan_unavailable';
  end if;
  select * into prior from portal_private.staff_workflow_flow_receipts where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if prior.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return jsonb_build_object('id',prior.result_id);
  end if;
  select c.* into workflow from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,target);
  select s.* into stage from portal_private.staff_workflow_steps s where (s.project_id,s.case_id,s.step_key)=(p_project,target,step_);
  select d into dot from jsonb_array_elements(stage.timeline->'subtasks') d where d->>'key'=dot_;
  if dot is null or workflow.status is distinct from 'open' or task.completed_at is not null or (stage.requirement='required' and stage.status='skipped') then
    raise exception using errcode='22023',message='staff_dot_plan_locked';
  end if;
  if coalesce(plan.revision,0)<>(cmd->>'expectedRevision')::integer then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
  if op='save' then
    if occurrence is not null and coalesce(dot->>'recurrence','once')<>'repeat' and coalesce(task.calendar->>'repeat','none')='none' then
      raise exception using errcode='22023',message='staff_dot_plan_occurrence';
    end if;
    who:=(cmd->>'assigneeId')::uuid;
    if who is not null and portal_private.ops_text(cmd->'note',2000,true) is not true then
      raise exception using errcode='22023',message='staff_dot_plan_invalid'; end if;
    if who is not null and (who in (p_actor,task.assignee_id) or not exists(select from portal_private.staff_duty_people(p_project,who))) then
      raise exception using errcode='22023',message='staff_workflow_invalid_recipient';
    end if;
    if jsonb_array_length(cmd->'sharedFileIds')>50 or (who is null and cmd->'sharedFileIds'<>'[]') then
      raise exception using errcode='22023',message='staff_workflow_invalid_files'; end if;
    selected:=portal_private.staff_help_validate_shared_files(p_project,target,step_,dot_,cmd->'sharedFileIds');
    if plan.id is null then
      insert into portal_private.staff_workflow_dot_plans(project_id,case_id,step_key,dot_key,occurrence_on,start_on,due_on,assignee_id,note,shared_file_ids)
        values(p_project,target,step_,dot_,occurrence,first_day,last_day,who,btrim(cmd->>'note'),selected) returning * into plan;
    else
      update portal_private.staff_workflow_dot_plans p set start_on=first_day,due_on=last_day,response=case when who is distinct from p.assignee_id then '' else p.response end,
        assignee_id=who,note=btrim(cmd->>'note'),shared_file_ids=selected,revision=p.revision+1 where (p.project_id,p.id)=(p_project,plan.id);
    end if;
  elsif op='respond' then
    if portal_private.ops_text(cmd->'response',2000,true) is not true then raise exception using errcode='22023',message='staff_dot_plan_response'; end if;
    update portal_private.staff_workflow_dot_plans p set response=btrim(cmd->>'response'),revision=p.revision+1 where (p.project_id,p.id)=(p_project,plan.id);
  elsif op='cancel' then
    update portal_private.staff_workflow_dot_plans p set assignee_id=null,shared_file_ids='{}',response='',note='',revision=p.revision+1 where (p.project_id,p.id)=(p_project,plan.id);
  elsif op='reschedule' then
    update portal_private.staff_workflow_dot_plans p set start_on=first_day,due_on=last_day,revision=p.revision+1 where (p.project_id,p.id)=(p_project,plan.id);
  elsif op='setDone' then
    if jsonb_typeof(cmd->'done')<>'boolean' then raise exception using errcode='22023',message='staff_dot_plan_invalid'; end if;
    if occurrence is not null then
      update portal_private.staff_workflow_dot_plans p set occurrence_done=(cmd->>'done')::boolean,revision=p.revision+1 where (p.project_id,p.id)=(p_project,plan.id);
    elsif coalesce(dot->'done','false')<>cmd->'done' then
      select jsonb_agg(case when d->>'key'=dot_ then jsonb_set(d,'{done}',cmd->'done') else d end order by pos)
        into new_dots from jsonb_array_elements(stage.timeline->'subtasks') with ordinality x(d,pos);
      update portal_private.staff_workflow_steps s set timeline=jsonb_set(s.timeline,'{subtasks}',new_dots)
        where (s.project_id,s.case_id,s.step_key)=(p_project,target,step_);
      update portal_private.staff_workflow_cases c set revision=c.revision+1,updated_at=statement_timestamp() where (c.project_id,c.id)=(p_project,target);
      snapshot_before:=stage.timeline||jsonb_build_object('title',stage.title,'position',stage.position,'requirement',stage.requirement);
      insert into portal_private.staff_workflow_events(project_id,case_id,actor_id,actor_name,request_id,command_hash,action,note,revision,recorded_at,timeline_change)
        values(p_project,target,p_actor,actor.name,p_request,fingerprint,'editTimeline',
          (case when cmd->'done'='true' then '점 업무 완료' else '점 업무 완료 취소' end)||' · '||(dot->>'title'),
          workflow.revision+1,statement_timestamp(),jsonb_build_object('action','update','stepKey',step_,'dotKey',dot_,
            'before',snapshot_before,'after',jsonb_set(snapshot_before,'{subtasks}',new_dots)));
    end if;
  end if;
  insert into portal_private.staff_workflow_flow_receipts values(p_project,p_actor,p_request,fingerprint,plan.id);
  return jsonb_build_object('id',plan.id);
end;
$$;

create function public.portal_staff_workflow_dot_plan_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_dot_plan_change(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
create function portal_private.staff_workflow_create_with_dot_plans(p_project uuid,p_actor uuid,p_request uuid,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  prior portal_private.staff_dot_initial_receipts; result jsonb; entry jsonb; clean jsonb:=cmd-'dotPlans';
  fingerprint bytea:=sha256(convert_to(cmd::text,'UTF8'));
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or cmd->>'op' is distinct from 'create' or jsonb_typeof(cmd->'dotPlans') is distinct from 'array' then
    raise exception using errcode='22023',message='staff_dot_plan_invalid'; end if;
  if jsonb_array_length(cmd->'dotPlans') not between 1 and 600 then raise exception using errcode='22023',message='staff_dot_plan_invalid'; end if;
  select r.* into prior from portal_private.staff_dot_initial_receipts r where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
  if found then
    if prior.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    perform portal_private.staff_workflow_scope(p_project,p_actor,prior.case_id,false);
    return prior.result;
  end if;
  if exists(select from portal_private.staff_duty_requests r where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request))
    or exists(select from portal_private.staff_workflow_events e where (e.project_id,e.actor_id,e.request_id)=(p_project,p_actor,p_request)) then
    raise exception using errcode='40001',message='staff_workflow_request_conflict';
  end if;
  if clean->'task' ? 'linkToStage' then result:=public.portal_staff_duty_create_link_v1(p_project,p_actor,p_request,clean,true);
  else result:=public.portal_staff_workflow_command_v1(p_project,p_actor,p_request,clean); end if;
  for entry in select jsonb_array_elements(cmd->'dotPlans') loop
    if not portal_private.ops_keys(entry,array['stepKey','dotKey','occurrenceOn','startOn','dueOn','assigneeId','note']) then
      raise exception using errcode='22023',message='staff_dot_plan_invalid'; end if;
    perform portal_private.staff_dot_plan_change(p_project,p_actor,gen_random_uuid(),entry||jsonb_build_object(
      'op','save','caseId',result->'id','expectedRevision',0,'sharedFileIds','[]'::jsonb));
  end loop;
  insert into portal_private.staff_dot_initial_receipts values(p_project,p_actor,p_request,(result->>'id')::uuid,fingerprint,result);
  return result;
end;
$$;
create function public.portal_staff_workflow_create_with_dot_plans_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_create_with_dot_plans(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
revoke all on function portal_private.staff_workflow_create_with_dot_plans(uuid,uuid,uuid,jsonb),
 public.portal_staff_workflow_create_with_dot_plans_v1(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_create_with_dot_plans(uuid,uuid,uuid,jsonb),
 public.portal_staff_workflow_create_with_dot_plans_v1(uuid,uuid,uuid,jsonb) to authenticated;
revoke all on function portal_private.staff_dot_plan_timeline_sync(),portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb),
  portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid),public.portal_staff_workflow_dot_plan_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_staff_workflow_dot_plans_v1(uuid,uuid,text,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb),portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid),
  public.portal_staff_workflow_dot_plan_command_v1(uuid,uuid,uuid,jsonb),public.portal_staff_workflow_dot_plans_v1(uuid,uuid,text,uuid,uuid,uuid) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

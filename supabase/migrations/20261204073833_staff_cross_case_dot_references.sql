begin;

-- Links are live references to a canonical timeline DOT. The source alone
-- stores its name, completion, evidence, and submissions.
create table portal_private.staff_workflow_dot_references (
  project_id uuid not null, id uuid not null default gen_random_uuid(),
  source_case_id uuid not null, source_step_key text not null, source_dot_key text not null,
  target_case_id uuid not null, target_step_key text not null,
  created_by uuid not null references auth.users(id), created_at timestamptz not null default statement_timestamp(),
  primary key(project_id,id), check(source_case_id<>target_case_id),
  unique(project_id,source_case_id,source_step_key,source_dot_key,target_case_id,target_step_key),
  foreign key(project_id,source_case_id,source_step_key) references portal_private.staff_workflow_steps(project_id,case_id,step_key) on delete cascade,
  foreign key(project_id,target_case_id,target_step_key) references portal_private.staff_workflow_steps(project_id,case_id,step_key) on delete cascade
);
create index staff_dot_reference_target on portal_private.staff_workflow_dot_references(project_id,target_case_id,target_step_key);
create index staff_dot_reference_creator on portal_private.staff_workflow_dot_references(created_by);
alter table portal_private.staff_workflow_dot_references enable row level security;
revoke all on portal_private.staff_workflow_dot_references from public,anon,authenticated,service_role;
grant select,insert,delete,update(source_step_key,source_dot_key) on portal_private.staff_workflow_dot_references to portal_foundation_executor;
create policy dot_reference_read on portal_private.staff_workflow_dot_references for select to portal_foundation_executor using(true);
create policy dot_reference_create on portal_private.staff_workflow_dot_references for insert to portal_foundation_executor
  with check(created_by=(select portal_private.foundation_actor()));
create policy dot_reference_move on portal_private.staff_workflow_dot_references for update to portal_foundation_executor using(true) with check(true);
create policy dot_reference_remove on portal_private.staff_workflow_dot_references for delete to portal_foundation_executor using(true);

create function portal_private.staff_dot_reference_prune() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_table_name='staff_workflow_steps' then
    delete from portal_private.staff_workflow_dot_references r
      where (r.project_id,r.source_case_id,r.source_step_key)=(old.project_id,old.case_id,old.step_key)
        and not exists(select from jsonb_array_elements(new.timeline->'subtasks') d where d->>'key'=r.source_dot_key);
  else
    delete from portal_private.staff_workflow_dot_references r
      where r.project_id=old.project_id and old.id in (r.source_case_id,r.target_case_id);
  end if;
  return null;
end;
$$;

create trigger staff_prune_removed_dot_references after update of timeline on portal_private.staff_workflow_steps
  for each row when ((old.timeline->'subtasks') is distinct from (new.timeline->'subtasks'))
  execute function portal_private.staff_dot_reference_prune();
create trigger staff_prune_deleted_duty_dot_references after update of deleted_at on portal_private.staff_duty_tasks
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function portal_private.staff_dot_reference_prune();
revoke all on function portal_private.staff_dot_reference_prune() from public,anon,authenticated,service_role;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_dot_references(p_project uuid,p_actor uuid,p_case uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; items jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_case is not null and not exists(select from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(p_project,p_case) and t.deleted_at is null and
      portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)) then
    raise exception using errcode='42501',message='staff_workflow_unavailable';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'sourceCaseId',r.source_case_id,'sourceStepKey',r.source_step_key,
    'sourceDotKey',r.source_dot_key,'targetCaseId',r.target_case_id,'targetStepKey',r.target_step_key,
    'sourceCaseTitle',src.title,'sourceStepTitle',ss.title,'sourceDotTitle',dot->>'title','done',coalesce(dot->'done'='true'::jsonb,false),
    'targetCaseTitle',dst.title,'targetStepTitle',ts.title,'canEdit',tc.status='open' and (actor.can_manage or dst.assignee_id=p_actor)
      and not(ts.requirement='required' and ts.status='skipped')) order by r.target_case_id,ts.position,r.created_at,r.id),'[]')
    into items
    from portal_private.staff_workflow_dot_references r
    join portal_private.staff_duty_tasks src on (src.project_id,src.id)=(r.project_id,r.source_case_id)
    join portal_private.staff_duty_tasks dst on (dst.project_id,dst.id)=(r.project_id,r.target_case_id)
    join portal_private.staff_workflow_cases tc on (tc.project_id,tc.id)=(r.project_id,r.target_case_id)
    join portal_private.staff_workflow_steps ss on (ss.project_id,ss.case_id,ss.step_key)=(r.project_id,r.source_case_id,r.source_step_key)
    join portal_private.staff_workflow_steps ts on (ts.project_id,ts.case_id,ts.step_key)=(r.project_id,r.target_case_id,r.target_step_key)
    cross join lateral jsonb_array_elements(ss.timeline->'subtasks') dot
    where r.project_id=p_project and (p_case is null or p_case in (r.source_case_id,r.target_case_id))
      and src.deleted_at is null and dst.deleted_at is null and dot->>'key'=r.source_dot_key
      and portal_private.staff_duty_visible_for(p_project,src.id,src.assignee_id,src.shared_team,p_actor,actor.team,actor.can_manage)
      and portal_private.staff_duty_visible_for(p_project,dst.id,dst.assignee_id,dst.shared_team,p_actor,actor.team,actor.can_manage);
  return jsonb_build_object('items',items);
end;
$$;

create function portal_private.staff_dot_reference_save(p_project uuid,p_actor uuid,p_request uuid,p_source uuid,p_source_step text,
  p_dot text,p_source_revision integer,p_target uuid,p_target_step text,p_target_revision integer,p_remove boolean,p_reference uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare src record; dst record; target_stage portal_private.staff_workflow_steps; existing uuid;
  fingerprint bytea; receipt portal_private.staff_workflow_flow_receipts; changed boolean:=false;
begin
  -- The same project write lock serializes this edit with reassignment, stage
  -- removal, timeline changes and a competing reference at either endpoint.
  perform 1 from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_source is null or p_target is null or p_source=p_target or p_remove is null
    or p_remove<>(p_reference is not null) or coalesce(p_source_revision,0)<1 or coalesce(p_target_revision,0)<1
    or exists(select from unnest(array[p_source_step,p_dot,p_target_step]) k where k is null or k !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$') then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  select * into strict src from portal_private.staff_workflow_scope(p_project,p_actor,p_source,false);
  select * into strict dst from portal_private.staff_workflow_scope(p_project,p_actor,p_target,false);
  if (select count(*) from portal_private.staff_duty_tasks t where t.project_id=p_project
    and t.id in (p_source,p_target) and t.deleted_at is null)<>2 then
    raise exception using errcode='42501',message='staff_workflow_unavailable';
  end if;
  fingerprint:=sha256(convert_to(jsonb_build_array('crossCaseDot',p_source,p_source_step,p_dot,p_source_revision,
    p_target,p_target_step,p_target_revision,p_remove,p_reference)::text,'UTF8'));
  select * into receipt from portal_private.staff_workflow_flow_receipts where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if receipt.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return jsonb_build_object('id',receipt.result_id);
  end if;
  select * into strict dst from portal_private.staff_workflow_scope(p_project,p_actor,p_target,true);
  if src.revision<>p_source_revision or dst.revision<>p_target_revision then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  select * into target_stage from portal_private.staff_workflow_steps where (project_id,case_id,step_key)=(p_project,p_target,p_target_step);
  if not found or not exists(select from portal_private.staff_workflow_steps s,jsonb_array_elements(s.timeline->'subtasks') d
    where (s.project_id,s.case_id,s.step_key)=(p_project,p_source,p_source_step) and d->>'key'=p_dot) then
    raise exception using errcode='22023',message='staff_workflow_invalid_steps';
  end if;
  if target_stage.requirement='required' and target_stage.status='skipped' then
    raise exception using errcode='22023',message='staff_workflow_approved_step_locked';
  end if;
  if not p_remove and target_stage.status in ('skipped','not_applicable') then
    raise exception using errcode='22023',message='staff_workflow_invalid_step';
  end if;
  select r.id into existing from portal_private.staff_workflow_dot_references r
    where (r.project_id,r.source_case_id,r.source_step_key,r.source_dot_key,r.target_case_id,r.target_step_key)
      =(p_project,p_source,p_source_step,p_dot,p_target,p_target_step);
  if p_remove then
    if existing is distinct from p_reference then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
    delete from portal_private.staff_workflow_dot_references where (project_id,id)=(p_project,existing);
    changed:=true;
  elsif existing is null then
    insert into portal_private.staff_workflow_dot_references(project_id,source_case_id,source_step_key,source_dot_key,target_case_id,target_step_key,created_by)
      values(p_project,p_source,p_source_step,p_dot,p_target,p_target_step,p_actor) returning id into existing;
    changed:=true;
  end if;
  if changed then
    update portal_private.staff_workflow_cases set revision=revision+1,updated_at=statement_timestamp() where (project_id,id)=(p_project,p_target);
  end if;
  insert into portal_private.staff_workflow_flow_receipts(project_id,actor_id,request_id,command_hash,result_id)
    values(p_project,p_actor,p_request,fingerprint,existing);
  return jsonb_build_object('id',existing);
end;
$$;

-- Move the pointer before the old DOT is removed. The destination key may
-- differ if an older workflow used the same DOT key in both stages.
do $move$
declare definition text:=pg_get_functiondef('portal_private.staff_workflow_move_dot(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor constant text:='    perform portal_private.staff_dot_route_evidence(p_project,target,src_key,dot_key,dest_key,dest_dot,dest.title);';
begin
  if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected workflow DOT relocation'; end if;
  execute replace(definition,anchor,anchor || $sql$
    update portal_private.staff_workflow_dot_references r set source_step_key=dest_key,source_dot_key=dest_dot
      where (r.project_id,r.source_case_id,r.source_step_key,r.source_dot_key)=(p_project,target,src_key,dot_key);$sql$);
end;
$move$;

create function public.portal_staff_workflow_dot_references_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_dot_references(p_project_id,p_expected_actor_id,p_case_id);
$$;
create function public.portal_staff_workflow_dot_reference_save_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,
  p_source_case_id uuid,p_source_step_key text,p_source_dot_key text,p_source_revision integer,
  p_target_case_id uuid,p_target_step_key text,p_target_revision integer,p_remove boolean,p_reference_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_dot_reference_save(p_project_id,p_expected_actor_id,p_request_id,p_source_case_id,p_source_step_key,
    p_source_dot_key,p_source_revision,p_target_case_id,p_target_step_key,p_target_revision,p_remove,p_reference_id);
$$;
create or replace function public.portal_staff_workflow_map_v2(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_overview_mode(p_project_id,p_expected_actor_id,true) ||
    jsonb_build_object('dotReferences',portal_private.staff_dot_references(p_project_id,p_expected_actor_id,null)->'items');
$$;

revoke all on function portal_private.staff_dot_references(uuid,uuid,uuid),
  portal_private.staff_dot_reference_save(uuid,uuid,uuid,uuid,text,text,integer,uuid,text,integer,boolean,uuid),
  public.portal_staff_workflow_dot_references_v1(uuid,uuid,uuid),
  public.portal_staff_workflow_dot_reference_save_v1(uuid,uuid,uuid,uuid,text,text,integer,uuid,text,integer,boolean,uuid)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_dot_references(uuid,uuid,uuid),
  portal_private.staff_dot_reference_save(uuid,uuid,uuid,uuid,text,text,integer,uuid,text,integer,boolean,uuid),
  public.portal_staff_workflow_dot_references_v1(uuid,uuid,uuid),
  public.portal_staff_workflow_dot_reference_save_v1(uuid,uuid,uuid,uuid,text,text,integer,uuid,text,integer,boolean,uuid)
  to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

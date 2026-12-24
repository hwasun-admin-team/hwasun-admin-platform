begin;

-- A co-assignee can check a timeline item without a separate DOT plan. Keep the
-- actual checker and the current edge only, not a copy of the duty or its files.
create table portal_private.staff_joint_dot_results (
  project_id uuid not null, id uuid not null default gen_random_uuid(),
  duty_id uuid not null, step_key text not null, dot_key text not null,
  actor_id uuid not null, person_id uuid not null check(actor_id<>person_id),
  occurred_at timestamptz not null default clock_timestamp(),
  unread boolean not null default true,
  primary key(project_id,id),
  unique(project_id,duty_id,step_key,dot_key,actor_id),
  foreign key(project_id,duty_id,person_id)
    references portal_private.staff_duty_coassignees(project_id,duty_id,user_id) on delete cascade,
  foreign key(project_id,duty_id,step_key)
    references portal_private.staff_workflow_steps(project_id,case_id,step_key) on delete cascade
);
create index staff_joint_by_recipient on portal_private.staff_joint_dot_results(project_id,actor_id,unread);
alter table portal_private.staff_joint_dot_results enable row level security;
revoke all on portal_private.staff_joint_dot_results from public,anon,authenticated,service_role;
grant select,insert,delete,update(unread,step_key,dot_key) on portal_private.staff_joint_dot_results to portal_foundation_executor;
create policy staff_joint_executor on portal_private.staff_joint_dot_results to portal_foundation_executor
  using(true) with check(true);

create function portal_private.staff_joint_result_changed()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  perform portal_private.staff_result_notify(coalesce(new.project_id,old.project_id),
    coalesce(new.actor_id,old.actor_id),coalesce(new.person_id,old.person_id));
  return null;
end;
$$;
revoke all on function portal_private.staff_joint_result_changed() from public,anon,authenticated,service_role;
create trigger staff_joint_result_changed after insert or delete or update of unread,step_key,dot_key
  on portal_private.staff_joint_dot_results for each row execute function portal_private.staff_joint_result_changed();

-- Trigger order: the direct assignment result wins over a joint result, then
-- the existing stage request deduplication checks both kinds of result.
create function portal_private.staff_shared_timeline_results()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare person_ uuid:=portal_private.foundation_actor(); changed record;
begin
  for changed in
    select was.key, coalesce(now_.value='true'::jsonb,false) as checked
    from jsonb_each(portal_private.staff_workflow_dot_flags(old.timeline->'subtasks')) was
    left join jsonb_each(portal_private.staff_workflow_dot_flags(new.timeline->'subtasks')) now_ using(key)
    where (was.value='true'::jsonb)<>coalesce(now_.value='true'::jsonb,false)
  loop
    if not changed.checked then
      delete from portal_private.staff_joint_dot_results
        where (project_id,duty_id,step_key,dot_key)=(new.project_id,new.case_id,new.step_key,changed.key);
    elsif person_ is not null then
      insert into portal_private.staff_joint_dot_results(project_id,duty_id,step_key,dot_key,actor_id,person_id)
        select new.project_id,new.case_id,new.step_key,changed.key,dest.id,person_
        from portal_private.staff_duty_tasks t
        join portal_private.staff_duty_coassignees c on (c.project_id,c.duty_id,c.user_id)=(t.project_id,t.id,person_)
        cross join lateral (select t.assignee_id id union select c.result_shared_by) dest
        where (t.project_id,t.id)=(new.project_id,new.case_id) and t.deleted_at is null
          and t.assignee_id<>person_ and dest.id<>person_
          and not portal_private.staff_has_direct_completion(new.project_id,dest.id,new.case_id,person_,
            'dot',new.step_key,changed.key,null)
        on conflict do nothing;
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function portal_private.staff_shared_timeline_results() from public,anon,authenticated,service_role;
create trigger staff_shared_timeline_results after update on portal_private.staff_workflow_steps
  for each row when (old.timeline->'subtasks' is distinct from new.timeline->'subtasks')
  execute function portal_private.staff_shared_timeline_results();

do $enter$
declare
  may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('joint_completion.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('joint_completion.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- This is a projection, never a final completion. Reopening the last item or
-- changing the assignment immediately changes the next read. A dated instance
-- cannot finish its series. An unanswered material request stays independent.
create function portal_private.staff_personal_finish(project_ uuid,duty_ uuid,actor_ uuid)
returns timestamptz language sql stable security invoker set search_path='' set row_security=on as $$
  with own as (
    select d.val->>'done'='true' checked, e.occurred_at
    from portal_private.staff_workflow_dot_plans p
    join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(p.project_id,p.case_id,p.step_key)
    join lateral jsonb_array_elements(s.timeline->'subtasks') d(val) on d.val->>'key'=p.dot_key
    left join portal_private.staff_result_events e on (e.project_id,e.source,e.object_id,e.event_kind,e.person_id)
      =(project_,'dot',p.id,'completion',actor_)
    where (p.project_id,p.case_id,p.assignee_id)=(project_,duty_,actor_) and p.occurrence_on is null
  ), joint as (
    select max(occurred_at) at_ from portal_private.staff_joint_dot_results
      where (project_id,duty_id,person_id)=(project_,duty_,actor_)
  )
  select case
    when exists(select from own where checked is not true) then null
    when exists(select from portal_private.staff_workflow_stage_help h
      where (h.project_id,h.case_id,h.recipient_id,h.state)=(project_,duty_,actor_,'requested')) then null
    when exists(select from own where checked and occurred_at is not null)
      then greatest((select max(occurred_at) from own),joint.at_)
    when joint.at_ is not null and not exists(
      select from portal_private.staff_workflow_steps s where (s.project_id,s.case_id)=(project_,duty_)
        and s.status not in ('done','skipped','not_applicable'))
      then joint.at_
    end
  from joint;
$$;
revoke all on function portal_private.staff_personal_finish(uuid,uuid,uuid) from public,anon,authenticated,service_role;

do $patch$
declare
  body text; anchor text;
begin
  -- The narrow evidence-routing role can change only routing keys. Let the
  -- authorized outer command wake the affected inboxes after it returns,
  -- without giving that role access to notifications or participant data.
  body:=pg_get_functiondef('portal_private.staff_result_wake()'::regprocedure);
  anchor:='if tg_table_name=''staff_workflow_stage_help'' then';
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected stage notification'; end if;
  execute replace(body,anchor,anchor||$ins$
    if tg_op='UPDATE' and current_user='portal_dot_route_executor' then return null; end if;$ins$);

  -- Move the existing receipt before the old timeline is pruned. The
  -- destination key may have changed to avoid a collision. Neither the
  -- completion time nor the recipient's read state changes on relocation.
  body:=pg_get_functiondef('portal_private.staff_workflow_move_dot(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor:='perform portal_private.staff_dot_route_evidence(p_project,target,src_key,dot_key,dest_key,dest_dot,dest.title);';
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected DOT relocation'; end if;
  execute replace(body,anchor,anchor||$ins$
    update portal_private.staff_joint_dot_results j set step_key=dest_key,dot_key=dest_dot
      where (j.project_id,j.duty_id,j.step_key,j.dot_key)=(p_project,target,src_key,cmd->>'dotKey');
    perform portal_private.staff_result_notify(p_project,variadic array(
      select who.id from portal_private.staff_workflow_stage_help h
      cross join lateral (values (h.sender_id),(h.recipient_id)) who(id)
      where (h.project_id,h.case_id,h.step_key,h.dot_key)=(p_project,target,dest_key,dest_dot)
    ));$ins$);

  body:=pg_get_functiondef('portal_private.staff_duty_list(uuid,uuid,text)'::regprocedure);
  anchor:='portal_private.staff_duty_participants(p_project,t.id,t.assignee_id,p_actor)';
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected staff duty list'; end if;
  execute replace(body,anchor,anchor||$ins$ || case when t.completed_at is null and t.assignee_id<>p_actor
    and not coalesce((t.calendar->>'recurring')::boolean,false)
    and portal_private.staff_duty_is_coassignee(p_project,t.id,p_actor)
    then jsonb_build_object('personalCompletedAt',portal_private.staff_personal_finish(p_project,t.id,p_actor))
    else '{}'::jsonb end$ins$);

  body:=pg_get_functiondef('portal_private.staff_has_direct_completion(uuid,uuid,uuid,uuid,text,text,text,date)'::regprocedure);
  anchor:='select exists(';
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected completion deduplication'; end if;
  execute replace(body,anchor,$ins$select (kind_='dot' and day_ is null and exists(
    select from portal_private.staff_joint_dot_results j
    where (j.project_id,j.duty_id,j.actor_id,j.person_id,j.step_key,j.dot_key)=
          (project_,case_,sender_,recipient_,step_,dot_)
    )) or exists($ins$);

  body:=pg_get_functiondef('portal_private.staff_results_for(uuid,uuid,boolean,text,boolean,text,uuid)'::regprocedure);
  anchor:='else false end;';
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected staff results'; end if;
  execute replace(body,anchor,$ins$else false end
  union all
  select 'jointDot',j.id,j.occurred_at,jsonb_build_object(
    'source','jointDot','id',j.id,'caseId',t.id,'title',t.title,'stepKey',s.step_key,'stepTitle',s.title,
    'kind','completion','target',d.item->>'title','person',c.display_name,'unread',j.unread,
    'occurredAt',to_char(j.occurred_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
  from portal_private.staff_joint_dot_results j
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(j.project_id,j.duty_id) and t.deleted_at is null
  join portal_private.staff_duty_coassignees c on (c.project_id,c.duty_id,c.user_id)=(j.project_id,j.duty_id,j.person_id)
  join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(j.project_id,j.duty_id,j.step_key)
  join lateral jsonb_array_elements(s.timeline->'subtasks') d(item) on d.item->>'key'=j.dot_key and d.item->'done'='true'::jsonb
  where (j.project_id,j.actor_id)=(p_project,p_actor) and (p_detail or j.unread)
    and (p_source is null or p_source='jointDot') and (p_id is null or p_id=j.id)
    and (t.assignee_id=p_actor or (p_manager and c.result_shared_by=p_actor))
    and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,p_team,p_manager);$ins$);

  body:=pg_get_functiondef('portal_private.staff_result_ack(uuid,uuid,text,uuid,timestamptz)'::regprocedure);
  anchor:='update portal_private.staff_result_events set unread=false';
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected result receipt'; end if;
  execute replace(body,anchor,$ins$if p_source='jointDot' then
    update portal_private.staff_joint_dot_results set unread=false
      where (project_id,actor_id,id,occurred_at)=(p_project,p_actor,p_id,latest) and unread;
    return true;
  end if;
  $ins$||anchor);
end;
$patch$;

-- Restore only the single verified missed transition reported before this
-- trigger existed. Never replay other history, undo an edit or close the duty.
with matches as (
  select w.project_id, t.id as duty_id, s.step_key, a.item->>'key' as dot_key,
         t.assignee_id as actor_id, c.user_id as person_id, w.recorded_at
  from portal_private.staff_workflow_events w
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(w.project_id,w.case_id)
  join portal_private.staff_duty_coassignees c on (c.project_id,c.duty_id,c.user_id)=(t.project_id,t.id,w.actor_id)
  join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(t.project_id,t.id,'evidence')
  join lateral jsonb_array_elements(w.timeline_change#>'{after,subtasks}') a(item) on a.item->'done'='true'::jsonb
  join lateral jsonb_array_elements(w.timeline_change#>'{before,subtasks}') b(item)
    on b.item->>'key'=a.item->>'key' and b.item->'done'='false'::jsonb
  join lateral jsonb_array_elements(s.timeline->'subtasks') d(item)
    on d.item->>'key'=a.item->>'key' and d.item->'done'='true'::jsonb
  where w.recorded_at=timestamptz '2026-12-18 07:33:32.432758+00'
    and w.action='editTimeline' and w.timeline_change->>'stepKey'=s.step_key
    and t.assignee_id<>c.user_id and t.due_on=date '2026-12-18' and t.completed_at is null and t.deleted_at is null
    and not exists(select from portal_private.staff_workflow_steps x
      where (x.project_id,x.case_id)=(t.project_id,t.id) and x.status<>'done')
    and not exists(select from portal_private.staff_workflow_dot_plans p
      where (p.project_id,p.case_id,p.step_key,p.dot_key)=(t.project_id,t.id,s.step_key,a.item->>'key'))
    and not exists(select from portal_private.staff_workflow_events more
      where (more.project_id,more.case_id)=(t.project_id,t.id) and more.recorded_at>w.recorded_at
        and more.timeline_change->>'stepKey'=s.step_key)
    and not exists(select from portal_private.staff_workflow_stage_help h
      where (h.project_id,h.case_id,h.recipient_id,h.state)=(t.project_id,t.id,c.user_id,'requested'))
)
insert into portal_private.staff_joint_dot_results(project_id,duty_id,step_key,dot_key,actor_id,person_id,occurred_at)
  select project_id,duty_id,step_key,dot_key,actor_id,person_id,recorded_at
  from matches m where (select count(*) from matches)=1
    and not portal_private.staff_has_direct_completion(m.project_id,m.actor_id,m.duty_id,m.person_id,
      'dot',m.step_key,m.dot_key,null)
  on conflict do nothing;

reset role;
do $leave$
begin
  if current_setting('joint_completion.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('joint_completion.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('joint_completion.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
notify pgrst,'reload schema';
commit;

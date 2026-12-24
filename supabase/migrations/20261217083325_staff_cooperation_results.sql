begin;

-- Only an account's revision is published. Request details always come from
-- the authenticated read RPC, subject to the current duty and evidence ACLs.
create table public.portal_staff_result_revisions (
  project_id uuid not null, actor_id uuid not null, revision bigint not null default 1,
  primary key (project_id,actor_id)
);
alter table public.portal_staff_result_revisions enable row level security;
revoke all on public.portal_staff_result_revisions from public,anon,authenticated,service_role;
grant select on public.portal_staff_result_revisions to authenticated;
grant select,insert,update(revision) on public.portal_staff_result_revisions to portal_foundation_executor;
create policy staff_revision_writer on public.portal_staff_result_revisions to portal_foundation_executor
  using(true) with check(true);

-- A receipt stores identities and time only. Keep independent contributions so
-- undoing completion reveals an earlier reply, and withdrawing one attachment
-- does not dismiss another. The read RPC groups them into one card per target.
create table portal_private.staff_result_events (
  project_id uuid not null, actor_id uuid not null, source text not null check(source in ('dot','duty','handoff')),
  object_id uuid not null, duty_id uuid not null, person_id uuid not null check(actor_id<>person_id),
  event_kind text not null check(event_kind in ('completion','answer','file')),
  reference_id uuid not null, occurred_at timestamptz not null default clock_timestamp(),
  unread boolean not null default true,
  primary key(project_id,actor_id,source,object_id,event_kind,reference_id),
  foreign key(project_id,duty_id) references portal_private.staff_duty_tasks(project_id,id) on delete cascade
);
create index staff_results_by_target on portal_private.staff_result_events(project_id,source,object_id);
create index staff_results_by_duty on portal_private.staff_result_events(project_id,duty_id);
alter table portal_private.staff_result_events enable row level security;
revoke all on portal_private.staff_result_events from public,anon,authenticated,service_role;
grant select,insert,delete,update(unread,occurred_at) on portal_private.staff_result_events to portal_foundation_executor;
create policy staff_result_executor on portal_private.staff_result_events to portal_foundation_executor
  using(true) with check(true);

-- A manager can assign on behalf of a duty holder. Record the sender for
-- future shares, without guessing the identity behind older assignments.
alter table portal_private.staff_workflow_dot_plans add column result_requested_by uuid;
alter table portal_private.staff_duty_coassignees add column result_shared_by uuid;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
grant trigger on portal_private.staff_result_events,portal_private.staff_workflow_stage_help,
  portal_private.staff_help_completions,portal_private.staff_help_reads,portal_private.staff_stage_help_messages,
  portal_private.staff_workflow_dot_plans,portal_private.staff_duty_coassignees,portal_private.staff_workflow_steps,
  portal_private.staff_workflow_files,portal_private.staff_submission_recalls,portal_private.staff_duty_tasks,
  portal_private.staff_workflow_handoffs to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_revision_allowed(p_project uuid)
returns boolean language sql volatile security definer set search_path='' set row_security=on as $$
  select (select portal_private.foundation_actor()) is not null and exists(
    select from portal_private.staff_duty_people(p_project,(select portal_private.foundation_actor()))
  );
$$;
revoke all on function portal_private.staff_revision_allowed(uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_revision_allowed(uuid) to authenticated;

create function portal_private.staff_result_notify(p_project uuid, variadic viewers uuid[])
returns void language sql volatile security invoker set search_path='' set row_security=on as $$
  insert into public.portal_staff_result_revisions(project_id,actor_id)
    select distinct p_project,u from unnest(viewers) u where u is not null order by u
  on conflict(project_id,actor_id) do update set revision=portal_staff_result_revisions.revision+1;
$$;

-- The same change feed wakes the existing stage inbox on another device,
-- including after a reply, recall, undo or read receipt.
create function portal_private.staff_result_wake()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare sender_ uuid; recipient_ uuid;
begin
  if tg_table_name='staff_workflow_stage_help' then
    perform portal_private.staff_result_notify(new.project_id,new.sender_id,new.recipient_id);
  elsif tg_table_name in ('staff_help_completions','staff_stage_help_messages') then
    select sender_id,recipient_id into sender_,recipient_ from portal_private.staff_workflow_stage_help
      where (project_id,id)=(coalesce(new.project_id,old.project_id),coalesce(new.help_id,old.help_id));
    perform portal_private.staff_result_notify(coalesce(new.project_id,old.project_id),sender_,recipient_);
  else
    perform portal_private.staff_result_notify(coalesce(new.project_id,old.project_id),coalesce(new.actor_id,old.actor_id));
  end if;
  return null;
end;
$$;

create function portal_private.staff_result_sender()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if tg_table_name='staff_duty_coassignees' then
    new.result_shared_by:=portal_private.foundation_actor();
  elsif tg_op='INSERT' or new.assignee_id is distinct from old.assignee_id then
    new.result_requested_by:=case when new.assignee_id is not null then portal_private.foundation_actor() end;
  end if;
  return new;
end;
$$;

-- Only the assigned helper can cause a delivery. A primary/manager checking
-- their own plan must never be reported as the helper's work.
create function portal_private.staff_dot_result(p_project uuid,p_plan uuid,p_event text,p_ref uuid)
returns void language sql volatile security invoker set search_path='' set row_security=on as $$
  insert into portal_private.staff_result_events(project_id,actor_id,source,object_id,duty_id,person_id,event_kind,reference_id)
    select t.project_id,dest.id,'dot',p.id,t.id,p.assignee_id,p_event,p_ref
    from portal_private.staff_workflow_dot_plans p
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p.project_id,p.case_id) and t.deleted_at is null
    cross join lateral (select t.assignee_id as id union select p.result_requested_by) dest
    where (p.project_id,p.id,p.assignee_id)=(p_project,p_plan,portal_private.foundation_actor())
      and dest.id<>p.assignee_id
  on conflict(project_id,actor_id,source,object_id,event_kind,reference_id)
    do update set occurred_at=excluded.occurred_at,unread=true;
$$;

create function portal_private.staff_dot_result_change()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if tg_op='DELETE' or old.assignee_id is distinct from new.assignee_id then
    delete from portal_private.staff_result_events
      where (project_id,source,object_id)=(old.project_id,'dot',old.id);
    perform portal_private.staff_result_notify(old.project_id,old.assignee_id,new.assignee_id);
    return null;
  end if;
  if new.assignee_id is null then return null; end if;
  if new.response is distinct from old.response then
    if btrim(new.response)<>'' then
      perform portal_private.staff_dot_result(new.project_id,new.id,'answer',new.id);
    else
      delete from portal_private.staff_result_events
        where (project_id,source,object_id,event_kind)=(new.project_id,'dot',new.id,'answer');
    end if;
  end if;
  if new.occurrence_on is not null and new.occurrence_done<>old.occurrence_done then
    if new.occurrence_done then
      perform portal_private.staff_dot_result(new.project_id,new.id,'completion',new.id);
    else
      delete from portal_private.staff_result_events
        where (project_id,source,object_id,event_kind)=(new.project_id,'dot',new.id,'completion');
    end if;
  end if;
  return null;
end;
$$;

-- Non-recurring completion is written to the timeline, not the plan row.
create function portal_private.staff_timeline_results()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare item record;
begin
  for item in
    select p.id,cur.value='true'::jsonb as done
    from portal_private.staff_workflow_dot_plans p
    join jsonb_each(portal_private.staff_workflow_dot_flags(old.timeline->'subtasks')) prev on prev.key=p.dot_key
    join jsonb_each(portal_private.staff_workflow_dot_flags(new.timeline->'subtasks')) cur on cur.key=p.dot_key
    where (p.project_id,p.case_id,p.step_key)=(new.project_id,new.case_id,new.step_key)
      and p.assignee_id is not null and p.occurrence_on is null and prev.value<>cur.value
  loop
    if item.done then
      perform portal_private.staff_dot_result(new.project_id,item.id,'completion',item.id);
    else
      delete from portal_private.staff_result_events
        where (project_id,source,object_id,event_kind)=(new.project_id,'dot',item.id,'completion');
    end if;
  end loop;
  return null;
end;
$$;

create function portal_private.staff_file_result_change()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if tg_table_name='staff_submission_recalls' then
    delete from portal_private.staff_result_events
      where (project_id,source,object_id,event_kind,person_id)=(new.project_id,'dot',new.target_id,'file',new.actor_id)
        and reference_id=any(new.withdrawn_file_ids);
  elsif new.uploader=new.dot_plan_recipient then
    perform portal_private.staff_dot_result(new.project_id,new.dot_plan_id,'file',new.id);
  end if;
  return null;
end;
$$;

create function portal_private.staff_duty_result_change()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if old.deleted_at is distinct from new.deleted_at then
    perform portal_private.staff_result_notify(new.project_id,variadic array(
      select distinct actor_id from portal_private.staff_result_events
      where (project_id,duty_id)=(new.project_id,new.id)
    ));
  end if;
  if old.completed_at is null and new.completed_at is not null then
    insert into portal_private.staff_result_events(project_id,actor_id,source,object_id,duty_id,person_id,event_kind,reference_id)
    select new.project_id,dest.id,'duty',new.id,new.id,new.completed_by,'completion',new.id
    from (
      select new.assigned_by as id
      union select user_id from portal_private.staff_duty_coassignees where (project_id,duty_id)=(new.project_id,new.id)
      union select result_shared_by from portal_private.staff_duty_coassignees where (project_id,duty_id)=(new.project_id,new.id)
    ) dest where dest.id<>new.completed_by;
  elsif old.completed_at is not null and new.completed_at is null then
    delete from portal_private.staff_result_events where (project_id,source,object_id)=(new.project_id,'duty',new.id);
  end if;
  return null;
end;
$$;

create function portal_private.staff_handoff_result()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  insert into portal_private.staff_result_events(project_id,actor_id,source,object_id,duty_id,person_id,event_kind,reference_id)
    values(new.project_id,new.sender_id,'handoff',new.id,new.case_id,new.recipient_id,'answer',new.id);
  return null;
end;
$$;


-- The result of a direct assignment takes precedence over a simultaneous
-- completion signal from a material request for the very same work.
create function portal_private.staff_has_direct_completion(
  project_ uuid,sender_ uuid,case_ uuid,recipient_ uuid,kind_ text,step_ text,dot_ text,day_ date
) returns boolean language sql volatile security invoker set search_path='' set row_security=on as $$
  select exists(
    select from portal_private.staff_result_events e
    left join portal_private.staff_workflow_dot_plans p
      on e.source='dot' and (p.project_id,p.id)=(e.project_id,e.object_id)
    where (e.project_id,e.actor_id,e.duty_id,e.person_id,e.event_kind)=
          (project_,sender_,case_,recipient_,'completion')
      and ((kind_='band' and e.source='duty') or
           (kind_='dot' and (p.step_key,p.dot_key)=(step_,dot_) and p.occurrence_on is not distinct from day_))
  );
$$;
revoke all on function portal_private.staff_has_direct_completion(uuid,uuid,uuid,uuid,text,text,text,date)
  from public,anon,authenticated,service_role;

-- An answered request still receives later applicable completion updates.
create or replace function portal_private.staff_help_check_changed(
  project_ uuid,case_ uuid,step_ text,kind_ text,dot_ text,day_ date,title_ text,checked_ boolean
) returns void language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if checked_ then
    insert into portal_private.staff_help_completions(project_id,help_id,kind,dot_key,occurrence_on,title)
    select h.project_id,h.id,kind_,coalesce(dot_,''),day_,title_
    from portal_private.staff_workflow_stage_help h
    where (h.project_id,h.case_id)=(project_,case_)
      and (step_ is null or h.step_key=step_) and (h.dot_key is null or h.dot_key=dot_)
      and h.recipient_id=portal_private.foundation_actor() and h.state in ('requested','answered')
      and not portal_private.staff_has_direct_completion(
        project_,h.sender_id,case_,h.recipient_id,kind_,step_,dot_,day_)
    on conflict do nothing;
  else
    delete from portal_private.staff_help_completions d using portal_private.staff_workflow_stage_help h
    where (d.project_id,d.help_id)=(h.project_id,h.id) and (h.project_id,h.case_id)=(project_,case_)
      and (step_ is null or h.step_key=step_) and (d.kind,d.dot_key)=(kind_,coalesce(dot_,''))
      and d.occurrence_on is not distinct from day_;
  end if;
end;
$$;

-- The manual stage command has a separate branch for explicitly targeted dots.
do $patch$
declare
  def text:=pg_get_functiondef('portal_private.staff_help_step_checks()'::regprocedure);
  anchor text:='h.state=''requested''';
begin
  if cardinality(string_to_array(def,anchor))<>2 then raise exception 'Unexpected stage help completion trigger'; end if;
  execute replace(def,anchor,$filter$h.state in ('requested','answered')
            and not portal_private.staff_has_direct_completion(
              new.project_id,h.sender_id,new.case_id,h.recipient_id,'dot',new.step_key,change_.key,null)$filter$);
end;
$patch$;

create function portal_private.staff_results_for(
  p_project uuid,p_actor uuid,p_manager boolean,p_team text,p_detail boolean,p_source text default null,p_id uuid default null
) returns table(source text,id uuid,at_ timestamptz,payload jsonb)
language sql volatile security invoker set search_path='' set row_security=on as $$
  with latest as (
    select distinct on (e.source,e.object_id) e.*
    from portal_private.staff_result_events e
    where (e.project_id,e.actor_id)=(p_project,p_actor)
      and (p_source is null or e.source=p_source) and (p_id is null or e.object_id=p_id)
      and (p_detail or e.unread)
    order by e.source,e.object_id,e.occurred_at desc,e.reference_id
  )
  select e.source,e.object_id,e.occurred_at,
    jsonb_build_object(
      'id',e.object_id,'caseId',t.id,'source',e.source,
      'stepKey',coalesce(p.step_key,h.step_key,''),'stepTitle',coalesce(s.title,h.step_title,''),
      'kind',case when e.event_kind='completion' then 'completion' else 'answer' end,
      'title',t.title,'person',case e.source when 'duty' then t.completed_by_name
        when 'handoff' then h.recipient_name else coalesce(person.name,'협조 담당자') end,
      'target',case e.source
        when 'dot' then (dot.item->>'title')||coalesce(' · '||p.occurrence_on::text||' 회차','')
        when 'handoff' then case h.state when 'accepted' then '인수' else '반송' end
        else '' end,
      'occurredAt',to_char(e.occurred_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'unread',e.unread
    ) || case when p_detail then jsonb_build_object(
      'note',coalesce(p.note,h.note,''),'response',coalesce(p.response,h.response_note,'')
    ) else '{}'::jsonb end || case when p_detail and e.source='dot' then jsonb_build_object(
      'fileCount',(select count(*) from portal_private.staff_workflow_files f
        where (f.project_id,f.case_id,f.step_key,f.dot_key,f.dot_plan_id)=(p.project_id,p.case_id,p.step_key,p.dot_key,p.id)
          and f.committed_at is not null and f.uploader=p.assignee_id and f.dot_plan_recipient=p.assignee_id)
    ) else '{}'::jsonb end
  from latest e
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(e.project_id,e.duty_id) and t.deleted_at is null
  left join portal_private.staff_workflow_dot_plans p on e.source='dot'
    and (p.project_id,p.id,p.case_id,p.assignee_id)=(e.project_id,e.object_id,t.id,e.person_id)
  left join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(p.project_id,p.case_id,p.step_key)
  left join lateral jsonb_array_elements(s.timeline->'subtasks') dot(item) on dot.item->>'key'=p.dot_key
  left join lateral portal_private.staff_duty_people(p_project,e.person_id) person on e.source='dot' and person.id=e.person_id
  left join portal_private.staff_workflow_handoffs h on e.source='handoff'
    and (h.project_id,h.id,h.case_id,h.sender_id,h.recipient_id)=(e.project_id,e.object_id,t.id,p_actor,e.person_id)
  where portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,p_team,p_manager)
    and case e.source
      when 'dot' then dot.item is not null and (t.assignee_id=p_actor or (p_manager and p.result_requested_by=p_actor))
      when 'duty' then t.completed_by=e.person_id and t.completed_at is not null and (
        portal_private.staff_duty_is_coassignee(p_project,t.id,p_actor) or (p_manager and (
          t.assigned_by=p_actor or exists(select from portal_private.staff_duty_coassignees a
            where (a.project_id,a.duty_id,a.result_shared_by)=(p_project,t.id,p_actor)))))
      when 'handoff' then h.state in ('accepted','returned')
      else false end;
$$;

create function portal_private.staff_results(p_project uuid,p_actor uuid,p_detail boolean)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; result jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  select jsonb_build_object('rows',coalesce(jsonb_agg(r.payload order by r.at_ desc,r.source,r.id),'[]'::jsonb))
    into result from portal_private.staff_results_for(p_project,p_actor,actor.can_manage,actor.team,coalesce(p_detail,false)) r;
  return result;
end;
$$;

create function portal_private.staff_result_ack(p_project uuid,p_actor uuid,p_source text,p_id uuid,p_alert_at timestamptz)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; latest timestamptz;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  select r.at_ into latest from portal_private.staff_results_for(p_project,p_actor,actor.can_manage,actor.team,true,p_source,p_id) r
    where (r.source,r.id)=(p_source,p_id);
  if not found then raise exception using errcode='42501',message='staff_result_unavailable'; end if;
  if latest is distinct from p_alert_at then return false; end if;
  update portal_private.staff_result_events set unread=false
    where (project_id,actor_id,source,object_id)=(p_project,p_actor,p_source,p_id) and unread and occurred_at<=latest;
  return true;
end;
$$;

create function public.portal_staff_results_v1(p_project_id uuid,p_expected_actor_id uuid,p_include_read boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_results(p_project_id,p_expected_actor_id,p_include_read);
$$;
create function public.portal_staff_result_ack_v1(p_project_id uuid,p_expected_actor_id uuid,p_source text,p_id uuid,p_alert_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_result_ack(p_project_id,p_expected_actor_id,p_source,p_id,p_alert_at);
$$;
revoke all on function portal_private.staff_result_notify(uuid,uuid[]),portal_private.staff_result_wake(),
  portal_private.staff_result_sender(),portal_private.staff_dot_result(uuid,uuid,text,uuid),
  portal_private.staff_dot_result_change(),portal_private.staff_timeline_results(),
  portal_private.staff_file_result_change(),portal_private.staff_duty_result_change(),portal_private.staff_handoff_result(),
  portal_private.staff_results_for(uuid,uuid,boolean,text,boolean,text,uuid),
  portal_private.staff_results(uuid,uuid,boolean),portal_private.staff_result_ack(uuid,uuid,text,uuid,timestamptz),
  public.portal_staff_results_v1(uuid,uuid,boolean),public.portal_staff_result_ack_v1(uuid,uuid,text,uuid,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_results(uuid,uuid,boolean),
  portal_private.staff_result_ack(uuid,uuid,text,uuid,timestamptz),
  public.portal_staff_results_v1(uuid,uuid,boolean),public.portal_staff_result_ack_v1(uuid,uuid,text,uuid,timestamptz)
  to authenticated;
create trigger staff_result_changed after insert or update or delete on portal_private.staff_result_events
  for each row execute function portal_private.staff_result_wake();
create trigger staff_help_changed after insert or update on portal_private.staff_workflow_stage_help
  for each row execute function portal_private.staff_result_wake();
create trigger staff_help_check_changed after insert or delete on portal_private.staff_help_completions
  for each row execute function portal_private.staff_result_wake();
create trigger staff_help_marked after insert or update on portal_private.staff_help_reads
  for each row execute function portal_private.staff_result_wake();
create trigger staff_help_followup after insert on portal_private.staff_stage_help_messages
  for each row execute function portal_private.staff_result_wake();

create trigger staff_result_dot_sender before insert or update of assignee_id on portal_private.staff_workflow_dot_plans
  for each row execute function portal_private.staff_result_sender();
create trigger staff_result_duty_sender before insert on portal_private.staff_duty_coassignees
  for each row execute function portal_private.staff_result_sender();
-- PostgreSQL runs same-kind triggers in name order. The staff_result_*
-- checks must run before workflow_help_* to deduplicate an overlapping alert.
create trigger staff_result_dot after update of assignee_id,response,occurrence_done or delete on portal_private.staff_workflow_dot_plans
  for each row execute function portal_private.staff_dot_result_change();
create trigger staff_result_timeline after update on portal_private.staff_workflow_steps
  for each row when (old.timeline->'subtasks' is distinct from new.timeline->'subtasks')
  execute function portal_private.staff_timeline_results();
create trigger staff_result_file after update of committed_at on portal_private.staff_workflow_files
  for each row when (new.dot_plan_id is not null and old.committed_at is null and new.committed_at is not null)
  execute function portal_private.staff_file_result_change();
create trigger staff_result_recall after insert on portal_private.staff_submission_recalls
  for each row when (new.kind='dot' and cardinality(new.withdrawn_file_ids)>0)
  execute function portal_private.staff_file_result_change();
create trigger staff_result_duty after update of completed_at,deleted_at on portal_private.staff_duty_tasks
  for each row when (old.completed_at is distinct from new.completed_at or old.deleted_at is distinct from new.deleted_at)
  execute function portal_private.staff_duty_result_change();
create trigger staff_result_handoff after update of state on portal_private.staff_workflow_handoffs
  for each row when (old.state='sent' and new.state in ('accepted','returned'))
  execute function portal_private.staff_handoff_result();

reset role;
revoke trigger on portal_private.staff_result_events,portal_private.staff_workflow_stage_help,
  portal_private.staff_help_completions,portal_private.staff_help_reads,portal_private.staff_stage_help_messages,
  portal_private.staff_workflow_dot_plans,portal_private.staff_duty_coassignees,portal_private.staff_workflow_steps,
  portal_private.staff_workflow_files,portal_private.staff_submission_recalls,portal_private.staff_duty_tasks,
  portal_private.staff_workflow_handoffs from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;

create policy staff_revision_self on public.portal_staff_result_revisions for select to authenticated
  using(actor_id=(select auth.uid()) and portal_private.staff_revision_allowed(project_id));

do $publication$
begin
  if exists(select from pg_publication where pubname='supabase_realtime')
    and not exists(select from pg_publication_tables where pubname='supabase_realtime'
      and schemaname='public' and tablename='portal_staff_result_revisions') then
    alter publication supabase_realtime add table public.portal_staff_result_revisions;
  end if;
end;
$publication$;
notify pgrst,'reload schema';
commit;

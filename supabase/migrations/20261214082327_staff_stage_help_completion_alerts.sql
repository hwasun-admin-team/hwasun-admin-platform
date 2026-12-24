begin;

-- A request, a file reply and a completion are independent. Keep only active
-- completion signals. Undoing a check retracts exactly that signal, even if
-- somebody else with edit rights does the undo.
create table portal_private.staff_help_completions (
  project_id uuid not null, help_id uuid not null,
  kind text not null check (kind in ('dot','step','band')),
  dot_key text not null, occurrence_on date, title text not null,
  completed_at timestamptz not null default clock_timestamp(),
  foreign key (project_id,help_id) references portal_private.staff_workflow_stage_help(project_id,id) on delete cascade,
  unique nulls not distinct (project_id,help_id,kind,dot_key,occurrence_on)
);
create table portal_private.staff_help_reads (
  project_id uuid not null, help_id uuid not null, actor_id uuid not null, seen_through timestamptz not null,
  primary key(project_id,help_id,actor_id),
  foreign key (project_id,help_id) references portal_private.staff_workflow_stage_help(project_id,id) on delete cascade
);
create index workflow_help_sent_alerts on portal_private.staff_workflow_stage_help(project_id,sender_id);
alter table portal_private.staff_help_completions enable row level security;
alter table portal_private.staff_help_reads enable row level security;
revoke all on portal_private.staff_help_completions,portal_private.staff_help_reads from public,anon,authenticated,service_role;
grant select,insert,delete on portal_private.staff_help_completions to portal_foundation_executor;
grant select,insert,update(seen_through) on portal_private.staff_help_reads to portal_foundation_executor;
create policy help_completion_executor on portal_private.staff_help_completions to portal_foundation_executor
  using(true) with check(exists(select 1 from portal_private.staff_workflow_stage_help h
    where (h.project_id,h.id,h.recipient_id)=(staff_help_completions.project_id,help_id,(select portal_private.foundation_actor()))));
create policy help_reads_executor on portal_private.staff_help_reads to portal_foundation_executor
  using(actor_id=(select portal_private.foundation_actor())) with check(actor_id=(select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
grant trigger on portal_private.staff_workflow_steps,portal_private.staff_workflow_dot_plans,portal_private.staff_duty_tasks to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_help_check_changed(
  project_ uuid,case_ uuid,step_ text,kind_ text,dot_ text,day_ date,title_ text,checked_ boolean
) returns void language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if checked_ then
    insert into portal_private.staff_help_completions(project_id,help_id,kind,dot_key,occurrence_on,title)
    select h.project_id,h.id,kind_,coalesce(dot_,''),day_,title_
    from portal_private.staff_workflow_stage_help h
    where (h.project_id,h.case_id)=(project_,case_)
      and (step_ is null or h.step_key=step_) and (h.dot_key is null or h.dot_key=dot_)
      and h.recipient_id=portal_private.foundation_actor() and h.state='requested'
    on conflict do nothing;
  else
    delete from portal_private.staff_help_completions d using portal_private.staff_workflow_stage_help h
    where (d.project_id,d.help_id)=(h.project_id,h.id) and (h.project_id,h.case_id)=(project_,case_)
      and (step_ is null or h.step_key=step_) and (d.kind,d.dot_key)=(kind_,coalesce(dot_,''))
      and d.occurrence_on is not distinct from day_;
  end if;
end;
$$;

create function portal_private.staff_help_step_checks()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare change_ record;
begin
  if not exists(select from portal_private.staff_workflow_stage_help h
    where (h.project_id,h.case_id,h.step_key)=(new.project_id,new.case_id,new.step_key)) then return new; end if;
  -- A final dot can also set status='done'. Do not announce it twice.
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
      perform portal_private.staff_help_check_changed(new.project_id,new.case_id,new.step_key,'dot',change_.key,null,change_.title,change_.checked);
    end loop;
  end if;
  return new;
end;
$$;
create trigger workflow_help_step_checks after update on portal_private.staff_workflow_steps
  for each row when (old.status is distinct from new.status or old.timeline is distinct from new.timeline)
  execute function portal_private.staff_help_step_checks();

create function portal_private.staff_help_occurrence_checks()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare title_ text;
begin
  if old.occurrence_on is null then return null; end if;
  if tg_op='UPDATE' and new.occurrence_done then
    select d->>'title' into title_ from portal_private.staff_workflow_steps s
      cross join lateral jsonb_array_elements(s.timeline->'subtasks') d
      where (s.project_id,s.case_id,s.step_key)=(new.project_id,new.case_id,new.step_key) and d->>'key'=new.dot_key;
    if title_ is null then return null; end if;
  end if;
  perform portal_private.staff_help_check_changed(old.project_id,old.case_id,old.step_key,'dot',old.dot_key,old.occurrence_on,title_,tg_op='UPDATE' and new.occurrence_done);
  return null;
end;
$$;
create trigger workflow_help_occurrence_check after update of occurrence_done on portal_private.staff_workflow_dot_plans
  for each row when (old.occurrence_done<>new.occurrence_done) execute function portal_private.staff_help_occurrence_checks();
create trigger workflow_help_occurrence_removed after delete on portal_private.staff_workflow_dot_plans
  for each row when (old.occurrence_done) execute function portal_private.staff_help_occurrence_checks();

create function portal_private.staff_help_band_checks()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  perform portal_private.staff_help_check_changed(new.project_id,new.id,null,'band',null,null,new.title,new.completed_at is not null);
  return new;
end;
$$;
create trigger workflow_help_band_check after update on portal_private.staff_duty_tasks
  for each row when ((old.completed_at is null)<>(new.completed_at is null))
  execute function portal_private.staff_help_band_checks();

-- The latest active event supplies one bell per request. If a newer check
-- is undone, an older unread response is still independently visible.
create function portal_private.staff_help_signals(p_project uuid,p_actor uuid,p_id uuid default null)
returns table(id uuid,kind text,at_ timestamptz,unread boolean,case_title text,step_title text,target text)
language sql stable security invoker set search_path='' set row_security=on as $$
  select h.id,ev.kind,ev.at_,coalesce(ev.at_>r.seen_through,ev.at_ is not null),h.case_title,h.step_title,ev.target
  from portal_private.staff_workflow_stage_help h
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(h.project_id,h.case_id) and t.deleted_at is null
  join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(h.project_id,h.case_id)
  left join portal_private.staff_help_reads r on (r.project_id,r.help_id,r.actor_id)=(h.project_id,h.id,p_actor)
  left join lateral (
    select 'request' as kind,greatest(h.requested_at,h.last_recalled_at) as at_,h.dot_title as target
    where h.recipient_id=p_actor and h.state='requested' and c.status='open'
    union all
    select 'answer',h.answered_at,h.dot_title where h.sender_id=p_actor and h.state='answered'
    union all
    select 'completion',d.completed_at,
      case d.kind when 'dot' then '점 업무' when 'band' then '띠 업무' else '단계' end
        ||' · '||d.title||coalesce(' · '||d.occurrence_on::text,'')
    from portal_private.staff_help_completions d where (d.project_id,d.help_id)=(h.project_id,h.id)
      and h.sender_id=p_actor and h.state<>'resolved'
    order by at_ desc limit 1
  ) ev on true
  where h.project_id=p_project and (p_id is null or h.id=p_id) and p_actor in (h.recipient_id,h.sender_id);
$$;

-- Reuse the existing access checks and file projection, extending only the
-- personal inbox to show pending sent requests as well.
do $patch$
declare
  f text := pg_get_functiondef('portal_private.staff_stage_help_list(uuid,uuid,uuid,uuid)'::regprocedure);
  filter_ text := 'h.sender_id=p_actor and (h.answered_at is not null or h.last_recalled_at is not null)';
  end_ text := '  return rows_;';
begin
  if cardinality(string_to_array(f,filter_))<>2 or cardinality(string_to_array(f,end_))<>2 then
    raise exception 'Unexpected staff help inbox definition';
  end if;
  f:=replace(f,filter_,'h.sender_id=p_actor');
  execute replace(f,end_,$body$
  if p_case is null and p_help is null then
    select coalesce(jsonb_agg(x.row_ || jsonb_build_object(
      'unread',a.unread,'alertAt',to_char(a.at_ at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'completions',coalesce((
        select jsonb_agg(jsonb_build_object('kind',d.kind,'title',d.title,'completedAt',d.completed_at,
          'occurrenceOn',d.occurrence_on) order by d.completed_at desc,d.dot_key)
        from portal_private.staff_help_completions d
        where (d.project_id,d.help_id)=(p_project,a.id)
      ),'[]'::jsonb)
    ) order by x.pos),'[]'::jsonb) into rows_
    from jsonb_array_elements(rows_) with ordinality x(row_,pos)
    join portal_private.staff_help_signals(p_project,p_actor) a on a.id=(x.row_->>'id')::uuid;
  end if;
  return rows_;$body$);
end;
$patch$;

create or replace function public.portal_staff_workflow_help_alerts_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare payload jsonb;
begin
  perform portal_private.staff_duty_actor(p_project_id,p_expected_actor_id,false);
  with pending as materialized (
    select * from portal_private.staff_help_signals(p_project_id,p_expected_actor_id) where unread
  ), newest as (
    select * from pending order by at_ desc,id limit 12
  )
  select jsonb_build_object(
    'count',(select count(*) from pending),
    'receivedCount',(select count(*) from pending where kind='request'),
    'sentCount',(select count(*) from pending where kind<>'request'),
    'alerts',coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'title',case_title,'stepTitle',step_title,'kind',kind,'target',target,
      'occurredAt',to_char(at_ at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) order by at_ desc,id),'[]'::jsonb)
  ) into payload from newest;
  return payload;
end;
$$;

create or replace function portal_private.staff_stage_help_count(p_project uuid,p_actor uuid)
returns integer language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  return (select count(*)::integer from portal_private.staff_help_signals(p_project,p_actor) where unread);
end;
$$;

-- A delayed click may only acknowledge the event the user actually saw.
create function portal_private.staff_help_ack(p_project uuid,p_actor uuid,p_help uuid,p_at timestamptz)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare current_at timestamptz;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  select at_ into current_at from portal_private.staff_help_signals(p_project,p_actor,p_help) where id=p_help;
  if not found then raise exception using errcode='42501',message='staff_help_unavailable'; end if;
  if current_at is null or current_at is distinct from p_at then return false; end if;
  insert into portal_private.staff_help_reads(project_id,help_id,actor_id,seen_through)
  values(p_project,p_help,p_actor,current_at)
  on conflict(project_id,help_id,actor_id) do update
    set seen_through=greatest(staff_help_reads.seen_through,excluded.seen_through);
  return true;
end;
$$;
create function public.portal_staff_workflow_help_ack_v1(p_project_id uuid,p_expected_actor_id uuid,p_help_id uuid,p_alert_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_help_ack(p_project_id,p_expected_actor_id,p_help_id,p_alert_at);
$$;

revoke all on function portal_private.staff_help_check_changed(uuid,uuid,text,text,text,date,text,boolean),
  portal_private.staff_help_step_checks(),portal_private.staff_help_occurrence_checks(),portal_private.staff_help_band_checks(),
  portal_private.staff_help_signals(uuid,uuid,uuid),portal_private.staff_help_ack(uuid,uuid,uuid,timestamptz),
  public.portal_staff_workflow_help_ack_v1(uuid,uuid,uuid,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_help_ack(uuid,uuid,uuid,timestamptz),
  public.portal_staff_workflow_help_ack_v1(uuid,uuid,uuid,timestamptz) to authenticated;
reset role;
revoke trigger on portal_private.staff_workflow_steps,portal_private.staff_workflow_dot_plans,portal_private.staff_duty_tasks from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

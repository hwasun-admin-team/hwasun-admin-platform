begin;
set local lock_timeout='3s';

-- The receipt is an expression of intent, never a completion, acceptance,
-- delivery acknowledgement from a browser, or mutation of a duty's due date.
-- Distinct assignments to the same person are distinct turns.
alter table portal_private.staff_workflow_dot_plans add column receipt_assigned_at timestamptz;
alter table portal_private.staff_workflow_dot_plans alter column receipt_assigned_at set default statement_timestamp();
alter table portal_private.staff_duty_coassignees add column receipt_assigned_at timestamptz;
alter table portal_private.staff_duty_coassignees alter column receipt_assigned_at set default statement_timestamp();

create table portal_private.staff_work_receipts (
  project_id uuid not null, case_id uuid not null,
  kind text not null check(kind in ('dot','stage','shared','offer')),
  object_id uuid not null, recipient_id uuid not null,
  turn_at timestamptz not null, occurrence_on date not null, -- -infinity for undated turns
  seen_at timestamptz, decision text check(decision in ('start','working','planning','priority','hold','extend','transfer')),
  decided_at timestamptz, remind_at timestamptz, deferred boolean not null default false,
  nudged_at timestamptz, revision integer not null default 1 check(revision>0),
  primary key(project_id,kind,object_id,recipient_id,turn_at,occurrence_on),
  foreign key(project_id,case_id) references portal_private.staff_duty_tasks(project_id,id) on delete cascade,
  check((decision is null)=(decided_at is null) and (decision is null or (seen_at is not null and remind_at is null))),
  check(kind<>'offer' or decision is null)
);
create index staff_work_receipts_case on portal_private.staff_work_receipts(project_id,case_id);
create index staff_work_receipts_recent on portal_private.staff_work_receipts
  (project_id,kind,object_id,recipient_id,turn_at,greatest(remind_at,decided_at,seen_at,nudged_at))
  where occurrence_on<>'-infinity'::date;
alter table portal_private.staff_work_receipts enable row level security;
alter table portal_private.staff_work_receipts force row level security;
revoke all on portal_private.staff_work_receipts from public,anon,authenticated,service_role;
grant select,insert,update on portal_private.staff_work_receipts to portal_foundation_executor;
create policy receipt_executor on portal_private.staff_work_receipts to portal_foundation_executor
  using(true) with check(true);

create function portal_private.staff_receipt_turn() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $turn$
begin
  new.receipt_assigned_at:=statement_timestamp();
  -- A handover was actively accepted. Never treat it as starting the work.
  if new.assignee_id=portal_private.foundation_actor()
    and (new.occurrence_on is null or new.occurrence_on<=(statement_timestamp() at time zone 'Asia/Seoul')::date)
    and exists (
    select from portal_private.staff_dot_adjustments a
    where (a.project_id,a.plan_id,a.sender_id,a.candidate_id,a.status)=(new.project_id,new.id,old.assignee_id,new.assignee_id,'approved')
      and a.offered_at is not null and a.decided_at=statement_timestamp()
  ) then
    insert into portal_private.staff_work_receipts
      (project_id,case_id,kind,object_id,recipient_id,turn_at,occurrence_on,seen_at,remind_at)
    values(new.project_id,new.case_id,'dot',new.id,new.assignee_id,new.receipt_assigned_at,
      coalesce(new.occurrence_on,'-infinity'::date),statement_timestamp(),statement_timestamp()+interval '3 hours');
  end if;
  return new;
end;
$turn$;
revoke all on function portal_private.staff_receipt_turn() from public,anon,authenticated,service_role;
create trigger staff_receipt_turn before update of assignee_id on portal_private.staff_workflow_dot_plans
  for each row when(new.assignee_id is distinct from old.assignee_id) execute function portal_private.staff_receipt_turn();

-- Only dates are needed. Do not grant the executor access to imported data,
-- institution override authors, or the calendar maintenance routines.
create function portal_private.staff_receipt_days_off(p uuid,today date) returns date[]
language sql stable security definer set search_path='' set row_security=on as $dates$
  with dates as (select today+n as d from generate_series(-14,14) n)
  select array(
    select d from dates
    left join portal_private.calendar_holiday_years y on y.year=extract(year from d)
    left join lateral (
      select action from portal_private.calendar_holiday_corrections c where c.project_id=p and c.holiday_date=d
      order by revision desc limit 1
    ) as overrides on true
    where extract(isodow from d)>=6 or case overrides.action
      when 'set' then true when 'exclude' then false else y.days ? d::text end
  );
$dates$;
revoke all on function portal_private.staff_receipt_days_off(uuid,date) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_receipt_days_off(uuid,date) to portal_foundation_executor;

do $enter$
declare
  may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('work_receipt.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('work_receipt.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- Use the same parent-day visibility rule as staff_duty_set_occurrence_done.
-- The caller already checked staff_check_day_eligible, including checklist shape.
create function portal_private.staff_receipt_visible_day(t portal_private.staff_duty_tasks, d date)
returns boolean language sql stable security invoker set search_path='' as $vis$
  select coalesce(
    (select (item->>'visible')::boolean from jsonb_array_elements(t.date_presence) item
      where item->>'childIndex' is null and (item->>'date')::date=d limit 1),
    d=anchor_ or d=(t.calendar->>'startOn')::date or (
      d>anchor_ and coalesce(d<=(t.calendar#>>'{repeatRule,until}')::date,true)
      and case t.calendar->>'repeat'
        when 'daily' then true
        when 'weekly' then (d-anchor_)%7=0 or
          coalesce((t.calendar#>'{repeatRule,days}') @> jsonb_build_array(extract(isodow from d)::int),false)
        when 'monthly' then extract(day from d)=least(extract(day from anchor_),
          extract(day from date_trunc('month',d)+interval '1 month - 1 day'))
        else false end)) is true
  from (select coalesce(t.due_on,(t.calendar->>'startOn')::date) as anchor_) a;
$vis$;
revoke all on function portal_private.staff_receipt_visible_day(portal_private.staff_duty_tasks,date)
  from public,anon,authenticated,service_role;

-- Both write validation and polling use these exact live relationships. Reading
-- the calendar as a teammate, administrator or reference viewer is insufficient.
create function portal_private.staff_receipt_scope(p uuid,u uuid,manager boolean,on_day date,include_previous boolean,
  last_work date,as_of timestamptz)
returns table(kind text, object_id uuid, occurrence_on date, case_id uuid,
  recipient_id uuid, requester_id uuid, watchers uuid[], turn_at timestamptz,
  title text, stage_name text, parent_title text, start_on date, due_on date, done boolean,
  parent_start_on date, parent_due_on date, stage_state text)
language sql volatile security invoker set search_path='' set row_security=on as $scope$
  with days as (
    select on_day as d union all
    select on_day-n from generate_series(1,least(14,on_day-last_work)) n where include_previous
  ), recent as not materialized (
    -- A response can arrive long after its occurrence. Restrict the extra dates
    -- to a single live assignment instead of multiplying all duties by all days.
    select r.kind,r.object_id,r.recipient_id,r.turn_at,r.occurrence_on as d
    from portal_private.staff_work_receipts r
    where include_previous and r.project_id=p and r.occurrence_on<>'-infinity'::date
      and r.occurrence_on<on_day and r.occurrence_on not in (select d from days)
      and greatest(r.remind_at,r.decided_at,r.seen_at,r.nudged_at)>as_of-interval '24 hours'
  ), plans as materialized (
    select b.*, t.title as parent_title, t.assignee_id as lead_id, s.title as stage_name, dot.item->>'title' as dot_title,
      (t.calendar->>'startOn')::date as parent_start_on,t.due_on as parent_due_on,
      coalesce(b.receipt_assigned_at,t.assigned_at) as turn_at,
      coalesce(b.start_on,(t.calendar->>'startOn')::date) as start_date,coalesce(b.due_on,t.due_on) as due_date,
      t.completed_at is not null or c.status<>'open' or (s.requirement='required' and s.status='skipped')
        or case when b.occurrence_on is null then coalesce((dot.item->>'done')::boolean,false) else b.occurrence_done end as done
    from portal_private.staff_workflow_dot_plans b
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p,b.case_id)
    join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(p,b.case_id)
    join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(p,b.case_id,b.step_key)
    join lateral jsonb_array_elements(s.timeline->'subtasks') dot(item) on dot.item->>'key'=b.dot_key
    where b.project_id=p and b.assignee_id<>t.assignee_id and t.deleted_at is null
      and (u in (b.assignee_id,t.assignee_id) or (manager and u=b.result_requested_by)
        or exists(select from portal_private.staff_dot_adjustments a where
          (a.project_id,a.plan_id,a.candidate_id,a.status)=(p,b.id,u,'offered')))
  ), assigned as (
    select t as task, t.assignee_id as recipient, t.assigned_by as sender, t.assigned_at as handed
    from portal_private.staff_duty_tasks t where t.project_id=p and t.deleted_at is null and t.assigned_by<>t.assignee_id
      and (u=t.assignee_id or (u=t.assigned_by and manager))
    union all
    select t,a.user_id,t.assignee_id,coalesce(a.receipt_assigned_at,t.assigned_at)
    from portal_private.staff_duty_coassignees a
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p,a.duty_id)
    where a.project_id=p and t.deleted_at is null and a.user_id<>t.assignee_id and u in (t.assignee_id,a.user_id)
  )
  select 'dot',b.id,b.occurrence_on,b.case_id,b.assignee_id,coalesce(b.result_requested_by,b.lead_id),
    array[b.lead_id,b.result_requested_by],b.turn_at,b.dot_title,b.stage_name,b.parent_title,b.start_date,b.due_date,b.done,
    b.parent_start_on,b.parent_due_on,null::text
  from plans b
  where (u in (b.assignee_id,b.lead_id) or (manager and u=b.result_requested_by))
    and (b.occurrence_on is null or b.occurrence_on in (select d from days)
      or exists(select from recent r where (r.kind,r.object_id,r.recipient_id,r.turn_at,r.d)
        =('dot',b.id,b.assignee_id,b.turn_at,b.occurrence_on)))
  union all
  select 'offer',a.id,b.occurrence_on,b.case_id,a.candidate_id,a.offered_by,
    array[a.lead_id,a.sender_id,a.original_id],a.offered_at,a.title,
    case when u<>a.candidate_id then b.stage_name end,case when u<>a.candidate_id then b.parent_title end,
    b.start_on,b.due_on,false,case when u<>a.candidate_id then b.parent_start_on end,
    case when u<>a.candidate_id then b.parent_due_on end,null
  from plans b join portal_private.staff_dot_adjustments a on (a.project_id,a.plan_id)=(p,b.id)
  where a.status='offered' and not b.done and b.assignee_id=a.sender_id and a.lead_id=b.lead_id
    and a.title=b.dot_title and (u in (a.lead_id,a.sender_id,a.candidate_id) or (manager and u=a.original_id))
  union all
  select 'stage',h.id,null,h.case_id,h.recipient_id,h.sender_id,array[h.sender_id],greatest(h.requested_at,h.last_recalled_at),
    coalesce(h.dot_title,h.step_title),h.step_title,h.case_title,null,null,
    h.state<>'requested' or c.status<>'open' or t.completed_at is not null,
    (t.calendar->>'startOn')::date,t.due_on,h.state::text
  from portal_private.staff_workflow_stage_help h
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p,h.case_id)
  join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(p,h.case_id)
  where h.project_id=p and t.deleted_at is null and u in (h.sender_id,h.recipient_id)
    and (h.sender_id=t.assignee_id or u=h.recipient_id or manager)
  union all
  select 'shared',(a.task).id,x.d,(a.task).id,a.recipient,a.sender,array[a.sender],a.handed,
    (a.task).title,null,null,coalesce(x.d,((a.task).calendar->>'startOn')::date),coalesce(x.d,(a.task).due_on),
    (a.task).completed_at is not null or coalesce((a.task).completed_occurrences ? x.d::text,false)
      or case when a.recipient<>(a.task).assignee_id and not coalesce(((a.task).calendar->>'recurring')::boolean,false)
              then portal_private.staff_personal_finish(p,(a.task).id,a.recipient) is not null else false end,
    coalesce(((a.task).calendar->>'startOn')::date,case when eligibility.repeating then (a.task).due_on end),
    case when eligibility.repeating then ((a.task).calendar#>>'{repeatRule,until}')::date else (a.task).due_on end,null
  from assigned a
  cross join lateral (select portal_private.staff_check_day_eligible(a.task) as repeating) as eligibility
  left join lateral (
    select d from days union all
    select r.d from recent r where (r.kind,r.object_id,r.recipient_id,r.turn_at)
      =('shared',(a.task).id,a.recipient,a.handed)
  ) x on eligibility.repeating and portal_private.staff_receipt_visible_day(a.task,x.d)
  where not eligibility.repeating or x.d is not null;
$scope$;
revoke all on function portal_private.staff_receipt_scope(uuid,uuid,boolean,date,boolean,date,timestamptz) from public,anon,authenticated,service_role;

-- Compute the next turn at read time, with no writes on list and no recurring
-- job carrying obsolete permissions. Use the Seoul business date throughout.
create function portal_private.staff_receipt_rows(p uuid,u uuid,manager boolean,on_day date,include_previous boolean,as_of timestamptz)
returns table(payload jsonb,case_id uuid,watchers uuid[],turn_at timestamptz)
language sql volatile security invoker set search_path='' set row_security=on as $rows$
  with clock as materialized (
    select as_of as ts, (as_of at time zone 'Asia/Seoul')::date as today
  ), holidays as materialized (
    select c.*,portal_private.staff_receipt_days_off(p,c.today) as closed from clock c
  ), dates as materialized (
    select h.*,
      (select h.today+n from generate_series(1,14) n where not (h.today+n=any(h.closed)) order by n limit 1) as next_work,
      (select h.today-n from generate_series(1,14) n where not (h.today-n=any(h.closed)) order by n limit 1) as last_work,
      (h.today+time '09:00') at time zone 'Asia/Seoul' as morning
    from holidays h
  ), people as materialized (select * from portal_private.staff_duty_people(p)),
  visible as (
    select s.*,r.seen_at,r.decision,r.decided_at,r.remind_at,r.nudged_at,coalesce(r.revision,0) as revision,
      coalesce(r.deferred,false) as deferred, recipient.name as recipient_name, sender.name as requester_name, d.*,
      case when s.kind='offer' then (s.turn_at at time zone 'Asia/Seoul')::date
        else greatest(s.occurrence_on,(s.turn_at at time zone 'Asia/Seoul')::date) end as delivered_on,
      not s.done and (s.kind='offer' or s.occurrence_on is null or s.occurrence_on<=d.today) as active
    from dates d
    cross join lateral portal_private.staff_receipt_scope(p,u,manager,on_day,include_previous,d.last_work,d.ts) s
    join people recipient on recipient.id=s.recipient_id
    join people sender on sender.id=s.requester_id and sender.id<>recipient.id
    left join portal_private.staff_work_receipts r
      on (r.project_id,r.kind,r.object_id,r.recipient_id,r.turn_at,r.occurrence_on)
        =(p,s.kind,s.object_id,s.recipient_id,s.turn_at,coalesce(s.occurrence_on,'-infinity'::date))
  ), policy as (
    select v.*,
      active and u=recipient_id as can_respond,
      active and u<>recipient_id and (seen_at is null or kind='offer' and remind_at<=ts)
        and delivered_on<today and not (today=any(closed)) and ts>=morning
        and (nudged_at is null or nudged_at<morning) and (due_on is null or today<=due_on)
        as can_nudge,
      delivered_on>=last_work and delivered_on<today and not (today=any(closed)) as next_day,
      due_on is not null and (due_on=today or (not (today=any(closed)) and
        (due_on between last_work and today-1 or due_on between today+1 and next_work))) as near_due
    from visible v
  )
  select jsonb_build_object(
    'kind',q.kind,'id',q.object_id,'date',q.occurrence_on,'turnAt',q.turn_at,
    'requesterId',q.requester_id,'requesterName',q.requester_name,
    'recipientId',q.recipient_id,'recipientName',q.recipient_name,
    'title',q.title,'stageName',q.stage_name,'parentTitle',q.parent_title,'startDate',q.start_on,'dueDate',q.due_on,
    'parentStartDate',q.parent_start_on,'parentDueDate',q.parent_due_on,'stageState',q.stage_state,
    'seenAt',q.seen_at,'decision',q.decision,'decidedAt',q.decided_at,
    'remindAt',case when q.active then q.remind_at end,'revision',q.revision,
    'canRespond',q.can_respond,'canDefer',q.can_respond and (q.kind<>'offer' or (not q.deferred and
      (q.due_on is null or q.due_on >= ((q.ts+interval '24 hours') at time zone 'Asia/Seoul')::date))),
    'canNudge',coalesce(q.can_nudge and not (q.seen_at is null and q.next_day and q.ts>=q.morning+interval '1 hour'),false),'done',q.done,
    'alert',urgent.label,'alertAt',urgent.at_
  ),q.case_id,q.watchers,q.turn_at
  from policy q
  left join lateral (
    select msg.label,msg.at_ from (values
      ('decision',q.remind_at,q.can_respond and q.kind<>'offer' and q.decision is null),
      ('offer',q.remind_at,q.can_respond and q.kind='offer'),
      ('offer',q.remind_at+interval '1 hour',u<>q.recipient_id and q.kind='offer'),
      ('nudge',q.nudged_at,u=q.recipient_id and (q.seen_at is null or q.kind='offer' and q.nudged_at>q.seen_at)),
      ('changed',coalesce(q.decided_at,q.remind_at-case when q.deferred then interval '24 hours' else interval '3 hours' end,q.seen_at),
        u<>q.recipient_id and q.seen_at is not null and q.nudged_at is null),
      ('unseen',q.morning+case when u=q.recipient_id then interval '1 hour' else interval '0' end,
        q.next_day and q.seen_at is null and (q.nudged_at is null or q.nudged_at<q.morning)),
      ('overdue',q.morning,q.near_due and q.turn_at<q.morning and
        (q.nudged_at is null or q.nudged_at<q.morning) and not (q.next_day and q.seen_at is null))
    ) as msg(label,at_,eligible)
    where q.active and msg.eligible and msg.at_<=q.ts and msg.at_>q.ts-interval '24 hours'
    order by (msg.label='decision') desc,msg.at_ desc,msg.label limit 1
  ) urgent on true
  where q.kind='offer' or q.occurrence_on is null or q.occurrence_on=on_day or urgent.label is not null;
$rows$;
revoke all on function portal_private.staff_receipt_rows(uuid,uuid,boolean,date,boolean,timestamptz) from public,anon,authenticated,service_role;

create function portal_private.staff_work_receipt_command(p uuid,u uuid,cmd jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $command$
declare
  actor_ record; item record; rows_ jsonb; op text:=cmd->>'op'; kind_ text:=cmd->>'kind';
  at_ timestamptz:=statement_timestamp(); on_day date; key_day date; target uuid; recipient uuid;
  old_ portal_private.staff_work_receipts%rowtype; answer text:=cmd->>'decision';
  late boolean:=coalesce(cmd->>'delay'='tomorrow',false);
begin
  select * into strict actor_ from portal_private.staff_duty_actor(p,u,op is distinct from 'list');
  if op is null or op not in ('list','respond','nudge') or
     (cmd->>'date' is not null and portal_private.ops_date(cmd->'date') is not true)
     or cmd-(case op
       when 'list' then array['op','date']
       when 'nudge' then array['op','date','kind','id','recipientId','expectedRevision','expectedTurnAt']
       else array['op','date','kind','id','recipientId','expectedRevision','expectedTurnAt','decision','delay'] end)<>'{}'::jsonb
  then raise exception using errcode='22023',message='staff_receipt_invalid'; end if;
  on_day:=coalesce((cmd->>'date')::date,(at_ at time zone 'Asia/Seoul')::date);
  if op<>'list' then
    if kind_ is null or kind_ not in ('dot','stage','shared','offer')
       or portal_private.ops_uuid(cmd->'id') is not true or portal_private.ops_uuid(cmd->'recipientId') is not true
       or portal_private.ops_integer(cmd->'expectedRevision',0,2147483646) is not true
       or jsonb_typeof(cmd->'expectedTurnAt') is distinct from 'string'
       or coalesce(cmd->>'delay','3h') not in ('3h','tomorrow')
       or answer not in ('start','working','planning','priority','hold','extend','transfer')
       or (kind_='offer' and answer is not null) or (answer='transfer' and kind_<>'dot')
    then raise exception using errcode='22023',message='staff_receipt_invalid'; end if;
    recipient:=(cmd->>'recipientId')::uuid;
    target:=(cmd->>'id')::uuid;
    key_day:=coalesce((cmd->>'date')::date,'-infinity'::date);
    select * into item from portal_private.staff_receipt_rows(p,u,actor_.can_manage,on_day,false,at_) r
      where r.payload->>'kind'=kind_ and r.payload->>'id'=target::text and r.payload->>'recipientId'=recipient::text
        and r.payload->>'date' is not distinct from cmd->>'date';
    if not found or (item.payload->>'canRespond')::boolean is distinct from (op='respond')
       or (op='nudge' and (item.payload->>'canNudge')::boolean is not true)
    then raise exception using errcode='42501',message='staff_receipt_unavailable'; end if;
    if item.turn_at is distinct from (cmd->>'expectedTurnAt')::timestamptz
       or (item.payload->>'revision')::integer<>(cmd->>'expectedRevision')::numeric then
      raise exception using errcode='40001',message='staff_receipt_conflict';
    end if;
    select * into old_ from portal_private.staff_work_receipts r
      where (r.project_id,r.kind,r.object_id,r.recipient_id,r.turn_at,r.occurrence_on)
        =(p,kind_,target,recipient,item.turn_at,key_day);
    if op='nudge' then
      old_.nudged_at:=at_;
    else
      if kind_='offer' and ((old_.seen_at is not null and not late)
        or (late and (item.payload->>'canDefer')::boolean is not true)) then
        raise exception using errcode='22023',message='staff_receipt_already_seen';
      end if;
      old_.seen_at:=coalesce(old_.seen_at,at_);
      if cmd ? 'decision' or cmd ? 'delay' then
        old_.decision:=answer;
        old_.decided_at:=case when answer is not null then at_ end;
      end if;
      old_.deferred:=late and old_.decision is null;
      old_.remind_at:=case when old_.decision is null then at_+
        case when late then interval '24 hours' else interval '3 hours' end end;
      old_.nudged_at:=null;
    end if;
    insert into portal_private.staff_work_receipts as saved
      (project_id,case_id,kind,object_id,recipient_id,turn_at,occurrence_on,
       seen_at,decision,decided_at,remind_at,deferred,nudged_at)
    values (p,item.case_id,kind_,target,recipient,item.turn_at,key_day,
       old_.seen_at,old_.decision,old_.decided_at,old_.remind_at,coalesce(old_.deferred,false),old_.nudged_at)
    on conflict (project_id,kind,object_id,recipient_id,turn_at,occurrence_on) do update
      set seen_at=excluded.seen_at,decision=excluded.decision,decided_at=excluded.decided_at,
        remind_at=excluded.remind_at,deferred=excluded.deferred,nudged_at=excluded.nudged_at,revision=saved.revision+1
      where saved.revision=(cmd->>'expectedRevision')::numeric;
    if not found then raise exception using errcode='40001',message='staff_receipt_conflict'; end if;
    perform portal_private.staff_result_notify(p,variadic array_append(item.watchers,recipient));
  end if;
  select coalesce(jsonb_agg(r.payload order by r.payload->>'kind',r.payload->>'id',r.payload->>'date',r.payload->>'recipientId'),
    '[]'::jsonb) into rows_
  from portal_private.staff_receipt_rows(p,u,actor_.can_manage,on_day,cmd->>'date' is null,at_) r;
  return jsonb_build_object('rows',rows_);
end;
$command$;
revoke all on function portal_private.staff_work_receipt_command(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_work_receipt_command(uuid,uuid,jsonb) to authenticated;

reset role;
do $leave$
begin
  if current_setting('work_receipt.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('work_receipt.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('work_receipt.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_staff_work_receipts_v1(p_project_id uuid,p_actor_id uuid,p_command jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $rpc$
  select portal_private.staff_work_receipt_command(p_project_id,p_actor_id,p_command);
$rpc$;
revoke all on function public.portal_staff_work_receipts_v1(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_work_receipts_v1(uuid,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

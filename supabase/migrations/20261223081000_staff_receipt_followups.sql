begin;
set local lock_timeout='3s';

-- Preserve every existing DOT thread. plan_id is the corresponding receipt's
-- object_id. The discriminator prevents an equal UUID in another source from
-- ever sharing a discussion, reminder, or message idempotency key.
alter table portal_private.staff_dot_discussions
  add column kind text not null default 'dot' check(kind in ('dot','stage','shared'));
alter table portal_private.staff_dot_question_messages
  add column topic text not null default 'question' check(topic in ('question','extend','transfer'));

do $constraints$
declare name_ text;
begin
  select conname into strict name_ from pg_constraint
    where conrelid='portal_private.staff_dot_discussions'::regclass and contype='u'
      and pg_get_constraintdef(oid) like 'UNIQUE (project_id, plan_id, recipient_id, requester_id, turn_at, occurrence_on)%';
  execute format('alter table portal_private.staff_dot_discussions drop constraint %I',name_);
  select conname into strict name_ from pg_constraint
    where conrelid='portal_private.staff_work_receipts'::regclass and contype='c'
      and pg_get_constraintdef(oid) like '%remind_at%' and pg_get_constraintdef(oid) like '%decided_at%';
  execute format('alter table portal_private.staff_work_receipts drop constraint %I',name_);
end;
$constraints$;
alter table portal_private.staff_dot_discussions
  add constraint staff_discussion_turn unique(project_id,kind,plan_id,recipient_id,requester_id,turn_at,occurrence_on);
alter table portal_private.staff_work_receipts drop constraint staff_work_receipts_decision_check,
  add column reviewed_at timestamptz,
  add constraint staff_work_receipts_decision_check check(
    decision in ('start','working','planning','priority','hold','extend','transfer','question')),
  add constraint staff_work_receipts_followup_check check(
    (decision is null)=(decided_at is null)
    and (decision is null or (seen_at is not null and (remind_at is null or decision in ('planning','priority')))));

-- The existing formal DOT approval process is separate from a suggestion
-- in a stage/shared conversation. Its trigger must only touch a DOT timer.
do $adjust$
declare
  body text:=pg_get_functiondef('portal_private.staff_dot_adjustment_receipt()'::regprocedure);
  needle text:='where project_id=new.project_id and plan_id=new.plan_id';
begin
  if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected adjustment trigger'; end if;
  execute replace(body,needle,needle||' and kind=''dot''');
end;
$adjust$;

-- End private timers when submitting, completing or replacing a turn. Undoing
-- completion must never resurrect an old planning reminder or an abandoned form.
create or replace function portal_private.staff_stop_dot_difficulty() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $stop$
begin
  if tg_table_name='staff_work_receipts' then
    update portal_private.staff_dot_discussions set difficulty_at=null
      where (project_id,kind,plan_id,recipient_id,turn_at,occurrence_on)
        =(new.project_id,new.kind,new.object_id,new.recipient_id,new.turn_at,new.occurrence_on)
        and difficulty_at is not null;
  elsif tg_table_name='staff_workflow_dot_plans' then
    update portal_private.staff_dot_discussions set difficulty_at=null
      where project_id=new.project_id and kind='dot' and plan_id=new.id and difficulty_at is not null;
    update portal_private.staff_work_receipts set remind_at=null
      where project_id=new.project_id and kind='dot' and object_id=new.id and recipient_id=old.assignee_id
        and remind_at is not null;
  elsif tg_table_name='staff_workflow_stage_help' then
    update portal_private.staff_dot_discussions set difficulty_at=null
      where project_id=new.project_id and kind='stage' and plan_id=new.id and difficulty_at is not null;
    update portal_private.staff_work_receipts set remind_at=null
      where project_id=new.project_id and kind='stage' and object_id=new.id and remind_at is not null;
  elsif new.completed_at is not null or new.deleted_at is not null then
    update portal_private.staff_dot_discussions set difficulty_at=null
      where project_id=new.project_id and case_id=new.id and difficulty_at is not null;
    update portal_private.staff_work_receipts set remind_at=null
      where project_id=new.project_id and case_id=new.id and remind_at is not null;
  else
    update portal_private.staff_dot_discussions set difficulty_at=null
      where project_id=new.project_id and case_id=new.id and kind='shared' and difficulty_at is not null
        and new.completed_occurrences ? occurrence_on::text;
    update portal_private.staff_work_receipts set remind_at=null
      where project_id=new.project_id and case_id=new.id and kind='shared' and remind_at is not null
        and new.completed_occurrences ? occurrence_on::text;
  end if;
  return new;
end;
$stop$;
drop trigger staff_stop_dot_difficulty on portal_private.staff_work_receipts;
create trigger staff_stop_dot_difficulty after insert or update on portal_private.staff_work_receipts
  for each row when(new.kind<>'offer' and new.seen_at is not null and new.nudged_at is null)
  execute function portal_private.staff_stop_dot_difficulty();
create trigger staff_stop_followup after update of state on portal_private.staff_workflow_stage_help
  for each row when(new.state<>'requested') execute function portal_private.staff_stop_dot_difficulty();
create trigger staff_stop_followup after update of completed_occurrences on portal_private.staff_duty_tasks
  for each row when(new.completed_occurrences is distinct from old.completed_occurrences)
  execute function portal_private.staff_stop_dot_difficulty();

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

-- An old recurring assignment can have both a recent receipt and a new
-- message. Feed its exact date into the alert scope once, never all dates.
do $scope$
declare
  body text:=pg_get_functiondef('portal_private.staff_receipt_scope(uuid,uuid,boolean,date,boolean,date,timestamptz,date)'::regprocedure);
  needle text:='select ''dot'',m.plan_id,m.recipient_id,m.turn_at,m.occurrence_on';
  dates text:='select d from days union all';
begin
  if cardinality(string_to_array(body,needle))<>2 or cardinality(string_to_array(body,dates))<>2
    then raise exception 'Unexpected staff_receipt_scope'; end if;
  execute replace(replace(body,needle,'select m.kind,m.plan_id,m.recipient_id,m.turn_at,m.occurrence_on'),dates,'select d from days union');
end;
$scope$;

create or replace function portal_private.staff_receipt_rows(p uuid,u uuid,manager boolean,on_day date,include_previous boolean,as_of timestamptz,inbox_from date)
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
  ), people as materialized (
    select person.*,exists(
      select from public.portal_memberships member_
      join public.portal_foundation_operators operator_ using(project_id,user_id)
      where (member_.project_id,member_.user_id)=(p,person.id)
        and member_.role='coordinator' and operator_.can_approve
    ) as manages
    from portal_private.staff_duty_people(p) person
  ),
  visible as (
    select s.*,r.seen_at,r.decision,r.decided_at,r.remind_at,r.nudged_at,coalesce(r.revision,0) as revision,
      greatest(r.decided_at,case when u=s.recipient_id then r.reviewed_at end) as acted_at,
      coalesce(r.deferred,false) as deferred, recipient.name as recipient_name, sender.name as requester_name, d.*,
      -- A parent lead can see receipt state, but private questions belong to
      -- the actual requester recorded on this assignment, never a fallback lead.
      u in (s.recipient_id,s.requester_id) and (sender.manages or sender.id=t.assignee_id)
        and (s.kind in ('shared','stage') or (s.kind='dot' and exists (
          select from portal_private.staff_workflow_dot_plans plan
          where (plan.project_id,plan.id,plan.result_requested_by)=(p,s.object_id,s.requester_id)
        ))) as can_view_thread,
      deadline.due_day,
      (deadline.due_day+coalesce(case when s.kind<>'offer' and
        (s.kind='shared' or deadline.due_day=s.parent_due_on)
        then (t.calendar->>'endTime')::time end,time '23:59')) at time zone 'Asia/Seoul' as due_at,
      m.last_message_at,m.last_author_id,case when u=s.recipient_id then m.difficulty_at end as difficulty_at,
      case when s.kind='offer' then (s.turn_at at time zone 'Asia/Seoul')::date
        else greatest(s.occurrence_on,(s.turn_at at time zone 'Asia/Seoul')::date) end as delivered_on,
      not s.done and (s.kind='offer' or s.occurrence_on is null or s.occurrence_on<=d.today) as active
    from dates d
    cross join lateral portal_private.staff_receipt_scope(p,u,manager,on_day,include_previous,d.last_work,d.ts,inbox_from) s
    join people recipient on recipient.id=s.recipient_id
    join people sender on sender.id=s.requester_id and sender.id<>recipient.id
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p,s.case_id)
    cross join lateral (select case
      when s.occurrence_on is not null and s.kind<>'offer' then s.occurrence_on
      when s.kind='offer' then s.due_on
      else least(s.due_on,s.parent_due_on) end as due_day) deadline
    left join portal_private.staff_dot_discussions m
      on s.kind=m.kind and u in (s.recipient_id,s.requester_id)
        and (m.project_id,m.plan_id,m.recipient_id,m.requester_id,m.turn_at,m.occurrence_on)
          =(p,s.object_id,s.recipient_id,s.requester_id,s.turn_at,coalesce(s.occurrence_on,'-infinity'::date))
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
      due_day is not null and (due_day=today or (not (today=any(closed)) and
        (due_day between last_work and today-1 or due_day between today+1 and next_work))) as near_due
    from visible v
  )
  select jsonb_build_object(
    'kind',q.kind,'id',q.object_id,'date',q.occurrence_on,'turnAt',q.turn_at,
    'requesterId',q.requester_id,'requesterName',q.requester_name,
    'recipientId',q.recipient_id,'recipientName',q.recipient_name,
    'title',q.title,'stageName',q.stage_name,'parentTitle',q.parent_title,'startDate',q.start_on,'dueDate',q.due_on,
    'parentStartDate',q.parent_start_on,'parentDueDate',q.parent_due_on,'stageState',q.stage_state,
    'seenAt',q.seen_at,'decision',q.decision,'decidedAt',q.decided_at,
    'canViewThread',q.can_view_thread,'canMessage',q.can_view_thread and q.active,
    'lastMessageAt',case when q.can_view_thread then q.last_message_at end,
    'difficultyAt',case when q.can_respond then q.difficulty_at end,
    'dueAt',q.due_at,
    'remindAt',case when q.active and q.difficulty_at is null
      and (q.can_respond or q.decision is null) then q.remind_at end,'revision',q.revision,
    'canRespond',q.can_respond,'canDefer',q.can_respond and (q.kind<>'offer' or (not q.deferred and
      (q.due_on is null or q.due_on >= ((q.ts+interval '24 hours') at time zone 'Asia/Seoul')::date))),
    'canNudge',coalesce(q.can_nudge and not (q.seen_at is null and q.next_day and q.ts>=q.morning+interval '1 hour'),false),'done',q.done,
    'alert',urgent.label,'alertAt',urgent.at_
  ),q.case_id,q.watchers,q.turn_at
  from policy q
  left join lateral (
    select msg.label,msg.at_ from (values
      ('difficulty',q.difficulty_at,q.can_respond),
      ('question',q.last_message_at,q.can_view_thread and u=q.requester_id and q.last_author_id=q.recipient_id
        and (q.decision='question' or (q.kind in ('stage','shared') and q.decision in ('extend','transfer')
          and q.decided_at=q.last_message_at))),
      ('reply',q.last_message_at,q.can_view_thread and u=q.recipient_id and q.last_author_id=q.requester_id
        and (q.acted_at is null or q.last_message_at>q.acted_at)),
      ('decision',q.remind_at,q.difficulty_at is null and q.can_respond and q.kind<>'offer'
        and (q.decision is null or q.decision in ('planning','priority'))),
      ('offer',q.remind_at,q.can_respond and q.kind='offer'),
      ('offer',q.remind_at+interval '1 hour',u<>q.recipient_id and q.kind='offer'),
      ('nudge',q.nudged_at,u=q.recipient_id and (q.seen_at is null or q.kind='offer' and q.nudged_at>q.seen_at)),
      ('changed',coalesce(q.decided_at,q.remind_at-case when q.deferred then interval '24 hours' else interval '3 hours' end,q.seen_at),
        u<>q.recipient_id and q.seen_at is not null and q.nudged_at is null and q.decision is distinct from 'question'
        and not (q.kind in ('shared','stage') and coalesce(q.decision in ('extend','transfer'),false))),
      ('unseen',q.morning+case when u=q.recipient_id then interval '1 hour' else interval '0' end,
        q.next_day and q.seen_at is null and (q.nudged_at is null or q.nudged_at<q.morning)),
      -- A custom review never postpones the deadline warning. A newer due
      -- warning can replace an earlier planning prompt and vice versa.
      ('overdue',q.due_at-interval '30 minutes',q.can_respond and q.due_at is not null
        and q.decision in ('planning','priority') and q.acted_at<q.due_at-interval '30 minutes'),
      ('overdue',q.morning,q.near_due and q.turn_at<q.morning and
        (q.acted_at is null or q.acted_at<q.morning) and
        (q.nudged_at is null or q.nudged_at<q.morning) and not (q.next_day and q.seen_at is null))
    ) as msg(label,at_,eligible)
    where q.active and msg.eligible and msg.at_<=q.ts and msg.at_>q.ts-interval '24 hours'
    -- A new conversation remains actionable instead of disappearing behind
    -- a clock warning. A later personal review can still supersede a reply.
    order by (msg.label in ('difficulty','question') or (msg.label='reply' and
        (q.remind_at is null or q.remind_at>q.ts or q.last_message_at>=q.remind_at))) desc,
      (msg.label='decision' and q.decision is null) desc,msg.at_ desc,
      (msg.label='decision') desc,msg.label limit 1
  ) urgent on true
  where case when inbox_from is null then
      q.kind='offer' or q.occurrence_on is null or q.occurrence_on=on_day or urgent.label is not null
    else q.recipient_id=u and (
      (include_previous and (q.kind='offer' or q.occurrence_on is null or urgent.label is not null))
      or (q.kind<>'offer' and q.occurrence_on between inbox_from and on_day))
    end;
$rows$;
revoke all on function portal_private.staff_receipt_rows(uuid,uuid,boolean,date,boolean,timestamptz,date) from public,anon,authenticated,service_role;

-- A chosen time is a private reminder, not a change to the task deadline.
-- Pick a time before a close deadline even if fewer than 30 minutes remain.
create function portal_private.staff_receipt_revisit(at_ timestamptz,due_ timestamptz,wanted text)
returns timestamptz language plpgsql stable security invoker set search_path='' as $revisit$
declare parsed_ timestamptz;
begin
  if wanted is not null then
    if wanted !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
    then raise exception using errcode='22023',message='staff_receipt_invalid'; end if;
    begin
      parsed_:=wanted::timestamptz;
    exception when data_exception then
      raise exception using errcode='22023',message='staff_receipt_invalid';
    end;
    if parsed_<=at_ or parsed_>=timestamptz '2201-01-01 00:00+09' then
      raise exception using errcode='22023',message='staff_receipt_invalid';
    end if;
    return parsed_;
  end if;
  if due_ is null then return at_+interval '3 hours'; end if;
  if due_<=at_ then return at_+interval '15 minutes'; end if;
  if due_<=at_+interval '45 minutes' then return at_+least(interval '15 minutes',(due_-at_)/2); end if;
  return least(at_+interval '3 hours',due_-interval '30 minutes');
end;
$revisit$;
revoke all on function portal_private.staff_receipt_revisit(timestamptz,timestamptz,text) from public,anon,authenticated,service_role;

-- Inbox projections are only added after the receipt policy has removed
-- non-recipients. No private parent memo, response, chat, file, amount, or
-- candidate's future assignment is a preview. Actions revalidate on write.
create or replace function portal_private.staff_receipt_inbox(p uuid,u uuid,manager boolean,through_ date,at_ timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' set row_security=on as $inbox$
declare
  today_ date:=(at_ at time zone 'Asia/Seoul')::date;
  first_ date:=greatest(date '1900-01-01',through_-29);
  rows_ jsonb; next_ date;
begin
  if through_>today_ then raise exception using errcode='22023',message='staff_receipt_invalid'; end if;
  with mine as materialized (
    select r.payload item,r.case_id,(r.payload->>'id')::uuid object_id,r.payload->>'kind' kind,
      (r.payload->>'done')::boolean done,r.payload->>'date' occurrence
    from portal_private.staff_receipt_rows(p,u,manager,through_,through_=today_,at_,first_) r
    where r.payload->>'recipientId'=u::text
  ), facts as (
    select r.*,d.is_daily,t.structure->>'section' as section_,
      case r.kind
        when 'dot' then d.note
        when 'stage' then h.note
        when 'shared' then (
          select string_agg(c.item->>'title',E'\n' order by c.i)
          from jsonb_array_elements(t.structure->'checklist') with ordinality c(item,i))
      end as preview,
      case when r.done then case r.kind
        when 'dot' then d.completed_at
        when 'stage' then coalesce(h.resolved_at,h.answered_at)
        when 'shared' then coalesce((t.completed_occurrences->>r.occurrence)::timestamptz,t.completed_at,
          case when t.assignee_id<>u and r.occurrence is null then portal_private.staff_personal_finish(p,t.id,u) end)
      end end as completed_at,
      d.id is not null and (r.item->>'canRespond')::boolean and not exists (
        select from portal_private.staff_dot_adjustments a
        where (a.project_id,a.plan_id)=(p,d.id) and a.status in ('pending','offered')
      ) as can_ask,
      d.response='' and not exists (
        select from portal_private.staff_workflow_files f
        where (f.project_id,f.case_id,f.dot_plan_id,f.dot_plan_recipient)=(p,d.case_id,d.id,u)
          and f.committed_at is not null
      ) as transferable
    from mine r
    left join portal_private.staff_workflow_dot_plans d on r.kind='dot'
      and (d.project_id,d.id,d.case_id,d.assignee_id)=(p,r.object_id,r.case_id,u)
    left join portal_private.staff_workflow_stage_help h on r.kind='stage'
      and (h.project_id,h.id,h.case_id,h.recipient_id)=(p,r.object_id,r.case_id,u)
    left join portal_private.staff_duty_tasks t on r.kind='shared' and (t.project_id,t.id)=(p,r.case_id)
  )
  select coalesce(jsonb_agg(item||jsonb_build_object(
      'requestPreview',nullif(left(btrim(regexp_replace(concat_ws(' · ',section_,preview),'[[:space:]]+',' ','g')),160),''),
      'section',section_,
      'requestBody',case when length(btrim(preview))>2000 then left(btrim(preview),1999)||'…'
        else nullif(btrim(preview),'') end,
      'completedAt',completed_at,'daily',is_daily is true,
      'canExtend',case when kind in ('shared','stage') then (item->>'canMessage')::boolean
        else can_ask and not is_daily end,
      'canHandoff',case when kind in ('shared','stage') then (item->>'canMessage')::boolean
        else can_ask and transferable end)
    order by done,occurrence desc nulls last,item->>'turnAt' desc,kind,object_id),'[]'::jsonb)
  into rows_ from facts;

  -- Seek back to the latest possible older occurrence without materializing
  -- an unbounded daily series. Disabled dates are still filtered by the
  -- calendar's visibility rule when the older page is read.
  with people as materialized (select id from portal_private.staff_duty_people(p)),
  dated as (
    select max(d.occurrence_on) as prior
    from portal_private.staff_workflow_dot_plans d
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p,d.case_id)
    join people sender on sender.id=coalesce(d.result_requested_by,t.assignee_id) and sender.id<>u
    where d.project_id=p and d.assignee_id=u and t.assignee_id<>u and t.deleted_at is null and d.occurrence_on<first_
  ), recurring as (
    select t.due_on,(t.calendar->>'startOn')::date as starts,
      coalesce((t.calendar#>>'{repeatRule,until}')::date,first_-1) as ends,
      (select max((entry->>'date')::date) from jsonb_array_elements(t.date_presence) entry
        where entry->>'childIndex' is null and entry->>'visible'='true' and (entry->>'date')::date<first_) as extra
    from portal_private.staff_duty_tasks t
    join people sender on sender.id=case when t.assignee_id=u then t.assigned_by else t.assignee_id end and sender.id<>u
    where t.project_id=p and t.deleted_at is null and (t.assignee_id=u or exists (
      select from portal_private.staff_duty_coassignees a where (a.project_id,a.duty_id,a.user_id)=(p,t.id,u)))
      and portal_private.staff_check_day_eligible(t)
  )
  select greatest((select prior from dated),max(greatest(extra,
    case when least(starts,due_on)<first_ then least(first_-1,greatest(ends,due_on,starts)) end)))
    into next_ from recurring;
  return jsonb_build_object('rows',rows_,'fromDate',first_,'toDate',through_,
    'nextDate',case when next_>=date '1900-01-01' then next_ end);
end;
$inbox$;
revoke all on function portal_private.staff_receipt_inbox(uuid,uuid,boolean,date,timestamptz) from public,anon,authenticated,service_role;

create or replace function portal_private.staff_work_receipt_command(p uuid,u uuid,cmd jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $command$
declare
  actor_ record; item record; rows_ jsonb; op text:=cmd->>'op'; kind_ text:=cmd->>'kind';
  at_ timestamptz:=statement_timestamp(); on_day date; key_day date; target uuid; recipient uuid;
  old_ portal_private.staff_work_receipts%rowtype; answer text:=cmd->>'decision';
  thread_ portal_private.staff_dot_discussions%rowtype;
  prior_ portal_private.staff_dot_question_messages%rowtype;
  requester uuid; duplicate boolean:=false;
  time_only boolean:=false;
  private_op boolean:=op in ('thread','message','beginDifficulty');
  topic_ text:=coalesce(cmd->>'topic','question');
  late boolean:=coalesce(cmd->>'delay'='tomorrow',false);
begin
  select * into strict actor_ from portal_private.staff_duty_actor(p,u,op not in ('list','thread','inbox'));
  if op is null or op not in ('list','inbox','respond','nudge','thread','message','beginDifficulty') or
     (cmd->>'date' is not null and portal_private.ops_date(cmd->'date') is not true)
     or cmd-(case op
       when 'list' then array['op','date']
       when 'inbox' then array['op','date']
       when 'message' then array['op','date','kind','id','recipientId','expectedRevision','expectedTurnAt','body','messageId','topic']
       when 'respond' then array['op','date','kind','id','recipientId','expectedRevision','expectedTurnAt','decision','delay','revisitAt']
       else array['op','date','kind','id','recipientId','expectedRevision','expectedTurnAt'] end)<>'{}'::jsonb
  then raise exception using errcode='22023',message='staff_receipt_invalid'; end if;
  on_day:=coalesce((cmd->>'date')::date,(at_ at time zone 'Asia/Seoul')::date);
  if op='inbox' then
    return portal_private.staff_receipt_inbox(p,u,actor_.can_manage,on_day,at_);
  end if;
  if op<>'list' then
    if kind_ is null or kind_ not in ('dot','stage','shared','offer')
       or (private_op and kind_='offer')
       or (cmd ? 'topic' and (jsonb_typeof(cmd->'topic') is distinct from 'string'
         or topic_ not in ('question','extend','transfer')
         or (topic_<>'question' and (kind_='dot' or cmd->>'recipientId'<>u::text))))
       or (cmd ? 'revisitAt' and (jsonb_typeof(cmd->'revisitAt') is distinct from 'string' or cmd ? 'delay'
         or answer is null or answer not in ('planning','priority')))
       or (op='message' and (
         portal_private.ops_uuid(cmd->'messageId') is not true or jsonb_typeof(cmd->'body') is distinct from 'string'
         or char_length(cmd->>'body') not between 1 and 2000 or cmd->>'body' !~ '[^[:space:]]'))
       or portal_private.ops_uuid(cmd->'id') is not true or portal_private.ops_uuid(cmd->'recipientId') is not true
       or portal_private.ops_integer(cmd->'expectedRevision',0,2147483646) is not true
       or jsonb_typeof(cmd->'expectedTurnAt') is distinct from 'string'
       or coalesce(cmd->>'delay','3h') not in ('3h','tomorrow')
       -- Questions and proposals are receipts only upon actual delivery.
       or answer not in ('start','working','planning','priority','hold')
       or (kind_='offer' and answer is not null)
    then raise exception using errcode='22023',message='staff_receipt_invalid'; end if;
    recipient:=(cmd->>'recipientId')::uuid;
    target:=(cmd->>'id')::uuid;
    key_day:=coalesce((cmd->>'date')::date,'-infinity'::date);
    select * into item from portal_private.staff_receipt_rows(p,u,actor_.can_manage,on_day,false,at_) r
      where r.payload->>'kind'=kind_ and r.payload->>'id'=target::text and r.payload->>'recipientId'=recipient::text
        and r.payload->>'date' is not distinct from cmd->>'date';
    if not found
       or (op in ('respond','beginDifficulty') and (item.payload->>'canRespond')::boolean is not true)
       or (op='nudge' and (item.payload->>'canNudge')::boolean is not true)
       or (op in ('thread','message') and (item.payload->>'canViewThread')::boolean is not true)
    then raise exception using errcode='42501',message='staff_receipt_unavailable'; end if;
    if item.turn_at is distinct from (cmd->>'expectedTurnAt')::timestamptz then
      raise exception using errcode='40001',message='staff_receipt_conflict';
    end if;
    if private_op then
      requester:=(item.payload->>'requesterId')::uuid;
      select * into thread_ from portal_private.staff_dot_discussions d
        where (d.project_id,d.kind,d.plan_id,d.recipient_id,d.requester_id,d.turn_at,d.occurrence_on)
          =(p,kind_,target,recipient,requester,item.turn_at,key_day);
      if op='thread' then
        -- A poll is read-only. Never mark the request seen, and never include
        -- message bodies in a receipt, notification or broader workflow payload.
        select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'authorId',m.author_id,'authorName',m.author_name,
          'sentAt',m.sent_at,'body',m.body,'topic',m.topic,
          'kind',case when m.author_id=recipient then 'question' else 'reply' end)
          order by m.sent_at,m.id),'[]'::jsonb) into rows_
        from portal_private.staff_dot_question_messages m where (m.project_id,m.discussion_id)=(p,thread_.id);
        return jsonb_build_object('messages',rows_);
      elsif op='message' then
        -- Only a byte-for-byte retry within this same authorized turn may
        -- succeed despite an intervening receipt update or completion.
        select * into prior_ from portal_private.staff_dot_question_messages m
          where (m.project_id,m.author_id,m.id)=(p,u,(cmd->>'messageId')::uuid);
        duplicate:=found;
        if duplicate and (prior_.discussion_id is distinct from thread_.id or prior_.body is distinct from cmd->>'body'
          or prior_.topic is distinct from topic_) then
          raise exception using errcode='40001',message='staff_receipt_conflict';
        end if;
        if not duplicate and (item.payload->>'canMessage')::boolean is not true then
          raise exception using errcode='42501',message='staff_receipt_unavailable';
        end if;
      end if;
    end if;
    if not duplicate and (item.payload->>'revision')::integer<>(cmd->>'expectedRevision')::numeric then
      raise exception using errcode='40001',message='staff_receipt_conflict';
    end if;
    if private_op and not duplicate then
      -- staff_duty_actor takes the same project write lock used by role,
      -- adjustment and completion mutations before checking this assignment.
      if thread_.id is null then
        insert into portal_private.staff_dot_discussions
          (project_id,case_id,kind,plan_id,recipient_id,requester_id,turn_at,occurrence_on)
          values(p,item.case_id,kind_,target,recipient,requester,item.turn_at,key_day) returning * into thread_;
      end if;
      if op='beginDifficulty' then
        update portal_private.staff_dot_discussions set difficulty_at=at_+interval '3 hours'
          where (project_id,id)=(p,thread_.id) and (difficulty_at is null or difficulty_at<=at_);
        if found then perform portal_private.staff_result_notify(p,u); end if;
      else
        insert into portal_private.staff_dot_question_messages
          (project_id,discussion_id,id,author_id,author_name,sent_at,body,topic)
          values(p,thread_.id,(cmd->>'messageId')::uuid,u,actor_.name,at_,cmd->>'body',topic_);
        update portal_private.staff_dot_discussions set last_message_at=at_,last_author_id=u
          where (project_id,id)=(p,thread_.id);
        if u=recipient then
          answer:=topic_; -- shared/stage suggestions never mutate the duty itself
        else
          perform portal_private.staff_result_notify(p,recipient,requester);
        end if;
      end if;
    end if;
    if not private_op or (not duplicate and op='message' and u=recipient) then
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
        -- A private reschedule advances the concurrency revision, but not
        -- the other participant's decision timestamp or notification key.
        time_only:=coalesce(answer in ('planning','priority') and answer=old_.decision,false);
        old_.seen_at:=coalesce(old_.seen_at,at_);
        if op='message' or cmd ? 'decision' or cmd ? 'delay' then
          old_.decision:=answer;
          old_.decided_at:=case when time_only then old_.decided_at when answer is not null then at_ end;
          old_.reviewed_at:=case when time_only then at_ end;
        end if;
        old_.deferred:=late and old_.decision is null;
        old_.remind_at:=case
          when answer in ('planning','priority') then
            portal_private.staff_receipt_revisit(at_,(item.payload->>'dueAt')::timestamptz,cmd->>'revisitAt')
          when old_.decision in ('planning','priority') then old_.remind_at
          when old_.decision is null then at_+case when late then interval '24 hours' else interval '3 hours' end
        end;
        old_.nudged_at:=null;
      end if;
      insert into portal_private.staff_work_receipts as saved
        (project_id,case_id,kind,object_id,recipient_id,turn_at,occurrence_on,
         seen_at,decision,decided_at,remind_at,deferred,nudged_at,reviewed_at)
      values (p,item.case_id,kind_,target,recipient,item.turn_at,key_day,
         old_.seen_at,old_.decision,old_.decided_at,old_.remind_at,coalesce(old_.deferred,false),old_.nudged_at,old_.reviewed_at)
      on conflict (project_id,kind,object_id,recipient_id,turn_at,occurrence_on) do update
        set seen_at=excluded.seen_at,decision=excluded.decision,decided_at=excluded.decided_at,
          remind_at=excluded.remind_at,deferred=excluded.deferred,nudged_at=excluded.nudged_at,
          reviewed_at=excluded.reviewed_at,revision=saved.revision+1
        where saved.revision=(cmd->>'expectedRevision')::numeric;
      if not found then raise exception using errcode='40001',message='staff_receipt_conflict'; end if;
      if time_only then
        perform portal_private.staff_result_notify(p,recipient);
      else
        perform portal_private.staff_result_notify(p,variadic array_append(item.watchers,recipient));
      end if;
    end if;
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

notify pgrst,'reload schema';
commit;

begin;
set local lock_timeout='3s';

-- A discussion belongs to one assignment of one occurrence. A new helper,
-- a replacement requester, or a subsequent turn does not inherit the transcript.
-- A private difficulty timer never contains draft text or changes a public receipt.
create table portal_private.staff_dot_discussions (
  project_id uuid not null, id uuid not null default gen_random_uuid(), case_id uuid not null, plan_id uuid not null,
  recipient_id uuid not null, requester_id uuid not null, turn_at timestamptz not null, occurrence_on date not null,
  difficulty_at timestamptz, last_message_at timestamptz, last_author_id uuid,
  primary key(project_id,id),
  unique(project_id,plan_id,recipient_id,requester_id,turn_at,occurrence_on),
  foreign key(project_id,case_id) references portal_private.staff_duty_tasks(project_id,id) on delete cascade,
  check(recipient_id<>requester_id and (last_message_at is null)=(last_author_id is null)),
  check(last_author_id in (recipient_id,requester_id))
);
create index staff_dot_discussions_case on portal_private.staff_dot_discussions(project_id,case_id);
create index staff_dot_discussions_recent on portal_private.staff_dot_discussions
  (project_id,greatest(difficulty_at,last_message_at)) where occurrence_on<>'-infinity'::date;
create table portal_private.staff_dot_question_messages (
  project_id uuid not null, discussion_id uuid not null, id uuid not null, author_id uuid not null,
  author_name text not null, sent_at timestamptz not null, body text not null,
  primary key(project_id,author_id,id),
  foreign key(project_id,discussion_id) references portal_private.staff_dot_discussions(project_id,id) on delete cascade,
  check(char_length(body) between 1 and 2000 and body ~ '[^[:space:]]')
);
create index staff_dot_question_thread on portal_private.staff_dot_question_messages(project_id,discussion_id,sent_at,id);
alter table portal_private.staff_dot_discussions enable row level security;
alter table portal_private.staff_dot_discussions force row level security;
alter table portal_private.staff_dot_question_messages enable row level security;
alter table portal_private.staff_dot_question_messages force row level security;
revoke all on portal_private.staff_dot_discussions,portal_private.staff_dot_question_messages
  from public,anon,authenticated,service_role;
grant select,insert,update on portal_private.staff_dot_discussions to portal_foundation_executor;
grant select,insert on portal_private.staff_dot_question_messages to portal_foundation_executor;
create policy discussion_executor on portal_private.staff_dot_discussions to portal_foundation_executor using(true) with check(true);
create policy dot_message_executor on portal_private.staff_dot_question_messages to portal_foundation_executor using(true) with check(true);

-- The existing respond command cannot forge 'question'. Only a sent question
-- updates the receipt. Existing hold decisions remain historical facts.
alter table portal_private.staff_work_receipts drop constraint staff_work_receipts_decision_check,
  add constraint staff_work_receipts_decision_check check(
    decision in ('start','working','planning','priority','hold','extend','transfer')
    or (kind='dot' and decision='question'));

-- These trigger functions run only in the existing private write workflows.
-- Record the formal schedule / handoff request in the very same transaction.
create function portal_private.staff_dot_adjustment_receipt() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $adjust$
begin
  update portal_private.staff_dot_discussions set difficulty_at=null
    where project_id=new.project_id and plan_id=new.plan_id and difficulty_at is not null;
  if new.status='pending' and not new.initiated_by_reviewer and new.sender_id=portal_private.foundation_actor() then
    insert into portal_private.staff_work_receipts as r
      (project_id,case_id,kind,object_id,recipient_id,turn_at,occurrence_on,seen_at,decision,decided_at)
    select d.project_id,d.case_id,'dot',d.id,d.assignee_id,coalesce(d.receipt_assigned_at,t.assigned_at),
      coalesce(d.occurrence_on,'-infinity'::date),new.created_at,
      case new.kind when 'schedule' then 'extend' when 'transfer' then 'transfer' else 'hold' end,new.created_at
    from portal_private.staff_workflow_dot_plans d
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(d.project_id,d.case_id)
    where (d.project_id,d.id,d.assignee_id)=(new.project_id,new.plan_id,new.sender_id)
      and (d.occurrence_on is null or d.occurrence_on<=(new.created_at at time zone 'Asia/Seoul')::date)
    on conflict(project_id,kind,object_id,recipient_id,turn_at,occurrence_on) do update
      set seen_at=coalesce(r.seen_at,excluded.seen_at),decision=excluded.decision,decided_at=excluded.decided_at,
        remind_at=null,nudged_at=null,deferred=false,revision=r.revision+1;
  end if;
  return new;
end;
$adjust$;
revoke all on function portal_private.staff_dot_adjustment_receipt() from public,anon,authenticated,service_role;
create trigger staff_dot_adjustment_receipt after insert on portal_private.staff_dot_adjustments
  for each row execute function portal_private.staff_dot_adjustment_receipt();

-- A timer for an unfinished difficulty dialog must never reappear after
-- completing and reopening the work, a new response, or cancelling an assignment.
create function portal_private.staff_stop_dot_difficulty() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $stop$
begin
  if tg_table_name='staff_work_receipts' then
    update portal_private.staff_dot_discussions
      set difficulty_at=null
      where (project_id,plan_id,recipient_id,turn_at,occurrence_on)
        =(new.project_id,new.object_id,new.recipient_id,new.turn_at,new.occurrence_on)
        and difficulty_at is not null;
  elsif tg_table_name='staff_workflow_dot_plans' then
    update portal_private.staff_dot_discussions set difficulty_at=null
      where project_id=new.project_id and plan_id=new.id and difficulty_at is not null;
  else
    update portal_private.staff_dot_discussions set difficulty_at=null
      where project_id=new.project_id and case_id=new.id and difficulty_at is not null;
  end if;
  return new;
end;
$stop$;
revoke all on function portal_private.staff_stop_dot_difficulty() from public,anon,authenticated,service_role;
create trigger staff_stop_dot_difficulty after insert or update on portal_private.staff_work_receipts
  for each row when(new.kind='dot' and new.seen_at is not null and new.nudged_at is null)
  execute function portal_private.staff_stop_dot_difficulty();
create trigger staff_stop_dot_difficulty after update of completed_at,occurrence_done,assignee_id on portal_private.staff_workflow_dot_plans
  for each row when(new.completed_at is not null or new.occurrence_done or old.assignee_id is distinct from new.assignee_id)
  execute function portal_private.staff_stop_dot_difficulty();
create trigger staff_stop_dot_difficulty after update of completed_at,deleted_at on portal_private.staff_duty_tasks
  for each row when(new.completed_at is not null or new.deleted_at is not null)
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


-- Old dated assignments can be revisited. Include just the exact active
-- conversation key when its next reminder or last message falls in the window.
do $scope_update$
declare
  body text:=pg_get_functiondef('portal_private.staff_receipt_scope(uuid,uuid,boolean,date,boolean,date,timestamptz)'::regprocedure);
  anchor text:=$text$  ), plans as materialized ($text$;
begin
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected staff_receipt_scope'; end if;
  execute replace(body,anchor,$ins$    union all
    select 'dot',m.plan_id,m.recipient_id,m.turn_at,m.occurrence_on
    from portal_private.staff_dot_discussions m
    where include_previous and m.project_id=p and m.occurrence_on<>'-infinity'::date
      and m.occurrence_on<on_day and m.occurrence_on not in (select d from days)
      and greatest(m.difficulty_at,m.last_message_at)>as_of-interval '24 hours'
      and u in (m.recipient_id,m.requester_id)
$ins$||anchor);
end;
$scope_update$;


create or replace function portal_private.staff_receipt_rows(p uuid,u uuid,manager boolean,on_day date,include_previous boolean,as_of timestamptz)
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
      -- A parent lead can see receipt state, but private questions belong to
      -- the actual requester recorded on this assignment, never a fallback lead.
      s.kind='dot' and u in (s.recipient_id,s.requester_id) and exists (
        select from portal_private.staff_workflow_dot_plans plan
        where (plan.project_id,plan.id,plan.result_requested_by)=(p,s.object_id,s.requester_id)
      ) as can_view_thread,
      m.last_message_at,m.last_author_id,case when u=s.recipient_id then m.difficulty_at end as difficulty_at,
      case when s.kind='offer' then (s.turn_at at time zone 'Asia/Seoul')::date
        else greatest(s.occurrence_on,(s.turn_at at time zone 'Asia/Seoul')::date) end as delivered_on,
      not s.done and (s.kind='offer' or s.occurrence_on is null or s.occurrence_on<=d.today) as active
    from dates d
    cross join lateral portal_private.staff_receipt_scope(p,u,manager,on_day,include_previous,d.last_work,d.ts) s
    join people recipient on recipient.id=s.recipient_id
    join people sender on sender.id=s.requester_id and sender.id<>recipient.id
    left join portal_private.staff_dot_discussions m
      on s.kind='dot' and u in (s.recipient_id,s.requester_id)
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
    'canViewThread',q.can_view_thread,'canMessage',q.can_view_thread and q.active,
    'lastMessageAt',case when q.can_view_thread then q.last_message_at end,
    'difficultyAt',case when q.can_respond then q.difficulty_at end,
    'remindAt',case when q.active and q.difficulty_at is null then q.remind_at end,'revision',q.revision,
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
        and q.decision='question'),
      ('reply',q.last_message_at,q.can_view_thread and u=q.recipient_id and q.last_author_id=q.requester_id
        and (q.decided_at is null or q.last_message_at>q.decided_at)),
      ('decision',q.remind_at,q.difficulty_at is null and q.can_respond and q.kind<>'offer' and q.decision is null),
      ('offer',q.remind_at,q.can_respond and q.kind='offer'),
      ('offer',q.remind_at+interval '1 hour',u<>q.recipient_id and q.kind='offer'),
      ('nudge',q.nudged_at,u=q.recipient_id and (q.seen_at is null or q.kind='offer' and q.nudged_at>q.seen_at)),
      ('changed',coalesce(q.decided_at,q.remind_at-case when q.deferred then interval '24 hours' else interval '3 hours' end,q.seen_at),
        u<>q.recipient_id and q.seen_at is not null and q.nudged_at is null and q.decision is distinct from 'question'),
      ('unseen',q.morning+case when u=q.recipient_id then interval '1 hour' else interval '0' end,
        q.next_day and q.seen_at is null and (q.nudged_at is null or q.nudged_at<q.morning)),
      ('overdue',q.morning,q.near_due and q.turn_at<q.morning and
        (q.nudged_at is null or q.nudged_at<q.morning) and not (q.next_day and q.seen_at is null))
    ) as msg(label,at_,eligible)
    where q.active and msg.eligible and msg.at_<=q.ts and msg.at_>q.ts-interval '24 hours'
    order by (msg.label in ('difficulty','question','reply')) desc,(msg.label='decision') desc,msg.at_ desc,msg.label limit 1
  ) urgent on true
  where q.kind='offer' or q.occurrence_on is null or q.occurrence_on=on_day or urgent.label is not null;
$rows$;
revoke all on function portal_private.staff_receipt_rows(uuid,uuid,boolean,date,boolean,timestamptz) from public,anon,authenticated,service_role;

create or replace function portal_private.staff_work_receipt_command(p uuid,u uuid,cmd jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $command$
declare
  actor_ record; item record; rows_ jsonb; op text:=cmd->>'op'; kind_ text:=cmd->>'kind';
  at_ timestamptz:=statement_timestamp(); on_day date; key_day date; target uuid; recipient uuid;
  old_ portal_private.staff_work_receipts%rowtype; answer text:=cmd->>'decision';
  thread_ portal_private.staff_dot_discussions%rowtype;
  prior_ portal_private.staff_dot_question_messages%rowtype;
  requester uuid; duplicate boolean:=false;
  private_op boolean:=op in ('thread','message','beginDifficulty');
  late boolean:=coalesce(cmd->>'delay'='tomorrow',false);
begin
  select * into strict actor_ from portal_private.staff_duty_actor(p,u,op not in ('list','thread'));
  if op is null or op not in ('list','respond','nudge','thread','message','beginDifficulty') or
     (cmd->>'date' is not null and portal_private.ops_date(cmd->'date') is not true)
     or cmd-(case op
       when 'list' then array['op','date']
       when 'message' then array['op','date','kind','id','recipientId','expectedRevision','expectedTurnAt','body','messageId']
       when 'respond' then array['op','date','kind','id','recipientId','expectedRevision','expectedTurnAt','decision','delay']
       else array['op','date','kind','id','recipientId','expectedRevision','expectedTurnAt'] end)<>'{}'::jsonb
  then raise exception using errcode='22023',message='staff_receipt_invalid'; end if;
  on_day:=coalesce((cmd->>'date')::date,(at_ at time zone 'Asia/Seoul')::date);
  if op<>'list' then
    if kind_ is null or kind_ not in ('dot','stage','shared','offer')
       or (private_op and kind_<>'dot')
       or (op='message' and (
         portal_private.ops_uuid(cmd->'messageId') is not true or jsonb_typeof(cmd->'body') is distinct from 'string'
         or char_length(cmd->>'body') not between 1 and 2000 or cmd->>'body' !~ '[^[:space:]]'))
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
        where (d.project_id,d.plan_id,d.recipient_id,d.requester_id,d.turn_at,d.occurrence_on)
          =(p,target,recipient,requester,item.turn_at,key_day);
      if op='thread' then
        -- A poll is read-only. Never mark the request seen, and never include
        -- message bodies in a receipt, notification or broader workflow payload.
        select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'authorId',m.author_id,'authorName',m.author_name,
          'sentAt',m.sent_at,'body',m.body,'kind',case when m.author_id=recipient then 'question' else 'reply' end)
          order by m.sent_at,m.id),'[]'::jsonb) into rows_
        from portal_private.staff_dot_question_messages m where (m.project_id,m.discussion_id)=(p,thread_.id);
        return jsonb_build_object('messages',rows_);
      elsif op='message' then
        -- Only a byte-for-byte retry within this same authorized turn may
        -- succeed despite an intervening receipt update or completion.
        select * into prior_ from portal_private.staff_dot_question_messages m
          where (m.project_id,m.author_id,m.id)=(p,u,(cmd->>'messageId')::uuid);
        duplicate:=found;
        if duplicate and (prior_.discussion_id is distinct from thread_.id or prior_.body is distinct from cmd->>'body') then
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
          (project_id,case_id,plan_id,recipient_id,requester_id,turn_at,occurrence_on)
          values(p,item.case_id,target,recipient,requester,item.turn_at,key_day) returning * into thread_;
      end if;
      if op='beginDifficulty' then
        update portal_private.staff_dot_discussions set difficulty_at=at_+interval '3 hours'
          where (project_id,id)=(p,thread_.id) and (difficulty_at is null or difficulty_at<=at_);
        if found then perform portal_private.staff_result_notify(p,u); end if;
      else
        insert into portal_private.staff_dot_question_messages
          (project_id,discussion_id,id,author_id,author_name,sent_at,body)
          values(p,thread_.id,(cmd->>'messageId')::uuid,u,actor_.name,at_,cmd->>'body');
        update portal_private.staff_dot_discussions set last_message_at=at_,last_author_id=u
          where (project_id,id)=(p,thread_.id);
        if u=recipient then
          answer:='question'; -- same receipt writer as a deliberate response below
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
        old_.seen_at:=coalesce(old_.seen_at,at_);
        if op='message' or cmd ? 'decision' or cmd ? 'delay' then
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

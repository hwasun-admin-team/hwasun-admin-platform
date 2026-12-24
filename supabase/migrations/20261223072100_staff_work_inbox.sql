begin;
set local lock_timeout='3s';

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

-- Polling, mutation authorization and the inbox use one receipt implementation.
-- Add an internal date-window overload, preserving the original signatures and
-- the small alert-only result on every existing list and write request.
do $window$
declare
  scope_proc regprocedure:='portal_private.staff_receipt_scope(uuid,uuid,boolean,date,boolean,date,timestamptz)'::regprocedure;
  rows_proc regprocedure:='portal_private.staff_receipt_rows(uuid,uuid,boolean,date,boolean,timestamptz)'::regprocedure;
  target regprocedure;
  body text; needle text; patch text; wrapper text; header text;
begin
  foreach target in array array[scope_proc,rows_proc] loop
    select prosrc,format('portal_private.%I',proname) into strict body,header from pg_proc where oid=target;
    if target=scope_proc then
      needle:=$n$select on_day-n from generate_series(1,least(14,on_day-last_work)) n where include_previous$n$;
      patch:=$p$select on_day-n from generate_series(1,coalesce(on_day-inbox_from,least(14,on_day-last_work))) n
      where include_previous or inbox_from is not null$p$;
      wrapper:='select * from portal_private.staff_receipt_scope(p,u,manager,on_day,include_previous,last_work,as_of,null::date)';
    else
      needle:=$n$portal_private.staff_receipt_scope(p,u,manager,on_day,include_previous,d.last_work,d.ts) s$n$;
      if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected receipt scope call'; end if;
      body:=replace(body,needle,$p$portal_private.staff_receipt_scope(p,u,manager,on_day,include_previous,d.last_work,d.ts,inbox_from) s$p$);
      needle:=$n$where q.kind='offer' or q.occurrence_on is null or q.occurrence_on=on_day or urgent.label is not null;$n$;
      patch:=$p$where case when inbox_from is null then
      q.kind='offer' or q.occurrence_on is null or q.occurrence_on=on_day or urgent.label is not null
    else q.recipient_id=u and (
      (include_previous and (q.kind='offer' or q.occurrence_on is null or urgent.label is not null))
      or (q.kind<>'offer' and q.occurrence_on between inbox_from and on_day))
    end;$p$;
      wrapper:='select * from portal_private.staff_receipt_rows(p,u,manager,on_day,include_previous,as_of,null::date)';
    end if;
    if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected date policy in %',target; end if;
    execute format('create function %s(%s,inbox_from date) returns %s
      language sql volatile security invoker set search_path='''' set row_security=on as %L',
      header,pg_get_function_arguments(target),pg_get_function_result(target),replace(body,needle,patch));
    execute format('create or replace function %s(%s) returns %s
      language sql volatile security invoker set search_path='''' set row_security=on as %L',
      header,pg_get_function_arguments(target),pg_get_function_result(target),wrapper);
  end loop;
end;
$window$;
revoke all on function portal_private.staff_receipt_scope(uuid,uuid,boolean,date,boolean,date,timestamptz,date),
  portal_private.staff_receipt_rows(uuid,uuid,boolean,date,boolean,timestamptz,date)
  from public,anon,authenticated,service_role;

-- Inbox projections are only added after the receipt policy has removed
-- non-recipients. No private parent memo, response, chat, file, amount, or
-- candidate's future assignment is a preview. Actions revalidate on write.
create function portal_private.staff_receipt_inbox(p uuid,u uuid,manager boolean,through_ date,at_ timestamptz)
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
    select r.*,d.is_daily,
      case r.kind
        when 'dot' then d.note
        when 'stage' then h.note
        when 'shared' then concat_ws(' · ',t.structure->>'section',(
          select string_agg(c.item->>'title',', ' order by c.i)
          from jsonb_array_elements(t.structure->'checklist') with ordinality c(item,i) where c.i<=3))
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
      'requestPreview',nullif(left(btrim(regexp_replace(preview,'[[:space:]]+',' ','g')),160),''),
      'completedAt',completed_at,'daily',is_daily is true,
      'canExtend',can_ask and not is_daily,'canHandoff',can_ask and transferable)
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

-- Reuse the same actor check, shared project read lock and strict command shape.
do $command_update$
declare
  body text:=pg_get_functiondef('portal_private.staff_work_receipt_command(uuid,uuid,jsonb)'::regprocedure);
  needle text; patch text;
begin
  for needle,patch in values
    ($old$op not in ('list','thread')$old$,$new$op not in ('list','thread','inbox')$new$),
    ($old$op not in ('list','respond'$old$,$new$op not in ('list','inbox','respond'$new$),
    ($old$when 'list' then array['op','date']$old$,$new$when 'list' then array['op','date']
       when 'inbox' then array['op','date']$new$),
    ($old$  if op<>'list' then$old$,$new$  if op='inbox' then
    return portal_private.staff_receipt_inbox(p,u,actor_.can_manage,on_day,at_);
  end if;
  if op<>'list' then$new$)
  loop
    if cardinality(string_to_array(body,needle))<>2 then raise exception 'Unexpected staff_work_receipt_command section'; end if;
    body:=replace(body,needle,patch);
  end loop;
  execute body;
end;
$command_update$;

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

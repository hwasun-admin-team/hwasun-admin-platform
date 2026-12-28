begin;
set local lock_timeout='3s';

-- NULL means a decision predates scheduling, or is an approval.
-- Never modify the original task, its work dates, or its completion records.
alter table portal_private.staff_material_reviews add column return_due_on date,
  add constraint material_return_due_valid check (return_due_on is null or
    (decision='return' and return_due_on>(decided_at at time zone 'Asia/Seoul')::date));

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('material_deadline.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('material_deadline.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;


set local role portal_foundation_executor;

-- The work receipt calendar covers a 29-day window centred on its argument.
-- Keep exactly the same weekends, imported holidays and local overrides.
create function portal_private.staff_material_workdays(p uuid, start_ date, end_ date)
returns date[] language sql stable strict security invoker set search_path='' set row_security=on as $days$
  with off_days as materialized (
    select unnest(portal_private.staff_receipt_days_off(p,start_+k+14)) as d
    from generate_series(0,end_-start_,29) k
  )
  select array(select start_+i from generate_series(0,end_-start_) i
    where not exists(select from off_days where d=start_+i) order by i)
$days$;

-- Follow-up is a projection of one live submission, not a list of accumulated
-- notifications. When time advances while offline only the current slot is due.
create function portal_private.staff_material_timing(
  p uuid, state text, due_on date, is_worker boolean, at_ timestamptz)
returns jsonb language plpgsql stable security invoker set search_path='' set row_security=on as $timing$
declare
  local_ timestamp := at_ at time zone 'Asia/Seoul';
  day_ date := local_::date;
  clock_ time := local_::time;
  active_ boolean := (state='correction')=is_worker;
  stage_ text := 'initial';
  alert_ timestamp;
  info_ boolean := false;
  days_ date[];
  n integer;
  working boolean;
begin
  if state is null or state not in ('correction','review') or due_on is null then
    return '{}'::jsonb;
  end if;
  if day_>due_on then
    days_:=portal_private.staff_material_workdays(p,due_on+1,day_);
    n:=cardinality(days_);
    working:=coalesce(days_[n]=day_,false);
    if working and clock_ < time '09:00' then n:=n-1; end if;
    stage_:=case when n>0 then 'late' else 'overdue' end;
    info_:=state='correction' and not is_worker and n>0;
    if working and clock_>=time '09:00' and clock_<time '17:00'
       and ((active_ and n%2=1) or (info_ and n=1)) then
      alert_:=day_ + time '09:00';
    end if;
  elsif day_=due_on then
    stage_:=case when clock_>=time '17:00' then 'overdue' when clock_>=time '15:00' then 'soon'
                 when clock_>=time '09:00' then 'due' else 'initial' end;
    if active_ and stage_ in ('due','soon') and cardinality(portal_private.staff_material_workdays(p,day_,day_))=1 then
      alert_:=day_ + (case when stage_='due' then time '09:00' else time '15:00' end);
    end if;
  end if;
  return jsonb_build_object('deadlineOn',due_on,'followUp',stage_,'escalated',info_,
    'remindAt',alert_ at time zone 'Asia/Seoul');
end;
$timing$;
revoke all on function portal_private.staff_material_workdays(uuid,date,date),
  portal_private.staff_material_timing(uuid,text,date,boolean,timestamptz) from public,anon,authenticated,service_role;

create or replace function portal_private.staff_pending_materials(p uuid,u uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $list$
declare result jsonb; now_ timestamptz; today_ date;
begin
  perform portal_private.staff_duty_actor(p,u,false);
  now_:=clock_timestamp();
  today_:=(now_ at time zone 'Asia/Seoul')::date;
  with rows_ as materialized (
    select r.*,v.return_due_on,jsonb_build_object(
      'caseId',r.case_id,'caseTitle',r.case_title,'stepKey',r.step_key,'stepTitle',r.step_title,
      'dotKey',r.dot_key,'dotTitle',r.dot_title,'hint',r.guidance,'dueOn',r.due_on,'done',r.done,
      'planId',r.plan_id,'occurrenceOn',r.occurrence_on,'perDay',r.per_day,
      'canUpload',r.can_upload,'assigneeName',r.assignee_name,'ownerName',r.owner_name,
      'role',case when r.helper_id=u then 'delegate' when r.helper_id is not null then 'monitor' else 'owner' end
    ) as base
    from portal_private.staff_material_register(p,u,null) r
    left join portal_private.staff_material_reviews v on (v.project_id,v.case_id,v.file_id)=(p,r.case_id,r.file_id)
  ), bases as materialized (
    select distinct
      case when review_state='review' then (submitted_at at time zone 'Asia/Seoul')::date+1
           else coalesce(return_due_on,(reviewed_at at time zone 'Asia/Seoul')::date+1) end first_,
      case when review_state='correction' and return_due_on is null then 2 else 1 end idx,
      review_state,helper_id=u worker
    from rows_ where review_state in ('review','correction')
  ), schedule as materialized (
    -- One calculation per date and role, even with many daily tasks.
    -- A closure added after a custom choice moves that due date forward only.
    select b.*,portal_private.staff_material_timing(p,review_state,
      (portal_private.staff_material_workdays(p,first_,first_+59))[idx],worker,now_) as timing
    from bases b
  )
  select jsonb_build_object('serverAt',now_,
    'returnDates',case when exists(select from rows_ where review_state='review' and helper_id<>u)
        then portal_private.staff_material_workdays(p,today_+1,today_+60) else array[]::date[] end,
    'items',coalesce(jsonb_agg(r.base order by r.done desc,r.due_on nulls last,r.case_id,r.step_key,r.dot_key)
      filter(where r.file_id is null),'[]'::jsonb),
    'reviews',coalesce(jsonb_agg(r.base||coalesce(s.timing,'{}'::jsonb)||jsonb_build_object(
      'status',r.review_state,'fileId',r.file_id,'fileName',r.file_name,'filePlanId',r.file_plan_id,
      'submittedAt',r.submitted_at,'reviewedAt',r.reviewed_at,'reviewerName',r.reviewer_name,
      'canReview',r.review_state='review' and r.helper_id<>u,'reason',r.reason)
      order by coalesce(r.reviewed_at,r.submitted_at) desc,r.file_id)
      filter(where r.file_id is not null),'[]'::jsonb)
  ) into result from rows_ r left join schedule s
    on s.review_state=r.review_state and s.worker=(r.helper_id=u)
    and s.idx=case when r.review_state='correction' and r.return_due_on is null then 2 else 1 end
    and s.first_=case when r.review_state='review' then (r.submitted_at at time zone 'Asia/Seoul')::date+1
      else coalesce(r.return_due_on,(r.reviewed_at at time zone 'Asia/Seoul')::date+1) end;
  return result;
end;
$list$;

create function portal_private.staff_material_review_dated(p uuid,u uuid,plan uuid,original uuid,action text,reason_ text,due_ date)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $review$
declare actor record; case_ uuid; target record; ts timestamptz; today_ date; dates_ date[];
begin
  -- The same transaction lock protects file commits, withdrawals and assignments.
  select * into strict actor from portal_private.staff_duty_actor(p,u,true);
  reason_:=regexp_replace(coalesce(reason_,''),'^[[:space:]　]+|[[:space:]　]+$','','g');
  if action is null or action not in ('return','approve') or
    (action='return' and (char_length(reason_) not between 1 and 500 or
      reason_ !~ '[^[:space:][:cntrl:]　​﻿]')) or (action='approve' and reason_<>'') then
    raise exception using errcode='22023',message='staff_material_decision_invalid';
  end if;
  select a.case_id into case_ from portal_private.staff_workflow_dot_plans a where (a.project_id,a.id)=(p,plan);
  if case_ is null then raise insufficient_privilege using message='staff_material_unavailable'; end if;
  select * into target from portal_private.staff_material_register(p,u,case_) r
    where r.plan_id=plan and r.file_id=original and r.helper_id<>u and r.review_state='review';
  if not found then raise exception using errcode='40001',message='staff_material_review_changed'; end if;
  ts:=clock_timestamp();
  if action='return' then
    today_:=(ts at time zone 'Asia/Seoul')::date;
    dates_:=portal_private.staff_material_workdays(p,today_+1,today_+60);
    due_:=coalesce(due_,dates_[2]);
    if due_ is null or not (due_=any(dates_)) then
      raise exception using errcode='22023',message='staff_material_deadline_invalid';
    end if;
  elsif due_ is not null then
    raise exception using errcode='22023',message='staff_material_deadline_invalid';
  end if;
  insert into portal_private.staff_material_reviews(project_id,case_id,plan_id,file_id,submitter,reviewer,reviewer_name,decision,reason,decided_at,return_due_on)
    values(p,case_,plan,original,target.helper_id,u,actor.name,action,reason_,ts,due_);
  return jsonb_build_object('ok',true);
end;
$review$;
revoke all on function portal_private.staff_material_review_dated(uuid,uuid,uuid,uuid,text,text,date) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_material_review_dated(uuid,uuid,uuid,uuid,text,text,date) to authenticated;

-- Keep old clients on exactly the same default and authorization path.
create or replace function portal_private.staff_material_review(p uuid,u uuid,plan uuid,original uuid,action text,reason_ text)
returns jsonb language sql volatile security invoker set search_path='' set row_security=on as $compat$
  select portal_private.staff_material_review_dated(p,u,plan,original,action,reason_,null);
$compat$;
reset role;
do $leave$
begin
  if current_setting('material_deadline.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('material_deadline.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('material_deadline.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;


create function public.portal_staff_material_review_v2(p_project_id uuid,p_expected_actor_id uuid,
  p_plan_id uuid,p_file_id uuid,p_decision text,p_reason text,p_due_on date) returns jsonb
language sql volatile security invoker set search_path='' as $rpc$
  select portal_private.staff_material_review_dated(p_project_id,p_expected_actor_id,p_plan_id,p_file_id,p_decision,p_reason,p_due_on);
$rpc$;
revoke all on function public.portal_staff_material_review_v2(uuid,uuid,uuid,uuid,text,text,date) from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_material_review_v2(uuid,uuid,uuid,uuid,text,text,date) to authenticated;
notify pgrst,'reload schema';
commit;

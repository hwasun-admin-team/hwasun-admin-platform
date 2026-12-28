begin;
set local lock_timeout='3s';

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('material_review.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('material_review.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;


-- A decision belongs to one submitted version, never to work completion.
create table portal_private.staff_material_reviews (
  project_id uuid not null, case_id uuid not null, plan_id uuid not null,
  file_id uuid not null, submitter uuid not null, reviewer uuid not null,
  reviewer_name text not null, decided_at timestamptz not null default clock_timestamp(),
  decision text not null, reason text not null,
  primary key (project_id,case_id,file_id),
  foreign key (project_id,case_id) references portal_private.staff_duty_tasks(project_id,id) on delete cascade,
  check (reviewer<>submitter),
  check ((decision='approve' and reason='') or
         (decision='return' and char_length(reason) between 1 and 500 and reason ~ '[^[:space:]]'))
);
create index staff_material_reviews_plan on portal_private.staff_material_reviews
  (project_id,case_id,plan_id,submitter,decided_at desc);
alter table portal_private.staff_material_reviews enable row level security;
alter table portal_private.staff_material_reviews force row level security;
revoke all on portal_private.staff_material_reviews from public,anon,authenticated,service_role;
create policy material_reviews_select on portal_private.staff_material_reviews
  for select to portal_foundation_executor using(true);
create policy material_reviews_insert on portal_private.staff_material_reviews
  for insert to portal_foundation_executor with check (reviewer=portal_private.foundation_actor());

grant select,insert on portal_private.staff_material_reviews to portal_foundation_executor;
set local role portal_foundation_executor;

-- Shared projection for the queue, the review and the narrow exception
-- allowing a requested replacement after work has closed.
create function portal_private.staff_material_register(p uuid,u uuid,only_case uuid)
returns table(case_id uuid,case_title text,step_key text,step_title text,dot_key text,dot_title text,
  guidance text,due_on date,done boolean,closed boolean,plan_id uuid,occurrence_on date,
  per_day boolean,can_upload boolean,assignee_name text,owner_name text,
  helper_id uuid,file_id uuid,file_plan_id uuid,file_name text,submitted_at timestamptz,
  review_state text,reviewer_name text,reviewed_at timestamptz,reason text)
language sql stable security invoker set search_path='' set row_security=on as $targets$
  with flagged as materialized (
    select t.id as cid,t.title as ct,t.assignee_id as owner_id,t.assignee_name as owner_label,
      t.due_on as parent_due,s.step_key as sk,s.title as st,d.item->>'key' as dk,d.item->>'title' as dt,
      ltrim(d.item->>'evidenceHint') as hint,
      starts_with(ltrim(d.item->>'evidenceHint'),'[자료 등록 필요][날짜별]') as daily,
      (starts_with(ltrim(d.item->>'evidenceHint'),'[자료 등록 필요][요청자]') or
       starts_with(ltrim(d.item->>'evidenceHint'),'[자료 등록 필요][날짜별][요청자]')) as retain,
      c.status='closed' as ended,
      (c.status='closed' or t.completed_at is not null or s.status='done') as parent_done,
      coalesce(d.item->>'done'='true',false) as dot_done
    from portal_private.staff_duty_tasks t
    join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(t.project_id,t.id)
    join portal_private.staff_workflow_steps s on (s.project_id,s.case_id)=(c.project_id,c.id)
    cross join lateral jsonb_array_elements(s.timeline->'subtasks') d(item)
    where u=portal_private.foundation_actor() and t.project_id=p and (only_case is null or t.id=only_case)
      and t.deleted_at is null and s.status not in ('skipped','not_applicable')
      and (t.assignee_id=u or exists(select from portal_private.staff_workflow_dot_plans a
        where (a.project_id,a.case_id,a.step_key,a.dot_key)=(p,t.id,s.step_key,d.item->>'key')
          and (a.assignee_id=u or (a.result_requested_by=u and portal_private.access_admin(p)))))
      and starts_with(ltrim(d.item->>'evidenceHint'),'[자료 등록 필요]')
  ), schedule as (
    select g.*,a.id as pid,a.assignee_id as delegate,a.result_requested_by as sender,a.occurrence_on as day_,
      coalesce(a.due_on,a.occurrence_on) as due_,
      case when a.occurrence_on is null then g.dot_done else a.occurrence_done end as checked,
      count(a.occurrence_on) over w as dates,
      min(coalesce(a.due_on,a.occurrence_on)) filter(where not a.occurrence_done) over w as next_due,
      max(coalesce(a.due_on,a.occurrence_on)) over w as last_due,
      bool_and(a.occurrence_done) filter(where a.occurrence_on is not null) over w as all_done,
      -- Stable for a one-time requirement. Completing today's work must
      -- not silently transfer the missing document to tomorrow's person.
      row_number() over(partition by g.cid,g.sk,g.dk order by
        (a.assignee_id is null),a.occurrence_on nulls last,a.id) as first_plan
    from flagged g left join portal_private.staff_workflow_dot_plans a
      on (a.project_id,a.case_id,a.step_key,a.dot_key)=(p,g.cid,g.sk,g.dk)
    window w as (partition by g.cid,g.sk,g.dk)
  ), people as materialized (
    select person.id,person.name from (select distinct delegate from schedule
      where delegate is not null and not retain) a
    cross join lateral portal_private.staff_duty_people(p,a.delegate) person
  ), targets as (
    select z.*, who.id as helper, who.name as helper_label,
      (z.daily and z.dates>0) as dated
    from schedule z
    left join people who on not z.retain and who.id=z.delegate
    where case when z.daily and z.dates>0 then z.day_ is not null else z.first_plan=1 end
  )
  select x.cid,x.ct,x.sk,x.st,x.dk,x.dt,
    btrim(substr(x.hint,1+char_length('[자료 등록 필요]')+
      case when x.daily then char_length('[날짜별]') else 0 end+
      case when x.retain then char_length('[요청자]') else 0 end)),
    coalesce(case when x.dated then x.due_ else coalesce(x.next_due,x.last_due) end,x.parent_due),
    x.parent_done or case when x.dated then x.checked else x.dot_done or coalesce(x.all_done,false) end,
    x.ended,case when x.dated or x.helper is not null then x.pid end,
    case when x.dated then x.day_ end,x.dated,coalesce(x.helper,x.owner_id)=u and (f.id is null or coalesce(v.decision='return',false)),
    coalesce(x.helper_label,x.owner_label),x.owner_label,x.helper,f.id,f.dot_plan_id,f.filename,f.committed_at,
    case when f.id is null then null when v.decision='approve' then 'approved'
         when v.decision='return' then 'correction' else 'review' end,
    coalesce(v.reviewer_name,prior.reviewer_name,''),v.decided_at,coalesce(prior.reason,'')
  from targets x
  left join lateral (
    select sf.id,sf.dot_plan_id,sf.filename,sf.committed_at
    from portal_private.staff_workflow_files sf
    where (sf.project_id,sf.case_id,sf.step_key,sf.dot_key)=(p,x.cid,x.sk,x.dk)
      and sf.kind='material' and sf.committed_at is not null and sf.help_request_id is null
      and sf.uploader=coalesce(x.helper,x.owner_id)
      and (not x.dated or sf.dot_plan_id=x.pid)
      and (x.helper is null or sf.dot_plan_recipient=x.helper)
    order by sf.committed_at desc,sf.id desc limit 1
  ) f on true
  left join portal_private.staff_material_reviews v on
    (v.project_id,v.case_id,v.file_id,v.submitter)=(p,x.cid,f.id,x.helper)
  left join lateral (
    select h.reason,h.reviewer_name from portal_private.staff_material_reviews h
    where (h.project_id,h.case_id,h.plan_id,h.submitter)=(p,x.cid,x.pid,x.helper)
      and h.decision='return' and (h.file_id=f.id or h.decided_at<=f.committed_at)
    order by h.decided_at desc limit 1
  ) prior on f.id is not null
  where (x.owner_id=u or x.helper=u or
      (x.sender=u and x.helper is not null and portal_private.access_admin(p)))
    and (f.id is null or (x.helper is not null and x.helper<>x.owner_id));
$targets$;
revoke all on function portal_private.staff_material_register(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create or replace function portal_private.staff_material_targets(p uuid,u uuid,only_case uuid)
returns table(case_id uuid,case_title text,step_key text,step_title text,dot_key text,dot_title text,
  guidance text,due_on date,done boolean,closed boolean,plan_id uuid,occurrence_on date,
  per_day boolean,can_upload boolean,assignee_name text,owner_name text)
language sql stable security invoker set search_path='' set row_security=on as $targets$
  select case_id,case_title,step_key,step_title,dot_key,dot_title,guidance,due_on,done,closed,plan_id,
    occurrence_on,per_day,can_upload,assignee_name,owner_name
  from portal_private.staff_material_register(p,u,only_case)
  where file_id is null or review_state='correction'
$targets$;

create or replace function portal_private.staff_pending_materials(p uuid,u uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $list$
declare result jsonb;
begin
  perform portal_private.staff_duty_actor(p,u,false);
  with rows_ as (
    select r.*,jsonb_build_object(
      'caseId',r.case_id,'caseTitle',r.case_title,'stepKey',r.step_key,'stepTitle',r.step_title,
      'dotKey',r.dot_key,'dotTitle',r.dot_title,'hint',r.guidance,'dueOn',r.due_on,'done',r.done,
      'planId',r.plan_id,'occurrenceOn',r.occurrence_on,'perDay',r.per_day,
      'canUpload',r.can_upload,'assigneeName',r.assignee_name,'ownerName',r.owner_name,
      'role',case when r.helper_id=u then 'delegate' when r.helper_id is not null then 'monitor' else 'owner' end
    ) as base
    from portal_private.staff_material_register(p,u,null) r
  )
  select jsonb_build_object(
    'items',coalesce(jsonb_agg(r.base order by r.done desc,r.due_on nulls last,r.case_id,r.step_key,r.dot_key)
      filter(where r.file_id is null),'[]'::jsonb),
    'reviews',coalesce(jsonb_agg(r.base||jsonb_build_object(
      'status',r.review_state,'fileId',r.file_id,'fileName',r.file_name,'filePlanId',r.file_plan_id,
      'submittedAt',r.submitted_at,'reviewedAt',r.reviewed_at,'reviewerName',r.reviewer_name,
      'canReview',r.review_state='review' and r.helper_id<>u,'reason',r.reason)
      order by coalesce(r.reviewed_at,r.submitted_at) desc,r.file_id)
      filter(where r.file_id is not null),'[]'::jsonb)
  ) into result from rows_ r;
  return result;
end;
$list$;

create function portal_private.staff_material_review(p uuid,u uuid,plan uuid,original uuid,action text,reason_ text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $review$
declare actor record; case_ uuid; target record;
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
  insert into portal_private.staff_material_reviews(project_id,case_id,plan_id,file_id,submitter,reviewer,reviewer_name,decision,reason)
    values(p,case_,plan,original,target.helper_id,u,actor.name,action,reason_);
  return jsonb_build_object('ok',true);
end;
$review$;
revoke all on function portal_private.staff_material_review(uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_material_review(uuid,uuid,uuid,uuid,text,text) to authenticated;
reset role;
do $leave$
begin
  if current_setting('material_review.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('material_review.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('material_review.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;


create function public.portal_staff_material_review_v1(p_project_id uuid,p_expected_actor_id uuid,
  p_plan_id uuid,p_file_id uuid,p_decision text,p_reason text) returns jsonb
language sql volatile security invoker set search_path='' as $rpc$
  select portal_private.staff_material_review(p_project_id,p_expected_actor_id,p_plan_id,p_file_id,p_decision,p_reason);
$rpc$;
revoke all on function public.portal_staff_material_review_v1(uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_material_review_v1(uuid,uuid,uuid,uuid,text,text) to authenticated;
notify pgrst,'reload schema';
commit;

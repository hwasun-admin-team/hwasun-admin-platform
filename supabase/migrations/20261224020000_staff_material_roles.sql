begin;
set local lock_timeout='3s';

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('material_gap.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('material_gap.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- One authoritative target for the inbox and the closed-file exception.
-- A request to help, a proposed handoff or a read receipt never changes
-- the responsible person. Only a confirmed plan assignment does.
create function portal_private.staff_material_targets(p uuid,u uuid,only_case uuid)
returns table(case_id uuid,case_title text,step_key text,step_title text,dot_key text,dot_title text,
  guidance text,due_on date,done boolean,closed boolean,plan_id uuid,occurrence_on date,
  per_day boolean,can_upload boolean,assignee_name text,owner_name text)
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
    case when x.dated then x.day_ end,x.dated,coalesce(x.helper,x.owner_id)=u,
    coalesce(x.helper_label,x.owner_label),x.owner_label
  from targets x
  where (x.owner_id=u or x.helper=u or
      (x.sender=u and x.helper is not null and portal_private.access_admin(p)))
    and not exists (
      select from portal_private.staff_workflow_files f
      where (f.project_id,f.case_id,f.step_key,f.dot_key)=(p,x.cid,x.sk,x.dk)
        and f.kind='material' and f.committed_at is not null and f.help_request_id is null
        and f.uploader=coalesce(x.helper,x.owner_id)
        and (not x.dated or f.dot_plan_id=x.pid)
        and (x.helper is null or f.dot_plan_recipient=x.helper)
    );
$targets$;
revoke all on function portal_private.staff_material_targets(uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- Preserve the old shape for the generic upload gates. They may only
-- reopen the missing *file* slot of an owner, never a delegated date.
create or replace function portal_private.staff_pending_material_rows(p uuid,u uuid,only_case uuid)
returns table(case_id uuid,case_title text,step_key text,step_title text,dot_key text,dot_title text,
  guidance text,due_on date,done boolean,closed boolean)
language sql stable security invoker set search_path='' set row_security=on as $rows$
  select r.case_id,r.case_title,r.step_key,r.step_title,r.dot_key,r.dot_title,
    r.guidance,r.due_on,r.done,r.closed
  from portal_private.staff_material_targets(p,u,only_case) r
  where r.can_upload and r.plan_id is null
$rows$;

create or replace function portal_private.staff_pending_materials(p uuid,u uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $list$
declare rows_ jsonb;
begin
  perform portal_private.staff_duty_actor(p,u,false);
  select coalesce(jsonb_agg(jsonb_build_object(
    'caseId',r.case_id,'caseTitle',r.case_title,'stepKey',r.step_key,'stepTitle',r.step_title,
    'dotKey',r.dot_key,'dotTitle',r.dot_title,'hint',r.guidance,'dueOn',r.due_on,'done',r.done,
    'planId',r.plan_id,'occurrenceOn',r.occurrence_on,'perDay',r.per_day,
    'canUpload',r.can_upload,'assigneeName',r.assignee_name,'ownerName',r.owner_name,
    'role',case when not r.can_upload then 'monitor' when r.plan_id is not null and exists(
      select from portal_private.staff_workflow_dot_plans a where (a.project_id,a.id,a.assignee_id)=(p,r.plan_id,u)
    ) then 'delegate' else 'owner' end
  ) order by r.done desc,r.due_on nulls last,r.case_id,r.step_key,r.dot_key),'[]'::jsonb) into rows_
  from portal_private.staff_material_targets(p,u,null) r;
  return jsonb_build_object('items',rows_);
end;
$list$;

-- Prepare, Storage and commit share the same predicate. A closed case
-- accepts only the still-missing plan. A retained owner upload is private
-- to the owner and must not become a response from the helper.
do $gates$
declare def text; needle text; repl text;
begin
  def:=pg_get_functiondef('portal_private.staff_dot_file_allowed(portal_private.staff_workflow_files,uuid,boolean)'::regprocedure);
  needle:=$src$p.assignee_id is not distinct from f.dot_plan_recipient
              and c.status='open' and t.completed_at is null and not (s.requirement='required' and s.status='skipped')$src$;
  repl:=$dst$(
                (p.assignee_id is not distinct from f.dot_plan_recipient
                  and c.status='open' and t.completed_at is null and not (s.requirement='required' and s.status='skipped'))
                or (f.dot_plan_recipient is not distinct from (case when t.assignee_id=actor then null else actor end)
                  and exists(select from portal_private.staff_material_targets(p.project_id,actor,p.case_id) r
                    where (r.step_key,r.dot_key,r.plan_id)=(p.step_key,p.dot_key,p.id) and r.can_upload))
              )$dst$;
  if cardinality(string_to_array(def,needle))<>2 then raise exception 'Unexpected DOT material authorization'; end if;
  execute replace(def,needle,repl);

  def:=pg_get_functiondef('portal_private.staff_dot_file_prepare(uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text)'::regprocedure);
  needle:=$src$f.project_id:=p_project; f.case_id:=p_case; f.id:=p_id; f.step_key:=p_step; f.dot_key:=p_dot;$src$;
  if cardinality(string_to_array(def,needle))<>3 then raise exception 'Unexpected DOT preparation'; end if;
  -- Only adjust this local record. Never change the assignment itself.
  def:=overlay(def placing $dst$if plan.assignee_id is not null and exists(
      select from portal_private.staff_duty_tasks t
      where (t.project_id,t.id,t.assignee_id)=(p_project,p_case,p_actor)
        and exists (select from portal_private.staff_material_targets(p_project,p_actor,p_case) r
          where r.can_upload and r.plan_id=p_plan)
    ) then plan.assignee_id:=null; end if;
  $dst$ from strpos(def,needle) for 0);
  execute def;

  -- Give the helper the rule (not the owner's private document or its
  -- name) even when there is no action for this person in the queue.
  def:=pg_get_functiondef('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure);
  needle:=$src$'note',case when rights.party then p.note else '' end$src$;
  repl:=$dst$'materialRule',case when p_mode in ('one','case') and p_actor in (p.assignee_id,t.assignee_id)
      and starts_with(ltrim(dot.val->>'evidenceHint'),'[자료 등록 필요]') then
      jsonb_build_object('perDay',starts_with(ltrim(dot.val->>'evidenceHint'),'[자료 등록 필요][날짜별]'),
        'byOwner',starts_with(ltrim(dot.val->>'evidenceHint'),'[자료 등록 필요][요청자]')
               or starts_with(ltrim(dot.val->>'evidenceHint'),'[자료 등록 필요][날짜별][요청자]')) end,
      'note',case when rights.party then p.note else '' end$dst$;
  if cardinality(string_to_array(def,needle))<>2 then raise exception 'Unexpected DOT plan read'; end if;
  execute replace(def,needle,repl);
end;
$gates$;
reset role;
do $leave$
begin
  if current_setting('material_gap.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('material_gap.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('material_gap.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

notify pgrst,'reload schema';
commit;

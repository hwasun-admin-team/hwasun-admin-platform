begin;

-- One active reminder per request, independent from its original alert and
-- from other requests about the same DOT. No copies of notes or evidence.
create table portal_private.staff_request_reminders (
  project_id uuid not null, source text not null check(source in ('dot','stage')),
  object_id uuid not null, case_id uuid not null, sender_id uuid not null,
  recipient_id uuid not null check(recipient_id<>sender_id),
  reminded_at timestamptz not null default clock_timestamp(), unread boolean not null default true,
  primary key(project_id,source,object_id),
  foreign key(project_id,case_id) references portal_private.staff_duty_tasks(project_id,id) on delete cascade
);
create index staff_reminders_by_case on portal_private.staff_request_reminders(project_id,case_id);
create index staff_reminders_by_recipient on portal_private.staff_request_reminders(project_id,recipient_id);
alter table portal_private.staff_request_reminders enable row level security;
revoke all on portal_private.staff_request_reminders from public,anon,authenticated,service_role;
grant select,insert,delete,update(unread) on portal_private.staff_request_reminders to portal_foundation_executor;
create policy staff_reminders_executor on portal_private.staff_request_reminders
  to portal_foundation_executor using(true) with check(true);

create function portal_private.staff_reminder_wake()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if tg_op='UPDATE' then
    perform portal_private.staff_result_notify(new.project_id,new.recipient_id);
  elsif tg_op='DELETE' then
    perform portal_private.staff_result_notify(old.project_id,old.sender_id,old.recipient_id);
  else
    perform portal_private.staff_result_notify(new.project_id,new.sender_id,new.recipient_id);
  end if;
  return null;
end;
$$;
revoke all on function portal_private.staff_reminder_wake() from public,anon,authenticated,service_role;
create trigger staff_reminder_wake after insert or delete or update of unread on portal_private.staff_request_reminders
  for each row execute function portal_private.staff_reminder_wake();

-- Retire reminders at the end of this outstanding turn, so undo or recall
-- can start a new turn without reviving a previous recipient's receipt.
create function portal_private.staff_reminder_end()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if tg_table_name='staff_workflow_files' then
    delete from portal_private.staff_request_reminders
      where (project_id,source,object_id,recipient_id)=(new.project_id,'dot',new.dot_plan_id,new.uploader);
  elsif tg_table_name='staff_workflow_dot_plans' then
    delete from portal_private.staff_request_reminders
      where (project_id,source,object_id)=(old.project_id,'dot',old.id);
  elsif tg_table_name='staff_workflow_stage_help' then
    delete from portal_private.staff_request_reminders
      where (project_id,source,object_id)=(old.project_id,'stage',old.id);
  else
    delete from portal_private.staff_request_reminders
      where (project_id,case_id)=(old.project_id,old.id);
  end if;
  return null;
end;
$$;
revoke all on function portal_private.staff_reminder_end() from public,anon,authenticated,service_role;
create trigger staff_reminder_dot_end after update on portal_private.staff_workflow_dot_plans
  for each row when (old.assignee_id is distinct from new.assignee_id
    or old.result_requested_by is distinct from new.result_requested_by
    or (old.response is distinct from new.response and btrim(new.response)<>'')
    or (not old.occurrence_done and new.occurrence_done)
    or (old.completed_at is null and new.completed_at is not null))
  execute function portal_private.staff_reminder_end();
create trigger staff_reminder_dot_delete after delete on portal_private.staff_workflow_dot_plans
  for each row execute function portal_private.staff_reminder_end();
create trigger staff_reminder_file after update of committed_at on portal_private.staff_workflow_files
  for each row when (old.committed_at is null and new.committed_at is not null
    and new.dot_plan_id is not null and new.dot_plan_recipient=new.uploader)
  execute function portal_private.staff_reminder_end();
create trigger staff_reminder_stage_end after update on portal_private.staff_workflow_stage_help
  for each row when (old.state is distinct from new.state or old.recipient_id<>new.recipient_id or old.sender_id<>new.sender_id)
  execute function portal_private.staff_reminder_end();
create trigger staff_reminder_stage_delete after delete on portal_private.staff_workflow_stage_help
  for each row execute function portal_private.staff_reminder_end();
create trigger staff_reminder_task_end after update on portal_private.staff_duty_tasks
  for each row when ((old.deleted_at is null and new.deleted_at is not null)
    or (old.completed_at is null and new.completed_at is not null) or old.assignee_id<>new.assignee_id)
  execute function portal_private.staff_reminder_end();
create trigger staff_reminder_case_end after update of status on portal_private.staff_workflow_cases
  for each row when (old.status='open' and new.status<>'open')
  execute function portal_private.staff_reminder_end();


do $enter$
declare
  may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('staff_reminder.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('staff_reminder.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;


-- Single authorization predicate for lists, sends and acknowledgements.
-- A submitted DOT answer or file requires the sender's attention. A stage
-- request has its own state, even when directed at an already completed DOT.
create function portal_private.staff_pending_requests(p_project uuid,p_actor uuid,p_source text default null,p_id uuid default null)
returns table(source text,id uuid,case_id uuid,sender_id uuid,recipient_id uuid,
  title text,step_title text,target text,person text,reminded_at timestamptz,unread boolean,original_unread boolean)
language sql volatile security invoker set search_path='' set row_security=on as $$
  with people as materialized (
    select p.id,p.name,exists(
      select from public.portal_memberships m where (m.project_id,m.user_id,m.role)=(p_project,p.id,'coordinator')
    ) as coordinator
    from portal_private.staff_duty_people(p_project) p
  ), requests as (
    -- Older DOTs do not have result_requested_by. Only those use the primary
    -- assignee already identified as requesterId by the DOT reader.
    select 'dot'::text as source,p.id,p.case_id,coalesce(p.result_requested_by,t.assignee_id) as sender_id,
      p.assignee_id as recipient_id,t.assignee_id as owner_id,t.title,s.title as step_title,
      (dot.item->>'title')||coalesce(' · '||p.occurrence_on::text||' 회차','') as target,false as original_unread
    from portal_private.staff_workflow_dot_plans p
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p.project_id,p.case_id)
    join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(p.project_id,p.case_id)
    join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(p.project_id,p.case_id,p.step_key)
    join lateral jsonb_array_elements(s.timeline->'subtasks') dot(item) on dot.item->>'key'=p.dot_key
    where p.project_id=p_project and (p_source is null or p_source='dot') and (p_id is null or p.id=p_id)
      and p.assignee_id is not null and p.assignee_id<>t.assignee_id
      and p_actor in (coalesce(p.result_requested_by,t.assignee_id),p.assignee_id)
      and c.status='open' and t.deleted_at is null and t.completed_at is null
      and not(s.requirement='required' and s.status='skipped')
      and not case when p.occurrence_on is null then coalesce((dot.item->>'done')::boolean,false) else p.occurrence_done end
      and btrim(p.response)='' and not exists (
        select from portal_private.staff_workflow_files f
        where (f.project_id,f.case_id,f.dot_plan_id,f.dot_plan_recipient,f.uploader)
          =(p.project_id,p.case_id,p.id,p.assignee_id,p.assignee_id) and f.committed_at is not null
      )
    union all
    select 'stage',h.id,h.case_id,h.sender_id,h.recipient_id,t.assignee_id,h.case_title,h.step_title,
      coalesce(h.dot_title,'단계 전체'),
      -- The bell includes the full count, but only twelve preview IDs.
      -- Match the recipient's original request signal even outside that page.
      h.recipient_id=p_actor and coalesce(greatest(h.requested_at,h.last_recalled_at)>seen.seen_through,true)
    from portal_private.staff_workflow_stage_help h
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(h.project_id,h.case_id)
    join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(h.project_id,h.case_id)
    left join portal_private.staff_help_reads seen
      on (seen.project_id,seen.help_id,seen.actor_id)=(h.project_id,h.id,p_actor)
    where h.project_id=p_project and (p_source is null or p_source='stage') and (p_id is null or h.id=p_id)
      and p_actor in (h.sender_id,h.recipient_id) and h.state='requested'
      and c.status='open' and t.deleted_at is null and t.completed_at is null
  )
  select q.source,q.id,q.case_id,q.sender_id,q.recipient_id,q.title,q.step_title,q.target,
    case when q.sender_id=p_actor then recipient.name else sender.name end,
    r.reminded_at,coalesce(r.unread and q.recipient_id=p_actor,false),q.original_unread
  from requests q
  join people sender on sender.id=q.sender_id and (q.owner_id=q.sender_id or sender.coordinator)
  join people recipient on recipient.id=q.recipient_id
  left join portal_private.staff_request_reminders r
    on (r.project_id,r.source,r.object_id,r.case_id,r.sender_id,r.recipient_id)
      =(p_project,q.source,q.id,q.case_id,q.sender_id,q.recipient_id)
  where q.sender_id<>q.recipient_id and (q.sender_id=p_actor or r.object_id is not null);
$$;
revoke all on function portal_private.staff_pending_requests(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;

create function portal_private.staff_request_reminder_list(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare payload jsonb;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  select jsonb_build_object('rows',coalesce(jsonb_agg(jsonb_build_object(
    'source',q.source,'id',q.id,'direction',case when q.sender_id=p_actor then 'sent' else 'received' end,
    'canRemind',q.sender_id=p_actor and q.reminded_at is null,
    'remindedAt',to_char(q.reminded_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'unread',q.unread,'originalUnread',q.original_unread,
    'title',q.title,'stepTitle',q.step_title,'target',q.target,'person',q.person
  ) order by q.reminded_at desc nulls last,q.source,q.id),'[]'::jsonb)) into payload
  from portal_private.staff_pending_requests(p_project,p_actor) q;
  return payload;
end;
$$;

create function portal_private.staff_request_remind(p_project uuid,p_actor uuid,p_source text,p_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare item record;
begin
  -- Serialize with the same project lock as assignment, reply and completion.
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  select q.* into item from portal_private.staff_pending_requests(p_project,p_actor,p_source,p_id) q
    where (q.source,q.id,q.sender_id)=(p_source,p_id,p_actor);
  if not found then raise exception using errcode='42501',message='staff_request_unavailable'; end if;
  insert into portal_private.staff_request_reminders(project_id,source,object_id,case_id,sender_id,recipient_id)
    values(p_project,p_source,p_id,item.case_id,p_actor,item.recipient_id)
    on conflict(project_id,source,object_id) do nothing;
  return found;
end;
$$;

create function portal_private.staff_request_reminder_ack(p_project uuid,p_actor uuid,p_source text,p_id uuid,p_alert_at timestamptz)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare current_at timestamptz;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  select q.reminded_at into current_at from portal_private.staff_pending_requests(p_project,p_actor,p_source,p_id) q
    where (q.source,q.id,q.recipient_id)=(p_source,p_id,p_actor);
  if not found then raise exception using errcode='42501',message='staff_request_unavailable'; end if;
  if current_at is null or current_at is distinct from p_alert_at then return false; end if;
  update portal_private.staff_request_reminders set unread=false
    where (project_id,source,object_id,recipient_id,reminded_at)=(p_project,p_source,p_id,p_actor,p_alert_at) and unread;
  return true;
end;
$$;
revoke all on function portal_private.staff_request_reminder_list(uuid,uuid),
  portal_private.staff_request_remind(uuid,uuid,text,uuid),portal_private.staff_request_reminder_ack(uuid,uuid,text,uuid,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_request_reminder_list(uuid,uuid),
  portal_private.staff_request_remind(uuid,uuid,text,uuid),portal_private.staff_request_reminder_ack(uuid,uuid,text,uuid,timestamptz)
  to authenticated;


reset role;
do $leave$
begin
  if current_setting('staff_reminder.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('staff_reminder.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('staff_reminder.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_staff_request_reminders_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_request_reminder_list(p_project_id,p_expected_actor_id);
$$;
create function public.portal_staff_request_remind_v1(p_project_id uuid,p_expected_actor_id uuid,p_source text,p_id uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_request_remind(p_project_id,p_expected_actor_id,p_source,p_id);
$$;
create function public.portal_staff_request_reminder_ack_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_source text,p_id uuid,p_alert_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_request_reminder_ack(p_project_id,p_expected_actor_id,p_source,p_id,p_alert_at);
$$;
revoke all on function public.portal_staff_request_reminders_v1(uuid,uuid),
  public.portal_staff_request_remind_v1(uuid,uuid,text,uuid),public.portal_staff_request_reminder_ack_v1(uuid,uuid,text,uuid,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_request_reminders_v1(uuid,uuid),
  public.portal_staff_request_remind_v1(uuid,uuid,text,uuid),public.portal_staff_request_reminder_ack_v1(uuid,uuid,text,uuid,timestamptz)
  to authenticated;
notify pgrst,'reload schema';
commit;

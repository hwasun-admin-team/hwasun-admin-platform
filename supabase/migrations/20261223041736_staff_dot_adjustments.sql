begin;
set local lock_timeout='3s';

-- One negotiation belongs to one plan (one day for daily DOTs). A proposed
-- recipient receives neither a notice nor file access before acceptance.
create table portal_private.staff_dot_adjustments (
  project_id uuid not null, id uuid not null default gen_random_uuid(), plan_id uuid not null,
  title text not null, kind text not null check(kind in ('schedule','transfer','help')),
  sender_id uuid not null, sender_name text not null, lead_id uuid not null, lead_name text not null,
  original_id uuid, reason text not null, start_on date, due_on date, candidate_id uuid, candidate_name text,
  status text not null default 'pending' check(status in ('pending','approved','declined','withdrawn','closed')),
  created_at timestamptz not null default statement_timestamp(), decided_at timestamptz, decided_by uuid, decider_name text,
  message text not null default '', seen_by uuid[] not null default '{}',
  primary key(project_id,id), foreign key(project_id,plan_id)
    references portal_private.staff_workflow_dot_plans(project_id,id) on delete cascade,
  check ((status='pending')=(decided_at is null)),
  check ((kind='transfer')=(candidate_id is not null)),
  check ((kind='schedule')=(start_on is not null and due_on is not null) and start_on<=due_on)
);
create unique index staff_dot_one_pending on portal_private.staff_dot_adjustments(project_id,plan_id) where status='pending';
create index staff_dot_adjustment_history on portal_private.staff_dot_adjustments(project_id,plan_id,created_at desc);
create index staff_dot_adjustment_lead on portal_private.staff_dot_adjustments(project_id,lead_id);
create index staff_dot_adjustment_sender on portal_private.staff_dot_adjustments(project_id,sender_id);
create index staff_dot_adjustment_incoming on portal_private.staff_dot_adjustments(project_id,candidate_id) where status='approved';
create index staff_dot_adjustment_requester on portal_private.staff_dot_adjustments(project_id,original_id);
alter table portal_private.staff_dot_adjustments enable row level security;
alter table portal_private.staff_dot_adjustments force row level security;
revoke all on portal_private.staff_dot_adjustments from public,anon,authenticated,service_role;
grant select,insert,update on portal_private.staff_dot_adjustments to portal_foundation_executor;
create policy adjustment_executor on portal_private.staff_dot_adjustments to portal_foundation_executor
  using(true) with check(true);

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('dot_adjust.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('dot_adjust.private_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
  if not has_schema_privilege('portal_foundation_executor','public','create') then
    perform set_config('dot_adjust.public_create','yes',true);
    grant create on schema public to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;


-- A new colleague can see who transferred the work, never the private
-- negotiation. The current lead and original requester share the review.
create function portal_private.staff_adjust_json(a portal_private.staff_dot_adjustments,review boolean,full_detail boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'id',a.id,'kind',a.kind,'status',a.status,'senderId',a.sender_id,'senderName',a.sender_name,
    'reviewerName',coalesce(a.decider_name,a.lead_name),'startOn',a.start_on,'dueOn',a.due_on,
    'candidateId',a.candidate_id,'candidateName',a.candidate_name,
    'reason',case when full_detail then a.reason else '' end,
    'message',case when full_detail then a.message else '' end,
    'createdAt',a.created_at,'decidedAt',a.decided_at,'canReview',review and a.status='pending'
  )
$$;

-- No sensitive negotiation text is sent with calendar rows.
create function portal_private.staff_adjust_projection(
  project_ uuid, plan_ uuid, lead_ uuid, helper_ uuid, viewer_ uuid, detail_ boolean, editable_ boolean
) returns jsonb language sql stable security invoker set search_path='' set row_security=on as $$
  with items as (
    select portal_private.staff_adjust_json(a, editable_ and viewer_<>a.sender_id and viewer_ in (lead_,coalesce(a.original_id,lead_)),
      detail_ and viewer_ in (a.sender_id,a.lead_id,coalesce(a.original_id,a.lead_id))) as item
    from portal_private.staff_dot_adjustments a
    where (a.project_id,a.plan_id)=(project_,plan_) and
      (viewer_=a.sender_id or (viewer_ in (a.lead_id,a.original_id) and lead_=a.lead_id)
        or (viewer_=helper_ and viewer_=a.candidate_id and a.status='approved'))
    order by a.created_at desc,a.id desc limit case when detail_ then 50 else 1 end
  )
  select case when count(*)=0 then '{}'::jsonb else
    jsonb_build_object('adjustment',jsonb_agg(item)->0) ||
    case when detail_ then jsonb_build_object('adjustmentHistory',jsonb_agg(item)) else '{}'::jsonb end end from items
$$;

do $patch$
declare body text; anchor text;
begin
  body:=pg_get_functiondef('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure);
  anchor:=$key$'canManage',rights.manager and rights.editable$key$;
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected DOT permissions'; end if;
  body:=replace(body,anchor,anchor||' and (p.assignee_id is distinct from p_actor or t.assignee_id=p_actor)');
  -- A delegated requester already authorized to manage the duty also
  -- needs the pending review in Sent. Do not expose the sender to others.
  anchor:=$key$when p_mode='one' and rights.party and p.assignee_id<>t.assignee_id$key$;
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected DOT sender'; end if;
  body:=replace(body,anchor,$change$when rights.party and p.assignee_id<>t.assignee_id and (p_mode='one' or
      (p.result_requested_by=p_actor and actor.can_manage and exists(select from portal_private.staff_dot_adjustments a
        where (a.project_id,a.plan_id)=(p_project,p.id) and a.status='pending')))$change$);
  anchor:=$key$when p_mode='mine' then t.assignee_id=p_actor or p.assignee_id=p_actor$key$;
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected personal plans'; end if;
  body:=replace(body,anchor,anchor||$change$ or
        (actor.can_manage and p.result_requested_by=p_actor and exists(select from portal_private.staff_dot_adjustments a
          where (a.project_id,a.plan_id)=(p_project,p.id) and a.status='pending'))$change$);
  anchor:='end payload';
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected DOT read'; end if;
  execute replace(body,anchor,$change$end || case when rights.party then
      portal_private.staff_adjust_projection(p_project,p.id,t.assignee_id,p.assignee_id,p_actor,p_mode='one',rights.editable)
      else '{}'::jsonb end payload$change$);

  -- Guard all old clients, including a recipient who is also an administrator.
  -- Keep replay of a previously acknowledged command idempotent.
  body:=pg_get_functiondef('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor:=$find$if (op='cancel' or (op='save' and plan.assignee_id is distinct from (cmd->>'assigneeId')::uuid)) and ($find$;
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected DOT change'; end if;
  execute replace(body,anchor,$change$if op in ('reschedule','save','cancel') and plan.assignee_id is not null then
    if plan.assignee_id=p_actor and task.assignee_id<>p_actor then
      raise exception using errcode='42501',message='staff_dot_adjust_propose';
    end if;
    if exists(select from portal_private.staff_dot_adjustments a where (a.project_id,a.plan_id)=(p_project,plan.id)
        and a.status='pending') then
      raise exception using errcode='22023',message='staff_dot_adjust_pending';
    end if;
  end if;
  $change$||anchor);
end;
$patch$;

create function portal_private.staff_dot_adjust(p uuid,u uuid,cmd jsonb,token uuid)
returns jsonb language plpgsql security definer set search_path='' set row_security=on as $rpc$
declare
  actor_ record; op_ text:=cmd->>'op'; action_ text:=cmd->>'action';
  plan_ portal_private.staff_workflow_dot_plans; task_ portal_private.staff_duty_tasks;
  a_ portal_private.staff_dot_adjustments; receipt_ portal_private.staff_workflow_flow_receipts;
  first_ date; last_ date; cand_ uuid; name_ text; lead_ text; dot_ jsonb;
  input_ jsonb; rows_ jsonb; keys_ text[]; key_ uuid;
  hash_ bytea:=sha256(convert_to(jsonb_build_array('dotAdjust',cmd)::text,'UTF8'));
begin
  select * into strict actor_ from portal_private.staff_duty_actor(p,u,op_ is distinct from 'notices' and op_ is distinct from 'candidates');
  if op_='notices' then
    with matches as (
      select a.*,case
        when a.sender_id=u and a.status in ('approved','declined','closed') then 'sender'
        when a.candidate_id=u and a.status='approved' and a.kind='transfer' and d.assignee_id=u then 'helper'
        when (u=t.assignee_id or (actor_.can_manage and u=a.original_id)) and t.assignee_id=a.lead_id
           and u is distinct from a.decided_by then 'reviewer'
        end as role_,
        u in (d.assignee_id,t.assignee_id) or actor_.can_manage as can_open
      from portal_private.staff_dot_adjustments a join portal_private.staff_workflow_dot_plans d
        on (d.project_id,d.id)=(p,a.plan_id)
      join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p,d.case_id) and t.deleted_at is null
      where a.project_id=p and u in (a.sender_id,a.candidate_id,a.lead_id,a.original_id)
        and not (u=any(a.seen_by))
    ), shown as (
      select * from matches where role_ is not null order by coalesce(decided_at,created_at) desc,id desc limit 100
    )
    select coalesce(jsonb_agg(portal_private.staff_adjust_json(a, s.role_='reviewer',s.role_<>'helper' and s.can_open)
      || jsonb_build_object('planId',a.plan_id,'title',a.title,'role',s.role_,'canOpen',coalesce(s.can_open,false))
      || case when s.role_='sender' then jsonb_build_object('message',a.message) else '{}'::jsonb end
      order by coalesce(a.decided_at,a.created_at) desc,a.id desc),'[]'::jsonb)
    into rows_ from shown s join portal_private.staff_dot_adjustments a on (a.project_id,a.id)=(p,s.id);
    return jsonb_build_object('rows',rows_);
  end if;
  if op_ is null or op_ not in ('propose','decide','candidates','dismiss') or portal_private.ops_uuid(cmd->'id') is not true then
    raise exception using errcode='22023',message='staff_dot_adjust_invalid';
  end if;
  key_:=(cmd->>'id')::uuid;
  if op_='dismiss' then
    -- A delayed read receipt for a proposal cannot hide a newer decision.
    update portal_private.staff_dot_adjustments a set seen_by=array_append(a.seen_by,u)
      where (a.project_id,a.id,a.status)=(p,key_,cmd->>'status') and not (u=any(a.seen_by))
        and (a.sender_id=u or a.lead_id=u or (actor_.can_manage and a.original_id=u)
          or (a.status='approved' and a.candidate_id=u));
    if found then perform portal_private.staff_result_notify(p,u); end if;
    return jsonb_build_object('id',key_);
  end if;
  if op_<>'candidates' then
    keys_:=case when op_='propose' then array['op','id','expectedRevision','kind','startOn','dueOn','reason','candidateId']
      else array['op','id','expectedRevision','adjustmentId','action','message'] end;
    if token is null or not portal_private.ops_keys(cmd,keys_) or not (cmd ?& keys_)
      or portal_private.ops_integer(cmd->'expectedRevision',1,2147483646) is not true then
      raise exception using errcode='22023',message='staff_dot_adjust_invalid';
    end if;
    select * into receipt_ from portal_private.staff_workflow_flow_receipts
      where (project_id,actor_id,request_id)=(p,u,token);
    if found then
      if receipt_.command_hash<>hash_ then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
      return jsonb_build_object('id',receipt_.result_id);
    end if;
  end if;

  select * into plan_ from portal_private.staff_workflow_dot_plans where (project_id,id)=(p,key_);
  select * into task_ from portal_private.staff_duty_tasks where (project_id,id)=(p,plan_.case_id) and deleted_at is null;
  if task_.id is null or plan_.assignee_id is null or plan_.assignee_id=task_.assignee_id
      or (u<>plan_.assignee_id and (op_<>'decide' or not (task_.assignee_id=u or actor_.can_manage))) then
    raise exception using errcode='42501',message='staff_dot_plan_unavailable';
  end if;
  select val into dot_ from portal_private.staff_workflow_steps s
    join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(s.project_id,s.case_id)
    cross join lateral jsonb_array_elements(s.timeline->'subtasks') val
    where (s.project_id,s.case_id,s.step_key)=(p,task_.id,plan_.step_key) and val->>'key'=plan_.dot_key
      and c.status='open' and not (s.requirement='required' and s.status='skipped');
  if dot_ is null or task_.completed_at is not null or (case when plan_.occurrence_on is null then
     coalesce((dot_->>'done')::boolean,false) else plan_.occurrence_done end) then
    raise exception using errcode='22023',message='staff_dot_plan_locked';
  end if;
  if op_='candidates' then
    select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'team',d.team) order by d.name,d.id),'[]'::jsonb)
    into rows_ from portal_private.staff_duty_people(p) d
      where d.id not in (u,task_.assignee_id,coalesce(plan_.result_requested_by,task_.assignee_id));
    return jsonb_build_object('rows',rows_);
  end if;
  if plan_.revision<>(cmd->>'expectedRevision')::int then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;

  select * into a_ from portal_private.staff_dot_adjustments where project_id=p and plan_id=key_ and status='pending';
  if op_='propose' then
    if a_.id is not null then raise exception using errcode='22023',message='staff_dot_adjust_pending'; end if;
    if cmd->>'kind' is null or cmd->>'kind' not in ('schedule','transfer','help')
        or portal_private.ops_text(cmd->'reason',500,true) is not true
        or (cmd->>'kind'<>'transfer' and cmd->'candidateId'<>'null'::jsonb)
        or (cmd->>'kind'<>'schedule' and (cmd->'startOn'<>'null'::jsonb or cmd->'dueOn'<>'null'::jsonb)) then
      raise exception using errcode='22023',message='staff_dot_adjust_invalid';
    end if;
    if cmd->>'kind'='schedule' then
      if portal_private.ops_date(cmd->'startOn') is not true or portal_private.ops_date(cmd->'dueOn') is not true then
        raise exception using errcode='22023',message='staff_dot_adjust_dates';
      end if;
      first_:=(cmd->>'startOn')::date; last_:=(cmd->>'dueOn')::date;
    elsif cmd->>'kind'='transfer' then
      if portal_private.ops_uuid(cmd->'candidateId') is not true then
        raise exception using errcode='22023',message='staff_dot_adjust_recipient';
      end if;
      cand_:=(cmd->>'candidateId')::uuid;
    end if;
  else
    if a_.id is null or a_.id::text is distinct from cmd->>'adjustmentId'
        or a_.sender_id<>plan_.assignee_id or a_.lead_id<>task_.assignee_id then
      raise exception using errcode='40001',message='staff_dot_adjust_expired';
    end if;
    if action_ is null or action_ not in ('approve','decline','withdraw')
      or portal_private.ops_text(cmd->'message',500,action_='decline' or (action_='approve' and a_.kind='help')) is not true then
      raise exception using errcode='22023',message='staff_dot_adjust_invalid';
    end if;
    if (action_='withdraw' and u<>a_.sender_id) or (action_<>'withdraw' and
       (u=a_.sender_id or not (u=a_.lead_id or (actor_.can_manage and u is not distinct from a_.original_id)))) then
      raise exception using errcode='42501',message='staff_dot_plan_unavailable';
    end if;
    if action_='approve' then first_:=a_.start_on; last_:=a_.due_on; cand_:=a_.candidate_id; end if;
  end if;
  -- Re-check on acceptance. The task, files or directory may have changed.
  if first_ is not null and (plan_.is_daily or first_>last_ or
      (first_,last_) is not distinct from (plan_.start_on,plan_.due_on) or
      (coalesce(task_.calendar->>'repeat','none')='none' and
        (first_<(task_.calendar->>'startOn')::date or last_>task_.due_on))) then
    raise exception using errcode='22023',message='staff_dot_adjust_dates';
  end if;
  if cand_ is not null then
    select d.name into name_ from portal_private.staff_duty_people(p,cand_) d
      where d.id not in (plan_.assignee_id,task_.assignee_id,coalesce(plan_.result_requested_by,task_.assignee_id));
    if not found then raise exception using errcode='22023',message='staff_dot_adjust_recipient'; end if;
    if plan_.response<>'' or exists(select from portal_private.staff_workflow_files f
        where (f.project_id,f.case_id,f.dot_plan_id,f.dot_plan_recipient)=(p,task_.id,key_,plan_.assignee_id)
          and f.committed_at is not null) then
      raise exception using errcode='22023',message='staff_dot_plan_has_result';
    end if;
  end if;
  if op_='propose' then
    select name into lead_ from portal_private.staff_duty_people(p,task_.assignee_id);
    if not found then raise exception using errcode='42501',message='staff_dot_plan_unavailable'; end if;
    insert into portal_private.staff_dot_adjustments(project_id,plan_id,title,kind,sender_id,sender_name,
      lead_id,lead_name,original_id,reason,start_on,due_on,candidate_id,candidate_name)
      values(p,key_,dot_->>'title',cmd->>'kind',u,actor_.name,task_.assignee_id,lead_,plan_.result_requested_by,
        btrim(cmd->>'reason'),first_,last_,cand_,name_) returning * into a_;
  else
    update portal_private.staff_dot_adjustments set status=case action_ when 'approve' then 'approved'
        when 'decline' then 'declined' else 'withdrawn' end, decided_by=u,decided_at=statement_timestamp(),
        message=btrim(cmd->>'message'),seen_by='{}',decider_name=case when action_<>'withdraw' then actor_.name end
      where project_id=p and id=a_.id and status='pending' returning * into a_;
    if not found then raise exception using errcode='40001',message='staff_dot_adjust_expired'; end if;
    -- Reuse normal commands, including recipient eligibility, original file
    -- checks and existing assignment change alerts. Any failure rolls back the decision.
    if action_='approve' and a_.kind='schedule' then
      input_:=jsonb_build_object('op','reschedule','id',key_,'expectedRevision',plan_.revision,'startOn',first_,'dueOn',last_);
    elsif action_='approve' and a_.kind='transfer' then
      input_:=jsonb_build_object('op','save','caseId',task_.id,'stepKey',plan_.step_key,'dotKey',plan_.dot_key,
        'occurrenceOn',plan_.occurrence_on,'expectedRevision',plan_.revision,'startOn',plan_.start_on,'dueOn',plan_.due_on,
        'assigneeId',cand_,'note',plan_.note,'sharedFileIds',to_jsonb(coalesce(plan_.shared_file_ids,'{}'::uuid[])));
    end if;
  end if;
  if input_ is not null then
    perform portal_private.staff_dot_plan_change(p,u,gen_random_uuid(),input_);
  else
    update portal_private.staff_workflow_dot_plans set revision=revision+1
      where (project_id,id,revision)=(p,key_,plan_.revision);
    if not found then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
  end if;
  perform portal_private.staff_result_notify(p,a_.lead_id,a_.original_id,a_.sender_id,
     case when a_.status='approved' then a_.candidate_id end);
  insert into portal_private.staff_workflow_flow_receipts values(p,u,token,hash_,key_);
  return jsonb_build_object('id',key_);
end;
$rpc$;

create function public.portal_staff_dot_adjustments_v1(p_project_id uuid,p_expected_actor_id uuid,p_command jsonb,p_request_id uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
  select portal_private.staff_dot_adjust(p_project_id,p_expected_actor_id,p_command,p_request_id);
$$;
revoke all on function portal_private.staff_adjust_json(portal_private.staff_dot_adjustments,boolean,boolean),
  portal_private.staff_adjust_projection(uuid,uuid,uuid,uuid,uuid,boolean,boolean),
  portal_private.staff_dot_adjust(uuid,uuid,jsonb,uuid),public.portal_staff_dot_adjustments_v1(uuid,uuid,jsonb,uuid)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_dot_adjust(uuid,uuid,jsonb,uuid),public.portal_staff_dot_adjustments_v1(uuid,uuid,jsonb,uuid)
  to authenticated;
reset role;
-- Completing an occurrence or its parent invalidates old proposals.
-- A later undo must not reactivate a previously reviewed request.
create function portal_private.staff_close_adjustments()
returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
declare closed_ record;
begin
  for closed_ in
    update portal_private.staff_dot_adjustments a set status='closed',decided_at=statement_timestamp(),
      decided_by=portal_private.foundation_actor(),seen_by='{}'
    from portal_private.staff_workflow_dot_plans d
    where (a.project_id,a.plan_id)=(d.project_id,d.id) and a.status='pending'
      and d.project_id=new.project_id and (case when tg_table_name='staff_duty_tasks' then d.case_id else d.id end)=new.id
    returning a.lead_id,a.original_id,a.sender_id
  loop
    perform portal_private.staff_result_notify(new.project_id,closed_.lead_id,closed_.original_id,closed_.sender_id);
  end loop;
  return null;
end;
$$;
revoke all on function portal_private.staff_close_adjustments() from public,anon,authenticated,service_role;
create trigger staff_close_adjustments after update on portal_private.staff_workflow_dot_plans
  for each row when ((new.completed_at is not null and old.completed_at is null)
    or old.assignee_id is distinct from new.assignee_id) execute function portal_private.staff_close_adjustments();
create trigger staff_close_adjustments after update on portal_private.staff_duty_tasks
  for each row when ((new.completed_at is not null and old.completed_at is null) or
    (new.deleted_at is not null and old.deleted_at is null) or old.assignee_id is distinct from new.assignee_id)
  execute function portal_private.staff_close_adjustments();

do $leave$
begin
  if current_setting('dot_adjust.private_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('dot_adjust.public_create',true)='yes' then
    revoke create on schema public from portal_foundation_executor;
  end if;
  if current_setting('dot_adjust.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('dot_adjust.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
notify pgrst,'reload schema';
commit;

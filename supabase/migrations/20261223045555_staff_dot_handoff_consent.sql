begin;
set local lock_timeout='3s';

-- Existing approved transfers have already happened. Only new handoffs
-- pass through offered. No active duty or previous decision is rewritten.
alter table portal_private.staff_dot_adjustments
  add column offered_at timestamptz, add column offered_by uuid, add column offered_by_name text,
  add column initiated_by_reviewer boolean not null default false,
  add column decline_reason text not null default '',
  drop constraint staff_dot_adjustments_status_check,
  add constraint staff_dot_adjustments_status_check check (
    status in ('pending','approved','declined','withdrawn','closed') or
    (status in ('offered','refused') and kind='transfer' and offered_at is not null and offered_by is not null)),
  add constraint staff_handoff_refusal_reason check (
    case when status='refused' then length(decline_reason) between 1 and 500 and decline_reason ~ '[^[:space:]]'
         else decline_reason='' end);
create unique index staff_dot_one_negotiation on portal_private.staff_dot_adjustments(project_id,plan_id)
  where status in ('pending','offered');
drop index portal_private.staff_dot_one_pending;
create index staff_dot_offer_inbox on portal_private.staff_dot_adjustments(project_id,candidate_id)
  where offered_at is not null;

CREATE OR REPLACE FUNCTION portal_private.staff_close_adjustments()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET row_security TO 'on'
AS $function$
declare closed_ record;
begin
  for closed_ in
    update portal_private.staff_dot_adjustments a set status='closed',decided_at=statement_timestamp(),
      decided_by=portal_private.foundation_actor(),seen_by='{}'
    from portal_private.staff_workflow_dot_plans d
    where (a.project_id,a.plan_id)=(d.project_id,d.id) and a.status in ('pending','offered')
      and d.project_id=new.project_id and (case when tg_table_name='staff_duty_tasks' then d.case_id else d.id end)=new.id
    returning a.lead_id,a.original_id,a.sender_id,case when a.offered_at is not null then a.candidate_id end as candidate
  loop
    perform portal_private.staff_result_notify(new.project_id,closed_.lead_id,closed_.original_id,closed_.sender_id,closed_.candidate);
  end loop;
  return null;
end;
$function$
;

-- Keep an open invitation in sync if the current helper submits or recalls
-- work while their colleague is deciding. Only the revision signal is sent.
create function portal_private.staff_offer_refresh() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
declare project_ uuid; plan_ uuid; candidate_ uuid;
begin
  if tg_table_name='staff_workflow_dot_plans' then
    project_:=new.project_id; plan_:=new.id;
  elsif tg_op='DELETE' then
    project_:=old.project_id; plan_:=old.dot_plan_id;
  else
    project_:=new.project_id; plan_:=new.dot_plan_id;
  end if;
  select candidate_id into candidate_ from portal_private.staff_dot_adjustments
    where (project_id,plan_id)=(project_,plan_) and status='offered' and offered_at<statement_timestamp();
  if found then perform portal_private.staff_result_notify(project_,candidate_); end if;
  return null;
end;
$$;
revoke all on function portal_private.staff_offer_refresh() from public,anon,authenticated,service_role;
create trigger staff_offer_progress after update of revision on portal_private.staff_workflow_dot_plans
  for each row when (new.assignee_id is not null and old.assignee_id=new.assignee_id and new.completed_at is null
    and new.revision<>old.revision) execute function portal_private.staff_offer_refresh();
create trigger staff_offer_upload after insert or update of committed_at on portal_private.staff_workflow_files
  for each row when (new.dot_plan_id is not null and new.committed_at is not null)
  execute function portal_private.staff_offer_refresh();
create trigger staff_offer_recall after delete on portal_private.staff_workflow_files
  for each row when (old.dot_plan_id is not null and old.committed_at is not null)
  execute function portal_private.staff_offer_refresh();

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
end;
$enter$;
set local role portal_foundation_executor;

-- Acceptance is a reply. The person accepting must never become their own
-- requester or receive their own completion and submission notifications.
CREATE OR REPLACE FUNCTION portal_private.staff_result_sender()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET row_security TO 'on'
AS $function$
begin
  if tg_table_name='staff_duty_coassignees' then
    new.result_shared_by:=portal_private.foundation_actor();
  elsif tg_table_name='staff_workflow_dot_plans' and tg_op='UPDATE' and old.assignee_id is not null
     and new.assignee_id=portal_private.foundation_actor() and old.assignee_id<>new.assignee_id then
    new.result_requested_by:=old.result_requested_by;
  elsif tg_op='INSERT' or new.assignee_id is distinct from old.assignee_id then
    new.result_requested_by:=case when new.assignee_id is not null then portal_private.foundation_actor() end;
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION portal_private.staff_adjust_json(a portal_private.staff_dot_adjustments, review boolean, full_detail boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id',a.id,'kind',a.kind,'status',a.status,'senderId',a.sender_id,'senderName',a.sender_name,
    'reviewerName',coalesce(a.decider_name,a.lead_name),'startOn',a.start_on,'dueOn',a.due_on,
    'candidateId',a.candidate_id,'candidateName',a.candidate_name,
    'offeredAt',a.offered_at,'offeredByName',a.offered_by_name,'initiatedByReviewer',a.initiated_by_reviewer,
    'declineReason',case when full_detail then a.decline_reason else '' end,
    'reason',case when full_detail then a.reason else '' end,
    'message',case when full_detail then a.message else '' end,
    'createdAt',a.created_at,'decidedAt',a.decided_at,'canReview',review and a.status in ('pending','offered')
  )
$function$
;

-- Keep the original requester in Sent while waiting. Lock changes made by
-- old clients too. First assignments and cancelling a settled assignment
-- retain their existing checks. Replacing an active colleague requires consent.
do $guard$
declare body text; anchor text:=$text$a.status='pending'$text$;
begin
  body:=pg_get_functiondef('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure);
  if cardinality(string_to_array(body,anchor))<>3 then raise exception 'Unexpected adjustment scope'; end if;
  execute replace(body,anchor,$text$a.status in ('pending','offered')$text$);
  body:=pg_get_functiondef('portal_private.staff_dot_plan_change(uuid,uuid,uuid,jsonb)'::regprocedure);
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected adjustment lock'; end if;
  body:=replace(body,anchor,$text$a.status in ('pending','offered')$text$);
  anchor:=$text$    who:=(cmd->>'assigneeId')::uuid;$text$;
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected assignment check'; end if;
  execute replace(body,anchor,anchor||$check$
    if who is not null and plan.assignee_id is not null and who<>plan.assignee_id then
      raise exception using errcode='22023',message='staff_dot_transfer_consent';
    end if;$check$);
end;
$guard$;

CREATE OR REPLACE FUNCTION portal_private.staff_evidence_check_reference_recipients()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET row_security TO 'on'
AS $function$
declare recipient uuid; eligible integer; approver uuid;
begin
  if cardinality(new.shared_file_ids)=0 then return new; end if;
  if tg_table_name='staff_workflow_stage_help' then recipient:=new.recipient_id;
  else
    recipient:=new.assignee_id;
    if tg_op='UPDATE' and recipient=portal_private.foundation_actor()
       and old.assignee_id is distinct from recipient and old.shared_file_ids=new.shared_file_ids then
      -- Only an accepted invitation in this statement can carry the exact
      -- materials authorized by its reviewer. Recheck both parties now.
      select a.offered_by into approver from portal_private.staff_dot_adjustments a
        where (a.project_id,a.plan_id,a.candidate_id,a.sender_id)=(new.project_id,new.id,recipient,old.assignee_id)
          and a.status='approved' and a.decided_by=recipient and a.decided_at=statement_timestamp()
          and a.offered_at is not null;
    end if;
  end if;
  select count(*) into eligible from portal_private.staff_workflow_files f
    where (f.project_id,f.case_id)=(new.project_id,new.case_id) and f.id=any(new.shared_file_ids)
      and case when approver is null then portal_private.staff_evidence_can_forward(f,recipient)
        else f.committed_at is not null and f.kind='material'
          and (f.evidence_visibility='project' or (f.evidence_visibility='selected' and recipient=any(f.evidence_recipients)))
          and exists(select from portal_private.staff_duty_people(f.project_id,recipient))
          and exists(select from portal_private.staff_duty_people(f.project_id,approver))
          and (approver=f.evidence_owner or exists(
            select from public.portal_memberships m join public.portal_foundation_operators o using(project_id,user_id)
              where (m.project_id,m.user_id)=(f.project_id,approver) and m.role='coordinator' and o.can_approve))
        end;
  if eligible<>cardinality(new.shared_file_ids) then
    raise exception using errcode='42501',message='staff_evidence_share_required';
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION portal_private.staff_dot_adjust(p uuid, u uuid, cmd jsonb, token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'on'
AS $function$
declare
  actor_ record; op_ text:=cmd->>'op'; action_ text:=cmd->>'action';
  plan_ portal_private.staff_workflow_dot_plans; task_ portal_private.staff_duty_tasks;
  a_ portal_private.staff_dot_adjustments; receipt_ portal_private.staff_workflow_flow_receipts;
  first_ date; last_ date; cand_ uuid; name_ text; lead_ text; dot_ jsonb;
  reviewer_ boolean; previous_ text; input_ jsonb; rows_ jsonb; keys_ text[]; key_ uuid;
  hash_ bytea:=sha256(convert_to(jsonb_build_array('dotAdjust',cmd)::text,'UTF8'));
begin
  select * into strict actor_ from portal_private.staff_duty_actor(p,u,op_ is distinct from 'notices' and op_ is distinct from 'candidates');
  if op_='notices' then
    -- The invitation is actionable until resolved. The invitee gets the
    -- title, dates and names, never the request body, files or private reasons.
    with matches as (
      select a.id,a.status,a.created_at,a.decided_at,
        case
          when a.sender_id=u and a.status in ('offered','approved','refused','declined','closed','withdrawn')
            and u is distinct from a.decided_by then 'sender'
          when a.candidate_id=u and a.kind='transfer' and (
            (a.status='approved' and d.assignee_id=u) or
            (a.offered_at is not null and a.status in ('offered','withdrawn','closed'))) then 'helper'
          when (u=t.assignee_id or (actor_.can_manage and u=a.original_id)) and t.assignee_id=a.lead_id
            and u is distinct from a.decided_by then 'reviewer'
        end as role_,
        u in (d.assignee_id,t.assignee_id) or actor_.can_manage as has_access,
        d.revision, d.start_on, d.due_on, d.assignee_id,
        case when u=a.candidate_id and a.status='offered' then d.response<>'' or exists (
          select from portal_private.staff_workflow_files f where
            (f.project_id,f.case_id,f.dot_plan_id,f.dot_plan_recipient)=(p,d.case_id,d.id,d.assignee_id)
            and f.committed_at is not null) else false end as blocked
      from portal_private.staff_dot_adjustments a join portal_private.staff_workflow_dot_plans d
        on (d.project_id,d.id)=(p,a.plan_id)
      join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p,d.case_id) and t.deleted_at is null
      where a.project_id=p and u in (a.sender_id,a.candidate_id,a.lead_id,a.original_id)
        and not (u=any(a.seen_by))
    ), shown as (
      select *, case when role_='helper' then status='approved' else coalesce(has_access,false) end as can_open
        from matches where role_ is not null
        order by (role_='helper' and status='offered') desc,coalesce(decided_at,created_at) desc,id desc limit 100
    )
    select coalesce(jsonb_agg(portal_private.staff_adjust_json(a,s.role_='reviewer',s.role_<>'helper' and s.can_open)
      || jsonb_build_object('planId',a.plan_id,'title',a.title,'role',s.role_,'canOpen',s.can_open,'revision',s.revision,
        'canRespond',s.role_='helper' and s.status='offered' and s.assignee_id=a.sender_id,
        'transferBlocked',s.blocked)
      || case when s.role_='sender' then jsonb_build_object('message',a.message)
              when s.role_='helper' and s.status='offered' then jsonb_build_object(
                'reviewerName',a.lead_name,'startOn',s.start_on,'dueOn',s.due_on) else '{}'::jsonb end
      order by (s.role_='helper' and s.status='offered') desc,coalesce(a.decided_at,a.created_at) desc,a.id desc),'[]'::jsonb)
    into rows_ from shown s join portal_private.staff_dot_adjustments a on (a.project_id,a.id)=(p,s.id);
    return jsonb_build_object('rows',rows_);
  end if;
  if op_ is null or op_ not in ('propose','offer','decide','respond','candidates','dismiss')
     or portal_private.ops_uuid(cmd->'id') is not true then
    raise exception using errcode='22023',message='staff_dot_adjust_invalid';
  end if;
  key_:=(cmd->>'id')::uuid;
  if op_='dismiss' then
    update portal_private.staff_dot_adjustments a set seen_by=array_append(a.seen_by,u)
      where (a.project_id,a.id,a.status)=(p,key_,cmd->>'status') and not (u=any(a.seen_by))
        and (a.sender_id=u or a.lead_id=u or (actor_.can_manage and a.original_id=u)
          or (a.candidate_id=u and (a.status='approved' or (a.offered_at is not null and a.status in ('withdrawn','closed')))));
    if found then perform portal_private.staff_result_notify(p,u); end if;
    return jsonb_build_object('id',key_);
  end if;
  if op_<>'candidates' then
    keys_:=case op_
      when 'propose' then array['op','id','expectedRevision','kind','startOn','dueOn','reason','candidateId']
      when 'offer' then array['op','id','expectedRevision','candidateId']
      when 'respond' then array['op','id','expectedRevision','adjustmentId','action','reason']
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
  select * into a_ from portal_private.staff_dot_adjustments
    where project_id=p and plan_id=key_ and status in ('pending','offered');
  reviewer_:=coalesce(u=task_.assignee_id or (actor_.can_manage and u=plan_.result_requested_by),false)
    and u is distinct from plan_.assignee_id;
  if task_.id is null or plan_.assignee_id is null or plan_.assignee_id=task_.assignee_id or
     (case op_
       when 'respond' then a_.status is distinct from 'offered' or a_.candidate_id is distinct from u
       when 'offer' then not reviewer_
       when 'decide' then u<>plan_.assignee_id and not reviewer_
       else u<>plan_.assignee_id
     end) then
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

  if op_ in ('propose','offer') then
    if a_.id is not null then raise exception using errcode='22023',message='staff_dot_adjust_pending'; end if;
    if op_='offer' then
      if portal_private.ops_uuid(cmd->'candidateId') is not true then
        raise exception using errcode='22023',message='staff_dot_adjust_recipient';
      end if;
      cand_:=(cmd->>'candidateId')::uuid;
    else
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
    end if;
  else
    if a_.id is null or a_.id::text is distinct from cmd->>'adjustmentId'
        or a_.sender_id<>plan_.assignee_id or a_.lead_id<>task_.assignee_id then
      raise exception using errcode='40001',message='staff_dot_adjust_expired';
    end if;
    if op_='respond' then
      if action_ is null or action_ not in ('accept','refuse')
         or portal_private.ops_text(cmd->'reason',500,action_='refuse') is not true
         or (action_='refuse' and (cmd->>'reason') !~ '[^[:space:]]')
         or (action_='accept' and cmd->>'reason'<>'') then
        raise exception using errcode='22023',message='staff_dot_refusal_required';
      end if;
      if action_='accept' then
        if a_.title is distinct from dot_->>'title' or
           not exists(select from portal_private.staff_duty_people(p,a_.offered_by)) or
           (a_.offered_by<>a_.lead_id and not exists (
             select from public.portal_memberships m join public.portal_foundation_operators o using (project_id,user_id)
             where (m.project_id,m.user_id)=(p,a_.offered_by) and m.role='coordinator' and o.can_approve)) then
          raise exception using errcode='40001',message='staff_dot_adjust_expired';
        end if;
        cand_:=u;
      end if;
    else
      if action_ is null or action_ not in ('approve','decline','withdraw')
        or portal_private.ops_text(cmd->'message',500,action_='decline' or (action_='approve' and a_.kind='help')) is not true then
        raise exception using errcode='22023',message='staff_dot_adjust_invalid';
      end if;
      if (action_='withdraw' and u<>a_.sender_id and not (reviewer_ and a_.status='offered'))
        or (action_<>'withdraw' and (not reviewer_ or a_.status<>'pending')) then
        raise exception using errcode='42501',message='staff_dot_plan_unavailable';
      end if;
      if action_='approve' then first_:=a_.start_on; last_:=a_.due_on; cand_:=a_.candidate_id; end if;
    end if;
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

    if op_ in ('offer','decide') and exists(
      select from portal_private.staff_workflow_files f where f.project_id=p and f.id=any(plan_.shared_file_ids)
        and portal_private.staff_evidence_can_forward(f,cand_) is not true) then
      raise exception using errcode='42501',message='staff_evidence_share_required';
    end if;
  end if;
  if op_ in ('propose','offer') then
    select name into lead_ from portal_private.staff_duty_people(p,task_.assignee_id);
    if not found then raise exception using errcode='42501',message='staff_dot_plan_unavailable'; end if;
    if op_='offer' then
      select name into previous_ from portal_private.staff_duty_people(p,plan_.assignee_id);
      insert into portal_private.staff_dot_adjustments(project_id,plan_id,title,kind,sender_id,sender_name,
        lead_id,lead_name,original_id,reason,candidate_id,candidate_name,status,offered_at,offered_by,
        offered_by_name,initiated_by_reviewer,decided_at,decided_by,decider_name)
        values(p,key_,dot_->>'title','transfer',plan_.assignee_id,coalesce(previous_,'이전 담당자'),
          task_.assignee_id,lead_,plan_.result_requested_by,'',cand_,name_,'offered',statement_timestamp(),u,
          actor_.name,true,statement_timestamp(),u,actor_.name) returning * into a_;
    else
      insert into portal_private.staff_dot_adjustments(project_id,plan_id,title,kind,sender_id,sender_name,
        lead_id,lead_name,original_id,reason,start_on,due_on,candidate_id,candidate_name)
        values(p,key_,dot_->>'title',cmd->>'kind',u,actor_.name,task_.assignee_id,lead_,plan_.result_requested_by,
          btrim(cmd->>'reason'),first_,last_,cand_,name_) returning * into a_;
    end if;
  elsif op_='respond' then
    -- Keep the approver and their reply. Acceptance and the change of
    -- responsibility commit in the same transaction or both roll back.
    update portal_private.staff_dot_adjustments set status=case action_ when 'accept' then 'approved' else 'refused' end,
      decided_at=statement_timestamp(),decided_by=u,decline_reason=btrim(cmd->>'reason'),seen_by='{}'
      where project_id=p and id=a_.id and status='offered' and candidate_id=u returning * into a_;
    if not found then raise exception using errcode='40001',message='staff_dot_adjust_expired'; end if;
  elsif action_='approve' and a_.kind='transfer' then
    update portal_private.staff_dot_adjustments set status='offered',offered_at=statement_timestamp(),offered_by=u,
      offered_by_name=actor_.name,title=dot_->>'title',decided_at=statement_timestamp(),decided_by=u,
      message=btrim(cmd->>'message'),seen_by='{}',decider_name=actor_.name
      where project_id=p and id=a_.id and status='pending' returning * into a_;
    if not found then raise exception using errcode='40001',message='staff_dot_adjust_expired'; end if;
  else
    update portal_private.staff_dot_adjustments set status=case action_ when 'approve' then 'approved'
        when 'decline' then 'declined' else 'withdrawn' end, decided_by=u,decided_at=statement_timestamp(),
        message=case when action_='withdraw' then message else btrim(cmd->>'message') end,
        seen_by='{}',decider_name=case when action_<>'withdraw' then actor_.name else decider_name end
      where project_id=p and id=a_.id and status=a_.status returning * into a_;
    if not found then raise exception using errcode='40001',message='staff_dot_adjust_expired'; end if;
    if action_='approve' and a_.kind='schedule' then
      input_:=jsonb_build_object('op','reschedule','id',key_,'expectedRevision',plan_.revision,'startOn',first_,'dueOn',last_);
    end if;
  end if;
  if input_ is not null then
    perform portal_private.staff_dot_plan_change(p,u,gen_random_uuid(),input_);
  elsif op_='respond' and action_='accept' then
    perform portal_private.staff_help_validate_shared_files(p,task_.id,plan_.step_key,plan_.dot_key,
      to_jsonb(coalesce(plan_.shared_file_ids,'{}'::uuid[])));
    update portal_private.staff_workflow_dot_plans set assignee_id=u,revision=revision+1
      where (project_id,id,revision,assignee_id)=(p,key_,plan_.revision,a_.sender_id);
    if not found then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
  else
    update portal_private.staff_workflow_dot_plans set revision=revision+1
      where (project_id,id,revision)=(p,key_,plan_.revision);
    if not found then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
  end if;
  perform portal_private.staff_result_notify(p,a_.lead_id,a_.original_id,a_.sender_id,
     case when a_.offered_at is not null then a_.candidate_id end);
  insert into portal_private.staff_workflow_flow_receipts values(p,u,token,hash_,key_);
  return jsonb_build_object('id',key_);
end;
$function$;

reset role;
do $leave$
begin
  if current_setting('dot_adjust.private_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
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

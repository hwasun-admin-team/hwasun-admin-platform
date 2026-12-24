begin;
set local lock_timeout='3s';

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

-- Replacing an invitation must be atomic. A failed recipient/file check or
-- competing accept leaves the original offer, outstanding reminders and
-- assignment intact. Both paths reuse the existing propose/offer guards.
do $changes$
declare
  body text:=pg_get_functiondef('portal_private.staff_dot_adjust(uuid,uuid,jsonb,uuid)'::regprocedure);
  old_text text;
  new_text text;
begin
  for old_text, new_text in values
    ($a$'propose','offer','decide','respond','candidates','dismiss'$a$,
     $b$'propose','offer','decide','respond','candidates','dismiss','replaceOffer'$b$),
    ($a$when 'offer' then array['op','id','expectedRevision','candidateId']$a$,
     $b$when 'offer' then array['op','id','expectedRevision','candidateId']
      when 'replaceOffer' then array['op','id','expectedRevision','adjustmentId','candidateId','reason']$b$),
    ($a$when 'decide' then u<>plan_.assignee_id and not reviewer_$a$,
     $b$when 'replaceOffer' then u<>plan_.assignee_id and not reviewer_
       when 'candidates' then u<>plan_.assignee_id and not (reviewer_ and a_.status is not distinct from 'offered')
       when 'decide' then u<>plan_.assignee_id and not reviewer_$b$),
    ($a$where d.id not in (u,task_.assignee_id,coalesce(plan_.result_requested_by,task_.assignee_id));$a$,
     $b$where d.id not in (u,plan_.assignee_id,task_.assignee_id,coalesce(plan_.result_requested_by,task_.assignee_id))
        and (a_.status is distinct from 'offered' or d.id is distinct from a_.candidate_id);$b$),
    ($a$if plan_.revision<>(cmd->>'expectedRevision')::int then$a$,
     $b$if op_='replaceOffer' then
    if a_.status is distinct from 'offered' or a_.id::text is distinct from cmd->>'adjustmentId'
       or a_.lead_id<>task_.assignee_id or a_.sender_id<>plan_.assignee_id then
      raise exception using errcode='40001',message='staff_dot_adjust_expired';
    end if;
    if portal_private.ops_uuid(cmd->'candidateId') is not true
       or a_.candidate_id::text=lower(cmd->>'candidateId')
       or portal_private.ops_text(cmd->'reason',500,not reviewer_) is not true
       or (not reviewer_ and (cmd->>'reason') !~ '[^[:space:]]')
       or (reviewer_ and cmd->>'reason'<>'') then
      raise exception using errcode='22023',message='staff_dot_adjust_invalid';
    end if;
    update portal_private.staff_dot_adjustments
      set status='withdrawn',decided_by=u,decided_at=statement_timestamp(),seen_by='{}'
      where (project_id,id,status)=(p,a_.id,'offered');
    if not found then raise exception using errcode='40001',message='staff_dot_adjust_expired'; end if;
    perform portal_private.staff_result_notify(p,a_.candidate_id);
    a_:=null;
    op_:=case when reviewer_ then 'offer' else 'propose' end;
    cmd:=cmd||jsonb_build_object('op',op_,'kind','transfer','startOn',null,'dueOn',null);
  end if;
  if plan_.revision<>(cmd->>'expectedRevision')::int then$b$)
  loop
    if cardinality(string_to_array(body,old_text))<>2 then
      raise exception 'Unexpected staff_dot_adjust definition near %',left(old_text,40);
    end if;
    body:=replace(body,old_text,new_text);
  end loop;
  execute body;
end;
$changes$;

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

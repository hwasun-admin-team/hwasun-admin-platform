begin;
set local lock_timeout='3s';

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('request_review.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('request_review.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;

-- Optional terms and review state live on the addressed request. No task
-- schedule, assignment, completion, file grant or previous row is rewritten.
alter table portal_private.staff_workflow_stage_help
  add column request_due_on date,
  add column outcome_file_ids uuid[],
  add column request_format text check (length(btrim(request_format)) between 1 and 80 and request_format !~ '[[:cntrl:]]'),
  add column reviewed_at timestamptz,
  add column review_note text check(length(btrim(review_note)) between 1 and 1000),
  add check ((reviewed_at is null) = (review_note is null));
grant update(reviewed_at,review_note,outcome_file_ids) on portal_private.staff_workflow_stage_help to portal_foundation_executor;
create policy staff_help_review on portal_private.staff_workflow_stage_help for update to portal_foundation_executor
  using (state='answered' and sender_id=portal_private.foundation_actor())
  with check (state='requested' and sender_id=portal_private.foundation_actor()
    and reviewed_at is not null and answered_at is null and response='');

-- Like submission recalls, older answers are audit-only. Neither a read of
-- the current request nor a history recommendation can retrieve a prior draft.
create table portal_private.staff_help_reviews (
  project_id uuid not null, help_id uuid not null, version integer not null,
  reviewer uuid not null, note text not null, reviewed_at timestamptz not null,
  superseded_response text not null, answered_at timestamptz not null,
  primary key(project_id,help_id,version),
  foreign key(project_id,help_id) references portal_private.staff_workflow_stage_help(project_id,id)
);
alter table portal_private.staff_help_reviews enable row level security;
alter table portal_private.staff_help_reviews force row level security;
revoke all on portal_private.staff_help_reviews from public,anon,authenticated,service_role;
grant insert on portal_private.staff_help_reviews to portal_foundation_executor;
create policy staff_help_reviews_write on portal_private.staff_help_reviews for insert to portal_foundation_executor
  with check (reviewer=portal_private.foundation_actor() and exists (
    select from portal_private.staff_workflow_stage_help h where
      (h.project_id,h.id,h.sender_id,h.reply_revision,h.state)=
      (staff_help_reviews.project_id,help_id,reviewer,version,'answered')));

set local role portal_foundation_executor;
-- Recheck both participants and each explicitly shared original for every
-- pending action. This predicate grants no file access. Its reads pass through
-- the existing restrictive policies, including recall and evidence visibility.
create function portal_private.staff_help_request_active(h portal_private.staff_workflow_stage_help)
returns boolean language sql stable security invoker set search_path='' set row_security=on as $active$
  select exists(select from portal_private.staff_duty_tasks t
    join lateral portal_private.staff_duty_people(h.project_id,h.sender_id) s on s.id=h.sender_id
    join lateral portal_private.staff_duty_people(h.project_id,h.recipient_id) r on r.id=h.recipient_id
    where (t.project_id,t.id)=(h.project_id,h.case_id) and t.deleted_at is null and t.completed_at is null
      and (t.assignee_id=h.sender_id or exists(select from public.portal_memberships m
        join public.portal_foundation_operators a using(project_id,user_id)
        where (m.project_id,m.user_id)=(h.project_id,h.sender_id) and m.role='coordinator' and a.can_approve)))
    and (cardinality(h.shared_file_ids)=0 or cardinality(h.shared_file_ids)=(
      select count(*) from portal_private.staff_help_shared_originals g
        join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(g.project_id,g.case_id,g.file_id)
        where (g.project_id,g.help_id)=(h.project_id,h.id) and
          (f.evidence_visibility='project' or (f.evidence_visibility='selected' and h.recipient_id=any(f.evidence_recipients)))));
$active$;
revoke all on function portal_private.staff_help_request_active(portal_private.staff_workflow_stage_help)
  from public,anon,authenticated,service_role;

do $patch$
declare
  cmd text:=pg_get_functiondef('portal_private.staff_stage_help_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  list_ text:=pg_get_functiondef('portal_private.staff_stage_help_list(uuid,uuid,uuid,uuid)'::regprocedure);
  signals text:=pg_get_functiondef('portal_private.staff_help_signals(uuid,uuid,uuid)'::regprocedure);
  scope_ text:=pg_get_functiondef('portal_private.staff_receipt_scope(uuid,uuid,boolean,date,boolean,date,timestamptz,date)'::regprocedure);
  recall_ text:=pg_get_functiondef('portal_private.staff_recall_submission(uuid,uuid,uuid,jsonb)'::regprocedure);
  file_ text:=pg_get_functiondef('portal_private.staff_workflow_file_json(portal_private.staff_workflow_files)'::regprocedure);
  prepare_ text:=pg_get_functiondef('portal_private.staff_stage_help_prepare(uuid,uuid,uuid,uuid,uuid,text,text,text,text,integer,text)'::regprocedure);
  allowed_ text:=pg_get_functiondef('portal_private.staff_help_file_allowed(portal_private.staff_workflow_files,uuid)'::regprocedure);
  storage_ text:=pg_get_functiondef('portal_private.staff_workflow_object_allowed(text,text,boolean)'::regprocedure);
  allowed_anchor text:=$a$f.uploader=p_actor and h.state='requested' and c.status='open'$a$;
  storage_anchor text:='if portal_private.staff_help_file_allowed(f,actor) then return true; end if;';
  signal_anchor text:=$a$h.recipient_id=p_actor and h.state='requested' and c.status='open'$a$;
  receipt_anchor text:='(h.sender_id=t.assignee_id or u=h.recipient_id or manager)';
  file_anchor text:='''canRecallSubmission'',';
  prepare_anchor text:='if f.committed_at is null and (h.state';
  permission_anchor text:='''canAnswer'',h.recipient_id=p_actor';
  discuss_anchor text:='''canPostMessage'',p_actor in';
  edit record;
  old_turn text:='greatest(h.requested_at,h.last_recalled_at)';
  new_turn text:='greatest(h.requested_at,h.last_recalled_at,h.reviewed_at)';
  deadline text:='h.step_title,h.case_title,null,null,';
  projection text:='''material'',h.requested_material,';
  reopen_guard text:='    update portal_private.staff_workflow_stage_help set reply_revision=reply_revision+1,last_recalled_at=clock_timestamp(),';
begin
  -- Extend the original RPC after its actor lock and receipt replay check.
  -- A retry carries the same fingerprint including all request terms.
  for edit in select * from (values
    ('result_id uuid;', 'result_id uuid; outcome_ids uuid[];'),
    ($a$op not in('request','answer','resolve')$a$,$b$op not in('request','answer','resolve','revise')$b$),
    ($a$if op='request' then$a$,$b$if op='request' then
    if (cmd ? 'dueOn' and portal_private.ops_date(cmd->'dueOn') is not true)
        or (cmd ? 'format' and (portal_private.ops_text(cmd->'format',80,true) is not true
          or cmd->>'format' ~ '[[:cntrl:]]')) then
      raise exception using errcode='22023',message='staff_help_invalid_terms';
    end if;$b$),
    ($a$-'sharedFileIds'-'expectedDot',array[$a$,$b$-'sharedFileIds'-'expectedDot'-'format'-'dueOn',array[$b$),
    ($a$    insert into portal_private.staff_workflow_stage_help($a$,
     $b$    -- The project write lock serializes independent tabs, even when their
    -- client receipts differ. Never coalesce distinct rounds, dots or files.
    if exists(select from portal_private.staff_workflow_stage_help prior
      where (prior.project_id,prior.sender_id,prior.recipient_id,prior.case_id,prior.step_key)=
        (p_project,p_actor,person.id,(cmd->>'caseId')::uuid,cmd->>'stepKey')
      and prior.dot_key is not distinct from dot_ and prior.state in ('requested','answered')
      and prior.note=note_ and prior.requested_material is not distinct from btrim(cmd->>'material')
      and prior.request_format is not distinct from btrim(cmd->>'format')
      and prior.request_due_on is not distinct from (cmd->>'dueOn')::date
      and prior.shared_file_ids=portal_private.staff_stage_help_validate_originals(p_project,
        (cmd->>'caseId')::uuid,cmd->>'stepKey',dot_,cmd->'sharedFileIds')) then
      raise exception using errcode='40001',message='staff_help_pending_match';
    end if;
    insert into portal_private.staff_workflow_stage_help($b$),
    ('recipient_name,note,requested_material,shared_file_ids)', 'recipient_name,note,request_format,request_due_on,requested_material,shared_file_ids)'),
    ($a$person.name,note_,btrim(cmd->>'material')$a$,$b$person.name,note_,btrim(cmd->>'format'),(cmd->>'dueOn')::date,btrim(cmd->>'material')$b$),
    ($a$if (cmd ? 'expectedRevision' or h.last_recalled_at is not null)$a$,
     $b$if op='revise' and h.sender_id<>p_actor then
      raise exception using errcode='42501',message='staff_help_unavailable';
    end if;
    if (cmd ? 'expectedRevision' or h.last_recalled_at is not null or h.reviewed_at is not null or op='revise')$b$),
    ($a$    if op='answer' then$a$,$b$    if op='revise' then
      if not portal_private.ops_keys(cmd,array['op','id','note']) or
          portal_private.ops_text(cmd->'note',1000,true) is not true or btrim(note_)='' then
        raise exception using errcode='22023',message='staff_help_invalid';
      end if;
      perform portal_private.staff_workflow_scope(p_project,p_actor,h.case_id,true);
      if h.state<>'answered' or not portal_private.staff_help_request_active(h)
        or not exists(select from portal_private.staff_workflow_steps s
          join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(s.project_id,s.case_id)
          where (s.project_id,s.case_id,s.step_key)=(p_project,h.case_id,h.step_key)
            and t.deleted_at is null and t.completed_at is null and s.status not in ('skipped','not_applicable')
            and (h.dot_key is null or exists(select from jsonb_array_elements(s.timeline->'subtasks') d
              where d->>'key'=h.dot_key))) then
        raise exception using errcode='40001',message='staff_help_conflict';
      end if;
      h.reviewed_at:=clock_timestamp();
      insert into portal_private.staff_help_reviews(project_id,help_id,version,reviewer,note,reviewed_at,superseded_response,answered_at)
        values(p_project,h.id,h.reply_revision,p_actor,note_,h.reviewed_at,h.response,h.answered_at);
      update portal_private.staff_workflow_stage_help set state='requested',response='',answered_at=null,
        reviewed_at=h.reviewed_at,review_note=note_,reply_revision=reply_revision+1
        where (project_id,id,state,reply_revision)=(p_project,h.id,'answered',h.reply_revision);
      if not found then raise exception using errcode='40001',message='staff_help_conflict'; end if;
    elsif op='answer' then
      -- A change of duty lead invalidates the former lead's pending requests.
      -- Authorized coordinators keep the same exception as on initial send.
      if not portal_private.staff_help_request_active(h) then
        raise exception using errcode='42501',message='staff_help_unavailable';
      end if;$b$),
    ($a$cmd ? 'expectedRevision' or h.last_recalled_at$a$,
     $b$cmd ? 'expectedRevision' or cmd ? 'outcomeFileIds' or h.last_recalled_at$b$),
    ($a$if not portal_private.ops_keys(cmd,array['op','id']) then$a$,
     $b$if cmd ? 'outcomeFileIds' then
        if h.sender_id<>p_actor or h.state<>'answered' or jsonb_typeof(cmd->'outcomeFileIds') is distinct from 'array' then
          raise exception using errcode='42501',message='staff_help_unavailable';
        end if;
        perform portal_private.staff_workflow_scope(p_project,p_actor,h.case_id,true);
        if exists(select from jsonb_array_elements(cmd->'outcomeFileIds') x where portal_private.ops_uuid(x) is not true) then
          raise exception using errcode='22023',message='staff_help_invalid_files';
        end if;
        select coalesce(array_agg(f.id order by f.id),'{}') into outcome_ids
          from portal_private.staff_workflow_files f
          where (f.project_id,f.case_id,f.help_request_id,f.step_key,f.uploader)=(p_project,h.case_id,h.id,h.step_key,h.recipient_id)
            and f.dot_key is not distinct from h.dot_key and f.committed_at is not null
            and f.id in (select x::uuid from jsonb_array_elements_text(cmd->'outcomeFileIds') x);
        if cardinality(outcome_ids)<>jsonb_array_length(cmd->'outcomeFileIds') then
          raise exception using errcode='42501',message='staff_help_unavailable';
        end if;
        cmd:=cmd-'outcomeFileIds';
      end if;
      if not portal_private.ops_keys(cmd,array['op','id']) then$b$),
    ($a$set state='resolved',reply_revision=$a$, $b$set state='resolved',outcome_file_ids=outcome_ids,reply_revision=$b$)
  ) changes(anchor,replacement) loop
    if cardinality(string_to_array(cmd,edit.anchor))<>2 then
      raise exception 'Unexpected stage help dependency %',edit.anchor;
    end if;
    cmd:=replace(cmd,edit.anchor,edit.replacement);
  end loop;
  execute cmd;

  if cardinality(string_to_array(list_,projection))<>2 or cardinality(string_to_array(signals,old_turn))<>2
    or cardinality(string_to_array(scope_,old_turn))<>2 or cardinality(string_to_array(scope_,deadline))<>2
    or cardinality(string_to_array(file_,file_anchor))<>2 or cardinality(string_to_array(prepare_,prepare_anchor))<>2
    or cardinality(string_to_array(list_,permission_anchor))<>2 or cardinality(string_to_array(list_,discuss_anchor))<>2
    or cardinality(string_to_array(allowed_,allowed_anchor))<>2 or cardinality(string_to_array(storage_,storage_anchor))<>2
    or cardinality(string_to_array(signals,signal_anchor))<>2 or cardinality(string_to_array(scope_,receipt_anchor))<>2
    or cardinality(string_to_array(recall_,reopen_guard))<>2 then
    raise exception 'Unexpected help projection or receipt dependency';
  end if;
  -- The original gate is used by Storage and file commit. A reservation
  -- alone must never let either step outlive the permission to answer.
  execute replace(allowed_,allowed_anchor,allowed_anchor||' and portal_private.staff_help_request_active(h)');
  execute replace(storage_,storage_anchor,$gate$if f.committed_at is null then
      perform portal_private.access_lock(f.project_id,true);
      select * into f from portal_private.staff_workflow_files where object_path=p_path and uploader=actor
        and committed_at is null and help_request_id is not null;
      if not found then return false; end if;
    end if;
    $gate$||storage_anchor);
  execute replace(prepare_,prepare_anchor,
    'if f.committed_at is null and (not portal_private.staff_help_request_active(h) or h.state');
  list_:=replace(list_,permission_anchor,
    '''canAnswer'',h.recipient_id=p_actor and portal_private.staff_help_request_active(h)');
  list_:=replace(list_,discuss_anchor,
    '''canPostMessage'',portal_private.staff_help_request_active(h) and p_actor in');
  -- Never project a hidden file ID or a private request ID. Add only a marker
  -- to an already-visible original, and only for the two parties or a manager.
  execute replace(file_,file_anchor,$marker$'acceptedForOutcome',case when f.help_request_id is null then false else exists(
      select from portal_private.staff_workflow_stage_help outcome
      where (outcome.project_id,outcome.case_id,outcome.id,outcome.state)=(f.project_id,f.case_id,f.help_request_id,'resolved')
        and outcome.answered_at is not null and f.id=any(outcome.outcome_file_ids)
        and (portal_private.foundation_actor() in (outcome.sender_id,outcome.recipient_id)
          or portal_private.access_admin(f.project_id))) end,
    $marker$||file_anchor);
  execute replace(list_,projection,projection||$extra$
    'dueOn',h.request_due_on,'format',h.request_format,'reviewedAt',h.reviewed_at,'reviewNote',h.review_note,
    'canRevise',h.state='answered' and p_actor=h.sender_id and (p_actor=t.assignee_id or actor.can_manage)
      and c.status='open' and portal_private.staff_help_request_active(h),$extra$);
  -- A new submission round invalidates previous reads and decisions. Reuse
  -- the single existing signal and inbox key instead of adding a new alert.
  signals:=replace(signals,signal_anchor,signal_anchor||' and portal_private.staff_help_request_active(h)');
  scope_:=replace(scope_,receipt_anchor,receipt_anchor||
    ' and (h.state<>''requested'' or portal_private.staff_help_request_active(h))');
  execute replace(signals,old_turn,new_turn);
  execute replace(replace(scope_,old_turn,new_turn),deadline,'h.step_title,h.case_title,null,h.request_due_on,');
  -- A supplier may still withdraw a private draft, but doing that after a
  -- cancellation must not restore the cancelled request or its shared files.
  execute replace(recall_,reopen_guard,
    '    if h.state=''resolved'' and h.answered_at is null then reopen:=false; end if;' || chr(10) || reopen_guard);
end;
$patch$;
reset role;

do $leave$
begin
  if current_setting('request_review.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('request_review.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('request_review.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
notify pgrst, 'reload schema';
commit;

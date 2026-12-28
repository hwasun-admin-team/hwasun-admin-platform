begin;
set local lock_timeout='3s';

-- The case id is also the duty id. Keep the original attach receipt intact and
-- archive the exact creation event and empty outline before freeing that id.
-- Revisions are never recycled, even if the duty later changes hands.
create table portal_private.staff_workflow_attach_undos (
  project_id uuid not null, duty_id uuid not null, revision integer not null check(revision>0),
  actor_id uuid not null, attach_request_id uuid not null, undone_at timestamptz not null default statement_timestamp(),
  creation_event jsonb not null, original_case jsonb not null, original_steps jsonb not null,
  primary key(project_id,actor_id,attach_request_id),
  unique(project_id,duty_id,revision),
  foreign key(project_id,actor_id,attach_request_id) references portal_private.staff_duty_requests(project_id,actor_id,request_id),
  foreign key(project_id,duty_id) references portal_private.staff_duty_tasks(project_id,id)
);
alter table portal_private.staff_workflow_attach_undos enable row level security;
alter table portal_private.staff_workflow_attach_undos force row level security;
revoke all on portal_private.staff_workflow_attach_undos from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_workflow_attach_undos to portal_foundation_executor;
create policy workflow_undo_read on portal_private.staff_workflow_attach_undos for select to portal_foundation_executor using(true);
create policy workflow_undo_write on portal_private.staff_workflow_attach_undos for insert to portal_foundation_executor
  with check(actor_id=(select portal_private.foundation_actor()));

-- Only a creation already archived by this actor can leave the live tables.
grant delete on portal_private.staff_workflow_events,portal_private.staff_workflow_cases to portal_foundation_executor;
create policy workflow_undo_event on portal_private.staff_workflow_events for delete to portal_foundation_executor
  using(action='create' and actor_id=(select portal_private.foundation_actor()) and exists(
    select from portal_private.staff_workflow_attach_undos a
    where (a.project_id,a.actor_id,a.attach_request_id,a.duty_id,a.revision)=
      (staff_workflow_events.project_id,staff_workflow_events.actor_id,staff_workflow_events.request_id,
       staff_workflow_events.case_id,staff_workflow_events.revision)
      and a.creation_event=to_jsonb(staff_workflow_events)));
create policy workflow_undo_case on portal_private.staff_workflow_cases as restrictive for delete to portal_foundation_executor
  using(exists(select from portal_private.staff_workflow_attach_undos a
    where (a.project_id,a.duty_id,a.revision)=(staff_workflow_cases.project_id,staff_workflow_cases.id,staff_workflow_cases.revision)
      and a.actor_id=(select portal_private.foundation_actor()) and a.original_case=to_jsonb(staff_workflow_cases)));

-- Copy receipts are private to the copier. A visible-row check by the original
-- owner cannot protect them from a cascade. Keep both references authoritative.
do $copies$
begin
  if to_regclass('portal_private.staff_calendar_copies') is not null then
    alter table portal_private.staff_calendar_copies
      drop constraint staff_calendar_copies_project_id_case_id_fkey,
      drop constraint staff_calendar_copies_project_id_source_case_id_fkey,
      add foreign key(project_id,case_id) references portal_private.staff_workflow_cases(project_id,id),
      add foreign key(project_id,source_case_id) references portal_private.staff_workflow_cases(project_id,id);
  end if;
end;
$copies$;

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('workflow_undo.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('workflow_undo.private','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
  if not has_schema_privilege('portal_foundation_executor','public','create') then
    perform set_config('workflow_undo.public','yes',true);
    grant create on schema public to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

create function portal_private.staff_workflow_attach_revision(p_project uuid,p_duty uuid)
returns integer language sql stable security invoker set search_path='' set row_security=on as $$
  select coalesce(max(revision),0)+1 from portal_private.staff_workflow_attach_undos
    where (project_id,duty_id)=(p_project,p_duty)
$$;

-- Capture only the built-in general outline. A hash also catches edits that
-- do not bump the workflow revision, including a changed duty or assignment.
create function portal_private.staff_workflow_empty_attach_stamp(p_project uuid,p_duty uuid)
returns text language plpgsql volatile security invoker set search_path='' set row_security=on set timezone='UTC' as $$
begin
  -- Block all step references that cascade, including inbound links. Ordinary
  -- non-cascading FKs remain a final guard even for files hidden by evidence RLS.
  if exists(select from portal_private.staff_workflow_dot_plans where (project_id,case_id)=(p_project,p_duty))
    or exists(select from portal_private.staff_joint_dot_results where (project_id,duty_id)=(p_project,p_duty))
    or exists(select from portal_private.staff_workflow_dot_references where project_id=p_project and p_duty in (source_case_id,target_case_id))
    or exists(select from portal_private.staff_workflow_dot_links where project_id=p_project and p_duty in (case_id,duty_id))
    or exists(select from portal_private.staff_workflow_related_bands where project_id=p_project and p_duty in (source_case_id,target_case_id))
    or exists(select from portal_private.staff_workflow_files where (project_id,case_id)=(p_project,p_duty))
    or exists(select from portal_private.staff_submission_recalls where (project_id,case_id)=(p_project,p_duty))
    or exists(select from portal_private.staff_workflow_handoffs where (project_id,case_id)=(p_project,p_duty))
    or exists(select from portal_private.staff_workflow_stage_help where (project_id,case_id)=(p_project,p_duty))
    or exists(select from portal_private.staff_map_positions where (project_id,duty_id)=(p_project,p_duty) and node_id like '%/stage:%')
    or exists(select from portal_private.staff_map_registrations where project_id=p_project and p_duty in (duty_id,source_duty_id))
    or exists(select from portal_private.staff_purchase_executions where (project_id,case_id)=(p_project,p_duty))
    then return null; end if;
  if to_regclass('portal_private.staff_workflow_stage_references') is not null then
    if exists(select from portal_private.staff_workflow_stage_references where (project_id,case_id)=(p_project,p_duty))
      then return null; end if;
  end if;
  if to_regclass('portal_private.staff_work_receipts') is not null then
    if exists(select from portal_private.staff_work_receipts where (project_id,case_id)=(p_project,p_duty))
      then return null; end if;
  end if;
  return (
    select encode(sha256(convert_to(jsonb_build_array(t,c,
      (select jsonb_agg(s order by s.position) from portal_private.staff_workflow_steps s
        where (s.project_id,s.case_id)=(p_project,p_duty)),
      (select jsonb_agg(a order by a.user_id) from portal_private.staff_duty_coassignees a
        where (a.project_id,a.duty_id)=(p_project,p_duty)),
      (select jsonb_agg(f order by f.id) from portal_private.staff_duty_originals f
        where (f.project_id,f.duty_id)=(p_project,p_duty)),
      (select jsonb_agg(r order by r.source_case_id,r.file_id) from portal_private.staff_duty_reference_files r
        where (r.project_id,r.duty_id)=(p_project,p_duty))
    )::text,'UTF8')),'hex')
    from portal_private.staff_duty_tasks t join portal_private.staff_workflow_cases c using(project_id,id)
    where (t.project_id,t.id)=(p_project,p_duty) and t.completed_at is null and t.deleted_at is null
      and c.status='open' and c.mode='new' and c.basis_version='general-v1' and c.category='general'
      and c.template_id is null and c.map_procedure_id is null
  );
end;
$$;
revoke all on function portal_private.staff_workflow_attach_revision(uuid,uuid),
  portal_private.staff_workflow_empty_attach_stamp(uuid,uuid) from public,anon,authenticated,service_role;

-- Preserve the established command, lock, map and template selection. Only an
-- actual, fresh default attachment gets a capability. A second tab opening the
-- same case never receives it. Reject any archived receipt, including no-ops.
do $attach$
declare
  body text:=replace(pg_get_functiondef('portal_private.staff_workflow_attach(uuid,uuid,uuid,jsonb)'::regprocedure),E'\r\n',E'\n');
  patch record;
begin
  for patch in select * from (values
    ($a$  started boolean;$a$,$b$  started boolean;
  builtin boolean:=false;
  stamp text;$b$),
    ($a$    return jsonb_build_object('id',target,'revision',receipt.change_details->'revision');$a$,
     $b$    if (receipt.change_details->>'revision')::integer < portal_private.staff_workflow_attach_revision(p_project,target) then
      raise exception using errcode='40001',message='staff_workflow_request_conflict';
    end if;
    if receipt.changed and receipt.change_details ? 'undoStamp' then
      stamp:=portal_private.staff_workflow_empty_attach_stamp(p_project,target);
    end if;
    return jsonb_build_object('id',target,'revision',receipt.change_details->'revision',
      'canUndoAttach',coalesce(stamp=receipt.change_details->>'undoStamp',false));$b$),
    ($a$    elsif steps_ is null then$a$,$b$    elsif steps_ is null then
      builtin:=chosen='general';$b$),
    ($a$    rev := 1;$a$,$b$    rev := portal_private.staff_workflow_attach_revision(p_project,target);$b$),
    ($a$staff_workflow_cases(project_id,id,category,year$a$,$b$staff_workflow_cases(project_id,id,revision,category,year$b$),
    ($a$values (p_project,target,chosen,$a$,$b$values (p_project,target,rev,chosen,$b$),
    ($a$  insert into portal_private.staff_duty_requests$a$,
     $b$  if builtin then stamp:=portal_private.staff_workflow_empty_attach_stamp(p_project,target); end if;
  insert into portal_private.staff_duty_requests$b$),
    ($a$recorded,jsonb_build_object('revision',rev));$a$,
     $b$recorded,jsonb_strip_nulls(jsonb_build_object('revision',rev,'undoStamp',stamp)));$b$),
    ($a$return jsonb_build_object('id',target,'revision',rev);$a$,
     $b$return jsonb_build_object('id',target,'revision',rev,'canUndoAttach',stamp is not null);$b$)
  ) edits(needle,replacement) loop
    if cardinality(string_to_array(body,patch.needle))<>2 then raise exception 'Unexpected staff_workflow_attach definition'; end if;
    body:=replace(body,patch.needle,patch.replacement);
  end loop;
  execute body;
end;
$attach$;

-- Reusing another outline on the same duty must not revive an old edit token.
do $reuse$
declare
  body text:=replace(pg_get_functiondef(to_regprocedure(
    'portal_private.staff_calendar_reuse(uuid,uuid,uuid,uuid,integer,uuid,integer,jsonb)')),E'\r\n',E'\n');
  patch record;
begin
  if body is null then return; end if;
  for patch in select * from (values
    ($a$  source_revision integer;$a$,$b$  source_revision integer;
  attached_revision integer;$b$),
    ($a$  insert into portal_private.staff_workflow_cases(project_id,id,category,$a$,
     $b$  attached_revision:=portal_private.staff_workflow_attach_revision(p_project,target);
  insert into portal_private.staff_workflow_cases(project_id,id,revision,category,$b$),
    ($a$values(p_project,target,chosen,$a$,$b$values(p_project,target,attached_revision,chosen,$b$),
    ($a$'create',1,recorded);$a$,$b$'create',attached_revision,recorded);$b$),
    ($a$jsonb_build_object('revision',1)$a$,$b$jsonb_build_object('revision',attached_revision)$b$),
    ($a$jsonb_build_object('id',target,'revision',1)$a$,$b$jsonb_build_object('id',target,'revision',attached_revision)$b$)
  ) edits(needle,replacement) loop
    if cardinality(string_to_array(body,patch.needle))<>2 then raise exception 'Unexpected staff_calendar_reuse definition'; end if;
    body:=replace(body,patch.needle,patch.replacement);
  end loop;
  execute body;
end;
$reuse$;

create function portal_private.staff_workflow_undo_attach(p_project uuid,p_actor uuid,p_duty uuid,p_request uuid,p_revision integer)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on set timezone='UTC' as $$
declare
  receipt portal_private.staff_duty_requests;
  current_case portal_private.staff_workflow_cases;
  creation portal_private.staff_workflow_events;
  result jsonb:=jsonb_build_object('id',p_duty,'revision',p_revision,'detached',true);
  removed integer;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_duty is null or p_revision is null or p_revision<1 then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  perform from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,p_duty)
    and t.assignee_id=p_actor and t.deleted_at is null for update;
  if not found then raise exception using errcode='42501',message='staff_workflow_assignee_required'; end if;

  select * into receipt from portal_private.staff_duty_requests r
    where (r.project_id,r.actor_id,r.request_id,r.task_id)=(p_project,p_actor,p_request,p_duty)
      and r.operation='attachWorkflow' and r.changed and r.change_details->>'undoStamp' is not null;
  if not found then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
  if (receipt.change_details->>'revision')::integer is distinct from p_revision then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;

  select * into current_case from portal_private.staff_workflow_cases c
    where (c.project_id,c.id)=(p_project,p_duty) for update;
  -- Replay only the most recent undo, and only while the duty remains bare.
  if not found and portal_private.staff_workflow_attach_revision(p_project,p_duty)=p_revision+1 and exists(
      select from portal_private.staff_workflow_attach_undos a where
        (a.project_id,a.actor_id,a.attach_request_id,a.duty_id,a.revision)=(p_project,p_actor,p_request,p_duty,p_revision)
    ) then return result; end if;
  if current_case.revision is distinct from p_revision then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;

  -- FOR UPDATE conflicts with the key-share lock taken by an FK insert. No
  -- new cascading relation can appear between checking and removing steps.
  perform from portal_private.staff_workflow_steps s where (s.project_id,s.case_id)=(p_project,p_duty)
    order by s.position for update;
  select * into creation from portal_private.staff_workflow_events e
    where (e.project_id,e.case_id,e.actor_id,e.request_id,e.revision)=(p_project,p_duty,p_actor,p_request,p_revision)
      and e.action='create' and e.command_hash=receipt.command_hash and e.recorded_at=receipt.recorded_at;
  if not found or exists(select from portal_private.staff_workflow_events e
      where (e.project_id,e.case_id)=(p_project,p_duty) and e.revision<>p_revision)
    or portal_private.staff_workflow_empty_attach_stamp(p_project,p_duty) is distinct from receipt.change_details->>'undoStamp'
    then raise exception using errcode='22023',message='staff_workflow_undo_protected'; end if;

  insert into portal_private.staff_workflow_attach_undos
    (project_id,duty_id,revision,actor_id,attach_request_id,creation_event,original_case,original_steps)
    select p_project,p_duty,p_revision,p_actor,p_request,to_jsonb(creation),to_jsonb(current_case),jsonb_agg(s order by s.position)
    from portal_private.staff_workflow_steps s where (s.project_id,s.case_id)=(p_project,p_duty);
  delete from portal_private.staff_workflow_events e
    where (e.project_id,e.actor_id,e.request_id)=(p_project,p_actor,p_request) and e.action='create';
  if not found then raise exception using errcode='22023',message='staff_workflow_undo_protected'; end if;
  delete from portal_private.staff_workflow_steps s where (s.project_id,s.case_id)=(p_project,p_duty);
  get diagnostics removed=row_count;
  if removed<>3 then raise exception using errcode='22023',message='staff_workflow_undo_protected'; end if;
  delete from portal_private.staff_workflow_cases c where (c.project_id,c.id,c.revision)=(p_project,p_duty,p_revision);
  if not found then raise exception using errcode='22023',message='staff_workflow_undo_protected'; end if;

  -- Reverse staff_duty_attach_expenditure's transfer, preserving false as
  -- well as true. No other field of the original duty is touched.
  if current_case.expenditure is not null then
    update portal_private.staff_duty_tasks set standalone_expenditure=current_case.expenditure
      where (project_id,id)=(p_project,p_duty) and standalone_expenditure is null;
    if not found then raise exception using errcode='22023',message='staff_workflow_undo_protected'; end if;
  end if;
  return result;
exception when foreign_key_violation then
  raise exception using errcode='22023',message='staff_workflow_undo_protected';
end;
$$;

create function public.portal_staff_workflow_undo_attach_v1(p_project_id uuid,p_expected_actor_id uuid,p_duty_id uuid,
  p_attach_request_id uuid,p_expected_revision integer)
returns jsonb language sql volatile security invoker set search_path='' set row_security=on as $$
  select portal_private.staff_workflow_undo_attach(p_project_id,p_expected_actor_id,p_duty_id,p_attach_request_id,p_expected_revision)
$$;
revoke all on function portal_private.staff_workflow_undo_attach(uuid,uuid,uuid,uuid,integer),
  public.portal_staff_workflow_undo_attach_v1(uuid,uuid,uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_undo_attach(uuid,uuid,uuid,uuid,integer),
  public.portal_staff_workflow_undo_attach_v1(uuid,uuid,uuid,uuid,integer) to authenticated;
reset role;

do $leave$
begin
  if current_setting('workflow_undo.private',true)='yes' then revoke create on schema portal_private from portal_foundation_executor; end if;
  if current_setting('workflow_undo.public',true)='yes' then revoke create on schema public from portal_foundation_executor; end if;
  if current_setting('workflow_undo.membership')='absent' then revoke portal_foundation_executor from current_user;
  elsif current_setting('workflow_undo.membership')='restore' then grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
notify pgrst,'reload schema';
commit;

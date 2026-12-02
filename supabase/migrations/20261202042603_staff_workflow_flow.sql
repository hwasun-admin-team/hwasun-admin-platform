begin;

-- A calendar recording is referenced by its task, checklist position (when
-- applicable), and occurrence. No completion or file is copied into the case.
create table portal_private.staff_workflow_dot_links (
  project_id uuid not null, id uuid not null default gen_random_uuid(), case_id uuid not null,
  step_key text not null, duty_id uuid not null, child_index integer check (child_index between 0 and 99),
  occurrence_on date, file_ids uuid[] not null default '{}',
  linked_by uuid not null references auth.users(id), linked_at timestamptz not null default now(),
  primary key (project_id,id),
  unique nulls not distinct (project_id,case_id,duty_id,child_index,occurrence_on),
  foreign key (project_id,case_id,step_key) references portal_private.staff_workflow_steps(project_id,case_id,step_key),
  foreign key (project_id,duty_id) references portal_private.staff_duty_tasks(project_id,id),
  check (case_id <> duty_id and cardinality(file_ids) <= 30)
);
create index staff_workflow_dot_source on portal_private.staff_workflow_dot_links(project_id,duty_id);

-- A handoff explicitly shares a stage title, a note and the chosen immutable
-- originals with one active recipient. It does not share either entire case.
create table portal_private.staff_workflow_handoffs (
  project_id uuid not null, id uuid not null default gen_random_uuid(), case_id uuid not null,
  step_key text not null, case_title text not null, step_title text not null,
  sender_id uuid not null references auth.users(id), sender_name text not null,
  recipient_id uuid not null references auth.users(id), recipient_name text not null,
  note text not null check (char_length(note)<=2000),
  state text not null default 'sent' check (state in ('sent','accepted','returned')),
  sent_at timestamptz not null default now(), responded_at timestamptz,
  response_note text not null default '' check (char_length(response_note)<=2000),
  primary key (project_id,id),
  foreign key (project_id,case_id,step_key) references portal_private.staff_workflow_steps(project_id,case_id,step_key),
  check (sender_id<>recipient_id and ((state='sent')=(responded_at is null)))
);
create unique index staff_workflow_one_pending_recipient on portal_private.staff_workflow_handoffs(project_id,case_id,step_key,recipient_id) where state='sent';
create index staff_workflow_handoff_stage on portal_private.staff_workflow_handoffs(project_id,case_id,step_key);
create index staff_workflow_handoff_inbox on portal_private.staff_workflow_handoffs(project_id,recipient_id,sent_at desc);
create table portal_private.staff_workflow_handoff_files (
  project_id uuid not null, handoff_id uuid not null, case_id uuid not null, file_id uuid not null,
  primary key (project_id,handoff_id,case_id,file_id),
  foreign key (project_id,handoff_id) references portal_private.staff_workflow_handoffs(project_id,id),
  foreign key (project_id,case_id,file_id) references portal_private.staff_workflow_files(project_id,case_id,id)
);
create index staff_workflow_handoff_file_by_original on portal_private.staff_workflow_handoff_files(project_id,case_id,file_id);

-- Receipts make a retry after an interrupted response safe, including after
-- the other actor has already accepted or returned the submission.
create table portal_private.staff_workflow_flow_receipts (
  project_id uuid not null references public.portal_projects(id), actor_id uuid not null references auth.users(id),
  request_id uuid not null, command_hash bytea not null, result_id uuid not null,
  primary key(project_id,actor_id,request_id)
);
alter table portal_private.staff_workflow_dot_links enable row level security;
alter table portal_private.staff_workflow_handoffs enable row level security;
alter table portal_private.staff_workflow_handoff_files enable row level security;
alter table portal_private.staff_workflow_flow_receipts enable row level security;
revoke all on portal_private.staff_workflow_dot_links, portal_private.staff_workflow_handoffs,
  portal_private.staff_workflow_handoff_files, portal_private.staff_workflow_flow_receipts from public,anon,authenticated,service_role;
grant select,insert,delete on portal_private.staff_workflow_dot_links to portal_foundation_executor;
grant update(child_index,file_ids) on portal_private.staff_workflow_dot_links to portal_foundation_executor;
grant select,insert on portal_private.staff_workflow_handoffs,portal_private.staff_workflow_handoff_files,
  portal_private.staff_workflow_flow_receipts to portal_foundation_executor;
grant update(state,responded_at,response_note) on portal_private.staff_workflow_handoffs to portal_foundation_executor;
create policy workflow_dot_executor on portal_private.staff_workflow_dot_links for all to portal_foundation_executor using (true) with check(true);
create policy workflow_handoff_read on portal_private.staff_workflow_handoffs for select to portal_foundation_executor using(true);
create policy workflow_handoff_send on portal_private.staff_workflow_handoffs for insert to portal_foundation_executor
  with check (state='sent' and sender_id=(select portal_private.foundation_actor()));
create policy workflow_handoff_respond on portal_private.staff_workflow_handoffs for update to portal_foundation_executor
  using(state='sent' and recipient_id=(select portal_private.foundation_actor()))
  with check(state in ('accepted','returned') and recipient_id=(select portal_private.foundation_actor()));
create policy workflow_handoff_files_read on portal_private.staff_workflow_handoff_files for select to portal_foundation_executor using(true);
create policy workflow_handoff_files_write on portal_private.staff_workflow_handoff_files for insert to portal_foundation_executor with check(true);
create policy workflow_flow_receipt_actor on portal_private.staff_workflow_flow_receipts for all to portal_foundation_executor
  using(actor_id=(select portal_private.foundation_actor())) with check(actor_id=(select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
grant trigger on portal_private.staff_workflow_steps to portal_foundation_executor;
set local role portal_foundation_executor;

-- Explain why a stage with live links or a submitted handoff must remain.
create function portal_private.staff_workflow_protect_flow_stage()
returns trigger language plpgsql security invoker set search_path='' as $guard$
begin
  if exists(select from portal_private.staff_workflow_dot_links l where
      (l.project_id,l.case_id,l.step_key)=(old.project_id,old.case_id,old.step_key))
    or exists(select from portal_private.staff_workflow_handoffs h where
      (h.project_id,h.case_id,h.step_key)=(old.project_id,old.case_id,old.step_key)) then
    raise exception using errcode='22023',message='staff_workflow_timeline_protected';
  end if;
  return old;
end;
$guard$;
revoke all on function portal_private.staff_workflow_protect_flow_stage() from public,anon,authenticated,service_role;
create trigger staff_workflow_protect_flow_stage before delete on portal_private.staff_workflow_steps
for each row execute function portal_private.staff_workflow_protect_flow_stage();

-- Checklist items in the existing calendar are position-addressed. Use its
-- exact delete index, including when two adjacent items have identical titles.
create function portal_private.staff_workflow_remap_dot_children(p_project uuid,p_duty uuid,removed integer)
returns void language plpgsql volatile security invoker set search_path='' as $remap$
declare position_ integer;
begin
  if exists(select from portal_private.staff_workflow_dot_links l where
      (l.project_id,l.duty_id,l.child_index)=(p_project,p_duty,removed)) then
    raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
  end if;
  -- Move ascending to satisfy the immediate unique constraint on each link.
  for position_ in select distinct l.child_index from portal_private.staff_workflow_dot_links l
    where (l.project_id,l.duty_id)=(p_project,p_duty) and l.child_index>removed order by l.child_index loop
    update portal_private.staff_workflow_dot_links set child_index=position_-1
      where (project_id,duty_id,child_index)=(p_project,p_duty,position_);
  end loop;
end;
$remap$;
revoke all on function portal_private.staff_workflow_remap_dot_children(uuid,uuid,integer) from public,anon,authenticated,service_role;

do $protect_source$
declare
  definition text := pg_get_functiondef('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  child_anchor constant text := '      -- Preserve completions when an earlier unfinished subtask is removed.';
  parent_anchor constant text := '    deleted_on := changed_at;';
begin
  if cardinality(string_to_array(definition,child_anchor))<>2 or cardinality(string_to_array(definition,parent_anchor))<>2 then
    raise exception 'Unexpected staff duty deletion definition';
  end if;
  definition := replace(definition,child_anchor,$new$      perform portal_private.staff_workflow_remap_dot_children(p_project,task.id,child_index);
$new$||child_anchor);
  definition := replace(definition,parent_anchor,$new$    if exists(select from portal_private.staff_workflow_dot_links l
          where l.project_id=p_project and (l.case_id=task.id or l.duty_id=task.id))
      or exists(select from portal_private.staff_workflow_handoffs h where (h.project_id,h.case_id)=(p_project,task.id))
      or exists(select from portal_private.staff_workflow_handoff_files hf where (hf.project_id,hf.case_id)=(p_project,task.id)) then
      raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
    end if;
$new$||parent_anchor);
  execute definition;
end;
$protect_source$;

create function portal_private.staff_workflow_flow(p_project uuid,p_actor uuid,p_case uuid,p_duty uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $flow$
declare
  actor record;
  scope record;
  links jsonb := '[]'; handoffs jsonb := '[]'; recipients jsonb := '[]';
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_case is not null and p_duty is not null then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  if p_case is not null then
    select * into strict scope from portal_private.staff_workflow_scope(p_project,p_actor,p_case,false);
    if scope.status='open' and (scope.can_edit or scope.can_manage) then
      select coalesce(jsonb_agg(to_jsonb(p) order by p.name,p.id),'[]') into recipients
        from portal_private.staff_duty_people(p_project) p where p.id<>p_actor;
    end if;
  end if;
  if p_case is not null or p_duty is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',l.id,'caseId',l.case_id,'caseTitle',parent.title,'stepKey',l.step_key,'stepTitle',s.title,
      'dutyId',l.duty_id,'sourceRevision',source.revision,'childIndex',l.child_index,'occurrenceOn',l.occurrence_on,'linkedAt',l.linked_at,
      'title',case when l.child_index is null then source.title else source.structure->'checklist'->l.child_index->>'title' end,
      'completedAt',case when l.child_index is null then to_jsonb(source.completed_at) else
        (select e->'completedAt' from jsonb_array_elements(source.completed_subtasks) e where (e->>'index')::integer=l.child_index) end,
      'hasWorkflow',sc.id is not null,'sourceCaseId',sc.id,'canShareFiles',source.assignee_id=p_actor or actor.can_manage,
      'files',(select coalesce(jsonb_agg(portal_private.staff_workflow_file_json(f) order by f.committed_at,f.id),'[]')
        from portal_private.staff_workflow_files f where f.project_id=l.project_id and f.case_id=l.duty_id
          and f.id=any(l.file_ids) and f.committed_at is not null and f.kind='material')
    ) order by l.linked_at,l.id),'[]') into links
      from portal_private.staff_workflow_dot_links l
      join portal_private.staff_workflow_steps s using(project_id,case_id,step_key)
      join portal_private.staff_duty_tasks source on (source.project_id,source.id)=(l.project_id,l.duty_id)
      join portal_private.staff_duty_tasks parent on (parent.project_id,parent.id)=(l.project_id,l.case_id)
      left join portal_private.staff_workflow_cases sc on (sc.project_id,sc.id)=(source.project_id,source.id)
      where l.project_id=p_project and (l.case_id=p_case or l.duty_id=p_duty)
        and source.deleted_at is null and parent.deleted_at is null
        and portal_private.staff_workflow_visible(p_project,source.assignee_id,source.shared_team,p_actor,actor.team,actor.can_manage)
        and portal_private.staff_workflow_visible(p_project,parent.assignee_id,parent.shared_team,p_actor,actor.team,actor.can_manage);
  end if;
  if p_duty is null then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',h.id,'caseId',h.case_id,'caseTitle',h.case_title,'stepKey',h.step_key,'stepTitle',h.step_title,
      'senderId',h.sender_id,'senderName',h.sender_name,'recipientId',h.recipient_id,'recipientName',h.recipient_name,
      'note',h.note,'state',h.state,'sentAt',h.sent_at,'respondedAt',h.responded_at,'responseNote',h.response_note,
      'files',(select coalesce(jsonb_agg(portal_private.staff_workflow_file_json(f) order by f.committed_at,f.id),'[]')
        from portal_private.staff_workflow_handoff_files hf
        join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(hf.project_id,hf.case_id,hf.file_id)
        join portal_private.staff_workflow_cases original on (original.project_id,original.id)=(f.project_id,f.case_id)
        where (hf.project_id,hf.handoff_id)=(h.project_id,h.id))
    ) order by h.sent_at desc,h.id),'[]') into handoffs
      from portal_private.staff_workflow_handoffs h
      join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(h.project_id,h.case_id)
      where h.project_id=p_project and (
        (p_case is null and h.recipient_id=p_actor)
        or (h.case_id=p_case and (p_actor in (h.sender_id,h.recipient_id) or actor.can_manage)));
  end if;
  return jsonb_build_object('links',links,'handoffs',handoffs,'recipients',recipients);
end;
$flow$;

create function portal_private.staff_workflow_flow_command(p_project uuid,p_actor uuid,p_request uuid,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $command$
declare
  actor record; scope record; recipient record;
  source portal_private.staff_duty_tasks%rowtype;
  parent portal_private.staff_duty_tasks%rowtype;
  h portal_private.staff_workflow_handoffs%rowtype;
  link portal_private.staff_workflow_dot_links%rowtype;
  receipt portal_private.staff_workflow_flow_receipts%rowtype;
  op text := cmd->>'op'; target uuid; step text := cmd->>'stepKey'; stage record;
  child integer; day_ date; ids uuid[]; attached integer; result_id uuid;
  note_ text := btrim(cmd->>'note');
  fingerprint bytea := sha256(convert_to(cmd::text,'UTF8'));
begin
  -- Serializes retries, inverse links and handoff responses institution-wide,
  -- following the existing task/permission changes' lock order.
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or jsonb_typeof(cmd) is distinct from 'object' or op is null or op not in ('link','unlink','send','return','accept') then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  select * into receipt from portal_private.staff_workflow_flow_receipts r where
    (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
  if found then
    if fingerprint<>receipt.command_hash then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return jsonb_build_object('id',receipt.result_id);
  end if;
  if op in ('link','send','unlink') then
    if portal_private.ops_uuid(cmd->'caseId') is not true then
      raise exception using errcode='22023',message='staff_workflow_invalid_command';
    end if;
    target := (cmd->>'caseId')::uuid;
    select * into strict scope from portal_private.staff_workflow_scope(p_project,p_actor,target,true);
    select * into strict parent from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,target);
  end if;
  if op in ('link','send') then
    select s.title,s.status into stage from portal_private.staff_workflow_steps s
      where (s.project_id,s.case_id,s.step_key)=(p_project,target,step);
    if not found or stage.status in ('skipped','not_applicable') then
      raise exception using errcode='22023',message='staff_workflow_invalid_step';
    end if;
    if cmd ? 'fileIds' then
      if jsonb_typeof(cmd->'fileIds') is distinct from 'array' then raise exception using errcode='22023',message='staff_workflow_invalid_files'; end if;
      if jsonb_array_length(cmd->'fileIds')>30 or exists(select from jsonb_array_elements(cmd->'fileIds') j where portal_private.ops_uuid(j) is not true) then
        raise exception using errcode='22023',message='staff_workflow_invalid_files';
      end if;
      select coalesce(array_agg(distinct x::uuid),'{}') into ids from jsonb_array_elements_text(cmd->'fileIds') x;
    end if;
  end if;

  if op='link' then
    if not portal_private.ops_keys(cmd-array['fileIds','sourceRevision'],array['op','caseId','stepKey','dutyId','childIndex','occurrenceOn'])
      or portal_private.ops_uuid(cmd->'dutyId') is not true
      or not (cmd->'childIndex'='null'::jsonb or portal_private.ops_integer(cmd->'childIndex',0,99))
      or not (cmd->'occurrenceOn'='null'::jsonb or portal_private.ops_date(cmd->'occurrenceOn')) then
      raise exception using errcode='22023',message='staff_workflow_invalid_command';
    end if;
    select * into source from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,(cmd->>'dutyId')::uuid)
      and t.deleted_at is null and portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage);
    if not found then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
    if cmd ? 'sourceRevision' and (portal_private.ops_integer(cmd->'sourceRevision',1,2147483647) is not true
      or (cmd->>'sourceRevision')::integer<>source.revision) then
      raise exception using errcode='40001',message='staff_workflow_revision_conflict';
    end if;
    if source.id=target or exists (with recursive descendants(id) as (
      select source.id union select l.duty_id from portal_private.staff_workflow_dot_links l
        join descendants d on l.case_id=d.id where l.project_id=p_project
    ) select from descendants where id=target) then
      raise exception using errcode='22023',message='staff_workflow_link_cycle';
    end if;
    child := (cmd->>'childIndex')::integer;
    if child is not null and source.structure->'checklist'->child is null then raise exception using errcode='22023',message='staff_workflow_invalid_dot'; end if;
    day_ := coalesce((cmd->>'occurrenceOn')::date,
      case when source.structure->'checklist'->child ? 'schedule' then coalesce(
        (source.structure->'checklist'->child->'schedule'->>'dueOn')::date,
        (source.structure->'checklist'->child->'schedule'->>'startOn')::date)
      else coalesce(source.due_on,(source.calendar->>'startOn')::date) end);
    if ids is not null and (select count(*) from portal_private.staff_workflow_files f
      where (f.project_id,f.case_id)=(p_project,source.id) and f.id=any(ids) and f.committed_at is not null and f.kind='material')<>cardinality(ids) then
      raise exception using errcode='22023',message='staff_workflow_invalid_files';
    end if;
    select * into link from portal_private.staff_workflow_dot_links l where
      (l.project_id,l.case_id,l.duty_id)=(p_project,target,source.id)
      and l.child_index is not distinct from child and l.occurrence_on is not distinct from day_;
    if found then
      if link.step_key<>step then raise exception using errcode='22023',message='staff_workflow_dot_already_linked'; end if;
      if ids is not null and link.file_ids is distinct from ids then
        update portal_private.staff_workflow_dot_links set file_ids=ids where project_id=p_project and id=link.id;
      end if;
      result_id := link.id;
    else
      insert into portal_private.staff_workflow_dot_links(project_id,case_id,step_key,duty_id,child_index,occurrence_on,file_ids,linked_by)
        values(p_project,target,step,source.id,child,day_,coalesce(ids,'{}'),p_actor) returning id into result_id;
    end if;
  elsif op='unlink' then
    if not portal_private.ops_keys(cmd,array['op','caseId','linkId']) or portal_private.ops_uuid(cmd->'linkId') is not true then raise exception using errcode='22023',message='staff_workflow_invalid_command'; end if;
    delete from portal_private.staff_workflow_dot_links where
      (project_id,case_id,id)=(p_project,target,(cmd->>'linkId')::uuid) returning id into result_id;
    if not found then raise exception using errcode='22023',message='staff_workflow_link_missing'; end if;
  elsif op='send' then
    if not portal_private.ops_keys(cmd-'fileIds',array['op','caseId','stepKey','recipientId','note'])
      or portal_private.ops_uuid(cmd->'recipientId') is not true
      or jsonb_typeof(cmd->'note') is distinct from 'string' or char_length(note_)>2000 then
      raise exception using errcode='22023',message='staff_workflow_invalid_command';
    end if;
    select * into recipient from portal_private.staff_duty_people(p_project,(cmd->>'recipientId')::uuid) p where p.id<>p_actor;
    if not found then raise exception using errcode='22023',message='staff_workflow_invalid_recipient'; end if;
    if exists(select from portal_private.staff_workflow_handoffs prior where (prior.project_id,prior.case_id,prior.step_key,prior.recipient_id)=
        (p_project,target,step,recipient.id) and prior.state='sent') then
      raise exception using errcode='40001',message='staff_workflow_handoff_pending';
    end if;
    insert into portal_private.staff_workflow_handoffs(project_id,case_id,case_title,step_key,step_title,sender_id,sender_name,recipient_id,recipient_name,note)
      values(p_project,target,parent.title,step,stage.title,p_actor,actor.name,recipient.id,recipient.name,note_) returning id into result_id;
    if coalesce(cardinality(ids),0)>0 then
      insert into portal_private.staff_workflow_handoff_files(project_id,handoff_id,case_id,file_id)
      select p_project,result_id,f.case_id,f.id from portal_private.staff_workflow_files f
        join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(f.project_id,f.case_id) and t.deleted_at is null
        where f.project_id=p_project and f.id=any(ids) and f.kind='material' and f.committed_at is not null
          and ((f.case_id=target and f.step_key=step) or ((actor.can_manage or t.assignee_id=p_actor) and exists(
            select from portal_private.staff_workflow_dot_links l where (l.project_id,l.case_id,l.step_key,l.duty_id)=(p_project,target,step,f.case_id)
              and f.id=any(l.file_ids))));
      get diagnostics attached = row_count;
      if attached<>cardinality(ids) or (select count(distinct hf.file_id) from portal_private.staff_workflow_handoff_files hf
          where (hf.project_id,hf.handoff_id)=(p_project,result_id))<>cardinality(ids) then raise exception using errcode='22023',message='staff_workflow_invalid_files'; end if;
    end if;
  else
    if not portal_private.ops_keys(cmd,array['op','handoffId','note']) or portal_private.ops_uuid(cmd->'handoffId') is not true
      or jsonb_typeof(cmd->'note') is distinct from 'string' or char_length(note_)>2000 or (op='return' and note_='') then
      raise exception using errcode='22023',message='staff_workflow_invalid_command';
    end if;
    select h0.* into h from portal_private.staff_workflow_handoffs h0 join portal_private.staff_workflow_cases c
      on (c.project_id,c.id)=(h0.project_id,h0.case_id)
      where (h0.project_id,h0.id,h0.recipient_id)=(p_project,(cmd->>'handoffId')::uuid,p_actor);
    if not found then raise exception using errcode='42501',message='staff_workflow_handoff_unavailable'; end if;
    if h.state<>'sent' then raise exception using errcode='40001',message='staff_workflow_handoff_answered'; end if;
    update portal_private.staff_workflow_handoffs set state=case op when 'accept' then 'accepted' else 'returned' end,
      responded_at=statement_timestamp(),response_note=note_ where (project_id,id)=(p_project,h.id) returning id into result_id;
  end if;
  insert into portal_private.staff_workflow_flow_receipts values(p_project,p_actor,p_request,fingerprint,result_id);
  return jsonb_build_object('id',result_id);
end;
$command$;

-- Only an exact submitted material receives an additional read grant. Both
-- the restrictive bucket guard and its permissive policy use this predicate.
create function portal_private.staff_workflow_handoff_object_allowed(p_bucket text,p_path text)
returns boolean language sql volatile security definer set search_path='' set row_security=on as $storage$
  select p_bucket='hwasun-staff-workflow' and exists(
    select from portal_private.staff_workflow_files f
    join portal_private.staff_workflow_handoff_files hf on (hf.project_id,hf.case_id,hf.file_id)=(f.project_id,f.case_id,f.id)
    join portal_private.staff_workflow_handoffs h on (h.project_id,h.id)=(hf.project_id,hf.handoff_id)
    join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(h.project_id,h.case_id)
    join portal_private.staff_workflow_cases original on (original.project_id,original.id)=(f.project_id,f.case_id)
    where f.object_path=p_path and f.kind='material' and f.committed_at is not null
      and h.recipient_id=(select portal_private.foundation_actor())
      and exists(select from portal_private.staff_duty_people(f.project_id,h.recipient_id))
  );
$storage$;

create function public.portal_staff_workflow_flow_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_duty_id uuid default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_flow(p_project_id,p_expected_actor_id,p_case_id,p_duty_id);
$$;
create function public.portal_staff_workflow_flow_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_flow_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;

revoke all on function portal_private.staff_workflow_flow(uuid,uuid,uuid,uuid),
  portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb),portal_private.staff_workflow_handoff_object_allowed(text,text),
  public.portal_staff_workflow_flow_v1(uuid,uuid,uuid,uuid),public.portal_staff_workflow_flow_command_v1(uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_flow(uuid,uuid,uuid,uuid),
  portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb),portal_private.staff_workflow_handoff_object_allowed(text,text),
  public.portal_staff_workflow_flow_v1(uuid,uuid,uuid,uuid),public.portal_staff_workflow_flow_command_v1(uuid,uuid,uuid,jsonb)
  to authenticated;
reset role;
revoke trigger on portal_private.staff_workflow_steps from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
alter policy workflow_object_read on storage.objects using (bucket_id='hwasun-staff-workflow' and
  (portal_private.staff_workflow_object_allowed(bucket_id,name,false) or portal_private.staff_workflow_handoff_object_allowed(bucket_id,name)));
alter policy workflow_object_read_guard on storage.objects using (bucket_id<>'hwasun-staff-workflow' or
  portal_private.staff_workflow_object_allowed(bucket_id,name,false) or portal_private.staff_workflow_handoff_object_allowed(bucket_id,name));

commit;

begin;

-- Keep the previous answer and file identities for audit; the application role
-- may compare receipts and tombstones, but cannot read the superseded answer.
create table portal_private.staff_submission_recalls (
  project_id uuid not null, actor_id uuid not null references auth.users(id), request_id uuid not null,
  kind text not null check (kind in ('stage','dot')), target_id uuid not null, case_id uuid not null,
  command_hash bytea not null, superseded_response text, withdrawn_file_ids uuid[] not null,
  recalled_at timestamptz not null default clock_timestamp(),
  primary key(project_id,actor_id,request_id),
  foreign key(project_id,case_id) references portal_private.staff_workflow_cases(project_id,id)
);
create index staff_submission_recalled_files on portal_private.staff_submission_recalls using gin(withdrawn_file_ids);
create index staff_submission_recall_target on portal_private.staff_submission_recalls(project_id,kind,target_id,recalled_at desc);
alter table portal_private.staff_submission_recalls enable row level security;
revoke all on portal_private.staff_submission_recalls from public,anon,authenticated,service_role;
grant insert,select(project_id,case_id,actor_id,request_id,kind,target_id,command_hash,withdrawn_file_ids,recalled_at)
  on portal_private.staff_submission_recalls to portal_foundation_executor;
create policy submission_recall_read on portal_private.staff_submission_recalls for select to portal_foundation_executor using(true);
create policy submission_recall_enter on portal_private.staff_submission_recalls for insert to portal_foundation_executor
  with check(actor_id=portal_private.foundation_actor());
-- Existing file lists, material links, shared-file views, and Storage gates all
-- resolve the canonical original row. A prior scope or handoff cannot undo a recall.
create policy workflow_recalled_original_hidden on portal_private.staff_workflow_files as restrictive
  for select to portal_foundation_executor using (not exists (
    select from portal_private.staff_submission_recalls r where
      (r.project_id,r.case_id)=(staff_workflow_files.project_id,staff_workflow_files.case_id)
      and r.withdrawn_file_ids @> array[staff_workflow_files.id]
  ));

alter table portal_private.staff_workflow_stage_help add column reply_revision integer not null default 0,
  add column last_recalled_at timestamptz;
grant update(reply_revision,last_recalled_at) on portal_private.staff_workflow_stage_help to portal_foundation_executor;
create policy workflow_help_recall_update on portal_private.staff_workflow_stage_help for update to portal_foundation_executor
  using(recipient_id=portal_private.foundation_actor())
  with check(recipient_id=portal_private.foundation_actor() and last_recalled_at is not null);

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

do $integrate$
declare
  command_ text:=pg_get_functiondef('portal_private.staff_stage_help_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  list_ text:=pg_get_functiondef('portal_private.staff_stage_help_list(uuid,uuid,uuid,uuid)'::regprocedure);
  file_ text:=pg_get_functiondef('portal_private.staff_workflow_file_json(portal_private.staff_workflow_files)'::regprocedure);
  edit record;
begin
  for edit in select * from (values
    ($a$    if op='answer' then$a$,$b$    if (cmd ? 'expectedRevision' or h.last_recalled_at is not null) and
        (portal_private.ops_integer(cmd->'expectedRevision',0,2147483646) is not true or (cmd->>'expectedRevision')::int<>h.reply_revision) then
      raise exception using errcode='40001',message='staff_help_conflict';
    end if;
    cmd:=cmd-'expectedRevision';
    if op='answer' then$b$),
    ('set state=''answered'',response=note_', 'set state=''answered'',reply_revision=reply_revision+1,response=note_'),
    ('set state=''resolved'',resolved_at=clock_timestamp()', 'set state=''resolved'',reply_revision=reply_revision+1,resolved_at=clock_timestamp()')
  ) patches(anchor,replacement) loop
    if cardinality(string_to_array(command_,edit.anchor))<>2 then raise exception 'Unexpected stage answer revision dependency'; end if;
    command_:=replace(command_,edit.anchor,edit.replacement);
  end loop;
  execute command_;
  for edit in select * from (values
    ('''answeredAt'',h.answered_at','''replyRevision'',h.reply_revision,''lastRecalledAt'',h.last_recalled_at,''answeredAt'',h.answered_at'),
    ('h.sender_id=p_actor and h.answered_at is not null','h.sender_id=p_actor and (h.answered_at is not null or h.last_recalled_at is not null)')
  ) patches(anchor,replacement) loop
    if cardinality(string_to_array(list_,edit.anchor))<>2 then raise exception 'Unexpected stage answer projection'; end if;
    list_:=replace(list_,edit.anchor,edit.replacement);
  end loop;
  execute list_;
  if cardinality(string_to_array(file_,'''stageHelpShareable'','))<>2 then raise exception 'Unexpected original projection'; end if;
  execute replace(file_,'''stageHelpShareable'',',$flag$'canRecallSubmission',(f.help_request_id is not null or f.dot_plan_id is not null)
    and f.uploader=portal_private.foundation_actor(),'stageHelpShareable',$flag$);
end;
$integrate$;

create function portal_private.staff_recall_submission(p_project uuid,p_actor uuid,p_request uuid,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  h portal_private.staff_workflow_stage_help; p portal_private.staff_workflow_dot_plans;
  actor_name text; fingerprint bytea:=sha256(convert_to(cmd::text,'UTF8')); previous_hash bytea; previous_target uuid;
  kind_ text:=cmd->>'kind'; target uuid; file_id uuid; case_ uuid; revision_ integer; old_text text;
  active_ids uuid[]; all_ids uuid[]; selected uuid[]; expected uuid[]; reopen boolean;
begin
  select a.name into strict actor_name from portal_private.staff_duty_actor(p_project,p_actor,true) a;
  if p_request is null or jsonb_typeof(cmd) is distinct from 'object' or
      not portal_private.ops_keys(cmd,array['kind','targetId','fileId','expectedRevision','expectedFiles'])
      or not(cmd ?& array['kind','targetId','fileId','expectedRevision','expectedFiles'])
      or kind_ is null or kind_ not in ('stage','dot') or portal_private.ops_uuid(cmd->'targetId') is not true
      or (cmd->'fileId'<>'null' and portal_private.ops_uuid(cmd->'fileId') is not true)
      or portal_private.ops_integer(cmd->'expectedRevision',0,2147483646) is not true
      or jsonb_typeof(cmd->'expectedFiles') is distinct from 'array' then
    raise exception using errcode='22023',message='staff_submission_invalid';
  end if;
  if exists(select from jsonb_array_elements(cmd->'expectedFiles') i where portal_private.ops_uuid(i) is not true) then
    raise exception using errcode='22023',message='staff_submission_invalid'; end if;
  target:=(cmd->>'targetId')::uuid; file_id:=(cmd->>'fileId')::uuid;
  select r.command_hash,r.target_id into previous_hash,previous_target from portal_private.staff_submission_recalls r
    where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
  if found then
    if previous_hash<>fingerprint then raise exception using errcode='40001',message='staff_submission_changed'; end if;
    return jsonb_build_object('id',previous_target);
  end if;
  if kind_='stage' then
    select sh.* into h from portal_private.staff_workflow_stage_help sh
      where (sh.project_id,sh.id,sh.recipient_id)=(p_project,target,p_actor);
    case_:=h.case_id; revision_:=h.reply_revision; old_text:=h.response;
  else
    select dp.* into p from portal_private.staff_workflow_dot_plans dp
      where (dp.project_id,dp.id,dp.assignee_id)=(p_project,target,p_actor);
    case_:=p.case_id; revision_:=p.revision; old_text:=p.response;
  end if;
  if case_ is null or not exists (select from portal_private.staff_duty_tasks t where
      (t.project_id,t.id)=(p_project,case_) and t.deleted_at is null) then
    raise exception using errcode='42501',message='staff_submission_unavailable'; end if;
  if revision_<>(cmd->>'expectedRevision')::integer then
    raise exception using errcode='40001',message='staff_submission_changed'; end if;
  select coalesce(array_agg(f.id order by f.id) filter(where f.committed_at is not null),'{}'),
    coalesce(array_agg(f.id order by f.id),'{}') into active_ids,all_ids
    from portal_private.staff_workflow_files f where (f.project_id,f.case_id,f.uploader)=(p_project,case_,p_actor)
      and ((kind_='stage' and f.help_request_id=target) or (kind_='dot' and f.dot_plan_id=target and f.dot_plan_recipient=p_actor));
  select coalesce(array_agg(v::uuid order by v::uuid),'{}') into expected from jsonb_array_elements_text(cmd->'expectedFiles') v;
  if file_id is null then
    if expected<>active_ids or (old_text='' and cardinality(active_ids)=0 and h.answered_at is null) then
      raise exception using errcode='40001',message='staff_submission_changed'; end if;
    selected:=all_ids;
  else
    if cardinality(expected)<>0 or not (file_id=any(active_ids)) then
      raise exception using errcode='42501',message='staff_submission_unavailable'; end if;
    selected:=array[file_id];
  end if;
  -- A file withdrawal never retracts an independent text or another file.
  -- Whole-reply withdrawal stores the previous text privately before resetting it.
  insert into portal_private.staff_submission_recalls(project_id,actor_id,request_id,kind,target_id,case_id,
    command_hash,superseded_response,withdrawn_file_ids)
    values(p_project,p_actor,p_request,kind_,target,case_,fingerprint,
      case when file_id is null then old_text end,selected);
  if kind_='stage' and file_id is not null then
    update portal_private.staff_workflow_stage_help set reply_revision=reply_revision+1,last_recalled_at=clock_timestamp()
      where (project_id,id)=(p_project,target);
  elsif kind_='stage' then
    select exists(select from portal_private.staff_workflow_cases c join portal_private.staff_workflow_steps s
      on (s.project_id,s.case_id)=(c.project_id,c.id) where (c.project_id,c.id,c.status,s.step_key)=(p_project,case_,'open',h.step_key)
      and (h.dot_key is null or exists(select from jsonb_array_elements(s.timeline->'subtasks') d where d->>'key'=h.dot_key))) into reopen;
    update portal_private.staff_workflow_stage_help set reply_revision=reply_revision+1,last_recalled_at=clock_timestamp(),
      state=case when reopen then 'requested' else 'resolved' end,answered_at=null,response='',
      resolved_at=case when not reopen then coalesce(h.resolved_at,clock_timestamp()) end,
      resolved_by=case when not reopen then coalesce(h.resolved_by,p_actor) end,
      resolver_name=case when not reopen then coalesce(h.resolver_name,actor_name) end
      where (project_id,id)=(p_project,target);
  else
    update portal_private.staff_workflow_dot_plans set revision=revision+1,response=case when file_id is null then '' else response end
      where (project_id,id)=(p_project,target);
  end if;
  if not found then raise exception using errcode='40001',message='staff_submission_changed'; end if;
  return jsonb_build_object('id',target);
end;
$$;
create function public.portal_staff_recall_submission_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_recall_submission(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
revoke all on function portal_private.staff_recall_submission(uuid,uuid,uuid,jsonb),
  public.portal_staff_recall_submission_v1(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_recall_submission(uuid,uuid,uuid,jsonb),
  public.portal_staff_recall_submission_v1(uuid,uuid,uuid,jsonb) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

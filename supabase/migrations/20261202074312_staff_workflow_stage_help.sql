begin;

-- A request delegates one stage's reply to one institution account. Its files
-- remain ordinary stage originals, with a scoped grant to their contributor.
create table portal_private.staff_workflow_stage_help (
  project_id uuid not null, id uuid not null default gen_random_uuid(),
  case_id uuid not null, step_key text not null, case_title text not null, step_title text not null,
  dot_key text check(dot_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'), dot_title text, check((dot_key is null)=(dot_title is null)),
  sender_id uuid not null references auth.users(id), sender_name text not null,
  recipient_id uuid not null references auth.users(id), recipient_name text not null,
  note text not null check (length(btrim(note)) between 1 and 2000),
  state text not null default 'requested' check (state in ('requested','answered','resolved')),
  requested_at timestamptz not null default now(), answered_at timestamptz, resolved_at timestamptz,
  response text not null default '' check (length(response)<=2000),
  resolved_by uuid references auth.users(id), resolver_name text,
  primary key(project_id,id), unique(project_id,case_id,step_key,id),
  foreign key(project_id,case_id,step_key) references portal_private.staff_workflow_steps(project_id,case_id,step_key),
  check (sender_id <> recipient_id),
  check (state <> 'answered' or answered_at is not null),
  check ((state='resolved')=(resolved_at is not null) and (resolved_at is null)=(resolved_by is null))
);
create index workflow_help_recipient on portal_private.staff_workflow_stage_help(project_id,recipient_id,requested_at desc);
create index workflow_help_sender on portal_private.staff_workflow_stage_help(project_id,sender_id,answered_at desc) where answered_at is not null;
alter table portal_private.staff_workflow_files add column help_request_id uuid,
  add foreign key(project_id,case_id,step_key,help_request_id)
    references portal_private.staff_workflow_stage_help(project_id,case_id,step_key,id),
  add check(help_request_id is null or (step_key is not null and kind='material'));
create index workflow_file_help on portal_private.staff_workflow_files(project_id,help_request_id) where help_request_id is not null;

alter table portal_private.staff_workflow_stage_help enable row level security;
revoke all on portal_private.staff_workflow_stage_help from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_workflow_stage_help to portal_foundation_executor;
grant update(state,answered_at,resolved_at,response,resolved_by,resolver_name) on portal_private.staff_workflow_stage_help to portal_foundation_executor;
create policy workflow_help_executor_read on portal_private.staff_workflow_stage_help for select to portal_foundation_executor using (true);
create policy workflow_help_executor_insert on portal_private.staff_workflow_stage_help for insert to portal_foundation_executor
  with check(state='requested' and sender_id=(select portal_private.foundation_actor()));
create policy workflow_help_executor_update on portal_private.staff_workflow_stage_help for update to portal_foundation_executor
  using(state<>'resolved') with check(
    (state='answered' and recipient_id=(select portal_private.foundation_actor()))
    or (state='resolved' and resolved_by=(select portal_private.foundation_actor()))
  );

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
grant trigger on portal_private.staff_workflow_steps to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_stage_help_list(p_project uuid,p_actor uuid,p_case uuid,p_help uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $read$
declare
  actor record;
  rows_ jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_case is not null then
    if p_help is not null then raise exception using errcode='22023',message='staff_help_invalid'; end if;
    perform portal_private.staff_workflow_scope(p_project,p_actor,p_case,false);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',h.id,'caseId',h.case_id,'caseTitle',h.case_title,'stepKey',h.step_key,'stepTitle',h.step_title,'dotKey',h.dot_key,'dotTitle',h.dot_title,
    'senderId',h.sender_id,'senderName',h.sender_name,'recipientId',h.recipient_id,'recipientName',h.recipient_name,
    'note',h.note,'state',h.state,'response',h.response,'requestedAt',h.requested_at,'answeredAt',h.answered_at,
    'resolvedAt',h.resolved_at,'resolverName',h.resolver_name,
    'canAnswer',h.recipient_id=p_actor and h.state='requested' and c.status='open',
    'canResolve',h.state<>'resolved' and (p_actor in (h.sender_id,t.assignee_id) or actor.can_manage),
    'canOpenCase',v.allowed,'files',(
      select coalesce(jsonb_agg(portal_private.staff_workflow_file_json(f) order by f.committed_at,f.id),'[]'::jsonb)
      from portal_private.staff_workflow_files f
      where (f.project_id,f.help_request_id)=(h.project_id,h.id) and f.committed_at is not null
    )
  ) order by coalesce(h.resolved_at,h.answered_at,h.requested_at) desc,h.id),'[]'::jsonb)
  into rows_ from portal_private.staff_workflow_stage_help h
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(h.project_id,h.case_id) and t.deleted_at is null
  join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(h.project_id,h.case_id)
  cross join lateral(select portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage) as allowed) v
  where h.project_id=p_project and (
    (p_case is not null and h.case_id=p_case and v.allowed)
    or (p_help is not null and h.id=p_help and (p_actor in (h.recipient_id,h.sender_id) or v.allowed))
    or (p_help is null and p_case is null and (h.recipient_id=p_actor or (h.sender_id=p_actor and h.answered_at is not null)))
  );
  if p_help is not null and jsonb_array_length(rows_)=0 then raise exception using errcode='42501',message='staff_help_unavailable'; end if;
  return rows_;
end;
$read$;

-- The header polls an integer. It never fetches notes, filenames or the staff directory.
create function portal_private.staff_stage_help_count(p_project uuid,p_actor uuid)
returns integer language plpgsql volatile security definer set search_path='' set row_security=on as $count$
declare n integer;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  select count(*)::integer into n from portal_private.staff_workflow_stage_help h
    where h.project_id=p_project and (
      (h.recipient_id=p_actor and h.state='requested' and exists(select from portal_private.staff_workflow_cases c
        where (c.project_id,c.id,c.status)=(p_project,h.case_id,'open'))) or (h.sender_id=p_actor and h.state='answered')
    );
  return n;
end;
$count$;

create function portal_private.staff_stage_help_command(p_project uuid,p_actor uuid,p_request uuid,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $command$
declare
  actor record; person record; stage record; h portal_private.staff_workflow_stage_help;
  receipt portal_private.staff_workflow_flow_receipts;
  op text:=cmd->>'op'; note_ text:=btrim(cmd->>'note'); result_id uuid; dot_ text:=cmd->>'dotKey'; dot_title_ text;
  fingerprint bytea:=sha256(convert_to('stage-help:'||cmd::text,'UTF8'));
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or jsonb_typeof(cmd) is distinct from 'object' or op is null or op not in('request','answer','resolve') then
    raise exception using errcode='22023',message='staff_help_invalid';
  end if;
  select * into receipt from portal_private.staff_workflow_flow_receipts r where
    (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
  if found then
    if receipt.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_help_conflict'; end if;
    return jsonb_build_object('id',receipt.result_id);
  end if;
  if op='request' then
    if not portal_private.ops_keys(cmd-'dotKey',array['op','caseId','stepKey','recipientId','note'])
      or portal_private.ops_uuid(cmd->'caseId') is not true or portal_private.ops_uuid(cmd->'recipientId') is not true
      or jsonb_typeof(cmd->'note') is distinct from 'string' or length(note_) not between 1 and 2000 then
      raise exception using errcode='22023',message='staff_help_invalid';
    end if;
    perform portal_private.staff_workflow_scope(p_project,p_actor,(cmd->>'caseId')::uuid,true);
    select t.title case_title,s.title step_title,s.timeline into stage from portal_private.staff_workflow_steps s
      join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(s.project_id,s.case_id)
      where (s.project_id,s.case_id,s.step_key)=(p_project,(cmd->>'caseId')::uuid,cmd->>'stepKey')
        and t.deleted_at is null and s.status not in ('skipped','not_applicable');
    if not found then raise exception using errcode='22023',message='staff_help_invalid_step'; end if;
    if dot_ is not null then
      select d->>'title' into dot_title_ from jsonb_array_elements(stage.timeline->'subtasks') d where d->>'key'=dot_;
      if not found then raise exception using errcode='22023',message='staff_help_invalid_step'; end if;
    end if;
    select * into person from portal_private.staff_duty_people(p_project,(cmd->>'recipientId')::uuid) p where p.id<>p_actor;
    if not found then raise exception using errcode='22023',message='staff_help_invalid_recipient'; end if;
    insert into portal_private.staff_workflow_stage_help(project_id,case_id,step_key,case_title,step_title,dot_key,dot_title,sender_id,sender_name,recipient_id,recipient_name,note)
      values(p_project,(cmd->>'caseId')::uuid,cmd->>'stepKey',stage.case_title,stage.step_title,dot_,dot_title_,p_actor,actor.name,person.id,person.name,note_)
      returning id into result_id;
  else
    if portal_private.ops_uuid(cmd->'id') is not true then raise exception using errcode='22023',message='staff_help_invalid'; end if;
    select sh.* into h from portal_private.staff_workflow_stage_help sh where (sh.project_id,sh.id)=(p_project,(cmd->>'id')::uuid)
      and (p_actor in(sh.recipient_id,sh.sender_id) or actor.can_manage or exists(
        select from portal_private.staff_duty_tasks t where (t.project_id,t.id,t.assignee_id)=(p_project,sh.case_id,p_actor)));
    if not found then raise exception using errcode='42501',message='staff_help_unavailable'; end if;
    if op='answer' then
      if h.recipient_id<>p_actor then raise exception using errcode='42501',message='staff_help_unavailable'; end if;
      if h.state<>'requested' or not exists(select from portal_private.staff_workflow_cases c where
          (c.project_id,c.id,c.status)=(p_project,h.case_id,'open')) then raise exception using errcode='40001',message='staff_help_conflict'; end if;
      if not portal_private.ops_keys(cmd,array['op','id','note']) or jsonb_typeof(cmd->'note') is distinct from 'string'
        or length(note_)>2000 or (note_='' and not exists(select from portal_private.staff_workflow_files f where
          (f.project_id,f.help_request_id)=(p_project,h.id) and f.committed_at is not null)) then
        raise exception using errcode='22023',message='staff_help_answer_required';
      end if;
      update portal_private.staff_workflow_stage_help set state='answered',response=note_,answered_at=clock_timestamp()
        where (project_id,id)=(p_project,h.id);
    else
      if not portal_private.ops_keys(cmd,array['op','id']) then raise exception using errcode='22023',message='staff_help_invalid'; end if;
      if h.sender_id<>p_actor and not actor.can_manage and not exists(select from portal_private.staff_duty_tasks t where
          (t.project_id,t.id,t.assignee_id)=(p_project,h.case_id,p_actor)) then raise exception using errcode='42501',message='staff_help_unavailable'; end if;
      if h.state='resolved' then raise exception using errcode='40001',message='staff_help_conflict'; end if;
      update portal_private.staff_workflow_stage_help set state='resolved',resolved_at=clock_timestamp(),resolved_by=p_actor,resolver_name=actor.name
        where (project_id,id)=(p_project,h.id);
    end if;
    result_id:=h.id;
  end if;
  insert into portal_private.staff_workflow_flow_receipts(project_id,actor_id,request_id,command_hash,result_id)
    values(p_project,p_actor,p_request,fingerprint,result_id);
  return jsonb_build_object('id',result_id);
end;
$command$;

create function portal_private.staff_stage_help_prepare(p_project uuid,p_actor uuid,p_case uuid,p_help uuid,p_id uuid,
  p_kind text,p_step text,p_name text,p_mime text,p_size integer,p_sha text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $prepare$
declare actor record; h portal_private.staff_workflow_stage_help; f portal_private.staff_workflow_files;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  select * into h from portal_private.staff_workflow_stage_help where
    (project_id,case_id,id,recipient_id,step_key)=(p_project,p_case,p_help,p_actor,p_step);
  if not found or p_kind is distinct from 'material' then raise exception using errcode='42501',message='staff_help_unavailable'; end if;
  select * into f from portal_private.staff_workflow_files where (project_id,case_id,id)=(p_project,p_case,p_id);
  if found then
    if (f.help_request_id,f.uploader) is distinct from (p_help,p_actor) then
      raise exception using errcode='42501',message='staff_help_unavailable'; end if;
    if (f.filename,f.mime,f.size_bytes,f.sha256) is distinct from (p_name,p_mime,p_size,p_sha) then
      raise exception using errcode='22023',message='staff_workflow_file_request_mismatch'; end if;
  end if;
  if f.committed_at is null and (h.state<>'requested' or not exists(select from portal_private.staff_workflow_cases c
    where (c.project_id,c.id,c.status)=(p_project,p_case,'open'))) then raise exception using errcode='40001',message='staff_help_conflict'; end if;
  if f.id is null then
    insert into portal_private.staff_workflow_files(project_id,case_id,id,help_request_id,step_key,dot_key,kind,filename,mime,size_bytes,sha256,uploader,uploader_name)
      values(p_project,p_case,p_id,p_help,p_step,h.dot_key,'material',p_name,p_mime,p_size,p_sha,p_actor,actor.name) returning * into f;
  end if;
  return jsonb_build_object('path',f.object_path,'file',case when f.committed_at is not null then portal_private.staff_workflow_file_json(f) end);
end;
$prepare$;

-- Preserve a pending destination across edits. Renames and reorders retain
-- the stable DOT key. Answered requests retain their historical title.
create function portal_private.staff_stage_help_preserve_dot() returns trigger
language plpgsql security invoker set search_path='' as $dot$
begin
  if exists(select from portal_private.staff_workflow_stage_help h where
    (h.project_id,h.case_id,h.step_key)=(old.project_id,old.case_id,old.step_key)
    and h.dot_key is not null and h.state='requested'
    and not exists(select from jsonb_array_elements(new.timeline->'subtasks') d where d->>'key'=h.dot_key)) then
    raise exception using errcode='22023',message='staff_help_pending_dot';
  end if;
  return new;
end;
$dot$;
revoke all on function portal_private.staff_stage_help_preserve_dot() from public,anon,authenticated,service_role;
create trigger staff_stage_help_preserve_dot before update of timeline on portal_private.staff_workflow_steps
  for each row when(new.timeline is distinct from old.timeline) execute function portal_private.staff_stage_help_preserve_dot();

-- Add only the addressed original to the existing Storage read/insert test.
-- Do not grant its contributor access to any other file or workflow operation.
create function portal_private.staff_help_file_allowed(f portal_private.staff_workflow_files,p_actor uuid)
returns boolean language sql stable security invoker set search_path='' as $allowed$
  select exists (select from portal_private.staff_workflow_stage_help h join portal_private.staff_workflow_cases c
    on(c.project_id,c.id)=(h.project_id,h.case_id) where (h.project_id,h.id,h.case_id,h.step_key,h.recipient_id)=
    (f.project_id,f.help_request_id,f.case_id,f.step_key,f.uploader)
    and ((f.committed_at is not null and p_actor in (h.recipient_id,h.sender_id))
      or (f.uploader=p_actor and h.state='requested' and c.status='open'))
    and exists (select from portal_private.staff_duty_people(f.project_id,p_actor)));
$allowed$;

-- Use the normal commit verification of authenticated Storage owner, size and
-- MIME. For this one reserved file the delegate may commit in a private case.
create function portal_private.staff_workflow_file_commit_scope(p_project uuid,p_actor uuid,p_case uuid,p_id uuid,p_write boolean)
returns table(name text,can_manage boolean,can_edit boolean,status text,revision integer)
language plpgsql volatile security invoker set search_path='' as $scope$
declare f portal_private.staff_workflow_files; actor record;
begin
  select sf.* into f from portal_private.staff_workflow_files sf where (sf.project_id,sf.case_id,sf.id)=(p_project,p_case,p_id);
  if f.help_request_id is not null then
    select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,p_write);
    if f.uploader<>p_actor or not portal_private.staff_help_file_allowed(f,p_actor) then raise exception using errcode='42501',message='staff_help_unavailable'; end if;
    return query select actor.name::text,false,true,c.status,c.revision from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,p_case);
  else
    return query select * from portal_private.staff_workflow_scope(p_project,p_actor,p_case,p_write);
  end if;
end;
$scope$;

do $scope_patch$
declare
  object_fn text:=pg_get_functiondef('portal_private.staff_workflow_object_allowed(text,text,boolean)'::regprocedure);
  object_anchor constant text:='  select * into strict scope from portal_private.staff_workflow_scope(f.project_id,actor,f.case_id,false);';
  commit_fn text:=pg_get_functiondef('portal_private.staff_workflow_file_commit(uuid,uuid,uuid,uuid)'::regprocedure);
  commit_anchor constant text:='portal_private.staff_workflow_scope(p_project,p_actor,p_case,f.committed_at is null)';
  delete_fn text:=pg_get_functiondef('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  delete_anchor constant text:='    deleted_on := changed_at;';
begin
  if cardinality(string_to_array(object_fn,object_anchor))<>2 or cardinality(string_to_array(commit_fn,commit_anchor))<>2
    or cardinality(string_to_array(delete_fn,delete_anchor))<>2 then raise exception 'Unexpected workflow file or duty function definition'; end if;
  execute replace(object_fn,object_anchor,$patch$  if f.help_request_id is not null then
    if portal_private.staff_help_file_allowed(f,actor) then return true; end if;
    if f.committed_at is null then return false; end if;
  end if;
$patch$||object_anchor);
  execute replace(commit_fn,commit_anchor,'portal_private.staff_workflow_file_commit_scope(p_project,p_actor,p_case,p_id,f.committed_at is null)');
  execute replace(delete_fn,delete_anchor,$patch$    if exists(select from portal_private.staff_workflow_stage_help h where (h.project_id,h.case_id)=(p_project,task.id)) then
      raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
    end if;
$patch$||delete_anchor);
end;
$scope_patch$;

create function public.portal_staff_workflow_help_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid default null,p_help_id uuid default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_stage_help_list(p_project_id,p_expected_actor_id,p_case_id,p_help_id);
$$;
create function public.portal_staff_workflow_help_count_v1(p_project_id uuid,p_expected_actor_id uuid)
returns integer language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_stage_help_count(p_project_id,p_expected_actor_id);
$$;
create function public.portal_staff_workflow_help_command_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_stage_help_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
create function public.portal_staff_workflow_help_file_prepare_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_help_id uuid,p_file_id uuid,
  p_kind text,p_step_key text,p_name text,p_mime text,p_size integer,p_sha256 text)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_stage_help_prepare(p_project_id,p_expected_actor_id,p_case_id,p_help_id,p_file_id,p_kind,p_step_key,p_name,p_mime,p_size,p_sha256);
$$;

revoke all on function portal_private.staff_stage_help_list(uuid,uuid,uuid,uuid),portal_private.staff_stage_help_count(uuid,uuid),
  portal_private.staff_stage_help_command(uuid,uuid,uuid,jsonb),
  portal_private.staff_stage_help_prepare(uuid,uuid,uuid,uuid,uuid,text,text,text,text,integer,text),
  portal_private.staff_help_file_allowed(portal_private.staff_workflow_files,uuid),
  portal_private.staff_workflow_file_commit_scope(uuid,uuid,uuid,uuid,boolean),
  public.portal_staff_workflow_help_v1(uuid,uuid,uuid,uuid),public.portal_staff_workflow_help_count_v1(uuid,uuid),
  public.portal_staff_workflow_help_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_staff_workflow_help_file_prepare_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,text,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_stage_help_list(uuid,uuid,uuid,uuid),portal_private.staff_stage_help_count(uuid,uuid),
  portal_private.staff_stage_help_command(uuid,uuid,uuid,jsonb),
  portal_private.staff_stage_help_prepare(uuid,uuid,uuid,uuid,uuid,text,text,text,text,integer,text),
  public.portal_staff_workflow_help_v1(uuid,uuid,uuid,uuid),public.portal_staff_workflow_help_count_v1(uuid,uuid),
  public.portal_staff_workflow_help_command_v1(uuid,uuid,uuid,jsonb),
  public.portal_staff_workflow_help_file_prepare_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,text,integer,text)
  to authenticated;
reset role;
revoke trigger on portal_private.staff_workflow_steps from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst, 'reload schema';
commit;

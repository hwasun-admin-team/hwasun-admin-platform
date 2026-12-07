begin;

alter table portal_private.staff_duty_requests drop constraint staff_duty_requests_operation_check,
  add constraint staff_duty_requests_operation_check check (operation in (
    'create','complete','edit','addSubtask','renameSubtask','delete','completeSubtask','attachWorkflow',
    'setCalendar','editDetails','setSchedule','setDatePresence','reopen'));

-- Show a reactivation through the same authorized change-history projection.
drop index portal_private.staff_duty_details_history;
create index staff_duty_details_history on portal_private.staff_duty_requests
  (project_id,task_id,((change_details->>'revision')::integer) desc) where operation in ('editDetails','reopen') and changed;
alter policy staff_duty_details_history_read on portal_private.staff_duty_requests using (
  operation in ('editDetails','reopen') and changed and (
    portal_private.access_admin(project_id) or exists (
      select from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(staff_duty_requests.project_id,staff_duty_requests.task_id)
        and t.assignee_id=(select portal_private.foundation_actor()))));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private,public to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_duty_reopen(p_project uuid,p_actor uuid,p_request uuid,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  task portal_private.staff_duty_tasks;
  prior portal_private.staff_duty_requests;
  child_index integer;
  position integer;
  expected_time timestamptz;
  completed_time timestamptz;
  completions jsonb;
  descriptor jsonb;
  fingerprint bytea:=sha256(convert_to(cmd::text,'UTF8'));
  next_revision integer;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or cmd->>'op' is distinct from 'reopen' or
    not portal_private.ops_keys(cmd,array['op','id','childIndex','expectedRevision','expectedCompletedAt']) or
    portal_private.ops_uuid(cmd->'id') is not true or portal_private.ops_integer(cmd->'expectedRevision',1,2147483646) is not true or
    (cmd->'childIndex'='null'::jsonb or portal_private.ops_integer(cmd->'childIndex',0,99)) is not true or
    portal_private.ops_text(cmd->'expectedCompletedAt',40,true) is not true or
    cmd->>'expectedCompletedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception using errcode='22023',message='staff_duty_invalid_command';
  end if;
  begin
    expected_time:=(cmd->>'expectedCompletedAt')::timestamptz;
  exception when datetime_field_overflow or invalid_datetime_format then
    raise exception using errcode='22023',message='staff_duty_invalid_command';
  end;
  select t.* into task from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,(cmd->>'id')::uuid)
    and t.deleted_at is null and t.assignee_id=p_actor;
  if not found then raise exception using errcode='42501',message='staff_duty_task_unavailable'; end if;
  select r.* into prior from portal_private.staff_duty_requests r where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
  if found then
    if prior.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_duty_request_conflict'; end if;
    return jsonb_build_object('id',prior.task_id,'revision',prior.change_details->'revision');
  end if;
  if task.revision<>(cmd->>'expectedRevision')::numeric::integer then
    raise exception using errcode='40001',message='staff_duty_revision_conflict';
  end if;
  child_index:=(cmd->>'childIndex')::numeric::integer;
  completions:=task.completed_subtasks;
  completed_time:=task.completed_at;
  descriptor:=jsonb_build_object('childIndex',child_index,'title',task.title);
  if child_index is not null then
    select (x.n-1)::integer,(x.item->>'completedAt')::timestamptz into position,completed_time
      from jsonb_array_elements(completions) with ordinality x(item,n) where (x.item->>'index')::integer=child_index;
    if found then completions:=completions-position; end if;
    descriptor:=jsonb_build_object('childIndex',child_index,'title',task.structure->'checklist'->child_index->>'title');
  end if;
  -- Older full-task completions did not increase the duty revision. Compare
  -- the selected completion time as well, including PostgreSQL microseconds.
  if completed_time is distinct from expected_time then
    raise exception using errcode='40001',message='staff_duty_completion_changed';
  end if;
  if task.completed_at is not null and task.board_source->'quickPlacement'='true'::jsonb
    and exists(select from portal_private.staff_duty_tasks active
      where (active.project_id,active.assignee_id)=(p_project,p_actor) and active.id<>task.id
        and active.completed_at is null and active.deleted_at is null and active.board_source->'quickPlacement'='true'::jsonb
        and active.board_source->>'taskId'=task.board_source->>'taskId'
        and coalesce(active.board_source->>'itemId','')=coalesce(task.board_source->>'itemId','')) then
    raise exception using errcode='22023',message='staff_duty_reopen_quick_conflict';
  end if;
  -- Closing the evidence archive is a separate, explicit workflow command.
  -- Reopen calendar work without rewriting stages, archive outcomes or approvals.
  update portal_private.staff_duty_tasks t set completed_at=null,completed_by=null,completed_by_name=null,
    completed_subtasks=completions,revision=t.revision+1
    where (t.project_id,t.id,t.assignee_id,t.revision)=(p_project,task.id,p_actor,task.revision) and t.deleted_at is null
    returning t.revision into next_revision;
  if not found then raise exception using errcode='40001',message='staff_duty_revision_conflict'; end if;
  insert into portal_private.staff_duty_requests(project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at,change_details)
    values(p_project,p_actor,p_request,task.id,'reopen',fingerprint,true,statement_timestamp(),jsonb_build_object(
      'actorName',actor.name,'revision',next_revision,
      'before',descriptor||jsonb_build_object('completedAt',completed_time,'parentCompletedAt',task.completed_at),
      'after',descriptor||jsonb_build_object('completedAt',null,'parentCompletedAt',null)));
  return jsonb_build_object('id',task.id,'revision',next_revision);
end;
$$;
revoke all on function portal_private.staff_duty_reopen(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_reopen(uuid,uuid,uuid,jsonb) to authenticated;

do $integrate$
declare edit record; body text;
begin
  for edit in select * from (values
    ('public.portal_staff_duty_command_v1(uuid,uuid,uuid,jsonb)',
      $a$select case when p_command->>'op'='editDetails'$a$,
      $b$select case when p_command->>'op'='reopen' then portal_private.staff_duty_reopen(p_project_id,p_expected_actor_id,p_request_id,p_command)
    when p_command->>'op'='editDetails'$b$),
    ('portal_private.staff_duty_details_history(uuid,uuid,uuid)',
      $a$h.operation='editDetails'$a$,$b$h.operation in ('editDetails','reopen')$b$),
    ('portal_private.staff_map_overview_mode(uuid,uuid,boolean)',
      $a$t.revision duty_revision,c.revision,c.status,c.updated_at$a$,
      $b$t.completed_at work_completed_at,t.revision duty_revision,c.revision,c.status,c.updated_at$b$),
    ('portal_private.staff_map_overview_mode(uuid,uuid,boolean)',
      $a$'completedAt',case when c.status='closed' then c.updated_at end$a$,
      $b$'workCompletedAt',c.work_completed_at,'completedAt',case when c.status='closed' then c.updated_at end$b$)
  ) changes(signature,anchor,replacement) loop
    body:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(body,edit.anchor))<>2 then raise exception 'Unexpected duty reopen dependency: %',edit.signature; end if;
    execute replace(body,edit.anchor,edit.replacement);
  end loop;
end;
$integrate$;
reset role;
revoke create on schema portal_private,public from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

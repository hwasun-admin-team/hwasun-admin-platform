begin;

-- Keep assignments and completion receipts immutable, including tasks completed before linking.
create table portal_private.staff_duty_board_associations (
  project_id uuid not null,
  duty_id uuid not null,
  revision integer not null check (revision > 0),
  actor_id uuid not null references auth.users(id),
  recorded_at timestamptz not null default statement_timestamp(),
  board_revision uuid,
  source jsonb,
  primary key (project_id,duty_id,revision),
  foreign key (project_id,duty_id) references portal_private.staff_duty_tasks(project_id,id),
  foreign key (project_id,board_revision) references portal_private.staff_duty_board_revisions(project_id,revision),
  check ((board_revision is null) = (source is null))
);
alter table portal_private.staff_duty_board_associations enable row level security;
revoke all on portal_private.staff_duty_board_associations from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_duty_board_associations to portal_foundation_executor;
-- Reads are projected only through staff_duty_list after its existing task visibility filter.
create policy association_read on portal_private.staff_duty_board_associations for select to portal_foundation_executor
  using (true);
create policy association_insert on portal_private.staff_duty_board_associations for insert to portal_foundation_executor
  with check (actor_id = (select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private,public to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_duty_board_association_set(
  p_project uuid,p_actor uuid,p_duty uuid,p_task_key text,p_item_key text,p_expected integer
) returns integer language plpgsql volatile security definer set search_path='' set row_security=on as $set$
declare
  actor record;
  duty portal_private.staff_duty_tasks;
  board portal_private.staff_duty_boards;
  previous portal_private.staff_duty_board_associations;
  task jsonb;
  item jsonb;
  source jsonb;
  board_role text;
  result integer;
begin
  -- The project writer lock is shared with assignment and published board saves.
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  select * into duty from portal_private.staff_duty_tasks t where t.project_id=p_project and t.id=p_duty;
  if not found or duty.deleted_at is not null or (duty.assignee_id<>p_actor and not actor.can_manage) then
    raise exception using errcode='42501',message='staff_duty_association_unavailable';
  end if;
  if duty.board_source is not null then
    raise exception using errcode='22023',message='staff_duty_original_source';
  end if;
  if p_expected is null or p_expected < 0 or (p_task_key is null and p_item_key is not null) then
    raise exception using errcode='22023',message='staff_duty_association_invalid';
  end if;
  if p_task_key is not null then
    select * into board from portal_private.staff_duty_boards b where b.project_id=p_project;
    task := portal_private.staff_duty_board_source(board.plan,p_task_key,null);
    item := portal_private.staff_duty_board_source(board.plan,p_task_key,p_item_key);
    board_role := portal_private.staff_duty_board_role(board.plan,portal_private.role_page_role(p_project,duty.assignee_id));
    if task is null or item is null or
      (not actor.can_manage and task->>'roleId' is not null and task->>'roleId' is distinct from board_role) then
      raise exception using errcode='42501',message='staff_duty_association_unavailable';
    end if;
    source := jsonb_build_object('taskId',p_task_key,'itemId',p_item_key,'retrospective',
      jsonb_build_object('title',case when p_item_key is null then task->>'title'
        else (task->>'title') || ' › ' || (item->>'title') end,'domainId',task->>'domainId'));
  end if;

  select * into previous from portal_private.staff_duty_board_associations a
    where a.project_id=p_project and a.duty_id=p_duty order by revision desc limit 1;
  if previous.source->>'taskId' is not distinct from p_task_key
    and previous.source->>'itemId' is not distinct from p_item_key then
    return coalesce(previous.revision,0);
  end if;
  if p_expected <> coalesce(previous.revision,0) then
    raise exception using errcode='40001',message='staff_duty_association_conflict';
  end if;
  result := p_expected+1;
  insert into portal_private.staff_duty_board_associations
    (project_id,duty_id,revision,actor_id,board_revision,source)
    values (p_project,p_duty,result,p_actor,board.revision,source);
  return result;
end;
$set$;

create function public.portal_staff_duty_board_association_set_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_duty_id uuid,p_board_task_id text,p_board_item_id text,p_expected_revision integer
) returns integer language sql volatile security invoker set search_path='' as $api$
  select portal_private.staff_duty_board_association_set(
    p_project_id,p_expected_actor_id,p_duty_id,p_board_task_id,p_board_item_id,p_expected_revision)
$api$;
revoke all on function portal_private.staff_duty_board_association_set(uuid,uuid,uuid,text,text,integer),
  public.portal_staff_duty_board_association_set_v1(uuid,uuid,uuid,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_board_association_set(uuid,uuid,uuid,text,text,integer),
  public.portal_staff_duty_board_association_set_v1(uuid,uuid,uuid,text,text,integer) to authenticated;

do $projection$
declare
  definition text := pg_get_functiondef('portal_private.staff_duty_list(uuid,uuid,text)'::regprocedure);
  marker constant text := $old$case when t.board_source is null then '{}'::jsonb else jsonb_build_object('boardSource',t.board_source) end$old$;
begin
  if cardinality(string_to_array(definition,marker)) <> 2 then raise exception 'Unexpected staff duty list definition'; end if;
  execute replace(definition,marker,$new$
    case when t.board_source is not null then jsonb_build_object('boardSource',t.board_source)
    else coalesce((select jsonb_build_object('boardAssociationRevision',a.revision,'boardSource',a.source)
      from portal_private.staff_duty_board_associations a where a.project_id=t.project_id and a.duty_id=t.id
      order by a.revision desc limit 1),'{}'::jsonb) end$new$);
end;
$projection$;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

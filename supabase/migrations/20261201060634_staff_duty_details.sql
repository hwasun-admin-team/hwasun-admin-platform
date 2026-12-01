begin;

-- A checklist item may override its parent's category. No field is added to legacy rows.
create or replace function portal_private.staff_duty_structure_valid(p_structure jsonb)
returns boolean language sql immutable security invoker set search_path = '' as $structure$
  select case
    when p_structure is null then true
    when jsonb_typeof(p_structure) is distinct from 'object' then false
    when p_structure - array['section','workType','checklist'] <> '{}'::jsonb then false
    when jsonb_typeof(p_structure->'section') is distinct from 'string'
      or char_length(p_structure->>'section') > 100
      or (p_structure->>'section') ~ '^[[:space:]]*$|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]' then false
    when ((p_structure->'workType') = 'null'::jsonb or (p_structure->>'workType') in ('primary','secondary')) is not true then false
    when jsonb_typeof(p_structure->'checklist') is distinct from 'array' then false
    when jsonb_array_length(p_structure->'checklist') > 100 then false
    else not exists (
      select from jsonb_array_elements(p_structure->'checklist') as c(item)
      where case
        when jsonb_typeof(c.item) is distinct from 'object' then true
        else c.item - array['title','workType','section'] <> '{}'::jsonb
          or (c.item ? 'section' and (
            jsonb_typeof(c.item->'section') is distinct from 'string'
            or char_length(c.item->>'section') not between 1 and 100
            or (c.item->>'section') ~ '^[[:space:]]*$|[[:cntrl:]]'
          ))
          or jsonb_typeof(c.item->'title') is distinct from 'string'
          or char_length(c.item->>'title') > 1000
          or (c.item->>'title') ~ '^[[:space:]]*$|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]'
          or ((c.item->'workType') = 'null'::jsonb or (c.item->>'workType') in ('primary','secondary')) is not true
      end
    )
  end;
$structure$;

-- Overrides are assigned through the category-checked edit command. Legacy
-- creation still accepts the checklist shape supported by published clients.
alter policy staff_duty_task_insert on portal_private.staff_duty_tasks
  with check (assigned_by = portal_private.foundation_actor() and completed_at is null
    and not coalesce(structure @? '$.checklist[*].section', false));

alter table portal_private.staff_duty_requests
  drop constraint staff_duty_requests_operation_check,
  add constraint staff_duty_requests_operation_check check (operation in
    ('create','complete','edit','addSubtask','renameSubtask','delete','completeSubtask','attachWorkflow','setCalendar','editDetails'));
grant update (shared_team) on portal_private.staff_duty_tasks to portal_foundation_executor;

create index staff_duty_details_history on portal_private.staff_duty_requests
  (project_id,task_id,((change_details->>'revision')::integer) desc) where operation='editDetails' and changed;
create policy staff_duty_details_history_read on portal_private.staff_duty_requests
  for select to portal_foundation_executor using (
    operation='editDetails' and changed and (
      portal_private.access_admin(project_id) or exists (
        select from portal_private.staff_duty_tasks t where t.project_id=staff_duty_requests.project_id
          and t.id=staff_duty_requests.task_id and t.assignee_id=(select portal_private.foundation_actor())
      )
    )
  );

-- The RPC only permits descriptive corrections to a completed record. It
-- never updates completion, case status, checklist positions or evidence.
create policy staff_duty_completed_details on portal_private.staff_duty_tasks
  for update to portal_foundation_executor
  using (completed_at is not null and deleted_at is null and
    (assignee_id = (select portal_private.foundation_actor()) or portal_private.access_admin(project_id)))
  with check (completed_at is not null and deleted_at is null and
    (assignee_id = (select portal_private.foundation_actor()) or portal_private.access_admin(project_id)));

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Keep the same three default groups as workflowCategoryForTitle for tasks
-- that predate stored categories and do not have a linked procedure.
create function portal_private.staff_duty_default_section(p_title text)
returns text language sql immutable strict security invoker set search_path='' as $$
  select case when p_title ~ '납품|물품[[:space:]]*검수|교구[[:space:]]*검수' then '구매·검수'
    when p_title ~ '행사|발표회|전시회|공개수업' then '행사·홍보' else '공통 업무' end;
$$;
revoke all on function portal_private.staff_duty_default_section(text) from public,anon,authenticated,service_role;

create function portal_private.staff_duty_edit_details(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $details$
declare
  actor record;
  task portal_private.staff_duty_tasks%rowtype;
  prior portal_private.staff_duty_requests%rowtype;
  patch jsonb;
  child_index integer;
  child jsonb;
  content jsonb;
  current_section text;
  next_section text;
  next_title text;
  next_due date;
  next_team text;
  before_value jsonb;
  after_value jsonb;
  fingerprint bytea;
  next_revision integer;
  changed boolean;
  pin_category boolean := false;
begin
  -- This lock also serializes membership changes and the pre-existing RPCs.
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_command->>'op' is distinct from 'editDetails'
     or portal_private.ops_uuid(p_command->'id') is not true
     or portal_private.ops_integer(p_command->'expectedRevision',1,2147483646) is not true
     or (p_command->'childIndex' = 'null'::jsonb or portal_private.ops_integer(p_command->'childIndex',0,99)) is not true then
    raise exception using errcode='22023',message='staff_duty_invalid_command';
  end if;
  child_index := (p_command->>'childIndex')::numeric::integer;
  patch := p_command - array['op','id','expectedRevision','childIndex'];
  if patch = '{}'::jsonb or patch - array['title','section','workType','dueOn','visibility'] <> '{}'::jsonb
     or (child_index is not null and patch ?| array['dueOn','visibility'])
     or (patch ? 'title' and (portal_private.ops_text(patch->'title',1000,true) is not true
       or patch->>'title' ~ '^[[:space:]]*$|\x7f'))
     or (patch ? 'workType' and (patch->'workType' = 'null'::jsonb or patch->>'workType' in ('primary','secondary')) is not true)
     or (patch ? 'visibility' and (patch->>'visibility' in ('private','team')) is not true)
     or (patch ? 'dueOn' and (patch->'dueOn' = 'null'::jsonb or portal_private.ops_date(patch->'dueOn')) is not true)
     or (patch ? 'section' and not (
       (child_index is not null and patch->'section' = 'null'::jsonb)
       or (portal_private.ops_text(patch->'section',100,true) is true and patch->>'section' !~ '^[[:space:]]*$|[[:cntrl:]]')
     )) then
    raise exception using errcode='22023',message='staff_duty_invalid_command';
  end if;

  select * into task from portal_private.staff_duty_tasks t
    where t.project_id=p_project and t.id=(p_command->>'id')::uuid;
  if not found or (task.assignee_id <> p_actor and not actor.can_manage) then
    raise exception using errcode='42501',message='staff_duty_task_unavailable';
  end if;
  fingerprint := sha256(convert_to(p_command::text,'UTF8'));
  select * into prior from portal_private.staff_duty_requests r
    where r.project_id=p_project and r.actor_id=p_actor and r.request_id=p_request;
  if found then
    if prior.command_hash <> fingerprint then
      raise exception using errcode='40001',message='staff_duty_request_conflict';
    end if;
    return jsonb_build_object('id',prior.task_id,'revision',prior.change_details->'revision');
  end if;
  if task.deleted_at is not null then
    raise exception using errcode='42501',message='staff_duty_task_unavailable';
  end if;
  if task.revision <> (p_command->>'expectedRevision')::numeric::integer then
    raise exception using errcode='40001',message='staff_duty_revision_conflict';
  end if;
  if task.completed_at is not null and patch ?| array['dueOn','visibility'] then
    raise exception using errcode='22023',message='staff_duty_already_completed';
  end if;

  content := task.structure;
  next_title := task.title;
  next_due := task.due_on;
  next_team := task.shared_team;
  if child_index is not null then
    child := content->'checklist'->child_index;
    if child is null then
      raise exception using errcode='22023',message='staff_duty_invalid_structure';
    end if;
    current_section := child->>'section';
    before_value := child || jsonb_build_object('childIndex',child_index);
  else
    current_section := content->>'section';
    before_value := jsonb_build_object('title',task.title,'dueOn',task.due_on,'section',current_section,
      'workType',content->'workType','sharedTeam',task.shared_team,'childIndex',null);
  end if;
  next_section := patch->>'section';
  if next_section is not null and next_section is distinct from current_section
     and next_section not in ('기타','구매·검수','행사·홍보','공통 업무')
     and not exists (select from portal_private.staff_workflow_procedures p
       where p.project_id=p_project and p.section=next_section) then
    raise exception using errcode='22023',message='staff_duty_section_unavailable';
  end if;

  if child_index is not null then
    if patch ? 'title' then child := jsonb_set(child,'{title}',to_jsonb(btrim(patch->>'title'))); end if;
    if patch ? 'workType' then child := jsonb_set(child,'{workType}',patch->'workType'); end if;
    if patch ? 'section' then
      child := case when next_section is null then child - 'section' else jsonb_set(child,'{section}',to_jsonb(next_section)) end;
    end if;
    content := jsonb_set(content,array['checklist',child_index::text],child);
    after_value := child || jsonb_build_object('childIndex',child_index);
  else
    if patch ? 'title' then next_title := btrim(patch->>'title'); end if;
    if patch ? 'dueOn' then next_due := (patch->>'dueOn')::date; end if;
    if next_due < (task.calendar->>'startOn')::date then
      raise exception using errcode='22023',message='staff_duty_calendar_range_invalid';
    end if;
    if patch ? 'visibility' then
      if patch->>'visibility' = 'team' then
        select p.team into next_team from portal_private.staff_duty_people(p_project,task.assignee_id) p;
        if next_team is null then
          raise exception using errcode='22023',message='staff_duty_team_unavailable';
        end if;
      else
        next_team := null;
      end if;
    end if;
    if content is null and patch ? 'title' and not (patch ? 'section' or patch->>'workType' is not null)
       and (char_length(next_title)>200 or next_title ~ '[[:cntrl:]]') then
      raise exception using errcode='22023',message='staff_duty_invalid_command';
    end if;
    if content is null and (patch ? 'section' or patch->>'workType' is not null or next_title<>task.title) then
      -- Old unstructured tasks keep their effective category when the
      -- operator edits only the work type or the words used to infer it.
      if next_section is null then
        select coalesce(c.attached_section,c.template_section,case c.category
          when 'inspection' then '구매·검수' when 'event' then '행사·홍보' else '공통 업무' end)
          into next_section from portal_private.staff_workflow_cases c
          where c.project_id=p_project and c.id=task.id;
        if next_section is null then
          next_section := portal_private.staff_duty_default_section(task.title);
          pin_category := next_section <> portal_private.staff_duty_default_section(next_title);
        end if;
      end if;
      if patch ? 'section' or patch->>'workType' is not null or pin_category then
        content := jsonb_build_object('section',next_section,'workType',null,'checklist','[]'::jsonb);
      end if;
    end if;
    if patch ? 'section' then content := jsonb_set(content,'{section}',patch->'section'); end if;
    if patch ? 'workType' then content := jsonb_set(content,'{workType}',patch->'workType'); end if;
    after_value := jsonb_build_object('title',next_title,'dueOn',next_due,'section',content->>'section',
      'workType',content->'workType','sharedTeam',next_team,'childIndex',null);
  end if;

  changed := before_value is distinct from after_value;
  next_revision := task.revision;
  if changed then
    update portal_private.staff_duty_tasks t
      set title=next_title,due_on=next_due,shared_team=next_team,structure=content,revision=t.revision+1
      where t.project_id=p_project and t.id=task.id and t.revision=task.revision and t.deleted_at is null
      returning t.revision into next_revision;
    if not found then
      raise exception using errcode='40001',message='staff_duty_revision_conflict';
    end if;
  end if;
  insert into portal_private.staff_duty_requests
    (project_id,actor_id,request_id,task_id,operation,command_hash,changed,recorded_at,change_details)
    values (p_project,p_actor,p_request,task.id,'editDetails',fingerprint,changed,statement_timestamp(),
      jsonb_build_object('actorName',actor.name,'before',before_value,'after',after_value,'revision',next_revision));
  return jsonb_build_object('id',task.id,'revision',next_revision);
end;
$details$;

revoke all on function portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb) to authenticated;

create or replace function public.portal_staff_duty_command_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb
) returns jsonb language sql volatile security invoker set search_path='' as $api$
  select case when p_command->>'op'='editDetails'
    then portal_private.staff_duty_edit_details(p_project_id,p_expected_actor_id,p_request_id,p_command)
    when p_command->>'op' in ('edit','addSubtask','renameSubtask','delete','completeSubtask','setCalendar')
    then portal_private.staff_duty_calendar_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
    else portal_private.staff_duty_command(p_project_id,p_expected_actor_id,p_request_id,p_command)
  end;
$api$;

create function portal_private.staff_duty_details_history(p_project uuid,p_actor uuid,p_duty uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $history$
declare
  actor record;
  entries jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if not exists (
    select from portal_private.staff_duty_tasks t where t.project_id=p_project and t.id=p_duty
      and t.deleted_at is null and (t.assignee_id=p_actor or actor.can_manage)
  ) then
    raise exception using errcode='42501',message='staff_duty_task_unavailable';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'actorName',r.change_details->'actorName','recordedAt',r.recorded_at,'revision',r.revision,
    'before',r.change_details->'before','after',r.change_details->'after'
  ) order by r.revision desc),'[]'::jsonb) into entries from (
    select h.change_details,h.recorded_at,(h.change_details->>'revision')::integer as revision
      from portal_private.staff_duty_requests h
      where h.project_id=p_project and h.task_id=p_duty and h.operation='editDetails' and h.changed
      order by (h.change_details->>'revision')::integer desc limit 20
  ) r;
  return jsonb_build_object('entries',entries);
end;
$history$;
create function public.portal_staff_duty_details_history_v1(p_project_id uuid,p_expected_actor_id uuid,p_duty_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_duty_details_history(p_project_id,p_expected_actor_id,p_duty_id);
$$;
revoke all on function portal_private.staff_duty_details_history(uuid,uuid,uuid),
  public.portal_staff_duty_details_history_v1(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_details_history(uuid,uuid,uuid),
  public.portal_staff_duty_details_history_v1(uuid,uuid,uuid) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

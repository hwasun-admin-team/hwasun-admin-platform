begin;

-- The duty owns the plan. A workflow keeps its existing expenditure classification
-- and an actual purchase continues to override that classification.
alter table portal_private.staff_duty_tasks
  add column planning jsonb not null default '{}' check (jsonb_typeof(planning)='object'),
  add column standalone_expenditure boolean;
grant update(planning,standalone_expenditure) on portal_private.staff_duty_tasks to portal_foundation_executor;
grant trigger on portal_private.staff_workflow_cases to portal_foundation_executor;
grant trigger on portal_private.staff_purchase_executions to portal_foundation_executor;

do $times$
declare body text:=pg_get_functiondef('portal_private.staff_duty_calendar_valid(jsonb)'::regprocedure);
  anchor text:=$a$p_calendar - array['startOn','importance','color','recurring','defaultColor','repeat'] = '{}'::jsonb$a$;
begin
  if cardinality(string_to_array(body,anchor))<>2 then raise exception 'Unexpected calendar validator'; end if;
  execute replace(body,anchor,$b$p_calendar - array['startOn','importance','color','recurring','defaultColor','repeat','startTime','endTime'] = '{}'::jsonb
      and (p_calendar->>'startTime' is null or p_calendar->>'startTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
      and (p_calendar->>'endTime' is null or p_calendar->>'endTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')$b$);
end;
$times$;

alter table portal_private.staff_duty_tasks add constraint staff_duty_calendar_time_range check (
  calendar->>'startTime' is null or calendar->>'endTime' is null or calendar->>'startTime' <= calendar->>'endTime'
  or coalesce((calendar->>'startOn')::date < due_on,false));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private,public to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_duty_metadata_valid(m jsonb) returns boolean language sql immutable
security invoker set search_path='' as $$
  select (portal_private.ops_keys(m,array['leadTeam','expenditure','budgetSource','paymentMethod','amount','memo'])
    and (m->'leadTeam'='null'::jsonb or m->>'leadTeam' in ('교육팀','행정팀'))
    and jsonb_typeof(m->'expenditure') in ('null','boolean')
    and (m->'budgetSource'='null'::jsonb or m->>'budgetSource' in ('교육청','지자체'))
    and (m->'paymentMethod'='null'::jsonb or m->>'paymentMethod' in ('카드','계좌이체'))
    and (m->'amount'='null'::jsonb or portal_private.ops_integer(m->'amount',0,9007199254740991))
    and (m->'expenditure'='true'::jsonb or (m->'budgetSource'='null'::jsonb and m->'paymentMethod'='null'::jsonb and m->'amount'='null'::jsonb))
    and portal_private.ops_text(m->'memo',2000,false) and m->>'memo' !~ '\x7f') is true;
$$;

create function portal_private.staff_duty_metadata(t portal_private.staff_duty_tasks) returns jsonb language sql stable
security invoker set search_path='' set row_security=on as $$
  select jsonb_build_object('leadTeam',t.planning->'leadTeam','memo',coalesce(t.planning->>'memo',''),'expenditure',expense,
    'budgetSource',case when expense then t.planning->'budgetSource' end,
    'paymentMethod',case when expense then t.planning->'paymentMethod' end,
    'amount',case when expense then t.planning->'amount' end)
  from (select case when exists(select from portal_private.staff_purchase_executions x
      where (x.project_id,x.case_id)=(t.project_id,t.id) and x.state<>'cancelled') then true
    else coalesce(t.standalone_expenditure,(select c.expenditure from portal_private.staff_workflow_cases c
      where (c.project_id,c.id)=(t.project_id,t.id))) end expense) classification;
$$;

-- Move the standalone flag to the canonical case on attachment, including
-- attachments created by older clients and registrations from map templates.
create function portal_private.staff_duty_attach_expenditure() returns trigger language plpgsql
security invoker set search_path='' set row_security=on as $$
declare planned boolean;
begin
  select t.standalone_expenditure into planned from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(new.project_id,new.id);
  if planned is not null then
    new.expenditure:=planned;
    update portal_private.staff_duty_tasks set standalone_expenditure=null where (project_id,id)=(new.project_id,new.id);
  end if;
  return new;
end;
$$;
create trigger staff_duty_attach_expenditure before insert on portal_private.staff_workflow_cases
  for each row execute function portal_private.staff_duty_attach_expenditure();

-- Linking and cancelling a real purchase changes what an already-open editor
-- can write. A cancellation reverting to unclassified/no expense also drops
-- the inactive planned payment fields so a later link cannot resurrect them.
create function portal_private.staff_duty_purchase_metadata_changed() returns trigger language plpgsql
security invoker set search_path='' set row_security=on as $$
begin
  if tg_op='UPDATE' and (old.state='cancelled')=(new.state='cancelled') then return new; end if;
  update portal_private.staff_duty_tasks t set revision=t.revision+1,planning=case
    when new.state='cancelled' and not exists(select from portal_private.staff_workflow_cases c
      where (c.project_id,c.id)=(new.project_id,new.case_id) and c.expenditure is true)
    then t.planning-array['budgetSource','paymentMethod','amount'] else t.planning end
    where (t.project_id,t.id)=(new.project_id,new.case_id);
  return new;
end;
$$;
create trigger staff_duty_purchase_metadata_changed after insert or update of state on portal_private.staff_purchase_executions
  for each row execute function portal_private.staff_duty_purchase_metadata_changed();

create function portal_private.staff_duty_merge_calendar(previous jsonb, desired jsonb) returns jsonb language plpgsql immutable
security invoker set search_path='' as $$
declare result jsonb:=desired; k text;
begin
  foreach k in array array['defaultColor','startTime','endTime'] loop
    if previous ? k and not (desired ? k) then
      result:=jsonb_set(result,array[k],previous->k);
    end if;
  end loop;
  if result ? 'defaultColor' then result:=jsonb_set(result,'{defaultColor}',to_jsonb(upper(result->>'defaultColor'))); end if;
  return jsonb_set(result,'{color}',coalesce(to_jsonb(upper(result->>'color')),'null'::jsonb));
end;
$$;
revoke all on function portal_private.staff_duty_metadata_valid(jsonb),portal_private.staff_duty_metadata(portal_private.staff_duty_tasks),
  portal_private.staff_duty_attach_expenditure(),portal_private.staff_duty_purchase_metadata_changed(),
  portal_private.staff_duty_merge_calendar(jsonb,jsonb) from public,anon,authenticated,service_role;

do $integrate$
declare edit record; body text;
begin
  for edit in select * from (values
    ('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)',
      $a$    if not portal_private.ops_keys(p_command,array['op','title','assigneeId','dueOn','visibility'] ||$a$,
      $b$    if p_command ? 'metadata' and not portal_private.staff_duty_metadata_valid(p_command->'metadata') then
      raise exception using errcode='22023',message='staff_duty_invalid_metadata';
    end if;
    if not portal_private.ops_keys(p_command,array['op','title','assigneeId','dueOn','visibility'] ||
      case when p_command ? 'metadata' then array['metadata'] else array[]::text[] end ||$b$),
    ('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)',
      $a$      board_source,date_presence$a$,$b$      planning,standalone_expenditure,board_source,date_presence$b$),
    ('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)',
      $a$p_command->'structure',calendar_settings,board_link,$a$,
      $b$p_command->'structure',calendar_settings,coalesce((p_command->'metadata')-'expenditure','{}'::jsonb),
      (p_command->'metadata'->>'expenditure')::boolean,board_link,$b$),
    ('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)',
      $a$        changed := portal_private.staff_duty_write_date_presence(linked_task$a$,
      $b$        if p_command ? 'metadata' and p_command->'metadata' is distinct from portal_private.staff_duty_metadata(linked_task) then
          raise exception using errcode='40001',message='staff_duty_revision_conflict';
        end if;
        changed := portal_private.staff_duty_write_date_presence(linked_task$b$),
    ('portal_private.staff_duty_list(uuid,uuid,text)',
      $a$'completedSubtasks',t.completed_subtasks$a$,
      $b$'completedSubtasks',t.completed_subtasks,'metadata',portal_private.staff_duty_metadata(t),'purchaseLinked',exists(
        select from portal_private.staff_purchase_executions x where (x.project_id,x.case_id)=(t.project_id,t.id) and x.state<>'cancelled')$b$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
      $a$if source_id is not null then
      update portal_private.staff_workflow_cases c set expenditure$a$,
      $b$if source_id is not null and not (task ? 'metadata') then
      update portal_private.staff_workflow_cases c set expenditure$b$),
    ('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)',
      $a$      update portal_private.staff_workflow_cases set expenditure=(p_command->>'expenditure')::boolean$a$,
      $b$      if exists(select from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,target)
          and c.expenditure is distinct from (p_command->>'expenditure')::boolean) then
        update portal_private.staff_duty_tasks t set revision=t.revision+1,planning=case when p_command->'expenditure'='true'::jsonb then t.planning
          else t.planning-array['budgetSource','paymentMethod','amount'] end where (t.project_id,t.id)=(p_project,target);
      end if;
      update portal_private.staff_workflow_cases set expenditure=(p_command->>'expenditure')::boolean$b$),
    ('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)',
      $a$    if calendar_settings ? 'defaultColor' then$a$,
      $b$    calendar_settings:=portal_private.staff_duty_merge_calendar(task.calendar,calendar_settings);
    if calendar_settings ? 'defaultColor' then$b$),
    ('portal_private.staff_map_register(uuid,uuid,uuid,text[],text,date,jsonb)',
      $a$    target:=(portal_private.staff_duty_command$a$,
      $b$    if n->>'node_kind'='duty' then
      task:=task||jsonb_build_object('metadata',portal_private.staff_duty_metadata(source));
      if source.calendar ? 'defaultColor' then task:=jsonb_set(task,'{calendar,defaultColor}',source.calendar->'defaultColor'); end if;
    end if;
    target:=(portal_private.staff_duty_command$b$),
    ('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)',
      $a$  pin_category boolean := false;$a$,
      $b$  pin_category boolean := false;
  next_cal jsonb;
  original_meta jsonb;
  next_meta jsonb;
  case_rev integer;
  case_state text;$b$),
    ('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)',
      $a$patch - array['title','section','workType','dueOn','visibility']$a$,
      $b$patch - array['title','section','workType','dueOn','visibility','metadata','calendar','schedule']$b$),
    ('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)',
      $a$or (child_index is not null and patch ?| array['dueOn','visibility'])$a$,
      $b$or (child_index is not null and patch ?| array['dueOn','visibility','metadata','calendar'])
     or (patch ? 'schedule' and (child_index is null or not portal_private.staff_duty_date_plan_valid(patch->'schedule')))
     or (patch ? 'calendar' and (jsonb_typeof(patch->'calendar') is distinct from 'object' or not portal_private.staff_duty_calendar_valid(patch->'calendar')))$b$),
    ('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)',
      $a$  if task.completed_at is not null and patch ?| array['dueOn','visibility'] then$a$,
      $b$  if patch ? 'metadata' and not portal_private.staff_duty_metadata_valid(patch->'metadata') then
    raise exception using errcode='22023',message='staff_duty_invalid_metadata';
  end if;
  next_cal:=case when patch ? 'calendar' then portal_private.staff_duty_merge_calendar(task.calendar,patch->'calendar') else task.calendar end;
  if task.completed_at is not null and patch ?| array['dueOn','visibility','calendar','schedule'] then$b$),
    ('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)',
      $a$    content := jsonb_set(content,array['checklist',child_index::text],child);$a$,
      $b$    if patch ? 'schedule' then
      if exists(select from jsonb_array_elements(task.completed_subtasks) e where (e->>'index')::integer=child_index) then
        raise exception using errcode='22023',message='staff_duty_subtask_completed';
      end if;
      child:=jsonb_set(child,'{schedule}',patch->'schedule');
    end if;
    content := jsonb_set(content,array['checklist',child_index::text],child);$b$),
    ('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)',
      $a$    if next_due < (task.calendar->>'startOn')::date then$a$,
      $b$    if patch ? 'calendar' and next_cal->'recurring'='true'::jsonb and not (next_cal ? 'repeat')
       and task.calendar ? 'repeat' and (next_due is not null or next_cal->>'startOn' is not null) then
      next_cal:=jsonb_set(next_cal,'{repeat}',task.calendar->'repeat');
    end if;
    if next_due < (next_cal->>'startOn')::date then$b$),
    ('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)',
      $a$  changed := before_value is distinct from after_value;$a$,
      $b$  if patch ? 'metadata' then
    original_meta:=portal_private.staff_duty_metadata(task);
    next_meta:=patch->'metadata';
    select c.revision,c.status into case_rev,case_state from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,task.id);
    if next_meta-array['leadTeam','memo'] is distinct from original_meta-array['leadTeam','memo'] and (task.completed_at is not null or case_state='closed') then
      raise exception using errcode='22023',message='staff_duty_already_completed';
    end if;
    before_value:=before_value||jsonb_build_object('metadata',original_meta);
    after_value:=after_value||jsonb_build_object('metadata',next_meta);
  end if;
  if patch ? 'calendar' then
    before_value:=before_value||jsonb_build_object('calendar',task.calendar);
    after_value:=after_value||jsonb_build_object('calendar',next_cal);
  end if;
  changed := before_value is distinct from after_value;$b$),
    ('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)',
      $a$  if changed then
    update portal_private.staff_duty_tasks t$a$,
      $b$  if changed then
    if case_rev is not null and next_meta->'expenditure' is distinct from original_meta->'expenditure' then
      perform portal_private.staff_workflow_command(p_project,p_actor,gen_random_uuid(),jsonb_build_object(
        'op','setExpenditure','id',task.id,'expectedRevision',case_rev,'expenditure',next_meta->'expenditure'));
      select t.revision into task.revision from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,task.id);
    end if;
    update portal_private.staff_duty_tasks t$b$),
    ('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)',
      $a$set title=next_title,due_on=next_due,shared_team=next_team,structure=content,revision=t.revision+1$a$,
      $b$set title=next_title,due_on=next_due,shared_team=next_team,structure=content,calendar=next_cal,revision=t.revision+1,
        planning=case when next_meta is not null then next_meta-'expenditure' else t.planning end,
        standalone_expenditure=case when next_meta is not null and case_rev is null then (next_meta->>'expenditure')::boolean
          else t.standalone_expenditure end$b$)
  ) edits(signature,anchor,replacement) loop
    body:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(body,edit.anchor))<>2 then raise exception 'Unexpected calendar metadata dependency: % / %',edit.signature,edit.anchor; end if;
    execute replace(body,edit.anchor,edit.replacement);
  end loop;
end;
$integrate$;

reset role;
revoke trigger on portal_private.staff_workflow_cases from portal_foundation_executor;
revoke trigger on portal_private.staff_purchase_executions from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

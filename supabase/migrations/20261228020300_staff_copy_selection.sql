begin;

-- Keep the existing non-login, RLS-constrained workflow executor. Preserve
-- membership options for environments where this role has already been set up.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('calendar_copy_selection.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('calendar_copy_selection.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- Keep the v1 command and project lock. The optional selection is part of
-- the original request hash, including the exact file placements and dates.
-- Older clients retain the canonical server-selected material behavior.
do $copy$
declare
  body text:=replace(pg_get_functiondef(
    'portal_private.staff_calendar_copy(uuid,uuid,uuid,uuid,integer,jsonb)'::regprocedure
  ), E'\r\n', E'\n');
  edit record;
begin
  for edit in select * from (values
    ($old$  refs jsonb:='[]'::jsonb;$old$,
     $new$  refs jsonb:='[]'::jsonb;
  selection jsonb:=cmd->'copySelection';
  materials jsonb:=selection->'materials';
  dates jsonb:=selection->'dates';
  matched integer:=0;
  clean jsonb:=cmd-'copySelection';$new$),
    ($old$  saved:=public.portal_staff_workflow_command_v1(p_project,p_actor,p_request,cmd);$old$,
     $new$  if selection is not null then
    if jsonb_typeof(selection) is distinct from 'object'
      or (selection - array['materials','dates','dutyRevision']) <> '{}'::jsonb
      or (materials is not null and jsonb_typeof(materials) is distinct from 'array')
      or (dates is not null and jsonb_typeof(dates) is distinct from 'array') then
      raise exception using errcode='22023',message='staff_workflow_invalid_command';
    end if;
    if selection ? 'dutyRevision' and not exists(
      select from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,p_source)
        and to_jsonb(t.revision)=selection->'dutyRevision'
    ) then
      raise exception using errcode='40001',message='staff_workflow_revision_conflict';
    end if;
  end if;
  if dates is not null then
    -- Self-only scheduling. No recipient, shared files, override, status or
    -- link may be supplied. The existing atomic creation procedure checks
    -- each step/DOT against the new timeline before committing the receipt.
    if jsonb_array_length(dates) not between 1 and 600
      or portal_private.ops_date(task->'dueOn') is not true
      or exists(select from jsonb_array_elements(dates) d where
        portal_private.ops_keys(d,array['stepKey','dotKey','occurrenceOn','startOn','dueOn','assigneeId','note']) is not true
        or d->'assigneeId' is distinct from 'null'::jsonb
        or d->'occurrenceOn' is distinct from 'null'::jsonb
        or d->>'note' is distinct from ''
        or portal_private.ops_date(d->'startOn') is not true
        or portal_private.ops_date(d->'dueOn') is not true
        or (d->>'startOn')<coalesce(task#>>'{calendar,startOn}',task->>'dueOn')
        or (d->>'dueOn')>(task->>'dueOn') or (d->>'startOn')>(d->>'dueOn'))
      or exists(select from jsonb_array_elements(dates) d
        group by d->>'stepKey', d->>'dotKey' having count(*)>1) then
      raise exception using errcode='22023',message='staff_dot_plan_invalid';
    end if;
    saved:=portal_private.staff_workflow_create_with_dot_plans(p_project,p_actor,p_request,
      clean||jsonb_build_object('dotPlans',dates));
  else
    saved:=public.portal_staff_workflow_command_v1(p_project,p_actor,p_request,clean);
  end if;$new$),
    ($old$  loop
    if placement.dot_key is not null then$old$,
     $new$        and (materials is null or jsonb_build_object(
          'stepKey',a.step_key,'dotKey',a.dot_key,'sourceCaseId',a.source_id,'fileId',a.file_id
        ) in (select value from jsonb_array_elements(materials)))
  loop
    matched:=matched+1;
    if placement.dot_key is not null then$new$),
    ($old$  if jsonb_array_length(refs)>0 then$old$,
     $new$  -- Zero partial successes for stale, duplicate or unauthorized references.
  if materials is not null and matched<>jsonb_array_length(materials) then
    raise exception using errcode='22023',message='staff_duty_reference_selection_changed';
  end if;
  if jsonb_array_length(refs)>0 then$new$)
  ) anchors(needle,replacement) loop
    if cardinality(string_to_array(body,edit.needle))<>2 then
      raise exception 'Unexpected staff_calendar_copy definition';
    end if;
    body:=replace(body,edit.needle,edit.replacement);
  end loop;
  execute body;
end;
$copy$;

reset role;
do $leave$
begin
  if current_setting('calendar_copy_selection.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('calendar_copy_selection.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('calendar_copy_selection.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
commit;

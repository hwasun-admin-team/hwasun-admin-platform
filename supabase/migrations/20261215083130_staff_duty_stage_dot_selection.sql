begin;

-- Keep the existing RPC, grants, receipt hash and actor/revision locks.
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create or replace function portal_private.staff_duty_share(p_project uuid,p_actor uuid,p_request uuid,cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record; recipient record; task portal_private.staff_duty_tasks;
  workflow portal_private.staff_workflow_cases; prior portal_private.staff_workflow_flow_receipts;
  stage portal_private.staff_workflow_steps; plan portal_private.staff_workflow_dot_plans;
  target uuid; scope_ text:=cmd->>'scope'; note_ text:=btrim(cmd->>'note');
  step_ text; dot_ jsonb; day_ date; handoff_note text;
  stage_dots jsonb; selected_keys jsonb;
  keys text[]:=array['scope','dutyId','expectedRevision','recipientId','note'];
  fingerprint bytea:=sha256(convert_to(jsonb_build_array('dutyShare',cmd)::text,'UTF8'));
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  keys:=keys||case scope_
    when 'whole' then '{}'::text[]
    when 'stages' then array['workflowRevision','stageKeys','assignUnowned','occurrenceOn']
    when 'dot' then array['workflowRevision','stepKey','dotKey','planRevision','occurrenceOn'] end;
  if scope_='stages' and cmd ? 'stageDotKeys' then keys:=array_append(keys,'stageDotKeys'); end if;
  if p_request is null or scope_ is null or scope_ not in ('whole','stages','dot')
    or not portal_private.ops_keys(cmd,keys) or not (cmd ?& keys)
    or portal_private.ops_uuid(cmd->'dutyId') is not true or portal_private.ops_uuid(cmd->'recipientId') is not true
    or portal_private.ops_integer(cmd->'expectedRevision',1,2147483646) is not true
    or portal_private.ops_text(cmd->'note',2000) is not true then
    raise exception using errcode='22023',message='staff_duty_share_invalid';
  end if;
  target:=(cmd->>'dutyId')::uuid;
  select * into task from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(p_project,target) and t.deleted_at is null;
  if not found or (task.assignee_id<>p_actor and not actor.can_manage) then
    raise exception using errcode='42501',message='staff_duty_share_unavailable';
  end if;
  select * into recipient from portal_private.staff_duty_people(p_project,(cmd->>'recipientId')::uuid) p
    where p.id not in (p_actor,task.assignee_id) and (actor.can_manage or p.team=actor.team);
  if not found then raise exception using errcode='42501',message='staff_duty_share_recipient'; end if;

  select * into prior from portal_private.staff_workflow_flow_receipts r
    where (r.project_id,r.actor_id,r.request_id)=(p_project,p_actor,p_request);
  if found then
    if prior.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return jsonb_build_object('id',prior.result_id);
  end if;
  if task.revision<>(cmd->>'expectedRevision')::integer then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;

  if scope_='whole' then
    insert into portal_private.staff_duty_coassignees(project_id,duty_id,user_id,display_name)
      values(p_project,target,recipient.id,recipient.name) on conflict do nothing;
  else
    if portal_private.ops_integer(cmd->'workflowRevision',1,2147483646) is not true
      or (cmd->'occurrenceOn'<>'null' and portal_private.ops_date(cmd->'occurrenceOn') is not true) then
      raise exception using errcode='22023',message='staff_duty_share_invalid';
    end if;
    select * into workflow from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,target);
    if not found or workflow.status<>'open' or task.completed_at is not null then
      raise exception using errcode='22023',message='staff_dot_plan_locked';
    end if;
    if workflow.revision<>(cmd->>'workflowRevision')::integer then
      raise exception using errcode='40001',message='staff_workflow_revision_conflict';
    end if;
    if scope_='stages' then
      if jsonb_typeof(cmd->'stageKeys') is distinct from 'array' or jsonb_typeof(cmd->'assignUnowned') is distinct from 'boolean' then
        raise exception using errcode='22023',message='staff_duty_share_invalid';
      end if;
      if jsonb_array_length(cmd->'stageKeys') not between 1 and 30 or exists(
        select from jsonb_array_elements(cmd->'stageKeys') k where portal_private.ops_text(k,64,true) is not true
      ) then raise exception using errcode='22023',message='staff_duty_share_invalid'; end if;
      -- A missing or extra stage must never silently broaden the selection.
      if cmd ? 'stageDotKeys' and (
        jsonb_array_length(cmd->'stageKeys')<>(select count(distinct k) from jsonb_array_elements_text(cmd->'stageKeys') k)
        or not portal_private.ops_keys(cmd->'stageDotKeys',array(select jsonb_array_elements_text(cmd->'stageKeys')))
      ) then raise exception using errcode='22023',message='staff_duty_share_invalid'; end if;
    elsif portal_private.ops_text(cmd->'stepKey',64,true) is not true or portal_private.ops_text(cmd->'dotKey',64,true) is not true
      or portal_private.ops_integer(cmd->'planRevision',0,2147483646) is not true then
      raise exception using errcode='22023',message='staff_duty_share_invalid';
    end if;

    for step_ in select distinct jsonb_array_elements_text(case when scope_='stages' then cmd->'stageKeys' else jsonb_build_array(cmd->'stepKey') end) loop
      select * into stage from portal_private.staff_workflow_steps s
        where (s.project_id,s.case_id,s.step_key)=(p_project,target,step_) and s.status not in ('skipped','not_applicable');
      if not found then raise exception using errcode='22023',message='staff_workflow_invalid_step'; end if;
      stage_dots:=coalesce(stage.timeline->'subtasks','[]'::jsonb);
      if scope_='stages' then
        if cmd ? 'stageDotKeys' then
          selected_keys:=cmd->'stageDotKeys'->step_;
          if jsonb_typeof(selected_keys) is distinct from 'array' then
            raise exception using errcode='22023',message='staff_workflow_invalid_dot';
          end if;
          if jsonb_array_length(selected_keys)>20 or (selected_keys='[]' and stage_dots<>'[]') then
            raise exception using errcode='22023',message='staff_workflow_invalid_dot';
          end if;
          -- Read the canonical titles in timeline order. Membership matches only
          -- string keys, once per DOT, so a count mismatch rejects unknown keys,
          -- duplicates and non-string entries. Reuse this subset for assignments.
          select coalesce(jsonb_agg(d order by ord),'[]'::jsonb),
            concat_ws(E'\n\n',nullif(note_,''),'점 업무 · '||string_agg(d->>'title',', ' order by ord))
            into stage_dots,handoff_note
            from jsonb_array_elements(stage_dots) with ordinality x(d,ord)
            where selected_keys ? (d->>'key');
          if jsonb_array_length(stage_dots)<>jsonb_array_length(selected_keys) then
            raise exception using errcode='22023',message='staff_workflow_invalid_dot';
          end if;
          if char_length(handoff_note)>2000 then
            raise exception using errcode='22023',message='staff_duty_share_note_too_long';
          end if;
        else
          -- Existing clients send only stageKeys and expect all DOTs.
          select left(concat_ws(E'\n\n',nullif(left(note_,1200),''),
            '점 업무 · '||string_agg(left(d->>'title',100),', ' order by ord)),2000)
            into handoff_note from jsonb_array_elements(stage_dots) with ordinality x(d,ord);
        end if;
        perform portal_private.staff_workflow_flow_command(p_project,p_actor,gen_random_uuid(),jsonb_build_object(
          'op','send','caseId',target,'stepKey',step_,'recipientId',recipient.id,'note',handoff_note));
        if cmd->'assignUnowned'='false' then continue; end if;
      elsif not exists(select from jsonb_array_elements(stage_dots) d where d->>'key'=cmd->>'dotKey') then
        raise exception using errcode='22023',message='staff_workflow_invalid_dot';
      end if;

      for dot_ in select d from jsonb_array_elements(stage_dots) d
        where scope_='stages' or d->>'key'=cmd->>'dotKey' loop
        day_:=case when coalesce(dot_->>'recurrence','once')='repeat'
          or coalesce(task.calendar->>'repeat','none')<>'none' then (cmd->>'occurrenceOn')::date end;
        select * into plan from portal_private.staff_workflow_dot_plans p
          where (p.project_id,p.case_id,p.step_key,p.dot_key)=(p_project,target,step_,dot_->>'key')
            and p.occurrence_on is not distinct from day_;
        if scope_='dot' and (day_ is distinct from (cmd->>'occurrenceOn')::date
          or coalesce(plan.revision,0)<>(cmd->>'planRevision')::integer) then
          raise exception using errcode='40001',message='staff_workflow_revision_conflict';
        end if;
        if (day_ is null and dot_->'done'='true') or coalesce(plan.occurrence_done,false) then
          if scope_='dot' then raise exception using errcode='22023',message='staff_duty_share_dot_done'; end if;
          continue;
        end if;
        if scope_='stages' and plan.assignee_id is not null then continue; end if;
        perform portal_private.staff_dot_plan_change(p_project,p_actor,gen_random_uuid(),jsonb_build_object(
          'op','save','caseId',target,'stepKey',step_,'dotKey',dot_->>'key','assigneeId',recipient.id,
          'occurrenceOn',day_,'expectedRevision',coalesce(plan.revision,0),
          'startOn',case when plan.id is null then day_ else plan.start_on end,
          'dueOn',case when plan.id is null then day_ else plan.due_on end,
          'note',coalesce(nullif(note_,''),case when plan.assignee_id=recipient.id then nullif(plan.note,'') end,'이 점 업무를 맡아 주세요.'),
          'sharedFileIds',case when plan.assignee_id=recipient.id then to_jsonb(plan.shared_file_ids) else '[]'::jsonb end));
      end loop;
    end loop;
  end if;
  insert into portal_private.staff_workflow_flow_receipts values(p_project,p_actor,p_request,fingerprint,task.id);
  return jsonb_build_object('id',task.id);
end;
$$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

begin;

-- Share the existing revisioned procedure store with the calendar and archive.
-- Rows without a middle title are the original domain-wide board procedures.
alter table portal_private.staff_workflow_procedures
  add column middle_title text check(char_length(middle_title) between 1 and 1000),
  add column board_task_id text check(board_task_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'),
  add check(board_task_id is null or middle_title is not null);
grant update(middle_title,board_task_id) on portal_private.staff_workflow_procedures to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Board task IDs survive renames. For free-form work the two labels together
-- identify the category, with JSON encoding avoiding delimiter collisions.
create function portal_private.staff_workflow_map_domain_key(p_section text,p_middle text,p_task text)
returns text language sql immutable security invoker set search_path='' as $$
  select 'map:'||encode(sha256(convert_to(case when nullif(p_task,'') is not null then jsonb_build_array('board',p_task)::text
    when nullif(btrim(p_middle),'') is not null then jsonb_build_array('custom',normalize(btrim(p_section)),normalize(btrim(p_middle)))::text
    end,'UTF8')),'hex')
$$;

-- Called only after the caller has checked access to the duty. Historical
-- registration keeps its category even when its editable instance is renamed.
create function portal_private.staff_workflow_case_domain_key(p_project uuid,p_duty uuid)
returns text language sql stable security invoker set search_path='' as $$
  select coalesce(p.domain_key,portal_private.staff_workflow_map_domain_key(
    coalesce(nullif(btrim(t.structure->>'section'),''),nullif(btrim(c.attached_section),''),nullif(btrim(c.template_section),''),
      case c.category when 'inspection' then '구매·검수' when 'event' then '행사·홍보' when 'general' then '공통 업무' else '미지정' end),
    t.title,coalesce(t.board_source->>'taskId',a.source->>'taskId')))
  from portal_private.staff_duty_tasks t
  left join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(t.project_id,t.id)
  left join portal_private.staff_workflow_procedures p on (p.project_id,p.id)=(c.project_id,c.template_id) and p.middle_title is not null
  left join lateral (
    select a.source from portal_private.staff_duty_board_associations a
    where (a.project_id,a.duty_id)=(t.project_id,t.id) order by a.revision desc limit 1
  ) a on t.board_source is null
  where (t.project_id,t.id)=(p_project,p_duty) and t.deleted_at is null
$$;

create or replace function portal_private.staff_workflow_procedure_json(p portal_private.staff_workflow_procedures)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('id',p.id,'domainKey',p.domain_key,'section',p.section,'category',p.category,
    'revision',p.revision,'steps',p.steps) ||
    case when p.middle_title is null then '{}'::jsonb else jsonb_build_object('middleTitle',p.middle_title,'boardTaskId',p.board_task_id) end
$$;

create function portal_private.staff_workflow_map_procedure_save(p_project uuid,p_actor uuid,p_procedure jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  saved portal_private.staff_workflow_procedures;
  section_ text := normalize(btrim(p_procedure->>'section'));
  middle_ text := normalize(btrim(p_procedure->>'middleTitle'));
  task_ text := p_procedure->>'boardTaskId';
  key_ text;
  result jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if not actor.can_manage then raise exception using errcode='42501',message='staff_duty_manager_required'; end if;
  if not portal_private.ops_keys(p_procedure,array['section','middleTitle','boardTaskId','category','expectedRevision','steps'])
    or portal_private.ops_text(p_procedure->'section',100,true) is not true
    or portal_private.ops_text(p_procedure->'middleTitle',1000,true) is not true or middle_ ~ '^[[:space:]]*$|\x7f'
    or (p_procedure->'boardTaskId'<>'null'::jsonb and (jsonb_typeof(p_procedure->'boardTaskId')<>'string'
      or task_ !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'))
    or portal_private.ops_integer(p_procedure->'expectedRevision',0,2147483646) is not true then
    raise exception using errcode='22023',message='staff_workflow_invalid_procedure';
  end if;
  key_ := portal_private.staff_workflow_map_domain_key(section_,middle_,task_);
  select * into saved from portal_private.staff_workflow_procedures p where (p.project_id,p.domain_key)=(p_project,key_) for update;
  if found and (saved.middle_title is null or
    (saved.revision<>(p_procedure->>'expectedRevision')::numeric and
      (saved.middle_title,saved.board_task_id) is distinct from (middle_,task_))) then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;

  -- Reuse canonical step/DOT validation, ordering, hints, optimistic locking
  -- and duplicate-request recovery inside the same project write transaction.
  result := portal_private.staff_workflow_procedure_save(p_project,p_actor,
    p_procedure-array['middleTitle','boardTaskId']||jsonb_build_object('domainKey',key_,'section',section_));
  update portal_private.staff_workflow_procedures set middle_title=middle_,board_task_id=task_
    where project_id=p_project and id=(result->>'id')::uuid and (middle_title,board_task_id) is distinct from (middle_,task_);
  return result||jsonb_build_object('middleTitle',middle_,'boardTaskId',task_);
end;
$$;

create function public.portal_staff_workflow_map_procedure_save_v1(p_project_id uuid,p_expected_actor_id uuid,p_procedure jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_workflow_map_procedure_save(p_project_id,p_expected_actor_id,p_procedure)
$$;

-- A map registration is allowed to change every step for this occurrence.
-- Its source revision remains explicit and only the new case receives edits.
create function portal_private.staff_workflow_map_plan_valid(steps jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
  if jsonb_typeof(steps) is distinct from 'array' then return false; end if;
  return jsonb_array_length(steps) between 1 and 30 and not exists (
    select from jsonb_array_elements(steps) x(s) where case when jsonb_typeof(s) is distinct from 'object' then true else
      not portal_private.ops_keys(s-array['hint','estimatedMinutes','subtasks'],array['key','title','requirement'])
      or portal_private.ops_text(s->'key',64,true) is not true or s->>'key' !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
      or portal_private.ops_text(s->'title',200,true) is not true or s->>'title' ~ '^[[:space:]]*$|[[:cntrl:]]'
      or ((s->>'requirement') in ('required','conditional','optional')) is not true
      or (s ? 'hint' and (portal_private.ops_text(s->'hint',500,false) is not true or s->>'hint' ~ '\x7f'))
      or not portal_private.staff_workflow_timeline_valid(s-array['key','title','requirement','hint'],true) end
  ) and (select count(distinct s->>'key') from jsonb_array_elements(steps) x(s))=jsonb_array_length(steps);
end;
$$;

-- Keep all current command checks, co-assignee normalization and receipts.
-- Legacy domain templates remain exact copies; attaching to an older calendar
-- duty prefers its matching middle category, then an unambiguous domain plan.
do $edit$
declare edit record; definition text;
begin
  for edit in select * from (values
    ('portal_private.staff_workflow_from_procedure(uuid,uuid,uuid,jsonb)',
      $a$p_command->>'basisVersion' is distinct from 'board-v1'$a$,
      $b$(p_command->>'basisVersion' in ('board-v1','map-v1')) is not true$b$),
    ('portal_private.staff_workflow_from_procedure(uuid,uuid,uuid,jsonb)',
      $a$or published.steps is distinct from portal_private.staff_workflow_merge_plan(p_command->'steps',published.steps)$a$,
      $b$or (case when published.middle_title is not null then p_command->>'basisVersion' <> 'map-v1'
          or not portal_private.staff_workflow_map_plan_valid(p_command->'steps')
        else p_command->>'basisVersion' <> 'board-v1' or published.steps is distinct from
          portal_private.staff_workflow_merge_plan(p_command->'steps',published.steps) end)$b$),
    ('portal_private.staff_workflow_from_procedure(uuid,uuid,uuid,jsonb)',
      $a$::numeric::integer,'template','board-v1',$a$,
      $b$::numeric::integer,'template',p_command->>'basisVersion',$b$),
    ('portal_private.staff_workflow_from_procedure(uuid,uuid,uuid,jsonb)',
      $a$from jsonb_array_elements(published.steps) with ordinality$a$,
      $b$from jsonb_array_elements(case when published.middle_title is null then published.steps else p_command->'steps' end) with ordinality$b$),
    ('portal_private.staff_workflow_attach(uuid,uuid,uuid,jsonb)',
      $a$p.project_id=p_project and p.section=section_
        and not exists (select from portal_private.staff_workflow_procedures other
          where other.project_id=p.project_id and other.section=p.section and other.id<>p.id);$a$,
      $b$p.project_id=p_project and (
          (p.middle_title is not null and p.domain_key=portal_private.staff_workflow_case_domain_key(p_project,target))
          or (p.middle_title is null and p.section=section_ and not exists
            (select from portal_private.staff_workflow_procedures other where other.project_id=p_project
              and other.section=section_ and other.middle_title is null and other.id<>p.id)))
        order by (p.middle_title is not null) desc limit 1;$b$),
    ('portal_private.staff_workflow_attach(uuid,uuid,uuid,jsonb)',
      $a$then chosen||'-v1' else 'board-v1' end$a$,
      $b$then chosen||'-v1' when published.middle_title is not null then 'map-v1' else 'board-v1' end$b$)
  ) x(signature,anchor,replacement)
  loop
    definition:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(definition,edit.anchor))<>2 then raise exception 'Unexpected definition of %',edit.signature; end if;
    execute replace(definition,edit.anchor,edit.replacement);
  end loop;
end;
$edit$;

revoke all on function portal_private.staff_workflow_map_domain_key(text,text,text),
  portal_private.staff_workflow_case_domain_key(uuid,uuid),portal_private.staff_workflow_map_plan_valid(jsonb),
  portal_private.staff_workflow_map_procedure_save(uuid,uuid,jsonb),
  public.portal_staff_workflow_map_procedure_save_v1(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_workflow_map_procedure_save(uuid,uuid,jsonb),
  public.portal_staff_workflow_map_procedure_save_v1(uuid,uuid,jsonb) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

begin;

-- Reordering is a single UPDATE of a bounded range. Check uniqueness after that
-- statement, so even a full 30-stage case can exchange positions without a gap.
alter table portal_private.staff_workflow_steps
  drop constraint staff_workflow_steps_project_id_case_id_position_key,
  add constraint staff_workflow_steps_project_id_case_id_position_key
    unique (project_id,case_id,position) deferrable initially immediate;
grant update (requirement) on portal_private.staff_workflow_steps to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Extend the existing idempotent, revision-checked edit path, including all
-- safeguards for linked work, submitted files and approved stage exceptions.
do $migration$
declare
  definition text := pg_get_functiondef('portal_private.staff_workflow_edit_timeline(uuid,uuid,uuid,jsonb)'::regprocedure);
  patch record;
begin
  for patch in select * from (values
    ($s$  later integer;$s$, $s$  later integer;
  destination integer;
  requirement_ text := p_command->>'requirement';$s$),
    ($s$p_command-array['op','id','expectedRevision','action','stepKey','title']$s$,
     $s$p_command-array['op','id','expectedRevision','action','stepKey','title','requirement']$s$),
    ($s$op not in ('add','update','remove')$s$, $s$op not in ('add','update','remove','move')$s$),
    ($s$case when op='remove' then array[]::text[] else array['title','estimatedMinutes','subtasks'] end$s$,
     $s$case op when 'remove' then array[]::text[] when 'move' then array['position']
        else array['title','estimatedMinutes','subtasks'] ||
          case when p_command ? 'requirement' then array['requirement'] else array[]::text[] end end$s$),
    ($s$if op<>'remove' and ($s$, $s$if op='move' and portal_private.ops_integer(p_command->'position',1,30) is not true then
    raise exception using errcode='22023',message='staff_workflow_invalid_steps';
  end if;
  if op in ('add','update') and (p_command ? 'requirement' and (requirement_ in ('required','conditional','optional')) is not true or $s$),
    ($s$stage_count+1,title_,'optional',meta$s$, $s$stage_count+1,title_,coalesce(requirement_,'optional'),meta$s$),
    ($s$before_ := stage.timeline||jsonb_build_object('title',stage.title);$s$,
     $s$before_ := stage.timeline||jsonb_build_object('title',stage.title,'requirement',stage.requirement,'position',stage.position);$s$),
    ($s$      update portal_private.staff_workflow_steps set title=title_,timeline=meta$s$,
     $s$      if requirement_ is not null and requirement_<>stage.requirement and
         (stage.status='not_applicable' or stage.status='skipped' and requirement_='required') then
        raise exception using errcode='22023',message='staff_workflow_invalid_step_status';
      end if;
      update portal_private.staff_workflow_steps set title=title_,timeline=meta,requirement=coalesce(requirement_,stage.requirement)$s$),
    ($s$    else
      if stage_count<=1$s$,
     $s$    elsif op='move' then
      destination := (p_command->>'position')::numeric::integer;
      if destination>stage_count then raise exception using errcode='22023',message='staff_workflow_invalid_steps'; end if;
      update portal_private.staff_workflow_steps set position=case
        when step_key=step_id then destination
        when destination<stage.position then position+1 else position-1 end
        where (project_id,case_id)=(p_project,target) and position between
          least(stage.position,destination) and greatest(stage.position,destination);
    else
      if stage_count<=1$s$),
    ($s$if op<>'remove' then after_ := meta||jsonb_build_object('title',title_); end if;$s$,
     $s$if op<>'remove' then
    select s.timeline||jsonb_build_object('title',s.title,'position',s.position,'requirement',s.requirement)
      into strict after_ from portal_private.staff_workflow_steps s where (s.project_id,s.case_id,s.step_key)=(p_project,target,step_id);
  end if;$s$),
    ($s$when 'update' then '단계 수정' else '단계 제거'$s$,
     $s$when 'move' then format('단계 이동 (%s → %s)', stage.position, destination) when 'update' then
        case when requirement_ is not null and requirement_<>stage.requirement then
          '단계 수정 ('||case requirement_ when 'required' then '필수' when 'optional' then '선택' else '조건부' end||')'
          else '단계 수정' end else '단계 제거'$s$)
  ) as edits(anchor,replacement)
  loop
    if cardinality(string_to_array(definition,patch.anchor))<>2 then raise exception 'Unexpected stage edit definition'; end if;
    definition := replace(definition,patch.anchor,patch.replacement);
  end loop;
  execute definition;
end
$migration$;

-- A new standard plan keeps its baseline. A plan copied from a visible closed
-- case can retain that case's explicit requirement for the same stage.
do $migration$
declare
  body text := pg_get_functiondef('portal_private.staff_workflow_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  first_line text := '    -- Keep the pilot''s required keys in sync with the current workflow catalog.';
  next_line text := '    assigned_to := (task->>''assigneeId'')::uuid;';
  after_source_check text := '    if exists (select from portal_private.staff_duty_requests r where r.project_id = p_project';
  baseline text;
  test text := 's.value->>''key'' = required.step_key and s.value->>''requirement'' = ''required''';
begin
  if cardinality(string_to_array(body,first_line))<>2 or cardinality(string_to_array(body,next_line))<>2
     or cardinality(string_to_array(body,after_source_check))<>2 then raise exception 'Unexpected workflow baseline block'; end if;
  baseline := first_line||split_part(split_part(body,first_line,2),next_line,1);
  if cardinality(string_to_array(baseline,test))<>2 then raise exception 'Unexpected workflow baseline condition'; end if;
  body := replace(body,baseline,'');
  baseline := replace(baseline,test,$test$s.value->>'key' = required.step_key and (s.value->>'requirement' = 'required' or exists (
           select from portal_private.staff_workflow_steps prior where
             (prior.project_id,prior.case_id,prior.step_key)=(p_project,source_id,required.step_key)
             and prior.requirement=s.value->>'requirement'))$test$);
  execute replace(body,after_source_check,baseline||after_source_check);
end
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

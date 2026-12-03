begin;

-- Null distinguishes an existing, unclassified archive from an explicit choice.
alter table portal_private.staff_workflow_cases add column archive_class text
  check (archive_class is null or (status='closed' and archive_class in ('evidence','pending','general')));
alter table portal_private.staff_workflow_dot_links
  add column revision integer not null default 1 check (revision>0),
  add column whole_case boolean not null default false check (not whole_case or child_index is null);
-- Older clients normalized a missing date to the duty deadline. On a recurring
-- source the anchor day is therefore ambiguous; retain just its selected
-- evidence. Freeze the interpretation so rescheduling never widens this link.
with candidates as (
  select l.project_id,l.id,row_number() over(partition by l.project_id,l.case_id,l.duty_id order by l.occurrence_on nulls first) priority
  from portal_private.staff_workflow_dot_links l
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(l.project_id,l.duty_id)
  join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(t.project_id,t.id)
  where l.child_index is null and (l.occurrence_on is null or
    (not coalesce((t.calendar->>'recurring')::boolean,false) and l.occurrence_on=coalesce(t.due_on,(t.calendar->>'startOn')::date)))
)
update portal_private.staff_workflow_dot_links l set whole_case=true from candidates c
where (l.project_id,l.id)=(c.project_id,c.id) and c.priority=1;

-- Keep every historical date, edge identifier and selected original. A whole
-- relationship is unique independently of its legacy normalized date; a
-- genuinely dated occurrence at that same anchor can coexist with it.
create unique index staff_map_whole_link on portal_private.staff_workflow_dot_links(project_id,case_id,duty_id) where whole_case;
create unique index staff_map_occurrence_link on portal_private.staff_workflow_dot_links(project_id,case_id,duty_id,child_index,occurrence_on)
  nulls not distinct where not whole_case;
do $old_key$
declare old_name name;
begin
  select conname into strict old_name from pg_constraint where conrelid='portal_private.staff_workflow_dot_links'::regclass
    and contype='u' and pg_get_constraintdef(oid)='UNIQUE NULLS NOT DISTINCT (project_id, case_id, duty_id, child_index, occurrence_on)';
  execute format('alter table portal_private.staff_workflow_dot_links drop constraint %I',old_name);
end;
$old_key$;
grant update (archive_class) on portal_private.staff_workflow_cases to portal_foundation_executor;
grant update (case_id,step_key) on portal_private.staff_workflow_dot_links to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
grant trigger on portal_private.staff_workflow_dot_links to portal_foundation_executor;
set local role portal_foundation_executor;

-- The calendar still uses its original link/edit operations. Changes made there
-- also invalidate the optimistic map editor, including checklist reindexing.
create function portal_private.staff_workflow_bump_link_revision() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  new.revision:=old.revision+1;
  return new;
end;
$$;
create trigger staff_workflow_link_revision before update on portal_private.staff_workflow_dot_links
  for each row when ((new.case_id,new.step_key,new.duty_id,new.child_index,new.occurrence_on,new.file_ids,new.whole_case)
    is distinct from (old.case_id,old.step_key,old.duty_id,old.child_index,old.occurrence_on,old.file_ids,old.whole_case))
  execute function portal_private.staff_workflow_bump_link_revision();
create function portal_private.staff_workflow_link_cycle(p_project uuid,p_parent uuid,p_source uuid)
returns boolean language sql stable security invoker set search_path='' set row_security=on as $$
  with recursive descendants(id) as (
    select p_source union select l.duty_id from portal_private.staff_workflow_dot_links l
    join descendants d on l.case_id=d.id where l.project_id=p_project
  ) select exists(select from descendants where id=p_parent);
$$;

-- Edits from a map use the same project-wide command lock, retry receipts, and
-- cycle rule as edits from the calendar. Older clients may omit the CAS guard.
do $integrate$
declare edit record; body text;
begin
  for edit in select * from (values
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $a$child integer; day_ date; ids uuid[];$a$,$b$child integer; day_ date; ids uuid[]; whole_ boolean;$b$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $a$if source.id=target or exists (with recursive descendants(id) as (
      select source.id union select l.duty_id from portal_private.staff_workflow_dot_links l
        join descendants d on l.case_id=d.id where l.project_id=p_project
    ) select from descendants where id=target) then$a$,
      $b$if portal_private.staff_workflow_link_cycle(p_project,target,source.id) then$b$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $a$if not portal_private.ops_keys(cmd-array['fileIds','sourceRevision'],array['op','caseId','stepKey','dutyId','childIndex','occurrenceOn'])$a$,
      $b$if not portal_private.ops_keys(cmd-array['fileIds','sourceRevision','linkId','expectedLinkRevision','wholeCase'],array['op','caseId','stepKey','dutyId','childIndex','occurrenceOn'])
      or (cmd ? 'wholeCase' and (jsonb_typeof(cmd->'wholeCase') is distinct from 'boolean' or
        (cmd->>'wholeCase'='true' and (cmd->'childIndex'<>'null'::jsonb or cmd->'occurrenceOn'<>'null'::jsonb))))
      or (cmd ? 'linkId') is distinct from (cmd ? 'expectedLinkRevision')
      or (cmd ? 'linkId' and (portal_private.ops_uuid(cmd->'linkId') is not true or
        portal_private.ops_integer(cmd->'expectedLinkRevision',1,2147483647) is not true or not cmd ? 'fileIds'))$b$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $a$    select * into link from portal_private.staff_workflow_dot_links l where
      (l.project_id,l.case_id,l.duty_id)=(p_project,target,source.id)$a$,
      $b$    whole_:=coalesce((cmd->>'wholeCase')::boolean,child is null and (day_ is null or (not coalesce((source.calendar->>'recurring')::boolean,false)
      and day_ is not distinct from coalesce(source.due_on,(source.calendar->>'startOn')::date))) and
      exists(select from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,source.id)));
    if cmd->>'wholeCase'='true' then
      if not exists(select from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,source.id)) then
        raise exception using errcode='22023',message='staff_workflow_invalid_dot';
      end if;
      day_:=null;
    end if;
    if cmd ? 'linkId' then
      select * into link from portal_private.staff_workflow_dot_links l where
        (l.project_id,l.id,l.case_id,l.step_key,l.duty_id,l.revision)=
        (p_project,(cmd->>'linkId')::uuid,target,step,source.id,(cmd->>'expectedLinkRevision')::integer)
        and l.child_index is not distinct from child and l.occurrence_on is not distinct from (cmd->>'occurrenceOn')::date;
      if not found then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
      day_:=link.occurrence_on; whole_:=link.whole_case;
    end if;
    select * into link from portal_private.staff_workflow_dot_links l where
      (l.project_id,l.case_id,l.duty_id)=(p_project,target,source.id)$b$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $a$and l.child_index is not distinct from child and l.occurrence_on is not distinct from day_;$a$,
      $b$and l.child_index is not distinct from child
      and (not cmd ? 'linkId' or l.id=(cmd->>'linkId')::uuid)
      and ((l.whole_case=whole_ and (whole_ or l.occurrence_on is not distinct from day_))
        or (not cmd ? 'wholeCase' and l.occurrence_on is not distinct from day_))
      order by (l.whole_case=whole_) desc,l.id limit 1;$b$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $a$      if ids is not null and link.file_ids is distinct from ids then
        update portal_private.staff_workflow_dot_links$a$,
      $b$      if cmd ? 'wholeCase' and link.whole_case is distinct from (cmd->>'wholeCase')::boolean then
        raise exception using errcode='22023',message='staff_workflow_dot_already_linked';
      end if;
      if ids is not null and link.file_ids is distinct from ids then
        if not (actor.can_manage or source.assignee_id=p_actor) then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
        update portal_private.staff_workflow_dot_links$b$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $a$      insert into portal_private.staff_workflow_dot_links(project_id,case_id,step_key,duty_id,child_index,occurrence_on,file_ids,linked_by)$a$,
      $b$      if cardinality(ids)>0 and not (actor.can_manage or source.assignee_id=p_actor) then
        raise exception using errcode='42501',message='staff_workflow_unavailable';
      end if;
      insert into portal_private.staff_workflow_dot_links(project_id,case_id,step_key,duty_id,child_index,occurrence_on,file_ids,linked_by,whole_case)$b$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $a$values(p_project,target,step,source.id,child,day_,coalesce(ids,'{}'),p_actor) returning id into result_id;$a$,
      $b$values(p_project,target,step,source.id,child,day_,coalesce(ids,'{}'),p_actor,whole_) returning id into result_id;$b$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $a$if not portal_private.ops_keys(cmd,array['op','caseId','linkId']) or portal_private.ops_uuid(cmd->'linkId') is not true then$a$,
      $b$if not portal_private.ops_keys(cmd-'expectedLinkRevision',array['op','caseId','linkId']) or portal_private.ops_uuid(cmd->'linkId') is not true or
        (cmd ? 'expectedLinkRevision' and portal_private.ops_integer(cmd->'expectedLinkRevision',1,2147483647) is not true) then$b$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $a$    delete from portal_private.staff_workflow_dot_links where$a$,
      $b$    if cmd ? 'expectedLinkRevision' and not exists(select from portal_private.staff_workflow_dot_links l
      join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(l.project_id,l.duty_id)
      where (l.project_id,l.case_id,l.id,l.revision)=(p_project,target,(cmd->>'linkId')::uuid,(cmd->>'expectedLinkRevision')::integer)
        and t.deleted_at is null and portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)) then
      raise exception using errcode='40001',message='staff_workflow_revision_conflict';
    end if;
    delete from portal_private.staff_workflow_dot_links where$b$),
    ('portal_private.staff_workflow_summary(portal_private.staff_workflow_cases,portal_private.staff_duty_tasks,uuid,text,boolean)',
      $a$'id',c.id,'dutyId',t.id,$a$,$b$'id',c.id,'dutyId',t.id,'archiveClass',c.archive_class,$b$),
    ('portal_private.staff_workflow_flow(uuid,uuid,uuid,uuid)',
      $a$'id',l.id,'caseId',l.case_id,$a$,$b$'id',l.id,'revision',l.revision,'wholeCase',l.whole_case,'caseId',l.case_id,$b$)
  ) edits(signature,anchor,replacement) loop
    body:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(body,edit.anchor))<>2 then raise exception 'Unexpected definition of %',edit.signature; end if;
    execute replace(body,edit.anchor,edit.replacement);
  end loop;
end;
$integrate$;

create function portal_private.staff_map_move(p_project uuid,p_actor uuid,p_request uuid,p_link uuid,p_from uuid,p_old_step text,
  p_target uuid,p_step text,p_revision integer,p_source_revision integer)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; receipt portal_private.staff_workflow_flow_receipts; edge portal_private.staff_workflow_dot_links;
  source portal_private.staff_duty_tasks; fingerprint bytea;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_link is null or p_from is null or p_target is null or p_old_step is null or p_step is null
    or coalesce(p_revision,0)<1 or coalesce(p_source_revision,0)<1 then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  fingerprint:=sha256(convert_to(jsonb_build_array('mapMove',p_link,p_from,p_old_step,p_target,p_step,p_revision,p_source_revision)::text,'UTF8'));
  select * into receipt from portal_private.staff_workflow_flow_receipts where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if receipt.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return jsonb_build_object('id',receipt.result_id);
  end if;
  perform 1 from portal_private.staff_workflow_scope(p_project,p_actor,p_from,true);
  if p_target<>p_from then perform 1 from portal_private.staff_workflow_scope(p_project,p_actor,p_target,true); end if;
  select * into edge from portal_private.staff_workflow_dot_links where (project_id,id,case_id,step_key,revision)=(p_project,p_link,p_from,p_old_step,p_revision);
  if not found then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
  select * into source from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,edge.duty_id)
    and t.deleted_at is null and portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage);
  if not found or (cardinality(edge.file_ids)>0 and not (source.assignee_id=p_actor or actor.can_manage)) then
    raise exception using errcode='42501',message='staff_workflow_unavailable';
  end if;
  if source.revision<>p_source_revision then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
  if not exists(select from portal_private.staff_workflow_steps where (project_id,case_id,step_key)=(p_project,p_target,p_step)
    and status not in ('skipped','not_applicable')) then raise exception using errcode='22023',message='staff_workflow_invalid_step'; end if;
  if portal_private.staff_workflow_link_cycle(p_project,p_target,source.id) then raise exception using errcode='22023',message='staff_workflow_link_cycle'; end if;
  if exists(select from portal_private.staff_workflow_dot_links d where (d.project_id,d.case_id,d.duty_id)=(p_project,p_target,source.id) and d.id<>edge.id
    and d.whole_case=edge.whole_case and d.child_index is not distinct from edge.child_index
    and (edge.whole_case or d.occurrence_on is not distinct from edge.occurrence_on)) then
    raise exception using errcode='22023',message='staff_workflow_dot_already_linked';
  end if;
  if (p_from,p_old_step)<>(p_target,p_step) then
    update portal_private.staff_workflow_dot_links set case_id=p_target,step_key=p_step where (project_id,id)=(p_project,edge.id);
  end if;
  insert into portal_private.staff_workflow_flow_receipts values(p_project,p_actor,p_request,fingerprint,edge.id);
  return jsonb_build_object('id',edge.id);
end;
$$;

create function portal_private.staff_map_classify(p_project uuid,p_actor uuid,p_case uuid,p_expected integer,p_choice text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; entry portal_private.staff_workflow_cases; assignee uuid;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  select t.assignee_id into assignee from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,p_case) and t.deleted_at is null;
  if not found or (assignee<>p_actor and not actor.can_manage) then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
  select * into entry from portal_private.staff_workflow_cases where (project_id,id)=(p_project,p_case) for update;
  if not found then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
  if entry.status<>'closed' or coalesce(p_expected,0)<1 or (p_choice is not null and p_choice not in ('evidence','pending','general')) then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  if entry.archive_class is distinct from p_choice then
    if entry.revision<>p_expected then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
    -- updated_at represents the closing time of an archived case.
    update portal_private.staff_workflow_cases set archive_class=p_choice,revision=revision+1 where (project_id,id)=(p_project,p_case) returning * into entry;
  end if;
  return jsonb_build_object('id',entry.id,'archiveClass',entry.archive_class,'revision',entry.revision);
end;
$$;

-- Only a confirmed link to the workflow as a whole includes its subordinate
-- evidence. A checklist item or another dated recurrence contributes its own
-- explicitly chosen originals, without pulling in the whole source workflow.
create function portal_private.staff_map_material_uses(p_project uuid,p_cases uuid[],p_finals uuid[],p_targets uuid[])
returns table(case_id uuid,step_key text,dot_key text,source_id uuid,file_id uuid,kind text,link_id uuid)
language sql stable security invoker set search_path='' set row_security=on as $$
  select f.case_id,f.step_key,f.dot_key,f.case_id,f.id,'submitted',null::uuid
  from portal_private.staff_workflow_files f where f.project_id=p_project and f.case_id=any(p_targets)
    and f.committed_at is not null and (f.kind='material' or f.case_id=any(p_finals))
  union all
  select m.case_id,m.step_key,m.dot_key,f.case_id,f.id,'reused',m.id
  from portal_private.staff_workflow_material_links m join portal_private.staff_workflow_files f
    on (f.project_id,f.case_id,f.id)=(m.project_id,m.source_case_id,m.file_id)
  where m.project_id=p_project and m.case_id=any(p_targets) and f.case_id=any(p_cases)
    and f.kind='material' and f.committed_at is not null
  union all
  select l.case_id,l.step_key,null,f.case_id,f.id,'linked',l.id
  from portal_private.staff_workflow_dot_links l cross join lateral unnest(l.file_ids) selected(id)
  join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(l.project_id,l.duty_id,selected.id)
  where l.project_id=p_project and l.case_id=any(p_targets) and l.duty_id=any(p_cases)
    and f.kind='material' and f.committed_at is not null;
$$;

-- A single statement takes the same visibility snapshot for both ends of every
-- edge and its evidence counts. File names, history, paths and signed URLs are
-- deliberately loaded through the existing per-case entry points on selection.
create function portal_private.staff_map_overview(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; result jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  with recursive
  assignment_scopes as materialized (
    select a.assignee_id,a.shared_team from (
      select distinct assignee_id,shared_team from portal_private.staff_duty_tasks where project_id=p_project and deleted_at is null
    ) a where portal_private.staff_workflow_visible(p_project,a.assignee_id,a.shared_team,p_actor,actor.team,actor.can_manage)
  ), tasks as materialized (
    select t.id,t.title,t.calendar,t.due_on,t.structure,t.completed_at,t.completed_subtasks,t.assignee_id,t.assignee_name,t.revision
    from portal_private.staff_duty_tasks t join assignment_scopes a on a.assignee_id=t.assignee_id and a.shared_team is not distinct from t.shared_team
    where t.project_id=p_project and t.deleted_at is null
  ), cases as materialized (
    select t.id,t.title,t.assignee_id,t.assignee_name,t.calendar,t.due_on,
      coalesce(nullif(btrim(t.structure->>'section'),''),c.attached_section,c.template_section,
        case c.category when 'inspection' then '구매·검수' when 'event' then '행사·홍보' else '공통 업무' end) section,
      c.revision,c.status,c.updated_at,c.archive_class,c.expenditure,
      exists(select from portal_private.staff_purchase_executions x where (x.project_id,x.case_id)=(p_project,c.id) and x.state<>'cancelled') purchase_linked,
      (actor.can_manage or t.assignee_id=p_actor) can_edit
    from portal_private.staff_workflow_cases c join tasks t on t.id=c.id where c.project_id=p_project
  ), stages as materialized (
    select s.case_id,s.step_key,s.title,s.status,s.position,s.timeline
    from portal_private.staff_workflow_steps s join cases c on c.id=s.case_id where s.project_id=p_project
  ), edges as materialized (
    select l.id,l.revision,l.case_id,l.step_key,l.duty_id,l.occurrence_on,l.child_index,l.file_ids,source.revision source_revision,
      case when l.child_index is null then source.title else child.item->>'title' end title,
      c_source.id is not null has_workflow,
      c_source.id is not null and l.whole_case whole_case,
      (c.status='open' and c.can_edit and (cardinality(l.file_ids)=0 or actor.can_manage or source.assignee_id=p_actor)) can_move,
      case when l.child_index is null then to_jsonb(source.completed_at) else (select done->'completedAt'
        from jsonb_array_elements(source.completed_subtasks) done where (done->>'index')::integer=l.child_index) end completed_at,
      case when child.item ? 'schedule' then child.item->'schedule' else coalesce(source.calendar,'{}'::jsonb)||jsonb_build_object('dueOn',source.due_on) end schedule
    from portal_private.staff_workflow_dot_links l join cases c on c.id=l.case_id join tasks source on source.id=l.duty_id
    left join cases c_source on c_source.id=l.duty_id
    cross join lateral (select source.structure->'checklist'->l.child_index item) child
    where l.project_id=p_project
  ), scope_ids as (
    select array_agg(id) all_ids,array_agg(id) filter(where can_edit) final_ids from cases
  ), evidence as materialized (
    select u.* from scope_ids s cross join lateral portal_private.staff_map_material_uses(p_project,s.all_ids,s.final_ids,s.all_ids) u
  ), rolled(case_id,source_id,file_id) as (
    select case_id,source_id,file_id from evidence
    union
    select e.case_id,r.source_id,r.file_id from rolled r join edges e on e.whole_case and e.duty_id=r.case_id
  ), rollup_counts as (select case_id,count(*) total from rolled group by case_id
  ), counts as materialized (
    select case_id,step_key,dot_key,grouping(step_key,dot_key) level,count(distinct (source_id,file_id)) total
    from evidence group by grouping sets ((case_id),(case_id,step_key),(case_id,step_key,dot_key))
  ), dots as (
    select s.case_id,s.step_key,jsonb_agg(jsonb_build_object('key',d.item->>'key','title',d.item->>'title',
      'done',d.item->'done','important',d.item->'important','materialCount',coalesce(n.total,0)) order by d.pos) items
    from stages s cross join lateral jsonb_array_elements(s.timeline->'subtasks') with ordinality d(item,pos)
    left join counts n on n.level=0 and (n.case_id,n.step_key,n.dot_key)=(s.case_id,s.step_key,d.item->>'key')
    group by s.case_id,s.step_key
  ), stage_lists as (
    select s.case_id,jsonb_agg(jsonb_build_object('key',s.step_key,'title',s.title,'status',s.status,'position',s.position,
      'materialCount',coalesce(n.total,0),'dots',coalesce(d.items,'[]')) order by s.position) items
    from stages s left join dots d using(case_id,step_key) left join counts n on n.level=1 and (n.case_id,n.step_key)=(s.case_id,s.step_key)
    group by s.case_id
  ), edge_counts as (select link_id,count(*) total from evidence where kind='linked' group by link_id)
  select jsonb_build_object(
    'cases',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'section',c.section,'assigneeId',c.assignee_id,
      'assigneeName',c.assignee_name,'startOn',c.calendar->'startOn','dueOn',c.due_on,'recurring',coalesce(c.calendar->'recurring','false'),
      'repeat',c.calendar->'repeat','status',c.status,'revision',c.revision,'completedAt',case when c.status='closed' then c.updated_at end,
      'archiveClass',c.archive_class,'expenditure',case when c.purchase_linked then true else c.expenditure end,'purchaseLinked',c.purchase_linked,
      'canEdit',c.can_edit,'materialCount',coalesce(n.total,0),'rollupMaterialCount',coalesce(r.total,0),'stages',coalesce(s.items,'[]')) order by c.id)
      from cases c left join rollup_counts r on r.case_id=c.id left join stage_lists s on s.case_id=c.id left join counts n on n.level=3 and n.case_id=c.id),'[]'),
    'links',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'caseId',e.case_id,'stepKey',e.step_key,'dutyId',e.duty_id,
      'childIndex',e.child_index,'occurrenceOn',e.occurrence_on,'title',e.title,'hasWorkflow',e.has_workflow,'wholeCase',coalesce(e.whole_case,false),'sourceRevision',e.source_revision,
      'revision',e.revision,'canMove',e.can_move,'completedAt',e.completed_at,'startOn',e.schedule->'startOn','dueOn',e.schedule->'dueOn',
      'recurring',coalesce(e.schedule->'recurring','false'),'repeat',e.schedule->'repeat','materialCount',coalesce(n.total,0)) order by e.id)
      from edges e left join edge_counts n on n.link_id=e.id),'[]')
  ) into result;
  return result;
end;
$$;

-- Provenance is fetched only when someone opens the selected goal's evidence.
-- UNION visits each visible descendant once even when multiple bands converge.
-- No ancestor can make an otherwise private source or final file readable.
create function portal_private.staff_map_evidence(p_project uuid,p_actor uuid,p_case uuid,p_offset integer)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; result jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  perform 1 from portal_private.staff_workflow_scope(p_project,p_actor,p_case,false);
  if p_offset is null or p_offset<0 then raise exception using errcode='22023',message='staff_workflow_invalid_command'; end if;
  with recursive cases as materialized (
    select t.id,t.title,t.calendar,t.due_on,t.structure,(t.assignee_id=p_actor or actor.can_manage) can_final
    from portal_private.staff_workflow_cases c join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(c.project_id,c.id)
    where c.project_id=p_project and t.deleted_at is null and
      portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
  ), reached(id) as (
    select p_case
    union
    select child.id from reached r join portal_private.staff_workflow_dot_links l on (l.project_id,l.case_id)=(p_project,r.id)
    join cases child on child.id=l.duty_id
    where l.whole_case
  ), uses as materialized (
    select u.* from portal_private.staff_map_material_uses(p_project,array(select id from cases),
      array(select id from cases where can_final),array(select id from reached)) u
  ), identities as materialized (
    select u.source_id,u.file_id,bool_or(u.case_id=p_case) direct from uses u group by u.source_id,u.file_id
  ), page as materialized (
    select f,i.direct from identities i join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(p_project,i.source_id,i.file_id)
    order by i.direct desc,f.committed_at desc,f.case_id,f.id offset p_offset limit 30
  ), origins as (
    select u.source_id,u.file_id,jsonb_agg(jsonb_build_object('caseId',dest.id,'caseTitle',dest.title,'stepKey',u.step_key,'stepTitle',s.title,
      'dotKey',u.dot_key,'dotTitle',case when u.kind='linked' then case when l.child_index is null then orig.title
        else orig.structure->'checklist'->l.child_index->>'title' end else d.dot->>'title' end,'kind',u.kind,'linkId',u.link_id)
      order by (dest.id=p_case) desc,dest.id,s.position,u.dot_key,u.kind,u.link_id) places
    from uses u join page pf on ((pf.f).case_id,(pf.f).id)=(u.source_id,u.file_id)
    join cases dest on dest.id=u.case_id join cases orig on orig.id=u.source_id
    left join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(p_project,u.case_id,u.step_key)
    left join lateral (select dot from jsonb_array_elements(s.timeline->'subtasks') dot where dot->>'key'=u.dot_key) d on true
    left join portal_private.staff_workflow_dot_links l on u.kind='linked' and (l.project_id,l.id)=(p_project,u.link_id)
    group by u.source_id,u.file_id
  ), totals as (select count(*) total from identities)
  select jsonb_build_object('total',total,'hasMore',total>p_offset::bigint+30,'items',coalesce((
    select jsonb_agg(jsonb_build_object('file',portal_private.staff_workflow_file_json(p.f),'originalCaseTitle',src.title,
      'direct',p.direct,'origins',o.places) order by p.direct desc,(p.f).committed_at desc,(p.f).case_id,(p.f).id)
    from page p join cases src on src.id=(p.f).case_id join origins o on (o.source_id,o.file_id)=((p.f).case_id,(p.f).id)
  ),'[]')) into result from totals;
  return result;
end;
$$;
create function public.portal_staff_workflow_map_evidence_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_offset integer default 0)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_evidence(p_project_id,p_expected_actor_id,p_case_id,p_offset);
$$;
create function public.portal_staff_workflow_map_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_overview(p_project_id,p_expected_actor_id);
$$;
create function public.portal_staff_workflow_map_move_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_link_id uuid,
  p_from_case_id uuid,p_from_step_key text,p_target_case_id uuid,p_target_step_key text,p_link_revision integer,p_source_revision integer)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_move(p_project_id,p_expected_actor_id,p_request_id,p_link_id,p_from_case_id,p_from_step_key,
    p_target_case_id,p_target_step_key,p_link_revision,p_source_revision);
$$;
create function public.portal_staff_workflow_map_classify_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,
  p_expected_revision integer,p_archive_class text)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_classify(p_project_id,p_expected_actor_id,p_case_id,p_expected_revision,p_archive_class);
$$;
revoke all on function portal_private.staff_map_material_uses(uuid,uuid[],uuid[],uuid[]),
  portal_private.staff_map_evidence(uuid,uuid,uuid,integer),public.portal_staff_workflow_map_evidence_v1(uuid,uuid,uuid,integer),
  portal_private.staff_workflow_bump_link_revision(),portal_private.staff_workflow_link_cycle(uuid,uuid,uuid),
  portal_private.staff_map_overview(uuid,uuid),portal_private.staff_map_move(uuid,uuid,uuid,uuid,uuid,text,uuid,text,integer,integer),
  portal_private.staff_map_classify(uuid,uuid,uuid,integer,text),public.portal_staff_workflow_map_v1(uuid,uuid),
  public.portal_staff_workflow_map_move_v1(uuid,uuid,uuid,uuid,uuid,text,uuid,text,integer,integer),public.portal_staff_workflow_map_classify_v1(uuid,uuid,uuid,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_map_evidence(uuid,uuid,uuid,integer),public.portal_staff_workflow_map_evidence_v1(uuid,uuid,uuid,integer),
  portal_private.staff_map_overview(uuid,uuid),portal_private.staff_map_move(uuid,uuid,uuid,uuid,uuid,text,uuid,text,integer,integer),
  portal_private.staff_map_classify(uuid,uuid,uuid,integer,text),public.portal_staff_workflow_map_v1(uuid,uuid),
  public.portal_staff_workflow_map_move_v1(uuid,uuid,uuid,uuid,uuid,text,uuid,text,integer,integer),public.portal_staff_workflow_map_classify_v1(uuid,uuid,uuid,integer,text)
  to authenticated;
reset role;
revoke trigger on portal_private.staff_workflow_dot_links from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

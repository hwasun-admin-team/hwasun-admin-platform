begin;

create table portal_private.staff_duty_trash (
  project_id uuid not null,
  id uuid not null default gen_random_uuid(),
  target_id uuid not null,
  owner_id uuid not null,
  deleted_by uuid not null,
  kind text not null check(kind in ('duty','stage','dot')),
  entity_type text not null check(entity_type in ('task','child','stage','dot')),
  title text not null,
  context text not null,
  deleted_at timestamptz not null default statement_timestamp(),
  restored_at timestamptz,
  payload jsonb not null,
  primary key(project_id,id)
);
create index staff_duty_trash_expiry on portal_private.staff_duty_trash(deleted_at,project_id,id);
create index staff_duty_trash_project on portal_private.staff_duty_trash(project_id,deleted_at desc,id);
alter table portal_private.staff_duty_trash enable row level security;
revoke all on portal_private.staff_duty_trash from public,anon,authenticated,service_role;
grant select,insert,update on portal_private.staff_duty_trash to portal_foundation_executor;
create policy staff_trash_read on portal_private.staff_duty_trash for select to portal_foundation_executor
  using(owner_id=portal_private.foundation_actor() or portal_private.access_admin(project_id));
create policy staff_trash_capture on portal_private.staff_duty_trash for insert to portal_foundation_executor
  with check(deleted_by=portal_private.foundation_actor() and (owner_id=deleted_by or portal_private.access_admin(project_id)));
create policy staff_trash_restore on portal_private.staff_duty_trash for update to portal_foundation_executor
  using(owner_id=portal_private.foundation_actor() or portal_private.access_admin(project_id))
  with check(owner_id=portal_private.foundation_actor() or portal_private.access_admin(project_id));
-- The existing task UPDATE policies only allow active rows. This exception
-- permits the checked restore function to clear a matching recovery record.
create policy staff_task_restore_trash on portal_private.staff_duty_tasks for update to portal_foundation_executor
  using(deleted_at is not null and exists(select from portal_private.staff_duty_trash bin
    where (bin.project_id,bin.target_id)=(staff_duty_tasks.project_id,staff_duty_tasks.id)
    and bin.entity_type='task' and bin.deleted_at=staff_duty_tasks.deleted_at
    and bin.restored_at is null and statement_timestamp()<bin.deleted_at+interval '72 hours'))
  with check(deleted_at is null and completed_at is null
    and (assignee_id=portal_private.foundation_actor() or portal_private.access_admin(project_id)));

-- Reconnect the saved reference only after both original ends return. If
-- both were deleted, the first restore leaves the link for the second restore.
-- This restricted worker can restore an exact original created by either owner.
create function portal_private.staff_trash_restore_references(p_project uuid,p_target uuid,p_bin uuid)
returns void language sql volatile security definer set search_path='' as $$
  with pending as materialized (
    select b.id bin_id,r.*
      from portal_private.staff_duty_trash b
      cross join lateral jsonb_populate_recordset(null::portal_private.staff_workflow_dot_references,b.payload->'references') r
      where b.project_id=p_project and r.project_id=p_project and (b.id=p_bin or b.restored_at is not null)
        and p_target in (r.source_case_id,r.target_case_id)
        and clock_timestamp()<b.deleted_at+interval '72 hours'
  ), live as materialized (
    select p.* from pending p
    join portal_private.staff_duty_tasks a on (a.project_id,a.id)=(p.project_id,p.source_case_id) and a.deleted_at is null
    join portal_private.staff_duty_tasks b on (b.project_id,b.id)=(p.project_id,p.target_case_id) and b.deleted_at is null
    join portal_private.staff_workflow_steps src on (src.project_id,src.case_id,src.step_key)=(p.project_id,p.source_case_id,p.source_step_key)
    join portal_private.staff_workflow_steps dst on (dst.project_id,dst.case_id,dst.step_key)=(p.project_id,p.target_case_id,p.target_step_key)
    where exists(select from jsonb_array_elements(src.timeline->'subtasks') d where d->>'key'=p.source_dot_key)
  ), deferred as materialized (
    -- Move a pending link to the other still-deleted end's recovery record.
    -- The link then follows that end's deadline instead of expiring early.
    select p.*,next_.id destination
    from pending p
    cross join lateral (
      select b.id from portal_private.staff_duty_trash b
      where b.project_id=p_project and b.id<>p_bin and b.id<>p.bin_id
        and b.restored_at is null and clock_timestamp()<b.deleted_at+interval '72 hours' and (
          (b.target_id=p.source_case_id and (
            b.entity_type='task'
            or (b.entity_type='stage' and b.payload->'step'->>'step_key'=p.source_step_key)
            or (b.entity_type='dot' and (b.payload->>'stepKey',b.payload->'dot'->>'key')=(p.source_step_key,p.source_dot_key))))
          or (b.target_id=p.target_case_id and (
            b.entity_type='task'
            or (b.entity_type='stage' and b.payload->'step'->>'step_key'=p.target_step_key))))
      order by b.deleted_at desc,b.id limit 1
    ) next_
    where not exists(select from live l where (l.bin_id,l.id)=(p.bin_id,p.id))
  ), linked as (
    insert into portal_private.staff_workflow_dot_references
      (project_id,id,source_case_id,source_step_key,source_dot_key,target_case_id,target_step_key,created_by,created_at)
      select distinct l.project_id,l.id,l.source_case_id,l.source_step_key,l.source_dot_key,l.target_case_id,l.target_step_key,l.created_by,l.created_at
      from live l on conflict do nothing
  )
  update portal_private.staff_duty_trash b set payload=jsonb_set(b.payload,'{references}',(
    select coalesce(jsonb_agg(s.snapshot),'[]') from (
      select old.value snapshot from jsonb_array_elements(b.payload->'references') old(value)
      where not exists(select from live l where (l.bin_id,l.id)=(b.id,(old.value->>'id')::uuid))
        and not exists(select from deferred d where (d.bin_id,d.id)=(b.id,(old.value->>'id')::uuid))
      union
      select to_jsonb(d)-array['bin_id','destination'] from deferred d where d.destination=b.id
    ) s))
    where b.project_id=p_project and (
      exists(select from live l where l.bin_id=b.id)
      or exists(select from deferred d where b.id in (d.bin_id,d.destination)));
$$;
revoke all on function portal_private.staff_trash_restore_references(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_trash_restore_references(uuid,uuid,uuid) to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private,public to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_trash_capture_task(t portal_private.staff_duty_tasks,p_actor uuid,p_index integer,p_at timestamptz)
returns void language plpgsql security invoker set search_path='' set row_security=on as $$
declare
  child jsonb := t.structure->'checklist'->p_index;
  snapshot jsonb := '{}'::jsonb;
  kind_ text;
begin
  if p_index is not null then
    snapshot:=jsonb_build_object('index',p_index,'child',child,'checklistAfter',(t.structure->'checklist')-p_index,
      'boardChild',t.board_source->'childItemIds'->p_index,'boardAfter',(t.board_source->'childItemIds')-p_index,
      'dates',(select coalesce(jsonb_agg(d),'[]') from jsonb_array_elements(t.date_presence) d where (d->>'childIndex')::integer=p_index));
  end if;
  kind_:=case when child->>'childKind'='band' then 'duty'
    when p_index is not null or t.calendar->>'importance'='low' then 'dot'
    when t.shared_team is null and t.calendar->>'importance'='normal' and t.calendar->>'recurring'='true'
      and t.due_on is not null and coalesce(t.calendar->>'startOn',t.due_on::text)=t.due_on::text then 'dot'
    else 'duty' end;
  insert into portal_private.staff_duty_trash(project_id,target_id,owner_id,deleted_by,kind,entity_type,title,context,deleted_at,payload)
    values(t.project_id,t.id,t.assignee_id,p_actor,kind_,case when p_index is null then 'task' else 'child' end,
      coalesce(child->>'title',t.title),case when p_index is null then '' else t.title end,p_at,snapshot);
end;
$$;

create function portal_private.staff_trash_capture_stage(s portal_private.staff_workflow_steps,p_actor uuid,p_new_dots jsonb,p_at timestamptz)
returns void language plpgsql security invoker set search_path='' set row_security=on as $$
declare
  task portal_private.staff_duty_tasks;
  item record;
  refs jsonb;
  plans jsonb;
begin
  select * into strict task from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(s.project_id,s.case_id);
  for item in
    select 'stage' entity_type,null::text dot_key,s.title title,task.title context,jsonb_build_object('step',to_jsonb(s)) details
      where p_new_dots is null
    union all
    select 'dot',d.value->>'key',d.value->>'title',task.title||' › '||s.title,
      jsonb_build_object('stepKey',s.step_key,'dot',d.value,'position',d.ordinality)
      from jsonb_array_elements(s.timeline->'subtasks') with ordinality d(value,ordinality)
      where p_new_dots is not null and not exists(select from jsonb_array_elements(p_new_dots) n where n->>'key'=d.value->>'key')
  loop
    select coalesce(jsonb_agg(to_jsonb(r)),'[]') into refs from portal_private.staff_workflow_dot_references r
      where r.project_id=s.project_id and (
        ((r.source_case_id,r.source_step_key)=(s.case_id,s.step_key) and (item.dot_key is null or r.source_dot_key=item.dot_key))
        or (item.dot_key is null and (r.target_case_id,r.target_step_key)=(s.case_id,s.step_key)));
    select coalesce(jsonb_agg(to_jsonb(p)),'[]') into plans from portal_private.staff_workflow_dot_plans p
      where (p.project_id,p.case_id,p.step_key)=(s.project_id,s.case_id,s.step_key) and (item.dot_key is null or p.dot_key=item.dot_key);
    insert into portal_private.staff_duty_trash(project_id,target_id,owner_id,deleted_by,kind,entity_type,title,context,deleted_at,payload)
      values(s.project_id,s.case_id,task.assignee_id,p_actor,item.entity_type,item.entity_type,item.title,item.context,p_at,
        item.details||jsonb_build_object('references',refs,'plans',plans));
  end loop;
end;
$$;

-- The table remains closed to browser roles. Both read and restore rerun the
-- project permission check and retain only the summary fields in their result.
create function public.portal_staff_duty_trash_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  items jsonb;
begin
  perform portal_private.staff_duty_actor(p_project_id,p_expected_actor_id,false);
  select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'kind',b.kind,'title',b.title,'context',b.context,
    'deletedAt',b.deleted_at,'expiresAt',b.deleted_at+interval '72 hours') order by b.deleted_at desc,b.id),'[]') into items
    from portal_private.staff_duty_trash b where b.project_id=p_project_id and b.restored_at is null
      and statement_timestamp()<b.deleted_at+interval '72 hours';
  return jsonb_build_object('items',items);
end;
$$;

create function public.portal_staff_duty_restore_v1(p_project_id uuid,p_expected_actor_id uuid,p_trash_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor record;
  bin portal_private.staff_duty_trash;
  task portal_private.staff_duty_tasks;
  stage portal_private.staff_workflow_steps;
  scope record;
  pos integer;
  sibling_count integer;
  next_value jsonb;
  board jsonb;
  completions jsonb;
  dates jsonb;
  next_rev integer;
  edited_at timestamptz := statement_timestamp();
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project_id,p_expected_actor_id,true);
  select * into bin from portal_private.staff_duty_trash b where (b.project_id,b.id)=(p_project_id,p_trash_id) for update;
  if not found or clock_timestamp()>=bin.deleted_at+interval '72 hours' then
    raise exception using errcode='42501',message='staff_trash_unavailable';
  end if;
  select * into task from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(bin.project_id,bin.target_id) for update;
  if not found or (task.assignee_id<>p_expected_actor_id and not actor.can_manage) then
    raise exception using errcode='42501',message='staff_trash_unavailable';
  end if;
  if bin.restored_at is not null then return jsonb_build_object('id',p_trash_id); end if;
  if bin.entity_type<>'task' and task.deleted_at is not null then
    if exists(select from portal_private.staff_duty_trash parent
      where (parent.project_id,parent.target_id,parent.deleted_at)=(task.project_id,task.id,task.deleted_at)
        and parent.entity_type='task' and parent.restored_at is null
        and clock_timestamp()<parent.deleted_at+interval '72 hours') then
      raise exception using errcode='40001',message='staff_duty_trash_parent_missing';
    end if;
    raise exception using errcode='40001',message='staff_trash_conflict';
  end if;

  if bin.entity_type='task' then
    if task.deleted_at is distinct from bin.deleted_at then
      raise exception using errcode='40001',message='staff_trash_conflict';
    end if;
    update portal_private.staff_duty_tasks t set deleted_at=null,revision=t.revision+1
      where (t.project_id,t.id)=(task.project_id,task.id);
    if not found then raise exception using errcode='40001',message='staff_trash_conflict'; end if;
  elsif bin.entity_type='child' then
    if task.completed_at is not null
      or task.structure->'checklist' is distinct from bin.payload->'checklistAfter'
      or coalesce(task.board_source->'childItemIds','null') is distinct from bin.payload->'boardAfter' then
      raise exception using errcode='40001',message='staff_trash_conflict';
    end if;
    pos:=(bin.payload->>'index')::integer;
    next_value:=jsonb_set(task.structure,'{checklist}',jsonb_insert(task.structure->'checklist',array[pos::text],bin.payload->'child'));
    if not portal_private.staff_duty_structure_valid(next_value) then
      raise exception using errcode='40001',message='staff_trash_conflict';
    end if;
    board:=task.board_source;
    if board ? 'childItemIds' then
      board:=jsonb_set(board,'{childItemIds}',jsonb_insert(board->'childItemIds',array[pos::text],bin.payload->'boardChild'));
      if not portal_private.staff_duty_board_link_valid(task.project_id,board,next_value->'checklist') then
        raise exception using errcode='40001',message='staff_trash_conflict';
      end if;
    end if;
    select coalesce(jsonb_agg(case when (d->>'index')::integer>=pos then jsonb_set(d,'{index}',to_jsonb((d->>'index')::integer+1))
      else d end order by ord),'[]') into completions from jsonb_array_elements(task.completed_subtasks) with ordinality a(d,ord);
    select coalesce(jsonb_agg(case when (d->>'childIndex')::integer>=pos then jsonb_set(d,'{childIndex}',to_jsonb((d->>'childIndex')::integer+1))
      else d end order by ord),'[]') into dates from jsonb_array_elements(task.date_presence) with ordinality a(d,ord);
    for sibling_count in select distinct l.child_index from portal_private.staff_workflow_dot_links l
      where (l.project_id,l.duty_id)=(task.project_id,task.id) and l.child_index>=pos order by l.child_index desc loop
      update portal_private.staff_workflow_dot_links set child_index=sibling_count+1
        where (project_id,duty_id,child_index)=(task.project_id,task.id,sibling_count);
    end loop;
    update portal_private.staff_duty_tasks t set structure=next_value,board_source=board,completed_subtasks=completions,
      date_presence=dates||(bin.payload->'dates'),revision=t.revision+1 where (t.project_id,t.id)=(task.project_id,task.id);
    if not found then raise exception using errcode='40001',message='staff_trash_conflict'; end if;
  else
    select * into strict scope from portal_private.staff_workflow_scope(task.project_id,p_expected_actor_id,task.id,true);
    if not scope.can_edit then raise exception using errcode='42501',message='staff_trash_unavailable'; end if;
    if bin.entity_type='stage' then
      stage:=jsonb_populate_record(null::portal_private.staff_workflow_steps,bin.payload->'step');
      select count(*) into sibling_count from portal_private.staff_workflow_steps s
        where (s.project_id,s.case_id)=(task.project_id,task.id);
      if sibling_count>=30 or exists(select from portal_private.staff_workflow_steps s
        where (s.project_id,s.case_id,s.step_key)=(task.project_id,task.id,stage.step_key)) then
        raise exception using errcode='40001',message='staff_trash_conflict';
      end if;
      stage.position:=least(stage.position,sibling_count+1);
      update portal_private.staff_workflow_steps s set position=s.position+1
        where (s.project_id,s.case_id)=(task.project_id,task.id) and s.position>=stage.position;
      insert into portal_private.staff_workflow_steps select stage.*;
    else
      select * into stage from portal_private.staff_workflow_steps s where
        (s.project_id,s.case_id,s.step_key)=(task.project_id,task.id,bin.payload->>'stepKey');
      if not found then
        if exists(select from portal_private.staff_duty_trash parent
          where (parent.project_id,parent.target_id)=(task.project_id,task.id) and parent.entity_type='stage'
            and parent.payload->'step'->>'step_key'=bin.payload->>'stepKey' and parent.restored_at is null
            and clock_timestamp()<parent.deleted_at+interval '72 hours') then
          raise exception using errcode='40001',message='staff_duty_trash_parent_missing';
        end if;
        raise exception using errcode='40001',message='staff_trash_conflict';
      end if;
      if stage.status in ('skipped','not_applicable') then
        raise exception using errcode='40001',message='staff_trash_conflict';
      end if;
      next_value:=coalesce(stage.timeline->'subtasks','[]');
      sibling_count:=jsonb_array_length(next_value);
      if sibling_count>=20 or exists(select from jsonb_array_elements(next_value) d where d->>'key'=bin.payload->'dot'->>'key') then
        raise exception using errcode='40001',message='staff_trash_conflict';
      end if;
      pos:=least((bin.payload->>'position')::integer,sibling_count+1)-1;
      update portal_private.staff_workflow_steps s set timeline=jsonb_set(s.timeline,'{subtasks}',
        jsonb_insert(next_value,array[pos::text],bin.payload->'dot')) where
        (s.project_id,s.case_id,s.step_key)=(task.project_id,task.id,stage.step_key);
    end if;
    insert into portal_private.staff_workflow_dot_plans
      select p.* from jsonb_populate_recordset(null::portal_private.staff_workflow_dot_plans,bin.payload->'plans') p;
    update portal_private.staff_workflow_cases c set revision=c.revision+1,updated_at=edited_at
      where (c.project_id,c.id)=(task.project_id,task.id) returning revision into next_rev;
    insert into portal_private.staff_workflow_events(project_id,case_id,actor_id,actor_name,request_id,command_hash,
      action,note,revision,recorded_at,timeline_change)
      values(task.project_id,task.id,p_expected_actor_id,actor.name,bin.id,sha256(convert_to(bin.id::text,'UTF8')),
        'editTimeline',case when bin.entity_type='stage' then '단계 복원 · ' else '점 업무 복원 · ' end||bin.title,
        next_rev,edited_at,jsonb_build_object('action','restore','stepKey',stage.step_key));
  end if;
  perform portal_private.staff_trash_restore_references(task.project_id,task.id,bin.id);
  update portal_private.staff_duty_trash b set restored_at=edited_at,
    payload=case when coalesce(jsonb_array_length(b.payload->'references'),0)>0
      then jsonb_build_object('references',b.payload->'references') else '{}'::jsonb end
    where (b.project_id,b.id)=(bin.project_id,bin.id);
  return jsonb_build_object('id',p_trash_id);
end;
$$;

revoke all on function portal_private.staff_trash_capture_task(portal_private.staff_duty_tasks,uuid,integer,timestamptz),
  portal_private.staff_trash_capture_stage(portal_private.staff_workflow_steps,uuid,jsonb,timestamptz),
  public.portal_staff_duty_trash_v1(uuid,uuid),public.portal_staff_duty_restore_v1(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_duty_trash_v1(uuid,uuid),public.portal_staff_duty_restore_v1(uuid,uuid,uuid) to authenticated;

do $integrate$
declare edit record; definition text;
begin
  for edit in select * from (values
    ('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)',
      $before$    deleted_on := changed_at;$before$,
      $after$    perform portal_private.staff_trash_capture_task(task,p_actor,null,changed_at);
    deleted_on := changed_at;$after$),
    ('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)',
      $before$    elsif operation = 'delete' then$before$,
      $after$    elsif operation = 'delete' then
      perform portal_private.staff_trash_capture_task(task,p_actor,child_index,changed_at);$after$),
    ('portal_private.staff_workflow_edit_timeline(uuid,uuid,uuid,jsonb)',
      $before$      update portal_private.staff_workflow_steps set title=title_,timeline=meta$before$,
      $after$      perform portal_private.staff_trash_capture_stage(stage,p_actor,coalesce(meta->'subtasks','[]'),recorded);
      update portal_private.staff_workflow_steps set title=title_,timeline=meta$after$),
    ('portal_private.staff_workflow_edit_timeline(uuid,uuid,uuid,jsonb)',
      $before$      delete from portal_private.staff_workflow_steps where$before$,
      $after$      perform portal_private.staff_trash_capture_stage(stage,p_actor,null,recorded);
      delete from portal_private.staff_workflow_steps where$after$),
    ('public.portal_staff_duty_list_v1(uuid,uuid,text)',
      $before$portal_private.staff_duty_list(p_project_id,p_expected_actor_id,p_view)$before$,
      $after$portal_private.staff_duty_list(p_project_id,p_expected_actor_id,p_view)||'{"trashAvailable":true}'::jsonb$after$),
    ('public.portal_staff_workflow_get_v1(uuid,uuid,uuid)',
      $before$portal_private.staff_workflow_get(p_project_id,p_expected_actor_id,p_case_id)$before$,
      $after$portal_private.staff_workflow_get(p_project_id,p_expected_actor_id,p_case_id)||'{"trashAvailable":true}'::jsonb$after$)
  ) changes(signature,anchor,replacement) loop
    definition:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(definition,edit.anchor))<>2 then raise exception 'Unexpected trash dependency: %',edit.signature; end if;
    execute replace(definition,edit.anchor,edit.replacement);
  end loop;
end;
$integrate$;
reset role;

-- Root duty rows are existing tombstones referenced by receipts, evidence and
-- other operational history. Preserve live DOT links until restoration expires.
-- All app readers already filter deleted parents before exposing a link.
drop trigger staff_prune_deleted_duty_dot_references on portal_private.staff_duty_tasks;

create function portal_private.staff_duty_trash_purge()
returns void language plpgsql volatile security definer set search_path='' as $$
declare
  project uuid;
begin
  for project in select distinct b.project_id from portal_private.staff_duty_trash b
    where b.deleted_at<=statement_timestamp()-interval '72 hours' order by b.project_id loop
    perform pg_advisory_xact_lock(hashtextextended(project::text,0));
    delete from portal_private.staff_workflow_dot_references r using portal_private.staff_duty_trash b,portal_private.staff_duty_tasks t
      where r.project_id=project and (b.project_id,b.target_id)=(t.project_id,t.id) and b.project_id=r.project_id
        and b.entity_type='task' and b.restored_at is null and t.deleted_at=b.deleted_at
        and b.deleted_at<=statement_timestamp()-interval '72 hours'
        and t.id in (r.source_case_id,r.target_case_id);
    delete from portal_private.staff_duty_trash b where b.project_id=project
      and b.deleted_at<=statement_timestamp()-interval '72 hours';
  end loop;
end;
$$;
revoke all on function portal_private.staff_duty_trash_purge() from public,anon,authenticated,service_role,portal_foundation_executor;

-- PostgreSQL test environments without extensions can invoke the same cleanup
-- directly as the migration owner. Supabase executes it periodically.
do $job$
begin
  if exists(select from pg_available_extensions where name='pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('staff-duty-trash-purge','*/15 * * * *','select portal_private.staff_duty_trash_purge()');
  end if;
end;
$job$;
revoke create on schema portal_private,public from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

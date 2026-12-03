begin;

-- A related band is a reference, outside the hierarchy. Its direction records
-- which case supplied evidence and which case uses the selected originals.
create table portal_private.staff_workflow_related_bands (
  project_id uuid not null,
  id uuid not null default gen_random_uuid(),
  source_case_id uuid not null,
  target_case_id uuid not null,
  revision integer not null default 1 check (revision > 0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default statement_timestamp(),
  ended_by uuid references auth.users(id),
  ended_at timestamptz,
  check ((ended_at is null) = (ended_by is null)),
  check (ended_at is null or (ended_at >= created_at and revision > 1)),
  primary key(project_id,id),
  unique(project_id,source_case_id,id),
  foreign key(project_id,source_case_id) references portal_private.staff_workflow_cases(project_id,id),
  foreign key(project_id,target_case_id) references portal_private.staff_workflow_cases(project_id,id),
  check (source_case_id <> target_case_id)
);
create unique index staff_related_pair on portal_private.staff_workflow_related_bands
  (project_id,least(source_case_id,target_case_id),greatest(source_case_id,target_case_id)) where ended_at is null;
create index staff_related_target on portal_private.staff_workflow_related_bands(project_id,target_case_id) where ended_at is null;

-- A reference keeps its identity for the entire interval it is selected. A
-- later re-selection starts a new interval with its own audit record and ID.
create table portal_private.staff_workflow_related_files (
  project_id uuid not null,
  relation_id uuid not null,
  source_case_id uuid not null,
  file_id uuid not null,
  id uuid not null default gen_random_uuid(),
  selected_revision integer not null check (selected_revision > 0),
  selected_by uuid not null references auth.users(id),
  selected_at timestamptz not null default statement_timestamp(),
  ended_revision integer,
  ended_by uuid references auth.users(id),
  ended_at timestamptz,
  check ((ended_revision is null) = (ended_by is null) and (ended_revision is null) = (ended_at is null)),
  check (ended_revision is null or (ended_revision > selected_revision and ended_at >= selected_at)),
  primary key(project_id,relation_id,file_id,selected_revision),
  unique(project_id,id),
  foreign key(project_id,source_case_id,relation_id) references portal_private.staff_workflow_related_bands(project_id,source_case_id,id),
  foreign key(project_id,source_case_id,file_id) references portal_private.staff_workflow_files(project_id,case_id,id)
);
create unique index staff_related_current_file on portal_private.staff_workflow_related_files(project_id,relation_id,file_id) where ended_revision is null;
create index staff_related_original on portal_private.staff_workflow_related_files(project_id,source_case_id,file_id);
alter table portal_private.staff_workflow_related_bands enable row level security;
alter table portal_private.staff_workflow_related_files enable row level security;
revoke all on portal_private.staff_workflow_related_bands,portal_private.staff_workflow_related_files from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_workflow_related_bands,portal_private.staff_workflow_related_files to portal_foundation_executor;
grant update(revision,ended_at,ended_by) on portal_private.staff_workflow_related_bands to portal_foundation_executor;
grant update(ended_revision,ended_at,ended_by) on portal_private.staff_workflow_related_files to portal_foundation_executor;
create policy staff_related_read on portal_private.staff_workflow_related_bands for select to portal_foundation_executor using(true);
create policy staff_related_create on portal_private.staff_workflow_related_bands for insert to portal_foundation_executor
  with check (created_by=(select portal_private.foundation_actor()) and revision=1 and ended_at is null);
create policy staff_related_change on portal_private.staff_workflow_related_bands for update to portal_foundation_executor using (ended_at is null)
  with check (ended_at is null or ended_by=(select portal_private.foundation_actor()));
create policy staff_related_files_read on portal_private.staff_workflow_related_files for select to portal_foundation_executor using(true);
create policy staff_related_files_add on portal_private.staff_workflow_related_files for insert to portal_foundation_executor
  with check (selected_by=(select portal_private.foundation_actor()) and ended_revision is null);
create policy staff_related_files_end on portal_private.staff_workflow_related_files for update to portal_foundation_executor using (ended_revision is null)
  with check (ended_revision is not null and ended_by=(select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_map_related(p_project uuid,p_actor uuid,p_request uuid,p_source uuid,p_target uuid,
  p_source_revision integer,p_target_revision integer,p_files uuid[],p_revision integer,p_remove boolean,p_link uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  source_scope record; target_scope record; source_owner uuid;
  previous portal_private.staff_workflow_related_bands;
  receipt portal_private.staff_workflow_flow_receipts;
  selected uuid[]; current_ids uuid[]; fingerprint bytea;
begin
  -- The ordinary project write lock serializes these commands with duty
  -- reassignment, case closure, and edits from a second workstation.
  perform 1 from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_source is null or p_target is null or p_source=p_target or p_remove is null or
    p_revision is null or p_revision<0 or (p_revision=0)<>(p_link is null) or p_files is null or
    cardinality(p_files)>30 or coalesce(array_ndims(p_files),1)<>1 or array_position(p_files,null::uuid) is not null or
    (p_remove and (p_link is null or cardinality(p_files)<>0)) or
    (not p_remove and (coalesce(p_source_revision,0)<1 or coalesce(p_target_revision,0)<1)) then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  selected:=array(select distinct f from unnest(p_files) f order by f);
  if cardinality(selected)<>cardinality(p_files) then
    raise exception using errcode='22023',message='staff_workflow_invalid_files';
  end if;
  select * into strict source_scope from portal_private.staff_workflow_scope(p_project,p_actor,p_source,false);
  select * into strict target_scope from portal_private.staff_workflow_scope(p_project,p_actor,p_target,false);
  select source.assignee_id into source_owner from portal_private.staff_duty_tasks source
    join portal_private.staff_duty_tasks target on (target.project_id,target.id)=(source.project_id,p_target)
    where (source.project_id,source.id)=(p_project,p_source) and source.deleted_at is null and target.deleted_at is null;
  if not found then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
  fingerprint:=sha256(convert_to(jsonb_build_array('mapRelated',p_source,p_target,p_source_revision,p_target_revision,
    selected,p_link,p_revision,p_remove)::text,'UTF8'));
  select * into receipt from portal_private.staff_workflow_flow_receipts where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if receipt.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return jsonb_build_object('id',receipt.result_id);
  end if;
  select * into strict target_scope from portal_private.staff_workflow_scope(p_project,p_actor,p_target,true);
  if not p_remove and (source_scope.revision<>p_source_revision or target_scope.revision<>p_target_revision) then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  select * into previous from portal_private.staff_workflow_related_bands r where r.project_id=p_project and r.ended_at is null
    and least(r.source_case_id,r.target_case_id)=least(p_source,p_target)
    and greatest(r.source_case_id,r.target_case_id)=greatest(p_source,p_target);
  if (previous.id,coalesce(previous.revision,0)) is distinct from (p_link,p_revision) or
      (previous.id is not null and previous.source_case_id<>p_source) then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;
  if p_remove then
    update portal_private.staff_workflow_related_bands set revision=revision+1,ended_by=p_actor,ended_at=statement_timestamp()
      where (project_id,id,revision)=(p_project,previous.id,p_revision) and ended_at is null returning * into strict previous;
    update portal_private.staff_workflow_related_files set ended_revision=previous.revision,ended_by=p_actor,ended_at=previous.ended_at
      where (project_id,relation_id)=(p_project,previous.id) and ended_revision is null;
  else
    if cardinality(selected)>0 and source_owner<>p_actor and not source_scope.can_manage then
      raise exception using errcode='42501',message='staff_workflow_unavailable';
    end if;
    if (select count(*) from portal_private.staff_workflow_files f where (f.project_id,f.case_id)=(p_project,p_source)
        and f.id=any(selected) and f.committed_at is not null and (f.kind='material' or source_scope.status='closed'))<>cardinality(selected) then
      raise exception using errcode='22023',message='staff_workflow_invalid_files';
    end if;
    current_ids:=array(select file_id from portal_private.staff_workflow_related_files
      where (project_id,relation_id)=(p_project,previous.id) and ended_revision is null order by file_id);
    if previous.id is null then
      insert into portal_private.staff_workflow_related_bands(project_id,source_case_id,target_case_id,created_by)
        values(p_project,p_source,p_target,p_actor) returning * into previous;
    elsif current_ids is distinct from selected then
      if source_owner<>p_actor and not source_scope.can_manage then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
      update portal_private.staff_workflow_related_bands set revision=revision+1
        where (project_id,id,revision)=(p_project,previous.id,p_revision) and ended_at is null returning * into strict previous;
      update portal_private.staff_workflow_related_files set ended_revision=previous.revision,ended_by=p_actor,ended_at=statement_timestamp()
        where (project_id,relation_id)=(p_project,previous.id) and ended_revision is null and not(file_id=any(selected));
    end if;
    insert into portal_private.staff_workflow_related_files(project_id,relation_id,source_case_id,file_id,selected_revision,selected_by)
      select p_project,previous.id,p_source,f,previous.revision,p_actor from unnest(selected) f where not(f=any(current_ids));
  end if;
  insert into portal_private.staff_workflow_flow_receipts values(p_project,p_actor,p_request,fingerprint,previous.id);
  return jsonb_build_object('id',previous.id);
end;
$$;

-- A new batch can carry the relationship of two fully selected workflows.
-- Registration already validated each node. Match its exact recorded origin
-- again so a selected stage, a prior execution or an unselected neighbouring
-- band cannot introduce a peer. File references belong to the old execution.
create or replace function portal_private.staff_map_register_peers(p_project uuid,p_actor uuid,p_created jsonb)
returns void language sql volatile security invoker set search_path='' set row_security=on as $$
  with fresh as materialized (
    select reg.source_duty_id original,reg.duty_id execution
    from jsonb_to_recordset(p_created) n("nodeId" text,"dutyId" uuid)
    join portal_private.staff_map_registrations reg on (reg.project_id,reg.duty_id,reg.source_node_id)=(p_project,n."dutyId",n."nodeId")
    join portal_private.staff_duty_tasks dest on (dest.project_id,dest.id)=(reg.project_id,reg.duty_id)
    where n."nodeId"='duty:'||reg.source_duty_id and dest.assignee_id=p_actor and dest.shared_team is null and dest.deleted_at is null
  )
  insert into portal_private.staff_workflow_related_bands(project_id,source_case_id,target_case_id,created_by)
    select p_project,src.execution,dest.execution,p_actor from portal_private.staff_workflow_related_bands r
    join fresh src on src.original=r.source_case_id join fresh dest on dest.original=r.target_case_id
    where r.project_id=p_project and r.ended_at is null;
$$;
revoke all on function portal_private.staff_map_register_peers(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function public.portal_staff_workflow_map_related_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,
  p_source_case_id uuid,p_target_case_id uuid,p_source_revision integer,p_target_revision integer,p_file_ids uuid[],
  p_link_revision integer,p_remove boolean,p_link_id uuid default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_related(p_project_id,p_expected_actor_id,p_request_id,p_source_case_id,p_target_case_id,
    p_source_revision,p_target_revision,p_file_ids,p_link_revision,p_remove,p_link_id);
$$;

-- Keep counts, original downloads and ZIP on the same per-original grants.
-- Appending these explicitly selected uses does not add a recursive edge.
do $integrate$
declare edit record; body text;
begin
  for edit in select * from (values
    ('portal_private.staff_map_material_uses(uuid,uuid[],uuid[],uuid[])',
      $a$and f.kind='material' and f.committed_at is not null;$a$,
      $b$and f.kind='material' and f.committed_at is not null
  union all
  select r.target_case_id,null,null,f.case_id,f.id,'reused',r.id
  from portal_private.staff_workflow_related_bands r join portal_private.staff_workflow_related_files x on (x.project_id,x.relation_id)=(r.project_id,r.id)
  join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(x.project_id,x.source_case_id,x.file_id)
  where r.project_id=p_project and r.ended_at is null and x.ended_revision is null and r.target_case_id=any(p_targets) and r.source_case_id=any(p_cases)
    and f.committed_at is not null and (f.kind='material' or f.case_id=any(p_finals));$b$),
    ('portal_private.staff_map_overview(uuid,uuid)',
      $a$      c.revision,c.status,c.updated_at$a$,$b$      t.revision duty_revision,c.revision,c.status,c.updated_at$b$),
    ('portal_private.staff_map_overview(uuid,uuid)',
      $a$'canEdit',c.can_edit,'materialCount'$a$,$b$'canEdit',c.can_edit,'dutyRevision',c.duty_revision,'materialCount'$b$),
    ('portal_private.staff_map_overview(uuid,uuid)',
      $a$    'links',coalesce((select jsonb_agg($a$,
      $b$    'relatedBands',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'sourceCaseId',r.source_case_id,
        'targetCaseId',r.target_case_id,'revision',r.revision,'canEdit',dest.can_edit and dest.status='open',
        'fileIds',array(select x.file_id from portal_private.staff_workflow_related_files x
          join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(x.project_id,x.source_case_id,x.file_id)
          where (x.project_id,x.relation_id)=(r.project_id,r.id) and x.ended_revision is null and f.committed_at is not null and (f.kind='material' or src.can_edit)
          order by x.file_id)) order by r.id)
      from portal_private.staff_workflow_related_bands r join cases src on src.id=r.source_case_id
        join cases dest on dest.id=r.target_case_id where r.project_id=p_project and r.ended_at is null),'[]'),
    'links',coalesce((select jsonb_agg($b$),
    ('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)',
      $a$    deleted_on := changed_at;$a$,
      $b$    if exists(select from portal_private.staff_workflow_related_bands r where r.project_id=p_project and r.ended_at is null
          and (r.source_case_id=task.id or r.target_case_id=task.id)) then
        raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
      end if;
    deleted_on := changed_at;$b$),
    ('portal_private.staff_workflow_file_list(uuid,uuid,uuid)',
      $a$  ) x;$a$,
      $b$    union all
    select portal_private.staff_workflow_file_json(f)||jsonb_build_object('id',x.id,'caseId',r.target_case_id,
      'kind','material','stepKey',null,'dotKey',null,'relatedBandId',r.id,'originalCaseId',f.case_id,'originalFileId',f.id,
      'originalCaseTitle',t.title,'canShareOriginal',false),f.committed_at,x.id
    from portal_private.staff_workflow_related_bands r join portal_private.staff_workflow_related_files x
      on (x.project_id,x.relation_id)=(r.project_id,r.id) join portal_private.staff_workflow_files f
      on (f.project_id,f.case_id,f.id)=(x.project_id,x.source_case_id,x.file_id)
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(r.project_id,r.source_case_id)
    where (r.project_id,r.target_case_id)=(p_project,p_case) and r.ended_at is null and x.ended_revision is null and t.deleted_at is null and f.committed_at is not null
      and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
      and (f.kind='material' or portal_private.staff_workflow_can_read_final(p_project,r.source_case_id,p_actor,actor.can_manage))
  ) x;$b$)
  ) edits(signature,anchor,replacement) loop
    body:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(body,edit.anchor))<>2 then raise exception 'Unexpected definition of %',edit.signature; end if;
    execute replace(body,edit.anchor,edit.replacement);
  end loop;
end;
$integrate$;

revoke all on function portal_private.staff_map_related(uuid,uuid,uuid,uuid,uuid,integer,integer,uuid[],integer,boolean,uuid),
  public.portal_staff_workflow_map_related_v1(uuid,uuid,uuid,uuid,uuid,integer,integer,uuid[],integer,boolean,uuid)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_map_related(uuid,uuid,uuid,uuid,uuid,integer,integer,uuid[],integer,boolean,uuid),
  public.portal_staff_workflow_map_related_v1(uuid,uuid,uuid,uuid,uuid,integer,integer,uuid[],integer,boolean,uuid) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

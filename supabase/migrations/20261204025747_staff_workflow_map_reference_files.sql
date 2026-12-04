begin;

-- Template designations and calendar reference files never enter the evidence
-- ledger. Both point directly to the original and confer no Storage grant.
create table portal_private.staff_map_file_defaults (
  project_id uuid not null, domain_key text not null, source_case_id uuid not null, file_id uuid not null,
  designated_by uuid not null references auth.users(id), designated_at timestamptz not null default statement_timestamp(),
  primary key (project_id,domain_key,source_case_id,file_id),
  foreign key (project_id,source_case_id,file_id) references portal_private.staff_workflow_files(project_id,case_id,id)
);
create index staff_map_file_defaults_original on portal_private.staff_map_file_defaults(project_id,source_case_id,file_id);
create index staff_map_file_defaults_actor on portal_private.staff_map_file_defaults(designated_by);

create table portal_private.staff_duty_reference_files (
  project_id uuid not null, duty_id uuid not null, source_case_id uuid not null, file_id uuid not null,
  selected_by uuid not null references auth.users(id), selected_at timestamptz not null default statement_timestamp(),
  primary key (project_id,duty_id,source_case_id,file_id),
  foreign key (project_id,duty_id) references portal_private.staff_duty_tasks(project_id,id),
  foreign key (project_id,source_case_id,file_id) references portal_private.staff_workflow_files(project_id,case_id,id)
);
create index staff_duty_reference_files_original on portal_private.staff_duty_reference_files(project_id,source_case_id,file_id);
create index staff_duty_reference_files_actor on portal_private.staff_duty_reference_files(selected_by);
alter table portal_private.staff_map_file_defaults enable row level security;
alter table portal_private.staff_duty_reference_files enable row level security;
revoke all on portal_private.staff_map_file_defaults,portal_private.staff_duty_reference_files from public,anon,authenticated,service_role;
grant select,insert,delete on portal_private.staff_map_file_defaults to portal_foundation_executor;
grant select,insert on portal_private.staff_duty_reference_files to portal_foundation_executor;
create policy file_default_read on portal_private.staff_map_file_defaults for select to portal_foundation_executor using(true);
create policy file_default_insert on portal_private.staff_map_file_defaults for insert to portal_foundation_executor
  with check(designated_by=(select portal_private.foundation_actor()));
create policy file_default_remove on portal_private.staff_map_file_defaults for delete to portal_foundation_executor using(true);
create policy reference_file_read on portal_private.staff_duty_reference_files for select to portal_foundation_executor using(true);
create policy reference_file_insert on portal_private.staff_duty_reference_files for insert to portal_foundation_executor
  with check(selected_by=(select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Query both ends as this actor. An inaccessible execution cannot contribute
-- file names, uses, classifications, counts or default indicators.
create function portal_private.staff_map_file_rows(p_project uuid,p_actor uuid,ctx jsonb,p_source uuid,p_file uuid)
returns table(domain_key text,source_id uuid,file_id uuid,is_default boolean,can_designate boolean,used_at timestamptz,item jsonb)
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare actor record; domain_ text; focus_ uuid; filter_stage text:=ctx->>'stepKey'; filter_dot text:=ctx->>'dotKey';
  stage_title text; dot_title text; refs_only boolean:=coalesce(ctx->'referencesOnly'='true'::jsonb,false);
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if ctx ? 'caseId' then
    if not portal_private.ops_uuid(ctx->'caseId') or (filter_dot is not null and filter_stage is null) then
      raise exception using errcode='22023',message='staff_workflow_invalid_command';
    end if;
    focus_:=(ctx->>'caseId')::uuid;
    if not exists(select from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,focus_) and t.deleted_at is null and
      portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)) then
      raise exception using errcode='42501',message='staff_workflow_unavailable';
    end if;
    if not refs_only then domain_:=portal_private.staff_workflow_case_domain_key(p_project,focus_); end if;
    if filter_stage is not null then
      select s.title,d.dot->>'title' into stage_title,dot_title from portal_private.staff_workflow_steps s
      left join lateral (select dot from jsonb_array_elements(s.timeline->'subtasks') dot where dot->>'key'=filter_dot) d on true
      where (s.project_id,s.case_id,s.step_key)=(p_project,focus_,filter_stage);
      if not found or (filter_dot is not null and dot_title is null) then
        raise exception using errcode='22023',message='staff_workflow_invalid_steps';
      end if;
    end if;
  elsif jsonb_typeof(ctx)='object' and not refs_only and filter_stage is null and
    length(ctx->>'section') between 1 and 200 and length(ctx->>'middleTitle') between 1 and 4000 and
    coalesce(length(ctx->>'boardTaskId'),0)<=200 then
    domain_:=portal_private.staff_workflow_map_domain_key(ctx->>'section',ctx->>'middleTitle',ctx->>'boardTaskId');
  else
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;

  return query
  with visible as materialized (
    select t.id,t.title,t.assignee_id,t.structure from portal_private.staff_duty_tasks t
    where t.project_id=p_project and t.deleted_at is null and
      portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
  ), targets as materialized (
    select v.id from visible v where v.id=focus_ or
      (not refs_only and domain_ is not null and portal_private.staff_workflow_case_domain_key(p_project,v.id)=domain_)
  ), uses as (
    select u.case_id,u.step_key,u.dot_key,u.source_id,u.file_id,u.kind,u.link_id,null::timestamptz selected_at
    from portal_private.staff_map_material_uses(p_project,array(select id from visible),
      array(select id from visible v where actor.can_manage or v.assignee_id=p_actor),array(select id from targets)) u where not refs_only
    union all
    select r.duty_id,null,null,r.source_case_id,r.file_id,'reference',null,r.selected_at
      from portal_private.staff_duty_reference_files r join targets t on t.id=r.duty_id where r.project_id=p_project
  ), located as (
    select u.*,f,src.title source_title,dst.title dest_title,s.title step_title,
      coalesce(d.dot->>'title',case when u.kind='linked' then case when l.child_index is null then src.title
          else src.structure->'checklist'->l.child_index->>'title' end end) dot_name,
      def.file_id is not null is_form,
      domain_ is not null and (actor.can_manage or src.assignee_id=p_actor) can_mark,
      coalesce(u.selected_at,m.linked_at,x.selected_at,l.linked_at,f.committed_at) observed
    from uses u join visible dst on dst.id=u.case_id join visible src on src.id=u.source_id
    join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(p_project,u.source_id,u.file_id)
    left join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(p_project,u.case_id,u.step_key)
    left join lateral (select dot from jsonb_array_elements(s.timeline->'subtasks') dot where dot->>'key'=u.dot_key) d on true
    left join portal_private.staff_workflow_dot_links l on u.kind='linked' and (l.project_id,l.id)=(p_project,u.link_id)
    left join portal_private.staff_workflow_material_links m on u.kind='reused' and (m.project_id,m.case_id,m.id)=(p_project,u.case_id,u.link_id)
    left join portal_private.staff_workflow_related_files x on u.kind='reused' and x.ended_revision is null
      and (x.project_id,x.relation_id,x.file_id)=(p_project,u.link_id,u.file_id)
    left join portal_private.staff_map_file_defaults def on (def.project_id,def.domain_key,def.source_case_id,def.file_id)=(p_project,domain_,u.source_id,u.file_id)
    where (p_source is null or u.source_id=p_source) and (p_file is null or u.file_id=p_file)
      and f.committed_at is not null and (f.kind='material' or portal_private.staff_workflow_can_read_final(p_project,src.id,p_actor,actor.can_manage))
  ), dedup as (
    select distinct on (q.source_id,q.file_id) q.* from located q
    where (filter_stage is null or q.step_key=filter_stage or (q.case_id<>focus_ and q.step_title=stage_title))
      and (filter_dot is null or q.dot_key=filter_dot or (q.case_id<>focus_ and q.dot_name=dot_title))
    order by q.source_id,q.file_id,(q.case_id=focus_) desc nulls last,q.observed desc,q.case_id,q.step_key,q.dot_key
  )
  select domain_,q.source_id,q.file_id,q.is_form,q.can_mark,q.observed,
    jsonb_build_object('file',portal_private.staff_workflow_file_json(q.f),'sourceTitle',q.source_title,'caseTitle',q.dest_title,
      'stepTitle',q.step_title,'dotTitle',q.dot_name,'isDefault',q.is_form,'canSetDefault',q.can_mark,'usedAt',q.observed)
    from dedup q;
end;
$$;

create function portal_private.staff_map_files(p_project uuid,p_actor uuid,ctx jsonb,p_offset integer,p_source uuid,p_file uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb;
begin
  if p_offset is null or p_offset<0 or (p_source is null)<>(p_file is null) then raise exception using errcode='22023',message='staff_workflow_invalid_command'; end if;
  with page as materialized (
    select r.*,row_number() over(order by r.is_default desc,r.used_at desc,r.source_id,r.file_id) n
    from portal_private.staff_map_file_rows(p_project,p_actor,ctx,p_source,p_file) r
    order by r.is_default desc,r.used_at desc,r.source_id,r.file_id offset p_offset limit 31
  )
  select jsonb_build_object('hasMore',count(*)>30,'items',coalesce(jsonb_agg(item order by n) filter(where n<=p_offset::bigint+30),'[]'))
    into result from page;
  return result;
end;
$$;

create function portal_private.staff_map_mark_file(p_project uuid,p_actor uuid,ctx jsonb,p_source uuid,p_file uuid,enabled boolean)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare key_ text;
begin
  perform 1 from portal_private.staff_duty_actor(p_project,p_actor,true);
  if enabled is null or p_source is null or p_file is null or ctx ? 'referencesOnly' then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  select r.domain_key into key_ from portal_private.staff_map_file_rows(p_project,p_actor,ctx,p_source,p_file) r where r.can_designate;
  if key_ is null then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
  if enabled then
    insert into portal_private.staff_map_file_defaults(project_id,domain_key,source_case_id,file_id,designated_by)
      values(p_project,key_,p_source,p_file,p_actor) on conflict do nothing;
  else
    delete from portal_private.staff_map_file_defaults where (project_id,domain_key,source_case_id,file_id)=(p_project,key_,p_source,p_file);
  end if;
  return enabled;
end;
$$;

create function portal_private.staff_duty_select_files(p_project uuid,p_actor uuid,p_duty uuid,refs jsonb)
returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare actor record; eligible integer;
begin
  if jsonb_typeof(refs) is distinct from 'array' then raise exception using errcode='22023',message='staff_workflow_invalid_files'; end if;
  if jsonb_array_length(refs)>100 or exists(select from jsonb_array_elements(refs) j
    where not portal_private.ops_keys(j,array['sourceCaseId','fileId']) or portal_private.ops_uuid(j->'sourceCaseId') is not true
      or portal_private.ops_uuid(j->'fileId') is not true) then
    raise exception using errcode='22023',message='staff_workflow_invalid_files';
  end if;
  if jsonb_array_length(refs)=0 then return; end if;
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  with requested as (
    select distinct * from jsonb_to_recordset(refs) as r("sourceCaseId" uuid,"fileId" uuid)
  ), allowed as materialized (
    select f.case_id,f.id from requested r join portal_private.staff_workflow_files f
      on (f.project_id,f.case_id,f.id)=(p_project,r."sourceCaseId",r."fileId")
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p_project,f.case_id)
    where t.deleted_at is null and f.committed_at is not null and
      portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
      and (f.kind='material' or portal_private.staff_workflow_can_read_final(p_project,t.id,p_actor,actor.can_manage))
  ), written as (
    insert into portal_private.staff_duty_reference_files(project_id,duty_id,source_case_id,file_id,selected_by)
      select p_project,p_duty,case_id,id,p_actor from allowed on conflict do nothing
  )
  select count(*) from allowed into eligible;
  if eligible<>jsonb_array_length(refs) then raise exception using errcode='22023',message='staff_duty_reference_selection_changed'; end if;
end;
$$;

-- The task request fingerprint includes the full reference selection, for both
-- standalone duties and the task created inside the workflow command.
do $integrate$
declare body text:=pg_get_functiondef('portal_private.staff_duty_command(uuid,uuid,uuid,jsonb)'::regprocedure); edit record;
begin
  for edit in select * from (values
    ($a$    if not portal_private.ops_keys(p_command,array['op','title','assigneeId','dueOn','visibility'] ||$a$,
     $b$    if not portal_private.ops_keys(p_command,array['op','title','assigneeId','dueOn','visibility'] ||
      case when p_command ? 'referenceFiles' then array['referenceFiles'] else array[]::text[] end ||$b$),
    ($a$    ) returning id into task_id;$a$,
     $b$    ) returning id into task_id;
    if p_command ? 'referenceFiles' then perform portal_private.staff_duty_select_files(p_project,p_actor,task_id,p_command->'referenceFiles'); end if;$b$),
    ($a$        return jsonb_build_object('id',linked_task.id);$a$,
     $b$        if p_command ? 'referenceFiles' then perform portal_private.staff_duty_select_files(p_project,p_actor,linked_task.id,p_command->'referenceFiles'); end if;
        return jsonb_build_object('id',linked_task.id);$b$)
  ) edits(anchor,replacement)
  loop
    if cardinality(string_to_array(body,edit.anchor))<>2 then raise exception 'Unexpected staff duty reference command definition'; end if;
    body:=replace(body,edit.anchor,edit.replacement);
  end loop;
  execute body;
end;
$integrate$;

create function public.portal_staff_workflow_map_files_v1(p_project_id uuid,p_expected_actor_id uuid,p_context jsonb,p_offset integer default 0,
  p_source_case_id uuid default null,p_file_id uuid default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_files(p_project_id,p_expected_actor_id,p_context,p_offset,p_source_case_id,p_file_id);
$$;

create function public.portal_staff_workflow_map_mark_file_v1(p_project_id uuid,p_expected_actor_id uuid,p_context jsonb,p_source_case_id uuid,p_file_id uuid,p_enabled boolean)
returns boolean language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_mark_file(p_project_id,p_expected_actor_id,p_context,p_source_case_id,p_file_id,p_enabled);
$$;

revoke all on function portal_private.staff_map_file_rows(uuid,uuid,jsonb,uuid,uuid),portal_private.staff_map_files(uuid,uuid,jsonb,integer,uuid,uuid),
  portal_private.staff_map_mark_file(uuid,uuid,jsonb,uuid,uuid,boolean),portal_private.staff_duty_select_files(uuid,uuid,uuid,jsonb),
  public.portal_staff_workflow_map_files_v1(uuid,uuid,jsonb,integer,uuid,uuid),public.portal_staff_workflow_map_mark_file_v1(uuid,uuid,jsonb,uuid,uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_map_files(uuid,uuid,jsonb,integer,uuid,uuid),portal_private.staff_map_mark_file(uuid,uuid,jsonb,uuid,uuid,boolean),
  public.portal_staff_workflow_map_files_v1(uuid,uuid,jsonb,integer,uuid,uuid),public.portal_staff_workflow_map_mark_file_v1(uuid,uuid,jsonb,uuid,uuid,boolean) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

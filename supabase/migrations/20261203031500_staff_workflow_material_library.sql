begin;

-- A reuse belongs to a particular DOT. Its foreign key points straight to the
-- immutable original, even when the worker chooses it through a previous reuse.
create table portal_private.staff_workflow_material_links (
  project_id uuid not null,
  case_id uuid not null,
  step_key text not null,
  dot_key text not null check (dot_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
  id uuid not null default gen_random_uuid(),
  source_case_id uuid not null,
  file_id uuid not null,
  linked_by uuid not null references auth.users(id),
  linked_at timestamptz not null default statement_timestamp(),
  primary key (project_id,case_id,step_key,dot_key,source_case_id,file_id),
  unique (project_id,case_id,id),
  foreign key (project_id,case_id,step_key) references portal_private.staff_workflow_steps(project_id,case_id,step_key),
  foreign key (project_id,source_case_id,file_id) references portal_private.staff_workflow_files(project_id,case_id,id)
);
create index staff_workflow_material_links_source on portal_private.staff_workflow_material_links(project_id,source_case_id,file_id);
create index staff_workflow_material_links_actor on portal_private.staff_workflow_material_links(linked_by);
alter table portal_private.staff_workflow_material_links enable row level security;
revoke all on portal_private.staff_workflow_material_links from public,anon,authenticated,service_role;
grant select,insert,delete on portal_private.staff_workflow_material_links to portal_foundation_executor;
create policy material_links_read on portal_private.staff_workflow_material_links for select to portal_foundation_executor using (true);
create policy material_links_delete on portal_private.staff_workflow_material_links for delete to portal_foundation_executor using (true);
create policy material_links_insert on portal_private.staff_workflow_material_links for insert to portal_foundation_executor
  with check (linked_by=(select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_material_link_json(
  l portal_private.staff_workflow_material_links,f portal_private.staff_workflow_files,source_title text,can_forward boolean
) returns jsonb language sql stable security invoker set search_path='' as $json$
  select portal_private.staff_workflow_file_json(f) || jsonb_build_object(
    'id',l.id,'caseId',l.case_id,'stepKey',l.step_key,'dotKey',l.dot_key,
    'originalCaseId',f.case_id,'originalFileId',f.id,'originalCaseTitle',source_title,'canShareOriginal',can_forward);
$json$;

-- File lists are consumed by the DOT, final evidence summary and calendar hover.
-- A reference never grants anyone access to the originating case or bytes.
create or replace function portal_private.staff_workflow_file_list(p_project uuid,p_actor uuid,p_case uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $list$
declare actor record; finals boolean; files jsonb;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  select portal_private.staff_workflow_can_read_final(p_project,p_case,p_actor,s.can_manage) into strict finals
    from portal_private.staff_workflow_scope(p_project,p_actor,p_case,false) s;
  select coalesce(jsonb_agg(x.item order by x.observed,x.id),'[]'::jsonb) into files from (
    select portal_private.staff_workflow_file_json(f) item,f.committed_at observed,f.id
    from portal_private.staff_workflow_files f
    where (f.project_id,f.case_id)=(p_project,p_case) and f.committed_at is not null and (f.kind='material' or finals)
    union all
    select portal_private.staff_material_link_json(l,f,t.title,actor.can_manage or t.assignee_id=p_actor),l.linked_at,l.id
    from portal_private.staff_workflow_material_links l
    join portal_private.staff_workflow_files f on (f.project_id,f.case_id,f.id)=(l.project_id,l.source_case_id,l.file_id)
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(f.project_id,f.case_id)
    where (l.project_id,l.case_id)=(p_project,p_case) and f.committed_at is not null and f.kind='material'
      and t.deleted_at is null and portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
  ) x;
  return files;
end;
$list$;

create function portal_private.staff_material_link(p_project uuid,p_actor uuid,p_case uuid,p_step text,p_dot text,p_source uuid,p_file uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $link$
declare
  f portal_private.staff_workflow_files;
  l portal_private.staff_workflow_material_links;
  source_task portal_private.staff_duty_tasks;
  scope record;
begin
  -- Acquires the same project/case write locks as reassignment, closure and
  -- timeline edits. Repeating a successful link never creates a second row.
  select * into strict scope from portal_private.staff_workflow_scope(p_project,p_actor,p_case,true);
  if not exists (select from portal_private.staff_workflow_steps s, jsonb_array_elements(s.timeline->'subtasks') d
    where (s.project_id,s.case_id,s.step_key)=(p_project,p_case,p_step) and d->>'key'=p_dot) then
    raise exception using errcode='22023',message='staff_workflow_invalid_dot';
  end if;
  perform 1 from portal_private.staff_workflow_scope(p_project,p_actor,p_source,false);
  select * into source_task from portal_private.staff_duty_tasks where (project_id,id)=(p_project,p_source) and deleted_at is null;
  if not found then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
  select * into f from portal_private.staff_workflow_files where (project_id,case_id,id)=(p_project,p_source,p_file)
    and kind='material' and committed_at is not null;
  if not found then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
  if (p_case,p_step,p_dot)=(f.case_id,f.step_key,f.dot_key) then return portal_private.staff_workflow_file_json(f); end if;
  insert into portal_private.staff_workflow_material_links(project_id,case_id,step_key,dot_key,source_case_id,file_id,linked_by)
    values(p_project,p_case,p_step,p_dot,p_source,p_file,p_actor) on conflict do nothing;
  select * into strict l from portal_private.staff_workflow_material_links where
    (project_id,case_id,step_key,dot_key,source_case_id,file_id)=(p_project,p_case,p_step,p_dot,p_source,p_file);
  return portal_private.staff_material_link_json(l,f,source_task.title,scope.can_manage or source_task.assignee_id=p_actor);
end;
$link$;

-- A mistaken reference can be removed without modifying its source or any
-- immutable handoff which has already explicitly shared that original.
create function portal_private.staff_material_unlink(p_project uuid,p_actor uuid,p_case uuid,p_link uuid)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $unlink$
begin
  perform 1 from portal_private.staff_workflow_scope(p_project,p_actor,p_case,true);
  if p_link is null then raise exception using errcode='22023',message='staff_workflow_invalid_files'; end if;
  delete from portal_private.staff_workflow_material_links where (project_id,case_id,id)=(p_project,p_case,p_link);
  return true;
end;
$unlink$;

create function portal_private.staff_material_library(
  p_project uuid,p_actor uuid,p_query text,p_section text,p_dot_title text,p_offset integer,p_dot_key text
) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $library$
declare
  actor record;
  result jsonb;
  q text:=lower(btrim(p_query));
  dot_name text:=lower(btrim(p_dot_title));
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_offset is null or p_offset<0 or p_query is null or length(p_query)>200 or p_section is null or length(p_section)>200
    or p_dot_title is null or length(p_dot_title)>200 or p_dot_key is null or length(p_dot_key)>64 then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  with visible_cases as materialized (
    select t.id,t.title,coalesce(nullif(btrim(t.structure->>'section'),''),c.attached_section,c.template_section,
      case c.category when 'inspection' then '구매·검수' when 'event' then '행사·홍보' else '공통 업무' end) section
    from portal_private.staff_workflow_cases c join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(c.project_id,c.id)
    where c.project_id=p_project and t.deleted_at is null
      and portal_private.staff_workflow_visible(p_project,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
  ), originals as materialized (
    select f from portal_private.staff_workflow_files f join visible_cases c on c.id=f.case_id
    where f.project_id=p_project and f.kind='material' and f.committed_at is not null
  ), uses as (
    select (o.f).case_id source_id,(o.f).id file_id,(o.f).case_id case_id,(o.f).step_key step_key,(o.f).dot_key dot_key,
      null::text legacy_dot,(o.f).committed_at used_at from originals o
    union all
    select l.source_case_id,l.file_id,l.case_id,l.step_key,l.dot_key,null,l.linked_at
    from portal_private.staff_workflow_material_links l where l.project_id=p_project
    union all
    select l.duty_id,item.file_id,l.case_id,l.step_key,null,
      case when l.child_index is null then t.title else t.structure->'checklist'->l.child_index->>'title' end,l.linked_at
    from portal_private.staff_workflow_dot_links l cross join lateral unnest(l.file_ids) item(file_id)
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(l.project_id,l.duty_id)
    where l.project_id=p_project
  ), contexts as materialized (
    select u.source_id,u.file_id,c.id case_id,c.title,c.section,s.title step_title,
      coalesce(d.dot->>'title',u.legacy_dot) dot_title,u.dot_key,u.step_key,u.used_at,(o.f).filename filename,(o.f).uploader_name uploader_name
    from uses u join originals o on ((o.f).case_id,(o.f).id)=(u.source_id,u.file_id)
    join visible_cases c on c.id=u.case_id
    left join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(p_project,c.id,u.step_key)
    left join lateral (select dot from jsonb_array_elements(s.timeline->'subtasks') dot where dot->>'key'=u.dot_key) d on true
  ), matches as (
    select ctx.*,coalesce((dot_name<>'' and lower(btrim(ctx.dot_title))=dot_name) or
      (p_dot_key ~ '^[a-f0-9A-F]{8}-[a-f0-9A-F-]{27}$' and ctx.dot_key=p_dot_key),false) same_dot
    from contexts ctx where (p_section='' or ctx.section=p_section) and
      (q='' or strpos(lower(concat_ws(' ',ctx.filename,ctx.title,ctx.section,ctx.step_title,ctx.dot_title,ctx.uploader_name)),q)>0)
  ), distinct_files as (
    select distinct on (source_id,file_id) * from matches
    order by source_id,file_id,same_dot desc,used_at desc,case_id,step_key,dot_key
  ), page as materialized (
    select m.*,row_number() over(order by same_dot desc,used_at desc,source_id,file_id) pos
    from distinct_files m order by same_dot desc,used_at desc,source_id,file_id offset p_offset limit 31
  )
  select jsonb_build_object('sections',(select coalesce(jsonb_agg(se.section order by se.section),'[]') from (select distinct section from contexts) se),
    'hasMore',(select count(*)>30 from page),
    'items',coalesce((select jsonb_agg(jsonb_build_object('file',portal_private.staff_workflow_file_json(o.f),'caseTitle',p.title,'originalCaseTitle',src.title,
      'section',p.section,'stepTitle',p.step_title,'dotTitle',p.dot_title,'sameDot',p.same_dot) order by p.pos)
      from page p join originals o on ((o.f).case_id,(o.f).id)=(p.source_id,p.file_id)
      join visible_cases src on src.id=p.source_id where p.pos<=p_offset::bigint+30),'[]'))
    into result;
  return result;
end;
$library$;

create function public.portal_staff_workflow_material_library_v1(p_project_id uuid,p_expected_actor_id uuid,
  p_query text default '',p_section text default '',p_dot_title text default '',p_offset integer default 0,p_dot_key text default '')
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_material_library(p_project_id,p_expected_actor_id,p_query,p_section,p_dot_title,p_offset,p_dot_key);
$$;
create function public.portal_staff_workflow_link_material_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_step_key text,
  p_dot_key text,p_source_case_id uuid,p_file_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_material_link(p_project_id,p_expected_actor_id,p_case_id,p_step_key,p_dot_key,p_source_case_id,p_file_id);
$$;

create function public.portal_staff_workflow_unlink_material_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_link_id uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_material_unlink(p_project_id,p_expected_actor_id,p_case_id,p_link_id);
$$;

revoke all on function portal_private.staff_material_unlink(uuid,uuid,uuid,uuid), public.portal_staff_workflow_unlink_material_v1(uuid,uuid,uuid,uuid),
  portal_private.staff_material_link_json(portal_private.staff_workflow_material_links,portal_private.staff_workflow_files,text,boolean),
  portal_private.staff_material_library(uuid,uuid,text,text,text,integer,text),
  portal_private.staff_material_link(uuid,uuid,uuid,text,text,uuid,uuid),public.portal_staff_workflow_material_library_v1(uuid,uuid,text,text,text,integer,text),
  public.portal_staff_workflow_link_material_v1(uuid,uuid,uuid,text,text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_material_unlink(uuid,uuid,uuid,uuid), public.portal_staff_workflow_unlink_material_v1(uuid,uuid,uuid,uuid),
  portal_private.staff_material_library(uuid,uuid,text,text,text,integer,text),
  portal_private.staff_material_link(uuid,uuid,uuid,text,text,uuid,uuid),public.portal_staff_workflow_material_library_v1(uuid,uuid,text,text,text,integer,text),
  public.portal_staff_workflow_link_material_v1(uuid,uuid,uuid,text,text,uuid,uuid) to authenticated;

-- Keep the original case/file upload checks, including help-request grants and
-- exact Storage reservations. Managers may also contribute to an open DOT;
-- this does not grant a manager assignee-only final/stage upload privileges.
do $integrate$
declare edit record; body text;
begin
  for edit in select * from (values
    ('portal_private.staff_workflow_file_prepare_at(uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text)',
      $src$  select * into strict actor from portal_private.staff_workflow_scope(p_project,p_actor,p_case,f.committed_at is null);$src$,
      $dst$  select * into strict actor from portal_private.staff_workflow_scope(p_project,p_actor,p_case,f.committed_at is null);
  if actor.can_manage and actor.status='open' and p_kind='material' and p_dot is not null then actor.can_edit:=true; end if;$dst$),
    ('portal_private.staff_workflow_object_allowed(text,text,boolean)',
      $src$if f.committed_at is null then return scope.can_edit; end if;$src$,
      $dst$if f.committed_at is null then return scope.can_edit or
      (scope.can_manage and scope.status='open' and f.kind='material' and f.dot_key is not null); end if;$dst$),
    ('portal_private.staff_workflow_file_commit(uuid,uuid,uuid,uuid)',
      $src$if not actor.can_edit then raise exception$src$,
      $dst$if not (actor.can_edit or (actor.can_manage and actor.status='open' and f.kind='material' and f.dot_key is not null))
      then raise exception$dst$),
    ('portal_private.staff_workflow_preserve_dot_files()',
      $src$  ) then raise exception using errcode='22023',message='staff_workflow_dot_has_evidence';$src$,
      $dst$  ) or exists (
    select from portal_private.staff_workflow_material_links l
    where (l.project_id,l.case_id,l.step_key)=(old.project_id,old.case_id,old.step_key)
      and not exists (select from jsonb_array_elements(new.timeline->'subtasks') d where d->>'key'=l.dot_key)
  ) then raise exception using errcode='22023',message='staff_workflow_dot_has_evidence';$dst$),
    ('portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)',
      $src$((f.case_id=target and (f.step_key=step or cmd->>'fileScope'='case'))$src$,
      $dst$((f.case_id=target and (f.step_key=step or cmd->>'fileScope'='case'))
            or ((actor.can_manage or t.assignee_id=p_actor) and exists(
              select from portal_private.staff_workflow_material_links m
              where (m.project_id,m.case_id,m.source_case_id,m.file_id)=(p_project,target,f.case_id,f.id)
                and (m.step_key=step or cmd->>'fileScope'='case')))$dst$),
    ('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)',
      $src$    deleted_on := changed_at;$src$,
      $dst$    if exists(select from portal_private.staff_workflow_material_links l where l.project_id=p_project
      and (l.case_id=task.id or l.source_case_id=task.id)) then
      raise exception using errcode='22023',message='staff_duty_flow_record_in_use';
    end if;
    deleted_on := changed_at;$dst$)
    ) as edits(target,anchor,replacement)
  loop
    body:=pg_get_functiondef(edit.target::regprocedure);
    if cardinality(string_to_array(body,edit.anchor))<>2 then raise exception 'Unexpected definition of %',edit.target; end if;
    execute replace(body,edit.anchor,edit.replacement);
  end loop;
end;
$integrate$;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

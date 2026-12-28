begin;

-- Immutable content ancestry. A reference still uses the existing link RPC.
-- No grant to read the parent is created. A new upload remains a private
-- material of the current assignee, and never becomes a final or a reply.
create table portal_private.staff_material_versions (
  project_id uuid not null, case_id uuid not null, file_id uuid not null,
  parent_case_id uuid not null, parent_file_id uuid not null,
  author_id uuid not null references auth.users(id),
  reason text not null check (length(btrim(reason)) between 1 and 300),
  edition integer not null check (edition >= 2),
  primary key (project_id,case_id,file_id),
  foreign key (project_id,case_id,file_id) references portal_private.staff_workflow_files(project_id,case_id,id),
  foreign key (project_id,parent_case_id,parent_file_id) references portal_private.staff_workflow_files(project_id,case_id,id),
  check (file_id <> parent_file_id)
);
create index staff_material_versions_source on portal_private.staff_material_versions(project_id,parent_case_id,parent_file_id);
create index staff_material_versions_author on portal_private.staff_material_versions(author_id);
alter table portal_private.staff_material_versions enable row level security;
revoke all on portal_private.staff_material_versions from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_material_versions to portal_foundation_executor;
create policy staff_material_versions_read on portal_private.staff_material_versions for select to portal_foundation_executor
  using (author_id=portal_private.foundation_actor());
create policy staff_material_versions_write on portal_private.staff_material_versions for insert to portal_foundation_executor
  with check (author_id=portal_private.foundation_actor());

-- Revert only the temporary privileges granted by this migration.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('material_versions.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('material_versions.revoke_private','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
  if not has_schema_privilege('portal_foundation_executor','public','create') then
    perform set_config('material_versions.revoke_public','yes',true);
    grant create on schema public to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- Do not expose a parent's name, ID or reason via a shared child or at
-- locations where the author has since lost access to either record.
create function portal_private.staff_material_ancestry(f portal_private.staff_workflow_files)
returns jsonb language sql stable security invoker set search_path='' set row_security=on as $$
  select jsonb_build_object('parentCaseId',p.case_id,'parentFileId',p.id,'parentName',p.filename,
    'edition',v.edition,'reason',v.reason)
  from portal_private.staff_material_versions v
  join portal_private.staff_workflow_files p on (p.project_id,p.case_id,p.id)=(v.project_id,v.parent_case_id,v.parent_file_id)
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p.project_id,p.case_id)
  join portal_private.staff_duty_tasks d on (d.project_id,d.id)=(v.project_id,v.case_id)
  where (v.project_id,v.case_id,v.file_id)=(f.project_id,f.case_id,f.id)
    and t.deleted_at is null and d.deleted_at is null and p.committed_at is not null
    and v.author_id=portal_private.foundation_actor() and t.assignee_id=v.author_id and d.assignee_id=v.author_id
    and p.evidence_owner=v.author_id and f.evidence_owner=v.author_id;
$$;

-- Bind the parent only when confirming a newly prepared ordinary DOT
-- upload. The storage check, commit and ancestry insert are one transaction.
create function portal_private.staff_material_revision(p_project uuid,p_actor uuid,p_case uuid,p_file uuid,
  p_source uuid,p_parent uuid,p_hash text,p_reason text,p_check_only boolean)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  original portal_private.staff_workflow_files;
  target portal_private.staff_workflow_files;
  previous portal_private.staff_material_versions;
  edition_no integer;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_check_only is null or p_reason is null or length(btrim(p_reason)) not between 1 and 300
    or p_file is null or p_file=p_parent then
    raise exception using errcode='22023',message='staff_material_version_invalid';
  end if;
  perform 1 from portal_private.staff_workflow_scope(p_project,p_actor,p_source,false);
  select f.* into original from portal_private.staff_workflow_files f
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(f.project_id,f.case_id)
    where (f.project_id,f.case_id,f.id)=(p_project,p_source,p_parent)
      and f.committed_at is not null and f.kind='material' and f.sha256=p_hash
      and f.evidence_owner=p_actor and t.assignee_id=p_actor and t.deleted_at is null;
  if not found then raise insufficient_privilege using message='staff_material_parent_unavailable'; end if;
  perform 1 from portal_private.staff_workflow_scope(p_project,p_actor,p_case,true);
  if not exists (select from portal_private.staff_duty_tasks t where (t.project_id,t.id,t.assignee_id)=(p_project,p_case,p_actor)
    and t.deleted_at is null) then raise insufficient_privilege using message='staff_material_target_unavailable'; end if;
  if p_check_only then return jsonb_build_object('ready',true); end if;
  select * into target from portal_private.staff_workflow_files
    where (project_id,case_id,id)=(p_project,p_case,p_file) and uploader=p_actor and evidence_owner=p_actor
      and kind='material' and dot_key is not null and dot_plan_id is null and help_request_id is null;
  if not found then raise insufficient_privilege using message='staff_material_target_unavailable'; end if;
  if target.committed_at is null then
    if target.sha256=original.sha256 or target.evidence_visibility<>'private'
      or not exists (select from portal_private.staff_workflow_cases c where (c.project_id,c.id)=(p_project,p_case) and c.status='open') then
      raise exception using errcode='22023',message='staff_material_version_invalid';
    end if;
    select edition into edition_no from portal_private.staff_material_versions
      where (project_id,case_id,file_id)=(p_project,p_source,p_parent);
    perform portal_private.staff_workflow_file_commit(p_project,p_actor,p_case,p_file);
    insert into portal_private.staff_material_versions(project_id,case_id,file_id,parent_case_id,parent_file_id,author_id,reason,edition)
      values (p_project,p_case,p_file,p_source,p_parent,p_actor,btrim(p_reason),coalesce(edition_no,1)+1);
  else
    select * into previous from portal_private.staff_material_versions where (project_id,case_id,file_id)=(p_project,p_case,p_file);
    if not found or (previous.parent_case_id,previous.parent_file_id,previous.reason) is distinct from (p_source,p_parent,btrim(p_reason)) then
      raise exception using errcode='40001',message='staff_material_version_conflict';
    end if;
  end if;
  return (select portal_private.staff_workflow_file_json(f) from portal_private.staff_workflow_files f
    where (f.project_id,f.case_id,f.id)=(p_project,p_case,p_file) and f.committed_at is not null);
end;
$$;

create function public.portal_staff_material_revision_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_file_id uuid,
  p_source_case_id uuid,p_parent_file_id uuid,p_parent_hash text,p_reason text,p_check_only boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_material_revision(p_project_id,p_expected_actor_id,p_case_id,p_file_id,
    p_source_case_id,p_parent_file_id,p_parent_hash,p_reason,p_check_only);
$$;

-- Match each query term literally, except that individual leading jamo
-- also match a Hangul syllable with that initial. No user-supplied regex.
create function portal_private.staff_material_match(p_value text,p_query text)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare value_ text:=regexp_replace(lower(normalize(p_value,NFKC)),'[[:space:]]+','','g');
  term text; i integer; j integer; ch integer; initial integer; hit boolean;
begin
  foreach term in array regexp_split_to_array(lower(normalize(p_query,NFKC)),'[[:space:]]+') loop
    if term='' or strpos(value_,term)>0 then continue; end if;
    if term !~ '[ᄀ-ᄒ]' then return false; end if;
    hit:=false;
    for i in 1..length(value_)-length(term)+1 loop
      hit:=true;
      for j in 1..length(term) loop
        ch:=ascii(substr(value_,i+j-1,1));
        initial:=ascii(substr(term,j,1));
        if ch<>initial and not (ch between 44032 and 55203 and initial=4352+(ch-44032)/588) then
          hit:=false; exit;
        end if;
      end loop;
      exit when hit;
    end loop;
    if not hit then return false; end if;
  end loop;
  return true;
end;
$$;

-- Preserve current RLS, visibility filters and deduplication. Rank before
-- pagination. Abort on unexpected definitions rather than replacing policy.
do $patch$
declare
  projection text:=pg_get_functiondef('portal_private.staff_workflow_file_json(portal_private.staff_workflow_files)'::regprocedure);
  library text:=pg_get_functiondef('portal_private.staff_material_library(uuid,uuid,text,text,text,integer,text)'::regprocedure);
  change record;
begin
  if cardinality(string_to_array(projection,'select jsonb_build_object('))<>2 then raise exception 'unexpected file projection'; end if;
  execute replace(projection,'select jsonb_build_object(',
    $a$select coalesce((select jsonb_build_object('ancestry',a.lineage) from (select portal_private.staff_material_ancestry(f) lineage) a
      where a.lineage is not null),'{}'::jsonb) || jsonb_build_object($a$);
  for change in select * from (values
    ($a$select ctx.*,coalesce($a$,$b$select ctx.*,case when q='' or lower(ctx.filename)=q then 0
      when lower(ctx.title)=q or lower(ctx.dot_title)=q then 1 when strpos(lower(ctx.filename),q)=1 then 2
      when strpos(lower(concat_ws(' ',ctx.filename,ctx.title,ctx.step_title,ctx.dot_title)),q)>0 then 3 else 4 end search_order,
      coalesce($b$,1),
    ($a$strpos(lower(concat_ws(' ',ctx.filename,ctx.title,ctx.section,ctx.step_title,ctx.dot_title,ctx.uploader_name)),q)>0$a$,
      $b$portal_private.staff_material_match(concat_ws(' ',ctx.filename,ctx.title,ctx.section,ctx.step_title,ctx.dot_title,ctx.uploader_name),q)$b$,1),
    ('same_dot desc,used_at desc','same_dot desc,search_order,used_at desc',3),
    ($a$'section',p.section,'stepTitle'$a$,$b$'contextCaseId',p.case_id,
        'canRevise',(o.f).evidence_owner=p_actor and exists(select from portal_private.staff_duty_tasks s
          where (s.project_id,s.id,s.assignee_id)=(p_project,p.source_id,p_actor) and s.deleted_at is null),
        'hasNewer',exists(select from portal_private.staff_material_versions v join portal_private.staff_workflow_files f
            on (f.project_id,f.case_id,f.id)=(v.project_id,v.case_id,v.file_id)
          join visible_cases vc on vc.id=v.case_id
          where (v.project_id,v.parent_case_id,v.parent_file_id)=(p_project,p.source_id,p.file_id)
            and v.author_id=p_actor and f.committed_at is not null),
        'locationCount',(select count(*) from contexts c
      where (c.source_id,c.file_id)=(p.source_id,p.file_id)),'section',p.section,'stepTitle'$b$,1)
  ) as changes(anchor,replacement,expected) loop
    if cardinality(string_to_array(library,change.anchor))<>change.expected+1 then raise exception 'unexpected material search projection: %',change.anchor; end if;
    library:=replace(library,change.anchor,change.replacement);
  end loop;
  execute library;
end;
$patch$;
revoke all on function portal_private.staff_material_ancestry(portal_private.staff_workflow_files),
  portal_private.staff_material_match(text,text),
  portal_private.staff_material_revision(uuid,uuid,uuid,uuid,uuid,uuid,text,text,boolean),
  public.portal_staff_material_revision_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_material_revision(uuid,uuid,uuid,uuid,uuid,uuid,text,text,boolean),
  public.portal_staff_material_revision_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,text,boolean) to authenticated;
reset role;
do $leave$
begin
  if current_setting('material_versions.revoke_private',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('material_versions.revoke_public',true)='yes' then
    revoke create on schema public from portal_foundation_executor;
  end if;
  if current_setting('material_versions.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('material_versions.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
notify pgrst,'reload schema';
commit;

begin;

-- Heads point to the last revision containing a selection. A rename or archive
-- writes its history without copying up to 100 cards, labels, or coordinates.
create table portal_private.staff_map_presets (
  project_id uuid not null references public.portal_projects(id),
  actor_id uuid not null references auth.users(id),
  id uuid not null,
  title text not null check (length(title) between 1 and 120),
  revision integer not null check (revision > 0),
  selection_revision integer not null check (selection_revision between 1 and revision),
  archived boolean not null default false,
  primary key (project_id,actor_id,id)
);

create table portal_private.staff_map_preset_revisions (
  project_id uuid not null,
  actor_id uuid not null,
  preset_id uuid not null,
  revision integer not null check (revision > 0),
  request_id uuid not null,
  command_hash bytea not null,
  title text not null,
  members jsonb check (jsonb_typeof(members) = 'array' and jsonb_array_length(members) between 1 and 100),
  archived boolean not null,
  saved_at timestamptz not null default statement_timestamp(),
  primary key (project_id,actor_id,preset_id,revision),
  unique (project_id,actor_id,request_id),
  foreign key (project_id,actor_id,preset_id) references portal_private.staff_map_presets(project_id,actor_id,id)
);

alter table portal_private.staff_map_presets enable row level security;
alter table portal_private.staff_map_preset_revisions enable row level security;
revoke all on portal_private.staff_map_presets,portal_private.staff_map_preset_revisions from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_map_presets,portal_private.staff_map_preset_revisions to portal_foundation_executor;
grant update (title,revision,selection_revision,archived) on portal_private.staff_map_presets to portal_foundation_executor;
create policy staff_map_preset_owner on portal_private.staff_map_presets to portal_foundation_executor
  using (actor_id = (select portal_private.foundation_actor()))
  with check (actor_id = (select portal_private.foundation_actor()));
create policy staff_map_preset_revision_owner on portal_private.staff_map_preset_revisions to portal_foundation_executor
  using (actor_id = (select portal_private.foundation_actor()))
  with check (actor_id = (select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_map_presets_read(p_project uuid,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a record; result jsonb;
begin
  select * into strict a from portal_private.staff_duty_actor(p_project,p_actor,false);
  with heads as materialized (
    select p.id,p.title,p.revision,r.members
    from portal_private.staff_map_presets p
    join portal_private.staff_map_preset_revisions r
      on (r.project_id,r.actor_id,r.preset_id,r.revision)=(p.project_id,p.actor_id,p.id,p.selection_revision)
    where (p.project_id,p.actor_id)=(p_project,p_actor) and not p.archived
  ), cards as materialized (
    select h.id,c.ordinality,c.value->>'nodeId' node_id,c.value->>'childIdentity' child_identity
    from heads h cross join lateral jsonb_array_elements(h.members) with ordinality c(value,ordinality)
  ), resolved as materialized (
    -- The same card can be in several presets. Resolve it only once per read.
    select k.node_id,n.title,n.duty_id,n.duty_revision,n.child_identity
    from (select distinct node_id from cards) k
    cross join lateral portal_private.staff_map_resolve_node(p_project,p_actor,a.team,a.can_manage,k.node_id) n
  ), visible as (
    select c.id,count(*) visible_count,jsonb_agg(c.node_id order by c.ordinality) keys,
      jsonb_agg(jsonb_build_object('nodeId',c.node_id,'title',n.title) order by c.ordinality) items,
      jsonb_object_agg(n.duty_id,n.duty_revision) filter (where n.child_identity is not null) versions
    from cards c join resolved n on n.node_id=c.node_id and n.child_identity is not distinct from c.child_identity
    group by c.id
  )
  select jsonb_build_object('presets',coalesce(jsonb_agg(jsonb_build_object(
    'id',h.id,'title',h.title,'revision',h.revision,'nodeIds',coalesce(v.keys,'[]'),
    'items',coalesce(v.items,'[]'),'expectedDuties',coalesce(v.versions,'{}'),
    'unavailableCount',jsonb_array_length(h.members)-coalesce(v.visible_count,0)
  ) order by h.title,h.id),'[]')) into result
  from heads h left join visible v on v.id=h.id;
  return result;
end;
$$;

create function portal_private.staff_map_preset_save(p_project uuid,p_actor uuid,p_request uuid,p_id uuid,p_expected integer,p_patch jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  a record; head portal_private.staff_map_presets; receipt portal_private.staff_map_preset_revisions;
  fingerprint bytea; saved_members jsonb; versions jsonb; member jsonb; n record; selection_count integer;
begin
  select * into strict a from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_id is null or p_request is null or p_expected is null or p_expected<0 or jsonb_typeof(p_patch) is distinct from 'object'
    or p_patch='{}' or p_patch-array['title','nodeIds','expectedDuties','archive']<>'{}'
    or (p_patch ? 'archive' and p_patch <> '{"archive":true}'::jsonb)
    or (p_patch ? 'expectedDuties' and (not p_patch ? 'nodeIds' or jsonb_typeof(p_patch->'expectedDuties') is distinct from 'object'))
    or (p_patch ? 'title' and (portal_private.ops_text(p_patch->'title',120,true) is not true or p_patch->>'title' ~ '[[:cntrl:]]'))
    or (p_patch ? 'nodeIds' and jsonb_typeof(p_patch->'nodeIds') is distinct from 'array')
    or (p_expected=0 and not (p_patch ? 'title' and p_patch ? 'nodeIds')) then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;

  -- The project read lock protects underlying duty visibility/identity. Only
  -- this actor's preset writers need to serialize with each other.
  perform pg_advisory_xact_lock(hashtextextended('staff-map-preset/'||p_project||'/'||p_actor,0));
  fingerprint:=sha256(convert_to(jsonb_build_array(p_id,p_expected,p_patch)::text,'UTF8'));
  select * into receipt from portal_private.staff_map_preset_revisions
    where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if receipt.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return jsonb_build_object('id',receipt.preset_id);
  end if;
  select * into head from portal_private.staff_map_presets where (project_id,actor_id,id)=(p_project,p_actor,p_id);
  if head.archived or (head.id is null and p_expected>0) then
    raise exception using errcode='42501',message='staff_workflow_unavailable';
  end if;
  if coalesce(head.revision,0)<>p_expected then
    raise exception using errcode='40001',message='staff_workflow_revision_conflict';
  end if;

  if p_patch ? 'nodeIds' then
    selection_count:=jsonb_array_length(p_patch->'nodeIds');
    versions:=coalesce(p_patch->'expectedDuties','{}');
    if selection_count not between 1 and 100
      or exists (select from jsonb_array_elements(p_patch->'nodeIds') m
        where jsonb_typeof(m) is distinct from 'string' or length(m#>>'{}')>225)
      or (select count(distinct m) from jsonb_array_elements(p_patch->'nodeIds') m)<>selection_count
      or exists (select from jsonb_each(versions) v where portal_private.ops_uuid(to_jsonb(v.key)) is not true
        or portal_private.ops_integer(v.value,1,2147483647) is not true
        or not exists (select from jsonb_array_elements_text(p_patch->'nodeIds') m
          where starts_with(m,'duty:'||v.key||'/child:'))) then
      raise exception using errcode='22023',message='staff_workflow_invalid_command';
    end if;
    saved_members:='[]';
    for member in select value from jsonb_array_elements(p_patch->'nodeIds') loop
      select * into n from portal_private.staff_map_resolve_node(p_project,p_actor,a.team,a.can_manage,member#>>'{}');
      if not found then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
      if n.child_index is not null and (versions->>n.duty_id::text)::numeric is distinct from n.duty_revision then
        raise exception using errcode='40001',message='staff_workflow_revision_conflict';
      end if;
      saved_members:=saved_members||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'nodeId',member,'childIdentity',n.child_identity)));
    end loop;
  end if;

  insert into portal_private.staff_map_presets as p(project_id,actor_id,id,title,revision,selection_revision,archived)
    values(p_project,p_actor,p_id,coalesce(btrim(p_patch->>'title'),head.title),p_expected+1,
      case when saved_members is not null then p_expected+1 else head.selection_revision end,p_patch ? 'archive')
    on conflict (project_id,actor_id,id) do update set title=excluded.title,
      revision=excluded.revision,selection_revision=excluded.selection_revision,archived=excluded.archived
    returning * into head;
  insert into portal_private.staff_map_preset_revisions
    (project_id,actor_id,preset_id,revision,request_id,command_hash,title,members,archived)
    values (p_project,p_actor,p_id,head.revision,p_request,fingerprint,head.title,saved_members,head.archived);
  return jsonb_build_object('id',p_id);
end;
$$;

create function public.portal_staff_workflow_map_presets_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_presets_read(p_project_id,p_expected_actor_id);
$$;
create function public.portal_staff_workflow_map_preset_save_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,
  p_preset_id uuid,p_expected_revision integer,p_patch jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_preset_save(p_project_id,p_expected_actor_id,p_request_id,p_preset_id,p_expected_revision,p_patch);
$$;
revoke all on function portal_private.staff_map_presets_read(uuid,uuid),portal_private.staff_map_preset_save(uuid,uuid,uuid,uuid,integer,jsonb),
  public.portal_staff_workflow_map_presets_v1(uuid,uuid),public.portal_staff_workflow_map_preset_save_v1(uuid,uuid,uuid,uuid,integer,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_map_presets_read(uuid,uuid),portal_private.staff_map_preset_save(uuid,uuid,uuid,uuid,integer,jsonb),
  public.portal_staff_workflow_map_presets_v1(uuid,uuid),public.portal_staff_workflow_map_preset_save_v1(uuid,uuid,uuid,uuid,integer,jsonb)
  to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

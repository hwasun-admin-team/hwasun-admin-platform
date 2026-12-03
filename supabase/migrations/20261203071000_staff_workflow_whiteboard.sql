begin;

create table portal_private.staff_map_boards (
  project_id uuid not null, root_id uuid not null, title text, revision integer not null check(revision>0),
  primary key(project_id,root_id), foreign key(project_id,root_id) references portal_private.staff_duty_tasks(project_id,id)
);
create table portal_private.staff_map_positions (
  project_id uuid not null, root_id uuid not null, node_id text not null, duty_id uuid not null,
  child_identity text, x numeric not null check(x between -1000000 and 1000000), y numeric not null check(y between -1000000 and 1000000),
  primary key(project_id,root_id,node_id),foreign key(project_id,root_id) references portal_private.staff_map_boards(project_id,root_id),
  foreign key(project_id,duty_id) references portal_private.staff_duty_tasks(project_id,id)
);
create index staff_map_positions_duty on portal_private.staff_map_positions(project_id,duty_id);
create table portal_private.staff_map_registrations (
  project_id uuid not null, duty_id uuid not null, source_duty_id uuid not null, source_node_id text not null,
  source_revision integer not null, source_case_revision integer, period text not null check(period in ('today','week','month','year')),
  anchor_on date not null, primary key(project_id,duty_id),
  foreign key(project_id,duty_id) references portal_private.staff_duty_tasks(project_id,id),
  foreign key(project_id,source_duty_id) references portal_private.staff_duty_tasks(project_id,id)
);
create index staff_map_registrations_source on portal_private.staff_map_registrations(project_id,source_duty_id);
create table portal_private.staff_map_board_receipts (
  project_id uuid not null references public.portal_projects(id), actor_id uuid not null references auth.users(id),
  request_id uuid not null, command_hash bytea not null, result jsonb not null,
  primary key(project_id,actor_id,request_id)
);
alter table portal_private.staff_map_boards enable row level security;
alter table portal_private.staff_map_positions enable row level security;
alter table portal_private.staff_map_registrations enable row level security;
alter table portal_private.staff_map_board_receipts enable row level security;
revoke all on portal_private.staff_map_boards,portal_private.staff_map_positions,portal_private.staff_map_registrations,
  portal_private.staff_map_board_receipts from public,anon,authenticated,service_role;
grant select,insert,update on portal_private.staff_map_boards,portal_private.staff_map_positions to portal_foundation_executor;
grant delete on portal_private.staff_map_positions to portal_foundation_executor;
grant select,insert on portal_private.staff_map_registrations,portal_private.staff_map_board_receipts to portal_foundation_executor;
create policy staff_map_board_executor on portal_private.staff_map_boards to portal_foundation_executor using(true) with check(true);
create policy staff_map_position_executor on portal_private.staff_map_positions to portal_foundation_executor using(true) with check(true);
create policy staff_map_registration_executor on portal_private.staff_map_registrations for select to portal_foundation_executor using(true);
create policy staff_map_registration_creator on portal_private.staff_map_registrations for insert to portal_foundation_executor with check(
  exists(select from portal_private.staff_duty_tasks t where (t.project_id,t.id,t.assignee_id)=(staff_map_registrations.project_id,
    staff_map_registrations.duty_id,portal_private.foundation_actor()) and t.shared_team is null));
create policy staff_map_board_receipt_actor on portal_private.staff_map_board_receipts to portal_foundation_executor
  using(actor_id=portal_private.foundation_actor()) with check(actor_id=portal_private.foundation_actor());
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Resolve a canonical card against actual, readable records. The caller has
-- authenticated the same project and actor. Client labels never become data.
create function portal_private.staff_map_resolve_node(p_project uuid,p_actor uuid,p_team text,p_manager boolean,p_node text)
returns table(duty_id uuid,duty_revision integer,category text,case_revision integer,node_kind text,title text,section text,
  work_type text,step_key text,dot_key text,child_index integer,child_identity text,can_edit boolean)
language plpgsql volatile security invoker set search_path='' as $$
declare part text[]; tail text; day_ date; t portal_private.staff_duty_tasks; c portal_private.staff_workflow_cases;
  s portal_private.staff_workflow_steps; item jsonb; plan jsonb; anchor_ date; closed_on date; override_ boolean; allowed boolean;
begin
  if p_node is null or length(p_node)>225 then return; end if;
  part:=regexp_match(p_node,'^duty:([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(.*)$');
  if part is null then return; end if;
  duty_id:=part[1]::uuid; tail:=part[2];
  select a.* into t from portal_private.staff_duty_tasks a where (a.project_id,a.id)=(p_project,duty_id)
    and a.deleted_at is null and portal_private.staff_duty_visible_for(p_project,a.id,a.assignee_id,a.shared_team,p_actor,p_team,p_manager);
  if not found then return; end if;
  select a.* into c from portal_private.staff_workflow_cases a where (a.project_id,a.id)=(p_project,duty_id);
  case_revision:=c.revision; category:=c.category; title:=t.title; duty_revision:=t.revision; node_kind:='duty';
  section:=coalesce(nullif(btrim(t.structure->>'section'),''),c.attached_section,c.template_section,
    case c.category when 'inspection' then '구매·검수' when 'event' then '행사·홍보' else '공통 업무' end);
  work_type:=t.structure->>'workType'; can_edit:=p_manager or t.assignee_id=p_actor;
  if tail ~ '^/stage:' then
    part:=regexp_match(tail,'^/stage:([A-Za-z0-9][A-Za-z0-9_-]{0,63})(/dot:([A-Za-z0-9][A-Za-z0-9_-]{0,63}))?$');
    if part is null then return; end if;
    step_key:=part[1]; dot_key:=part[3];
    select st.* into s from portal_private.staff_workflow_steps st where (st.project_id,st.case_id,st.step_key)=(p_project,t.id,part[1]);
    if not found then return; end if;
    node_kind:='stage'; title:=s.title;
    if dot_key is not null then
      select d->>'title' into title from jsonb_array_elements(s.timeline->'subtasks') d where d->>'key'=part[3];
      if not found then return; end if;
      node_kind:='dot';
    end if;
  elsif tail<>'' then
    part:=regexp_match(tail,'^(/child:(0|[1-9][0-9]?))?(/date:([0-9]{4}-[0-9]{2}-[0-9]{2}))?$');
    if part is null then return; end if;
    child_index:=part[2]::integer;
    if child_index is not null then
      item:=t.structure->'checklist'->child_index;
      if item is null then return; end if;
      title:=item->>'title'; work_type:=item->>'workType'; section:=coalesce(item->>'section',section); node_kind:='child';
      -- Legacy positional checklist entries have no immutable identifier.
      child_identity:=coalesce(t.board_source->'childItemIds'->>child_index,'revision:'||t.revision::text);
    end if;
    if part[4] is not null then
      if portal_private.ops_date(to_jsonb(part[4])) is not true then return; end if;
      day_:=part[4]::date; node_kind:='occurrence';
      plan:=coalesce(item->'schedule',coalesce(t.calendar,'{}'::jsonb)||jsonb_build_object('dueOn',t.due_on));
      anchor_:=coalesce((plan->>'dueOn')::date,(plan->>'startOn')::date);
      select (d->>'visible')::boolean into override_ from jsonb_array_elements(t.date_presence) d where
        (d->>'childIndex')::integer is not distinct from child_index and (d->>'date')::date=day_;
      select coalesce((d->>'completedAt')::timestamptz,t.completed_at) at time zone 'Asia/Seoul' into closed_on
        from (select 1) z left join lateral(select v from jsonb_array_elements(t.completed_subtasks) v
          where (v->>'index')::integer=child_index) e(d) on true;
      allowed:=coalesce(override_,plan->'recurring'='true'::jsonb
        and (child_index is not null or not exists(select from jsonb_array_elements(t.structure->'checklist') x where not x ? 'schedule'))
        and (day_=anchor_ or (
          -- A hidden day splits a recurring band; the map keys the preceding visible piece by its end date.
          day_ between (plan->>'startOn')::date and anchor_-1
          and (t.shared_team is not null or coalesce(t.calendar->>'importance','normal')<>'low')
          and exists(select from jsonb_array_elements(t.date_presence) p where (p->>'childIndex')::integer is not distinct from child_index
            and (p->>'date')::date=day_+1 and p->'visible'='false'::jsonb)
        ) or day_>anchor_ and (closed_on is null or day_<=closed_on)
          and (plan->>'repeat'='daily' or plan->>'repeat'='weekly' and (day_-anchor_)%7=0
            or plan->>'repeat'='monthly' and extract(day from day_)=least(extract(day from anchor_),
              extract(day from date_trunc('month',day_)+interval '1 month - 1 day')))));
      -- A previously linked occurrence can outlive a later calendar reschedule.
      if allowed is not true and not exists(select from portal_private.staff_workflow_dot_links l
        join portal_private.staff_duty_tasks pt on (pt.project_id,pt.id)=(l.project_id,l.case_id)
        where (l.project_id,l.duty_id,l.occurrence_on)=(p_project,t.id,day_) and l.child_index is not distinct from part[2]::integer
          and not l.whole_case and pt.deleted_at is null
          and portal_private.staff_duty_visible_for(p_project,pt.id,pt.assignee_id,pt.shared_team,p_actor,p_team,p_manager)) then return; end if;
    end if;
  end if;
  return next;
end;
$$;

-- One batched projection also serves a single-board read. Neither a saved point
-- nor an old title confers access to its anchor or its underlying card.
create function portal_private.staff_map_board_state(p_project uuid,p_actor uuid,p_team text,p_manager boolean,p_root uuid)
returns setof jsonb language sql volatile security invoker set search_path='' as $$
  with roots as materialized (
    select t.id,b.title,coalesce(b.revision,0) revision,(p_manager or t.assignee_id=p_actor) editable
    from portal_private.staff_duty_tasks t left join portal_private.staff_map_boards b on (b.project_id,b.root_id)=(t.project_id,t.id)
    where t.project_id=p_project and t.deleted_at is null and (t.id=p_root or p_root is null and b.root_id is not null)
      and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,p_team,p_manager)
  ), points as (
    select p.root_id,jsonb_agg(jsonb_build_object('nodeId',p.node_id,'x',p.x,'y',p.y) order by p.node_id) items
    from roots r join portal_private.staff_map_positions p on (p.project_id,p.root_id)=(p_project,r.id)
    cross join lateral portal_private.staff_map_resolve_node(p_project,p_actor,p_team,p_manager,p.node_id) n
    where p.child_identity is not distinct from n.child_identity group by p.root_id
  )
  select jsonb_build_object('rootDutyId',r.id,'title',r.title,'revision',r.revision,'canEdit',r.editable,'positions',coalesce(p.items,'[]'))
    from roots r left join points p on p.root_id=r.id order by r.id;
$$;
create function portal_private.staff_map_board_read(p_project uuid,p_actor uuid,p_root uuid) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a record; result jsonb;
begin
  select * into strict a from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_root is null then raise exception using errcode='22023',message='staff_workflow_invalid_command'; end if;
  select row_ into result from portal_private.staff_map_board_state(p_project,p_actor,a.team,a.can_manage,p_root) row_;
  if not found then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
  return result;
end;
$$;
create function portal_private.staff_map_board_save(p_project uuid,p_actor uuid,p_root uuid,p_request uuid,p_version integer,patch jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a record; root record; point jsonb; node record; previous portal_private.staff_map_board_receipts;
  old_version integer; fingerprint bytea;
begin
  select * into strict a from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_root is null or p_version is null or p_version<0 or jsonb_typeof(patch) is distinct from 'object'
    or patch='{}' or patch-array['title','positions','reset']<>'{}' or
    (patch ? 'title' and patch->'title'<>'null' and (jsonb_typeof(patch->'title')<>'string'
      or length(btrim(patch->>'title')) not between 1 and 120 or (patch->>'title') ~ '[[:cntrl:]]'))
    or (patch ? 'reset' and patch->'reset'<>'true'::jsonb)
    or (patch ? 'positions' and jsonb_typeof(patch->'positions') is distinct from 'array') then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  if jsonb_array_length(patch->'positions')>500 or exists(select from jsonb_array_elements(patch->'positions') pt
      group by pt->>'nodeId' having count(*)>1) then raise exception using errcode='22023',message='staff_workflow_invalid_command'; end if;
  select * into root from portal_private.staff_map_resolve_node(p_project,p_actor,a.team,a.can_manage,'duty:'||p_root);
  if not found or not root.can_edit then raise exception using errcode='42501',message='staff_workflow_assignee_required'; end if;
  fingerprint:=sha256(convert_to(jsonb_build_array('layout',p_root,p_version,patch)::text,'UTF8'));
  select * into previous from portal_private.staff_map_board_receipts where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if previous.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return portal_private.staff_map_board_read(p_project,p_actor,p_root);
  end if;
  select revision into old_version from portal_private.staff_map_boards where (project_id,root_id)=(p_project,p_root);
  if coalesce(old_version,0)<>p_version then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
  insert into portal_private.staff_map_boards(project_id,root_id,title,revision)
    values(p_project,p_root,btrim(patch->>'title'),p_version+1)
    on conflict(project_id,root_id) do update set revision=excluded.revision,
      title=case when patch ? 'title' then excluded.title else staff_map_boards.title end;
  if patch ? 'reset' then
    delete from portal_private.staff_map_positions p using portal_private.staff_duty_tasks t
      where (p.project_id,p.root_id)=(p_project,p_root) and (t.project_id,t.id)=(p.project_id,p.duty_id)
        and (t.assignee_id=p_actor or a.can_manage);
  end if;
  for point in select value from jsonb_array_elements(patch->'positions') loop
    if not portal_private.ops_keys(point-'dutyRevision',array['nodeId','x','y'])
      or (point ? 'dutyRevision' and portal_private.ops_integer(point->'dutyRevision',1,2147483647) is not true)
      or jsonb_typeof(point->'nodeId') is distinct from 'string'
      or jsonb_typeof(point->'x') is distinct from 'number' or jsonb_typeof(point->'y') is distinct from 'number'
      or abs((point->>'x')::numeric)>1000000 or abs((point->>'y')::numeric)>1000000 then
      raise exception using errcode='22023',message='staff_workflow_invalid_command';
    end if;
    select * into node from portal_private.staff_map_resolve_node(p_project,p_actor,a.team,a.can_manage,point->>'nodeId');
    if not found or not node.can_edit then raise exception using errcode='42501',message='staff_workflow_assignee_required'; end if;
    if (node.child_index is not null and not point ? 'dutyRevision') or (point->>'dutyRevision')::integer<>node.duty_revision then
      raise exception using errcode='40001',message='staff_workflow_revision_conflict';
    end if;
    insert into portal_private.staff_map_positions(project_id,root_id,node_id,duty_id,child_identity,x,y)
      values(p_project,p_root,point->>'nodeId',node.duty_id,node.child_identity,(point->>'x')::numeric,(point->>'y')::numeric)
      on conflict(project_id,root_id,node_id) do update set x=excluded.x,y=excluded.y,child_identity=excluded.child_identity;
  end loop;
  insert into portal_private.staff_map_board_receipts values(p_project,p_actor,p_request,fingerprint,'{}');
  return portal_private.staff_map_board_read(p_project,p_actor,p_root);
end;
$$;

-- Historical identity stays in the database. A new audience cannot use
-- provenance from a copied plan to discover the source of a private task.
create function portal_private.staff_map_registration_origin(p_project uuid,p_duty uuid,p_actor uuid,p_team text,p_manager boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select coalesce((select jsonb_build_object('registrationSource',jsonb_build_object(
    'nodeId',r.source_node_id,'sourceDutyId',r.source_duty_id,'period',r.period,'anchorOn',r.anchor_on))
    from portal_private.staff_map_registrations r join portal_private.staff_duty_tasks t
      on (t.project_id,t.id)=(r.project_id,r.source_duty_id)
    where (r.project_id,r.duty_id)=(p_project,p_duty) and t.deleted_at is null
      and (strpos(r.source_node_id,'/child:')=0 or t.revision=r.source_revision)
      and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,p_team,p_manager)),'{}');
$$;

-- The normal attach command owns case, stage and audit creation. For a fresh
-- registered execution it can load an authorized exact plan in place of the
-- department's default template. No completion, stage notes or files follow.
create function portal_private.staff_map_registered_plan(p_project uuid,p_actor uuid,p_duty uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key',s.step_key,'title',s.title,'requirement',s.requirement,'hint',s.hint))
    || s.timeline || case when s.timeline ? 'subtasks' then jsonb_build_object('subtasks',(
      select coalesce(jsonb_agg(d.value||jsonb_build_object('done',false) order by d.ordinality),'[]')
      from jsonb_array_elements(s.timeline->'subtasks') with ordinality d(value,ordinality))) else '{}'::jsonb end order by s.position)
  from portal_private.staff_map_registrations r
  join portal_private.staff_duty_tasks own on (own.project_id,own.id,own.assignee_id)=(p_project,p_duty,p_actor)
  join portal_private.staff_workflow_steps s on (s.project_id,s.case_id)=(r.project_id,r.source_duty_id)
  where (r.project_id,r.duty_id)=(p_project,p_duty)
    and r.source_node_id in ('duty:'||r.source_duty_id,'duty:'||r.source_duty_id||'/stage:'||s.step_key)
    and exists(select from portal_private.staff_duty_tasks t cross join portal_private.staff_duty_actor(p_project,p_actor,false) a
      where (t.project_id,t.id)=(r.project_id,r.source_duty_id) and t.deleted_at is null
        and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,a.team,a.can_manage));
$$;

do $wire$
declare edit record; def text;
begin
  for edit in select * from (values
    ('portal_private.staff_map_overview(uuid,uuid)',
      '  return result;',
      $p$  return result||jsonb_build_object('whiteboards',(
    select coalesce(jsonb_agg(b),'[]') from portal_private.staff_map_board_state(p_project,p_actor,actor.team,actor.can_manage,null) b));$p$),
    ('portal_private.staff_duty_list(uuid,uuid,text)',
      'portal_private.staff_duty_participants(p_project,t.id,t.assignee_id,p_actor) || jsonb_build_object(',
      'portal_private.staff_duty_participants(p_project,t.id,t.assignee_id,p_actor) || portal_private.staff_map_registration_origin(p_project,t.id,p_actor,actor.team,actor.can_manage) || jsonb_build_object('),
    ('portal_private.staff_workflow_summary(portal_private.staff_workflow_cases,portal_private.staff_duty_tasks,uuid,text,boolean)',
      'portal_private.staff_duty_participants(c.project_id,t.id,t.assignee_id,p_actor) || jsonb_build_object(',
      'portal_private.staff_duty_participants(c.project_id,t.id,t.assignee_id,p_actor) || portal_private.staff_map_registration_origin(c.project_id,t.id,p_actor,p_team,p_manager) || jsonb_build_object('),
    ('portal_private.staff_workflow_attach(uuid,uuid,uuid,jsonb)',
      $p$    select p.* into published from portal_private.staff_workflow_procedures p
      where p.project_id=p_project$p$,
      $p$    steps_:=portal_private.staff_map_registered_plan(p_project,p_actor,target);
    select p.* into published from portal_private.staff_workflow_procedures p
      where steps_ is null and p.project_id=p_project$p$),
    ('portal_private.staff_workflow_attach(uuid,uuid,uuid,jsonb)',
      $p$    else
      -- The same complete v1 definitions$p$,
      $p$    elsif steps_ is null then
      -- The same complete v1 definitions$p$)
  ) changes(signature,anchor,replacement) loop
    def:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(def,edit.anchor))<>2 then raise exception 'Unexpected definition of % at %',edit.signature,edit.anchor; end if;
    execute replace(def,edit.anchor,edit.replacement);
  end loop;
end;
$wire$;

-- A neutral peer is distinct from a hierarchy edge. The related-band migration
-- supplies the implementation of this private hook in the same transaction path.
create function portal_private.staff_map_register_peers(p_project uuid,p_actor uuid,p_created jsonb)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  return;
end;
$$;

create function portal_private.staff_map_restore_registration_links(p_project uuid,p_actor uuid,p_created jsonb)
returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare edge record;
begin
  -- Start with the at-most-100 fresh executions, then join existing whole
  -- links by their indexed endpoints. Never walk into an unselected subtree.
  for edge in
    with fresh as materialized (
      select r.source_duty_id,r.source_node_id,r.duty_id,t.revision
      from jsonb_array_elements(p_created) choice
      join portal_private.staff_map_registrations r on (r.project_id,r.duty_id)=(p_project,(choice->>'dutyId')::uuid)
        and r.source_node_id=choice->>'nodeId'
      join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(r.project_id,r.duty_id)
      join portal_private.staff_duty_tasks t on (t.project_id,t.id,t.assignee_id)=(r.project_id,r.duty_id,p_actor)
    )
    select parent.duty_id parent_id,l.step_key,child.duty_id child_id,child.revision
    from fresh parent join portal_private.staff_workflow_dot_links l
      on (l.project_id,l.case_id)=(p_project,parent.source_duty_id) and l.whole_case
    join fresh child on child.source_duty_id=l.duty_id and child.source_node_id='duty:'||l.duty_id
    where parent.source_node_id in ('duty:'||l.case_id,'duty:'||l.case_id||'/stage:'||l.step_key)
    order by parent.duty_id,l.step_key,child.duty_id
  loop
    perform portal_private.staff_workflow_flow_command(p_project,p_actor,gen_random_uuid(),jsonb_build_object(
      'op','link','caseId',edge.parent_id,'stepKey',edge.step_key,'dutyId',edge.child_id,'childIndex',null,
      'occurrenceOn',null,'wholeCase',true,'sourceRevision',edge.revision));
  end loop;
  perform portal_private.staff_map_register_peers(p_project,p_actor,p_created);
end;
$$;

create function portal_private.staff_map_register(p_project uuid,p_actor uuid,p_request uuid,p_nodes text[],p_period text,p_anchor date,p_versions jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a record; source portal_private.staff_duty_tasks; node record; version_ record;
  nodes text[]; key_ text; parent_key text; target uuid; selected jsonb:='{}';
  created jsonb:='[]'; covered jsonb:='[]'; result jsonb; task jsonb; checklist jsonb; start_on date; due_on date;
  n jsonb; fingerprint bytea; previous portal_private.staff_map_board_receipts;
begin
  select * into strict a from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or p_anchor is null or extract(year from p_anchor) not between 1900 and 2200
    or p_period is null or p_period not in ('today','week','month','year') or coalesce(cardinality(p_nodes),0) not between 1 and 100
    or array_ndims(p_nodes)<>1 or array_position(p_nodes,null) is not null or jsonb_typeof(p_versions) is distinct from 'object' then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  select array_agg(distinct id order by id) into nodes from unnest(p_nodes) id;
  for version_ in select * from jsonb_each(p_versions) loop
    if portal_private.ops_uuid(to_jsonb(version_.key)) is not true or portal_private.ops_integer(version_.value,1,2147483647) is not true or
       not exists(select from unnest(nodes) k where split_part(k,'/',1)='duty:'||version_.key) then
      raise exception using errcode='22023',message='staff_workflow_invalid_command';
    end if;
  end loop;
  fingerprint:=sha256(convert_to(jsonb_build_array('register',nodes,p_period,p_anchor,p_versions)::text,'UTF8'));
  select * into previous from portal_private.staff_map_board_receipts where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if previous.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    if exists(select from unnest(nodes) k where not exists(select from portal_private.staff_duty_tasks t
      where (t.project_id,t.id)=(p_project,substring(split_part(k,'/',1) from 6)::uuid) and t.deleted_at is null
        and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,a.team,a.can_manage))) then
      raise exception using errcode='42501',message='staff_workflow_unavailable';
    end if;
    return previous.result;
  end if;

  if p_period='today' then start_on:=p_anchor; due_on:=p_anchor;
  elsif p_period='week' then start_on:=p_anchor-extract(isodow from p_anchor)::integer+1; due_on:=start_on+6;
  elsif p_period='month' then start_on:=date_trunc('month',p_anchor)::date; due_on:=(start_on+interval '1 month')::date-1;
  else start_on:=make_date(extract(year from p_anchor)::integer,1,1); due_on:=make_date(extract(year from p_anchor)::integer,12,31);
  end if;

  if start_on<date '1900-01-01' or due_on>date '2200-12-31' then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  -- Validate every requested node first, including nodes covered by an ancestor.
  foreach key_ in array nodes loop
    select * into node from portal_private.staff_map_resolve_node(p_project,p_actor,a.team,a.can_manage,key_);
    if not found then raise exception using errcode='42501',message='staff_workflow_unavailable'; end if;
    if node.child_index is not null and not p_versions ? node.duty_id::text or
      (p_versions->>node.duty_id::text)::integer<>node.duty_revision then
      raise exception using errcode='40001',message='staff_workflow_revision_conflict';
    end if;
    selected:=selected||jsonb_build_object(key_,to_jsonb(node));
  end loop;
  foreach key_ in array nodes loop
    select k into parent_key from unnest(nodes) k where left(key_,length(k)+1)=k||'/' order by length(k) limit 1;
    if found then
      covered:=covered||jsonb_build_array(jsonb_build_object('nodeId',key_,'byNodeId',parent_key));
      continue;
    end if;
    n:=selected->key_;
    select * into strict source from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,(n->>'duty_id')::uuid);
    checklist:='[]';
    if n->>'node_kind'='duty' then
      select coalesce(jsonb_agg(v-'schedule' order by i),'[]') into checklist
        from jsonb_array_elements(source.structure->'checklist') with ordinality items(v,i);
    end if;
    task:=jsonb_build_object('op','create','title',n->>'title','assigneeId',p_actor,'dueOn',due_on,'visibility','private',
      'structure',jsonb_build_object('section',n->>'section','workType',n->'work_type','checklist',checklist),
      'calendar',jsonb_build_object('startOn',start_on,'importance',case when n->>'node_kind' in ('dot','occurrence','child') then 'low'
        when n->>'node_kind'='stage' then 'normal' else coalesce(source.calendar->>'importance','normal') end,
        'color',source.calendar->'color','recurring',false));
    target:=(portal_private.staff_duty_command(p_project,p_actor,gen_random_uuid(),task)->>'id')::uuid;
    insert into portal_private.staff_map_registrations(project_id,duty_id,source_duty_id,source_node_id,source_revision,source_case_revision,period,anchor_on)
      values(p_project,target,source.id,key_,source.revision,(n->>'case_revision')::integer,p_period,p_anchor);
    if n->>'category' is not null and n->>'node_kind' in ('stage','duty') then
      perform portal_private.staff_workflow_attach(p_project,p_actor,gen_random_uuid(),jsonb_build_object('op','attach',
        'dutyId',target,'year',extract(year from p_anchor)::integer,'category',n->>'category'));
      if n->>'node_kind'='duty' then
        -- A new expense round inherits its classification, never its execution or evidence.
        update portal_private.staff_workflow_cases dest set expenditure=case when exists(
          select from portal_private.staff_purchase_executions x where (x.project_id,x.case_id)=(p_project,source.id)
            and x.state<>'cancelled') then true else src.expenditure end
          from portal_private.staff_workflow_cases src where (src.project_id,src.id)=(p_project,source.id)
            and (dest.project_id,dest.id)=(p_project,target);
      end if;
    end if;
    created:=created||jsonb_build_array(jsonb_build_object('nodeId',key_,'dutyId',target));
  end loop;
  if jsonb_array_length(created)>1 then
    perform portal_private.staff_map_restore_registration_links(p_project,p_actor,created);
  end if;
  result:=jsonb_build_object('startOn',start_on,'dueOn',due_on,'created',created,'covered',covered);
  insert into portal_private.staff_map_board_receipts values(p_project,p_actor,p_request,fingerprint,result);
  return result;
end;
$$;

create function public.portal_staff_workflow_whiteboard_v1(p_project_id uuid,p_expected_actor_id uuid,p_root_duty_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_board_read(p_project_id,p_expected_actor_id,p_root_duty_id);
$$;
create function public.portal_staff_workflow_whiteboard_save_v1(p_project_id uuid,p_expected_actor_id uuid,p_root_duty_id uuid,
  p_request_id uuid,p_expected_revision integer,p_patch jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_board_save(p_project_id,p_expected_actor_id,p_root_duty_id,p_request_id,p_expected_revision,p_patch);
$$;
create function public.portal_staff_workflow_map_register_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_node_ids text[],
  p_period text,p_anchor_on date,p_expected_duties jsonb default '{}')
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_map_register(p_project_id,p_expected_actor_id,p_request_id,p_node_ids,p_period,p_anchor_on,p_expected_duties);
$$;
revoke all on function portal_private.staff_map_register_peers(uuid,uuid,jsonb),
  portal_private.staff_map_restore_registration_links(uuid,uuid,jsonb),portal_private.staff_map_resolve_node(uuid,uuid,text,boolean,text),
  portal_private.staff_map_registration_origin(uuid,uuid,uuid,text,boolean),portal_private.staff_map_registered_plan(uuid,uuid,uuid),
  portal_private.staff_map_board_state(uuid,uuid,text,boolean,uuid),portal_private.staff_map_board_read(uuid,uuid,uuid),
  portal_private.staff_map_board_save(uuid,uuid,uuid,uuid,integer,jsonb),portal_private.staff_map_register(uuid,uuid,uuid,text[],text,date,jsonb),
  public.portal_staff_workflow_whiteboard_v1(uuid,uuid,uuid),public.portal_staff_workflow_whiteboard_save_v1(uuid,uuid,uuid,uuid,integer,jsonb),
  public.portal_staff_workflow_map_register_v1(uuid,uuid,uuid,text[],text,date,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_map_board_read(uuid,uuid,uuid),portal_private.staff_map_board_save(uuid,uuid,uuid,uuid,integer,jsonb),
  portal_private.staff_map_register(uuid,uuid,uuid,text[],text,date,jsonb),public.portal_staff_workflow_whiteboard_v1(uuid,uuid,uuid),
  public.portal_staff_workflow_whiteboard_save_v1(uuid,uuid,uuid,uuid,integer,jsonb),
  public.portal_staff_workflow_map_register_v1(uuid,uuid,uuid,text[],text,date,jsonb) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

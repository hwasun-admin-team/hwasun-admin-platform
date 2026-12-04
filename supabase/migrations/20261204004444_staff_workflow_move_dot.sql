begin;

-- Only the relocation helper can change the routing metadata of another
-- employee's original or help request. Upload/confirmation policies stay scoped.
create role portal_dot_route_executor nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant portal_dot_route_executor to current_user with inherit false,set true;
grant usage,create on schema portal_private to portal_dot_route_executor;
grant select(project_id,case_id,step_key,dot_key), update(step_key,dot_key)
  on portal_private.staff_workflow_files,portal_private.staff_workflow_material_links to portal_dot_route_executor;
grant select(project_id,case_id,step_key,dot_key),update(step_key,dot_key,step_title)
  on portal_private.staff_workflow_stage_help to portal_dot_route_executor;
do $rights$
declare target regclass;
begin
  foreach target in array array['portal_private.staff_workflow_files'::regclass,
    'portal_private.staff_workflow_material_links'::regclass,'portal_private.staff_workflow_stage_help'::regclass] loop
    execute format('create policy dot_route_read on %s for select to portal_dot_route_executor using(dot_key is not null)',target);
    execute format('create policy dot_route_update on %s for update to portal_dot_route_executor using(dot_key is not null) with check(dot_key is not null)',target);
  end loop;
end;
$rights$;
set local role portal_dot_route_executor;
create function portal_private.staff_dot_route_evidence(p_project uuid,p_case uuid,p_from text,p_key text,p_to text,p_new_key text,p_title text)
returns void language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  -- One SQL statement changes both sides of the help request/file foreign key.
  with moved_help as (
    update portal_private.staff_workflow_stage_help set step_key=p_to,dot_key=p_new_key,step_title=p_title
    where (project_id,case_id,step_key,dot_key)=(p_project,p_case,p_from,p_key)
  )
  update portal_private.staff_workflow_files set step_key=p_to,dot_key=p_new_key
    where (project_id,case_id,step_key,dot_key)=(p_project,p_case,p_from,p_key);
  update portal_private.staff_workflow_material_links set step_key=p_to,dot_key=p_new_key
    where (project_id,case_id,step_key,dot_key)=(p_project,p_case,p_from,p_key);
end;
$$;
revoke all on function portal_private.staff_dot_route_evidence(uuid,uuid,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_dot_route_evidence(uuid,uuid,text,text,text,text,text) to portal_foundation_executor;
reset role;
revoke create on schema portal_private from portal_dot_route_executor;
grant portal_dot_route_executor to current_user with inherit false,set false;

create index staff_workflow_dot_move_history on portal_private.staff_workflow_events(project_id,case_id,revision)
  where timeline_change->>'action'='moveDot';

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_workflow_move_dot(p_project uuid,p_actor uuid,p_request uuid,cmd jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare
  actor record; scope record; prior portal_private.staff_workflow_events; src portal_private.staff_workflow_steps;
  dest portal_private.staff_workflow_steps; target uuid; src_key text:=cmd->>'stepKey'; dest_key text:=cmd->>'toStepKey';
  dot_key text:=cmd->>'dotKey'; dest_dot text:=dot_key; item jsonb; old_pos integer; new_pos integer;
  original jsonb; remaining jsonb; siblings jsonb; next_dots jsonb; next_rev integer;
  old_node text; new_node text; move_ jsonb; recorded timestamptz:=clock_timestamp();
  fingerprint bytea:=sha256(convert_to(cmd::text,'UTF8'));
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_request is null or not portal_private.ops_keys(cmd,array['op','action','id','expectedRevision','stepKey','dotKey','toStepKey','position'])
    or cmd->>'op' is distinct from 'editTimeline' or cmd->>'action' is distinct from 'moveDot'
    or portal_private.ops_uuid(cmd->'id') is not true or portal_private.ops_integer(cmd->'expectedRevision',1,2147483646) is not true
    or portal_private.ops_integer(cmd->'position',1,20) is not true or exists(
      select from unnest(array['stepKey','dotKey','toStepKey']) k where jsonb_typeof(cmd->k) is distinct from 'string'
        or cmd->>k !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$') then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  target:=(cmd->>'id')::uuid;
  select * into prior from portal_private.staff_workflow_events where (project_id,actor_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if prior.command_hash<>fingerprint then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    perform portal_private.staff_workflow_scope(p_project,p_actor,target,false);
    return jsonb_build_object('id',target,'revision',prior.revision);
  end if;
  select * into strict scope from portal_private.staff_workflow_scope(p_project,p_actor,target,true);
  if not (scope.can_edit or scope.can_manage) then raise exception using errcode='42501',message='staff_workflow_assignee_required'; end if;
  if scope.revision<>(cmd->>'expectedRevision')::integer then raise exception using errcode='40001',message='staff_workflow_revision_conflict'; end if;
  select * into src from portal_private.staff_workflow_steps where (project_id,case_id,step_key)=(p_project,target,src_key);
  select * into dest from portal_private.staff_workflow_steps where (project_id,case_id,step_key)=(p_project,target,dest_key);
  if src.step_key is null or dest.step_key is null then raise exception using errcode='22023',message='staff_workflow_invalid_steps'; end if;
  if (src.requirement='required' and src.status='skipped') or (dest.requirement='required' and dest.status='skipped') then
    raise exception using errcode='22023',message='staff_workflow_approved_step_locked';
  end if;
  original:=coalesce(src.timeline->'subtasks','[]');
  select d,ord::integer into item,old_pos from jsonb_array_elements(original) with ordinality x(d,ord) where d->>'key'=dot_key;
  if item is null then raise exception using errcode='22023',message='staff_workflow_invalid_steps'; end if;
  remaining:=original-(old_pos-1);
  siblings:=case when src_key=dest_key then remaining else coalesce(dest.timeline->'subtasks','[]') end;
  new_pos:=(cmd->>'position')::integer;
  if new_pos>jsonb_array_length(siblings)+1 or jsonb_array_length(siblings)>=20 then
    raise exception using errcode='22023',message='staff_workflow_invalid_steps';
  end if;
  -- Older plans only guarantee key uniqueness within a stage. Move the
  -- distinct item and record the remapping if its destination already uses that key.
  if exists(select from jsonb_array_elements(siblings) d where d->>'key'=dot_key) then
    dest_dot:=gen_random_uuid()::text;
    item:=jsonb_set(item,'{key}',to_jsonb(dest_dot));
  end if;
  next_dots:=jsonb_insert(siblings,array[(new_pos-1)::text],item);
  if src_key<>dest_key then
    old_node:='duty:'||target||'/stage:'||src_key||'/dot:'||dot_key;
    new_node:='duty:'||target||'/stage:'||dest_key||'/dot:'||dest_dot;
    perform portal_private.staff_dot_route_evidence(p_project,target,src_key,dot_key,dest_key,dest_dot,dest.title);
    -- A deleted destination DOT may have left a hidden coordinate. Only the
    -- current item's saved point should follow it onto boards where it was placed.
    update portal_private.staff_map_boards b set revision=b.revision+1 where b.project_id=p_project and exists(
      select from portal_private.staff_map_positions p where (p.project_id,p.root_id,p.duty_id)=(p_project,b.root_id,target)
        and p.node_id in (old_node,new_node));
    delete from portal_private.staff_map_positions where (project_id,duty_id,node_id)=(p_project,target,new_node);
    update portal_private.staff_map_positions set node_id=new_node where (project_id,duty_id,node_id)=(p_project,target,old_node);
    update portal_private.staff_workflow_steps set timeline=jsonb_set(timeline,'{subtasks}',remaining)
      where (project_id,case_id,step_key)=(p_project,target,src_key);
  end if;
  update portal_private.staff_workflow_steps set timeline=jsonb_set(timeline,'{subtasks}',next_dots)
    where (project_id,case_id,step_key)=(p_project,target,dest_key);
  next_rev:=scope.revision+1;
  move_:=jsonb_build_object('action','moveDot','stepKey',src_key,'dotKey',dot_key,'toStepKey',dest_key,'toDotKey',dest_dot,
    'fromPosition',old_pos,'position',new_pos,'oldNode',old_node,'newNode',new_node);
  update portal_private.staff_workflow_cases set revision=next_rev,updated_at=recorded where (project_id,id)=(p_project,target);
  insert into portal_private.staff_workflow_events(project_id,case_id,actor_id,actor_name,request_id,command_hash,action,note,revision,recorded_at,timeline_change)
    values(p_project,target,p_actor,actor.name,p_request,fingerprint,'editTimeline',
      format('점 업무 이동 · %s (%s %s번째 → %s %s번째)',item->>'title',src.title,old_pos,dest.title,new_pos),next_rev,recorded,move_);
  return jsonb_build_object('id',target,'revision',next_rev);
end;
$$;
revoke all on function portal_private.staff_workflow_move_dot(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

-- Translate immutable snapshots when projecting live references. A later
-- preset reusing an old path starts at its own snapshot, not at the first move.
create function portal_private.staff_map_current_dot_path(p_project uuid,p_node text,p_revision integer,p_at timestamptz)
returns text language plpgsql stable security invoker set search_path='' as $$
declare current_node text:=p_node; change_ jsonb; source_id uuid;
begin
  if strpos(p_node,'/dot:')=0 then return p_node; end if;
  source_id:=substring(p_node from '^duty:([a-f0-9-]{36})/stage:')::uuid;
  for change_ in select timeline_change from portal_private.staff_workflow_events where (project_id,case_id)=(p_project,source_id)
    and timeline_change->>'action'='moveDot' and revision>coalesce(p_revision,0)
    and (p_at is null or recorded_at>p_at) order by revision loop
    if change_->>'oldNode'=current_node then current_node:=change_->>'newNode'; end if;
  end loop;
  return current_node;
end;
$$;
revoke all on function portal_private.staff_map_current_dot_path(uuid,text,integer,timestamptz) from public,anon,authenticated,service_role;

do $wire$
declare edit record; def text;
begin
  for edit in select * from (values
    ('portal_private.staff_workflow_edit_timeline(uuid,uuid,uuid,jsonb)',
     $a$  -- staff_duty_actor(..., true)$a$,
     $b$  if op='moveDot' then return portal_private.staff_workflow_move_dot(p_project,p_actor,p_request,p_command); end if;
  -- staff_duty_actor(..., true)$b$),
    ('portal_private.staff_workflow_get(uuid,uuid,uuid)',
     $a$'completedDots',(select$a$,
     $b$'dotMove',case when e.timeline_change->>'action'='moveDot' then e.timeline_change-array['oldNode','newNode'] end,
      'completedDots',(select$b$),
    ('portal_private.staff_map_presets_read(uuid,uuid)',
     $a$p.revision,r.members$a$,$b$p.revision,r.members,r.saved_at$b$),
    ('portal_private.staff_map_presets_read(uuid,uuid)',
     $a$c.value->>'nodeId' node_id$a$,
     $b$portal_private.staff_map_current_dot_path(p_project,c.value->>'nodeId',(c.value->>'caseRevision')::integer,
       case when c.value ? 'caseRevision' then null else h.saved_at end) node_id$b$),
    ('portal_private.staff_map_preset_save(uuid,uuid,uuid,uuid,integer,jsonb)',
     $a$'nodeId',member,'childIdentity',n.child_identity$a$,
     $b$'nodeId',member,'childIdentity',n.child_identity,'caseRevision',case when n.node_kind='dot' then n.case_revision end$b$),
    ('portal_private.staff_map_registration_origin(uuid,uuid,uuid,text,boolean)',
     $a$'nodeId',r.source_node_id$a$,$b$'nodeId',portal_private.staff_map_current_dot_path(p_project,r.source_node_id,r.source_case_revision,null)$b$),
    ('portal_private.staff_workflow_file_prepare_at(uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text)',
     $a$    if (f.kind,f.step_key,f.dot_key,f.filename,f.mime,f.size_bytes,f.sha256)$a$,
     $b$    if p_dot is not null and f.dot_key is not null and
      portal_private.staff_map_current_dot_path(p_project,'duty:'||p_case||'/stage:'||p_step||'/dot:'||p_dot,null,f.prepared_at)
      ='duty:'||p_case||'/stage:'||f.step_key||'/dot:'||f.dot_key then
      p_step:=f.step_key; p_dot:=f.dot_key;
    end if;
    if (f.kind,f.step_key,f.dot_key,f.filename,f.mime,f.size_bytes,f.sha256)$b$)
  ) changes(signature,anchor,replacement)
  loop
    def:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(def,edit.anchor))<>2 then raise exception 'Unexpected DOT move definition: %',edit.signature; end if;
    execute replace(def,edit.anchor,edit.replacement);
  end loop;
end;
$wire$;
reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

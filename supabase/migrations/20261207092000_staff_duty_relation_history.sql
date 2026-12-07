begin;

-- Keep the original edge ID after unlink. Task FKs have no cascading deletes;
-- a move keeps both parents so each endpoint's current access can be checked.
create table portal_private.staff_duty_relation_history (
  event_no bigint generated always as identity primary key,
  event_id uuid not null default gen_random_uuid() unique,
  project_id uuid not null references public.portal_projects(id),
  relation_id uuid not null,
  kind text not null check (kind in ('stage','band','dot')),
  action text not null check (action in ('linked','moved','unlinked','materials')),
  source_id uuid not null,
  old_parent_id uuid,
  new_parent_id uuid,
  previous jsonb,
  following jsonb,
  actor_id uuid references auth.users(id),
  actor_name text,
  occurred_at timestamptz not null default statement_timestamp(),
  foreign key(project_id,source_id) references portal_private.staff_duty_tasks(project_id,id),
  foreign key(project_id,old_parent_id) references portal_private.staff_duty_tasks(project_id,id),
  foreign key(project_id,new_parent_id) references portal_private.staff_duty_tasks(project_id,id),
  check ((previous is null) = (old_parent_id is null) and (following is null) = (new_parent_id is null)),
  check ((action='linked') = (previous is null) and (action='unlinked') = (following is null))
);
create index staff_duty_relation_history_source on portal_private.staff_duty_relation_history(project_id,source_id,event_no desc);
create index staff_duty_relation_history_old_parent on portal_private.staff_duty_relation_history(project_id,old_parent_id,event_no desc);
create index staff_duty_relation_history_new_parent on portal_private.staff_duty_relation_history(project_id,new_parent_id,event_no desc);
create index staff_duty_relation_history_edge on portal_private.staff_duty_relation_history(project_id,kind,relation_id,event_no desc);
alter table portal_private.staff_duty_relation_history enable row level security;
revoke all on portal_private.staff_duty_relation_history from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_duty_relation_history to portal_foundation_executor;
create policy duty_relation_history_read on portal_private.staff_duty_relation_history for select to portal_foundation_executor using(true);
create policy duty_relation_history_append on portal_private.staff_duty_relation_history for insert to portal_foundation_executor
  with check(actor_id is not distinct from (select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
-- Install as the function owner. The hosted migration role owns the edge
-- tables but cannot execute this private trigger function.
grant trigger on portal_private.staff_workflow_dot_links,portal_private.staff_workflow_related_bands,
  portal_private.staff_workflow_dot_references to portal_foundation_executor;
set local role portal_foundation_executor;

-- The three live tables keep different names for their endpoints. The same
-- projection supplies current titles and freezes those titles for real changes.
create function portal_private.staff_duty_relation_snapshot(p_project uuid,edge jsonb)
returns jsonb language sql stable strict security invoker set search_path='' as $$
  with keys as (
    select coalesce(edge->>'duty_id',edge->>'source_case_id')::uuid src,
      coalesce(edge->>'case_id',edge->>'target_case_id')::uuid dst,
      edge->>'source_step_key' src_step, edge->>'source_dot_key' dot,
      coalesce(edge->>'step_key',edge->>'target_step_key') dst_step, (edge->>'child_index')::int child
  )
  select jsonb_build_object(
    'sourceId',k.src,'sourceTitle',s.title,'sourceStepKey',k.src_step,'sourceStepTitle',ss.title,
    'dotKey',k.dot,'dotTitle',d.item->>'title','childIndex',k.child,'childTitle',s.structure->'checklist'->k.child->>'title',
    'occurrenceOn',edge->>'occurrence_on','wholeCase',coalesce((edge->>'whole_case')::boolean,false),
    'targetId',k.dst,'targetTitle',t.title,'targetStepKey',k.dst_step,'targetStepTitle',ts.title)
  from keys k
  join portal_private.staff_duty_tasks s on (s.project_id,s.id)=(p_project,k.src)
  join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(p_project,k.dst)
  left join portal_private.staff_workflow_steps ss on (ss.project_id,ss.case_id,ss.step_key)=(p_project,k.src,k.src_step)
  left join portal_private.staff_workflow_steps ts on (ts.project_id,ts.case_id,ts.step_key)=(p_project,k.dst,k.dst_step)
  left join lateral jsonb_array_elements(ss.timeline->'subtasks') d(item) on d.item->>'key'=k.dot;
$$;

create function portal_private.staff_record_duty_relation() returns trigger
language plpgsql security definer set search_path='' set row_security=on as $$
declare kind_ text:=tg_argv[0]; prior jsonb:=to_jsonb(old); next_ jsonb:=to_jsonb(new);
  edge jsonb:=coalesce(next_,prior); project_ uuid:=(edge->>'project_id')::uuid; actor uuid:=portal_private.foundation_actor();
  actor_label text; action_ text; prev_state jsonb; next_state jsonb; last_state jsonb;
begin
  if kind_='band' and prior->>'ended_at' is not null then return null; end if;
  if kind_='band' and next_->>'ended_at' is not null then next_:=null; end if;
  if prior is null then action_:='linked';
  elsif next_ is null then action_:='unlinked';
  elsif kind_='band' or (kind_='stage' and
    (prior->'case_id',prior->'step_key')=(next_->'case_id',next_->'step_key') and prior->'file_ids'<>next_->'file_ids') then
    action_:='materials';
  else action_:='moved'; end if;
  prev_state:=portal_private.staff_duty_relation_snapshot(project_,prior);
  next_state:=portal_private.staff_duty_relation_snapshot(project_,next_);
  -- Timeline edits can remove a DOT before the reference-pruning trigger runs.
  -- A move may also repoint the reference before writing its destination DOT.
  if kind_='dot' and prev_state is not null then
    if prev_state->>'dotTitle' is null or prev_state->>'sourceStepTitle' is null or prev_state->>'targetStepTitle' is null then
      select h.following into last_state from portal_private.staff_duty_relation_history h
        where (h.project_id,h.kind,h.relation_id)=(project_,kind_,(edge->>'id')::uuid) order by h.event_no desc limit 1;
      if last_state is not null then
        prev_state:=prev_state ||
          jsonb_build_object('sourceStepTitle',coalesce(prev_state->>'sourceStepTitle',last_state->>'sourceStepTitle'),
            'targetStepTitle',coalesce(prev_state->>'targetStepTitle',last_state->>'targetStepTitle'),
            'dotTitle',coalesce(prev_state->>'dotTitle',last_state->>'dotTitle'));
      end if;
    end if;
    if next_state is not null and next_state->>'dotTitle' is null and prev_state->>'dotTitle' is not null then
      next_state:=jsonb_set(next_state,'{dotTitle}',prev_state->'dotTitle');
    end if;
  end if;
  if actor is not null then
    select name into actor_label from portal_private.staff_duty_people(project_,actor);
  end if;
  insert into portal_private.staff_duty_relation_history
    (project_id,relation_id,kind,action,source_id,old_parent_id,new_parent_id,previous,following,actor_id,actor_name)
    values(project_,(edge->>'id')::uuid,kind_,action_,coalesce(prev_state->>'sourceId',next_state->>'sourceId')::uuid,
      (prev_state->>'targetId')::uuid,(next_state->>'targetId')::uuid,prev_state,next_state,actor,actor_label);
  return null;
end;
$$;

create function portal_private.staff_can_read_relation_duty(p_project uuid,p_duty uuid,p_actor uuid,p_team text,p_manager boolean)
returns boolean language sql volatile security invoker set search_path='' as $$
  select exists(select from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,p_duty)
    and t.deleted_at is null and portal_private.staff_duty_visible_for(p_project,t.id,t.assignee_id,t.shared_team,p_actor,p_team,p_manager));
$$;

-- Omitted checklist/date means all. Explicit JSON null selects an undated
-- or whole-task source, matching the calendar link model.
create function portal_private.staff_relation_matches(edge jsonb,filters jsonb)
returns boolean language sql immutable strict security invoker set search_path='' as $$
  select (not filters ? 'childIndex' or edge->'childIndex'=filters->'childIndex') and
    (not filters ? 'occurrenceOn' or edge->'occurrenceOn'=filters->'occurrenceOn');
$$;

create function portal_private.staff_read_duty_relations(p_project uuid,p_actor uuid,p_duty uuid,p_view text,p_cursor text,p_filter jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record; entries jsonb; before_event bigint;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if not portal_private.staff_can_read_relation_duty(p_project,p_duty,p_actor,actor.team,actor.can_manage) then
    raise exception using errcode='42501',message='staff_workflow_unavailable';
  end if;
  if p_view is null or p_view not in ('current','history') or jsonb_typeof(p_filter) is distinct from 'object'
    or p_filter-array['childIndex','occurrenceOn']<>'{}'
    or (p_filter ? 'childIndex' and p_filter->'childIndex'<>'null' and portal_private.ops_integer(p_filter->'childIndex',0,99) is not true)
    or (p_filter ? 'occurrenceOn' and p_filter->'occurrenceOn'<>'null' and portal_private.ops_date(p_filter->'occurrenceOn') is not true)
    or (p_cursor is not null and case p_view when 'history' then portal_private.ops_uuid(to_jsonb(p_cursor)) is not true
      else p_cursor !~ '^(stage|band|dot):[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' end)
    then raise exception using errcode='22023',message='staff_workflow_invalid_command'; end if;
  if p_view='history' then
    -- Use an opaque row ID as the public cursor. Sequence numbers span scopes.
    if p_cursor is not null then
      select h.event_no into before_event from portal_private.staff_duty_relation_history h
        where h.project_id=p_project and h.event_id=p_cursor::uuid and p_duty in (h.source_id,h.old_parent_id,h.new_parent_id)
        and portal_private.staff_can_read_relation_duty(p_project,h.source_id,p_actor,actor.team,actor.can_manage)
        and (h.old_parent_id is null or portal_private.staff_can_read_relation_duty(p_project,h.old_parent_id,p_actor,actor.team,actor.can_manage))
        and (h.new_parent_id is null or portal_private.staff_can_read_relation_duty(p_project,h.new_parent_id,p_actor,actor.team,actor.can_manage));
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('cursor',h.event_id::text,'kind',h.kind,'action',h.action,
      'previous',h.previous,'following',h.following,'occurredAt',h.occurred_at,'actorName',h.actor_name)
      order by h.event_no desc),'[]') into entries from (
      select h.* from portal_private.staff_duty_relation_history h where project_id=p_project
        and p_duty in (h.source_id,h.old_parent_id,h.new_parent_id)
        and (p_cursor is null or h.event_no < before_event)
        and (p_filter='{}' or (h.kind='stage' and h.source_id=p_duty and
          (portal_private.staff_relation_matches(h.previous,p_filter) or portal_private.staff_relation_matches(h.following,p_filter))))
        and portal_private.staff_can_read_relation_duty(p_project,h.source_id,p_actor,actor.team,actor.can_manage)
        and (h.old_parent_id is null or portal_private.staff_can_read_relation_duty(p_project,h.old_parent_id,p_actor,actor.team,actor.can_manage))
        and (h.new_parent_id is null or portal_private.staff_can_read_relation_duty(p_project,h.new_parent_id,p_actor,actor.team,actor.can_manage))
      order by h.event_no desc limit 21
    ) h;
  else
    with edges as (
      select 'stage' kind,l.id,l.duty_id src,l.case_id dst,to_jsonb(l) edge from portal_private.staff_workflow_dot_links l
        where l.project_id=p_project and p_duty in (l.duty_id,l.case_id)
      union all
      select 'band',r.id,r.source_case_id,r.target_case_id,to_jsonb(r) from portal_private.staff_workflow_related_bands r
        where r.project_id=p_project and r.ended_at is null and p_duty in (r.source_case_id,r.target_case_id)
      union all
      select 'dot',d.id,d.source_case_id,d.target_case_id,to_jsonb(d) from portal_private.staff_workflow_dot_references d
        where d.project_id=p_project and p_duty in (d.source_case_id,d.target_case_id)
    ), page as (
      select kind,kind||':'||id cursor,edge from edges
        where (p_cursor is null or (kind||':'||id) collate "C" > p_cursor collate "C")
        and (p_filter='{}' or (kind='stage' and src=p_duty and portal_private.staff_relation_matches(
          jsonb_build_object('childIndex',edge->'child_index','occurrenceOn',edge->'occurrence_on'),p_filter)))
        and portal_private.staff_can_read_relation_duty(p_project,src,p_actor,actor.team,actor.can_manage)
        and portal_private.staff_can_read_relation_duty(p_project,dst,p_actor,actor.team,actor.can_manage)
      order by (kind||':'||id) collate "C" limit 21
    )
    select coalesce(jsonb_agg(jsonb_build_object('cursor',cursor,'kind',kind,'action','current','previous',null,
      'following',portal_private.staff_duty_relation_snapshot(p_project,edge),'occurredAt',null,'actorName',null)
      order by cursor collate "C"),'[]') into entries from page;
  end if;
  return jsonb_build_object('items',entries-20,'nextCursor',case when jsonb_array_length(entries)>20 then entries->19->>'cursor' end);
end;
$$;

create function public.portal_staff_duty_relation_history_v1(p_project_id uuid,p_expected_actor_id uuid,p_duty_id uuid,
  p_view text default 'history',p_cursor text default null,p_filter jsonb default '{}')
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_read_duty_relations(p_project_id,p_expected_actor_id,p_duty_id,p_view,p_cursor,p_filter);
$$;

revoke all on function portal_private.staff_record_duty_relation(), portal_private.staff_duty_relation_snapshot(uuid,jsonb),
  portal_private.staff_can_read_relation_duty(uuid,uuid,uuid,text,boolean), portal_private.staff_relation_matches(jsonb,jsonb),
  portal_private.staff_read_duty_relations(uuid,uuid,uuid,text,text,jsonb),
  public.portal_staff_duty_relation_history_v1(uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_read_duty_relations(uuid,uuid,uuid,text,text,jsonb),
  public.portal_staff_duty_relation_history_v1(uuid,uuid,uuid,text,text,jsonb) to authenticated;

create trigger staff_record_stage_link after insert or delete on portal_private.staff_workflow_dot_links
  for each row execute function portal_private.staff_record_duty_relation('stage');
create trigger staff_record_stage_link_change after update on portal_private.staff_workflow_dot_links
  for each row when ((old.case_id,old.step_key,old.file_ids) is distinct from (new.case_id,new.step_key,new.file_ids))
  execute function portal_private.staff_record_duty_relation('stage');
create trigger staff_record_related_band after insert or delete on portal_private.staff_workflow_related_bands
  for each row execute function portal_private.staff_record_duty_relation('band');
create trigger staff_record_related_band_change after update on portal_private.staff_workflow_related_bands
  for each row when ((old.revision,old.ended_at) is distinct from (new.revision,new.ended_at))
  execute function portal_private.staff_record_duty_relation('band');
create trigger staff_record_dot_reference after insert or delete on portal_private.staff_workflow_dot_references
  for each row execute function portal_private.staff_record_duty_relation('dot');
create trigger staff_record_dot_reference_change after update on portal_private.staff_workflow_dot_references
  for each row when ((old.source_step_key,old.source_dot_key,old.target_case_id,old.target_step_key) is distinct from
    (new.source_step_key,new.source_dot_key,new.target_case_id,new.target_step_key))
  execute function portal_private.staff_record_duty_relation('dot');

reset role;
revoke trigger on portal_private.staff_workflow_dot_links,portal_private.staff_workflow_related_bands,
  portal_private.staff_workflow_dot_references from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

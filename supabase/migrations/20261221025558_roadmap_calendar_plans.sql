begin;

-- Each employee's own calendar is independent of the shared sheet. A release
-- hides that person's progress, it never transfers their private work.
create table portal_private.roadmap_calendar_links (
  project_id uuid not null,
  item_id text not null check (item_id ~ '^[a-z0-9-]{1,64}$'),
  actor_id uuid not null,
  case_id uuid not null,
  request_id uuid not null,
  primary key (project_id,item_id,actor_id),
  unique (project_id,case_id),
  foreign key (project_id,case_id) references portal_private.staff_workflow_cases(project_id,id),
  foreign key (project_id,actor_id,request_id) references portal_private.staff_dot_initial_receipts(project_id,actor_id,request_id)
);
create index roadmap_calendar_receipts on portal_private.roadmap_calendar_links(project_id,actor_id,request_id);
alter table portal_private.roadmap_calendar_links enable row level security;
revoke all on portal_private.roadmap_calendar_links from public,anon,authenticated,service_role;
grant select,insert,update(case_id,request_id) on portal_private.roadmap_calendar_links to portal_foundation_executor;
create policy roadmap_calendar_read on portal_private.roadmap_calendar_links for select to portal_foundation_executor
  using (true);
create policy roadmap_calendar_create on portal_private.roadmap_calendar_links for insert to portal_foundation_executor
  with check (actor_id=portal_private.foundation_actor());
create policy roadmap_calendar_replace on portal_private.roadmap_calendar_links for update to portal_foundation_executor
  using (actor_id=portal_private.foundation_actor()) with check (actor_id=portal_private.foundation_actor());

-- Managed employees are not development-project members. Only the existing
-- non-login executor can use these policies. No client receives table access.
create policy roadmap_staff_sheet_read on portal_private.roadmap_sheets for select to portal_foundation_executor
  using (exists(select from portal_private.staff_duty_people(roadmap_sheets.project_id,portal_private.foundation_actor())));
create policy roadmap_staff_sheet_claim on portal_private.roadmap_sheets for update to portal_foundation_executor
  using (exists(select from portal_private.staff_duty_people(roadmap_sheets.project_id,portal_private.foundation_actor())))
  with check (updated_by=portal_private.foundation_actor());

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('roadmap_plan.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('roadmap_plan.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

create function portal_private.roadmap_calendar_actor(p_project uuid,p_actor uuid,p_write boolean)
returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,p_write);
  if exists (select from public.portal_role_page_settings
      where project_id=p_project and (blocked_pages->portal_private.role_page_role(p_project,p_actor)) ? 'roadmap') then
    raise exception using errcode='42501', message='roadmap access required';
  end if;
end;
$$;

-- Calendar-only staff see tasks open for selection and their own work. No
-- roster, private assignments, or arbitrary document writes are accepted.
create function portal_private.roadmap_staff_v1(p_project uuid,p_actor uuid,p_item text,p_revision integer,p_release boolean)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  rev integer; doc jsonb; slot integer; old_item jsonb; choices jsonb; areas jsonb;
begin
  perform portal_private.roadmap_calendar_actor(p_project,p_actor,p_item is not null);
  if (p_item is null)<>(p_revision is null) or p_release is null or (p_release and p_item is null) then
    raise exception using errcode='22023',message='invalid roadmap claim';
  end if;
  select revision,document into rev,doc from portal_private.roadmap_sheets where project_id=p_project;
  if p_item is not null then
    if p_revision is distinct from rev then
      raise exception using errcode='40001',message='roadmap has changed';
    end if;
    select (n-1)::integer,x into slot,old_item
      from jsonb_array_elements(doc->'items') with ordinality e(x,n) where x->>'id'=p_item;
    if not found or old_item->>'status'='완료'
        or old_item->>'assigneeId' is distinct from (case when p_release then p_actor::text else '' end) then
      raise exception using errcode='40001',message='roadmap assignment has changed';
    end if;
    if p_release and exists (
      select from portal_private.roadmap_calendar_links l join portal_private.staff_duty_tasks d
      on (d.project_id,d.id,d.assignee_id)=(l.project_id,l.case_id,l.actor_id)
      where (l.project_id,l.item_id,l.actor_id)=(p_project,p_item,p_actor) and d.deleted_at is null
    ) then raise exception using errcode='23505',message='roadmap plan already registered'; end if;
    doc:=jsonb_set(doc,array['items',slot::text,'assigneeId'],
        to_jsonb(case when p_release then '' else p_actor::text end),false);
    update portal_private.roadmap_sheets set document=doc,revision=revision+1,
      updated_by=p_actor,updated_at=statement_timestamp()
      where project_id=p_project and revision=rev returning revision into rev;
    if not found then raise exception using errcode='40001',message='roadmap has changed'; end if;
  end if;
  select coalesce(jsonb_agg((x-'assigneeId')||jsonb_build_object('mine',x->>'assigneeId'=p_actor::text) order by n),'[]')
    into choices from jsonb_array_elements(doc->'items') with ordinality e(x,n)
    where x->>'assigneeId'=p_actor::text or (x->>'assigneeId'='' and x->>'status'<>'완료');
  select coalesce(jsonb_agg(x order by n),'[]') into areas from jsonb_array_elements(doc->'categories') with ordinality e(x,n)
    where x->>'id' in (select value->>'categoryId' from jsonb_array_elements(choices));
  return jsonb_build_object('revision',coalesce(rev,0),'items',choices,'categories',areas);
end;
$$;

create function portal_private.roadmap_plan_create_v1(p_project uuid,p_actor uuid,p_request uuid,cmd jsonb,p_item text,p_revision integer)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  rev integer; doc jsonb; item jsonb; task jsonb:=cmd->'task'; prior uuid; result jsonb;
  first_day text:=task#>>'{calendar,startOn}'; last_day text:=task->>'dueOn';
  previous_end text; entry jsonb; n integer;
begin
  perform portal_private.roadmap_calendar_actor(p_project,p_actor,true);
  select revision,document into rev,doc from portal_private.roadmap_sheets where project_id=p_project for share;
  if p_revision is null or p_revision is distinct from rev then
    raise exception using errcode='40001',message='roadmap has changed';
  end if;
  select value into item from jsonb_array_elements(doc->'items') where value->>'id'=p_item;
  if not found or item->>'assigneeId' is distinct from p_actor::text
      or task->>'assigneeId' is distinct from p_actor::text then
    raise exception using errcode='42501',message='roadmap owner required';
  end if;
  select l.request_id into prior from portal_private.roadmap_calendar_links l join portal_private.staff_duty_tasks d
    on (d.project_id,d.id,d.assignee_id)=(l.project_id,l.case_id,l.actor_id)
    where (l.project_id,l.item_id,l.actor_id)=(p_project,p_item,p_actor) and d.deleted_at is null;
  if found then
    if prior=p_request then
      -- Only retry the exact original command. The workflow receipt verifies
      -- payload equality and current task access before returning the result.
      return portal_private.staff_workflow_create_with_dot_plans(p_project,p_actor,p_request,cmd);
    end if;
    raise exception using errcode='23505',message='roadmap plan already registered';
  end if;
  if exists(select from portal_private.staff_dot_initial_receipts
      where (project_id,actor_id,request_id)=(p_project,p_actor,p_request)) then
    raise exception using errcode='40001',message='roadmap request already used';
  end if;
  if item->>'status'='완료' or cmd->>'category' is distinct from 'general' or cmd->>'mode' is distinct from 'new'
      or task->>'title' is distinct from item->>'title' or task->>'visibility' is distinct from 'private'
      or task ? 'linkToStage' or coalesce(task->'coAssigneeIds','[]')<>'[]'::jsonb
      or task#>>'{calendar,importance}' is distinct from 'high'
      or task#>'{calendar,recurring}' is distinct from 'false'::jsonb
      or first_day is null or last_day is null or first_day>last_day
      or first_day<'1900-01-01' or last_day>'2200-12-31'
      or (item->>'dueOn'<>'' and last_day>item->>'dueOn')
      or jsonb_typeof(cmd->'dotPlans') is distinct from 'array' or jsonb_typeof(cmd->'steps') is distinct from 'array' then
    raise exception using errcode='22023',message='invalid roadmap calendar plan';
  end if;
  n:=jsonb_array_length(cmd->'dotPlans');
  if n not between 1 and 8 or n<>(select count(distinct d->>'stepKey') from jsonb_array_elements(cmd->'dotPlans') d)
     or n<>(select count(*) from jsonb_array_elements(cmd->'steps') s cross join lateral jsonb_array_elements(s->'subtasks') d) then
    raise exception using errcode='22023',message='invalid roadmap weeks';
  end if;
  for entry in select value from jsonb_array_elements(cmd->'dotPlans') loop
    if (entry->>'startOn') is null or (entry->>'dueOn') is null
       or (entry->>'startOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (entry->>'dueOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or not pg_input_is_valid(entry->>'startOn','date') or not pg_input_is_valid(entry->>'dueOn','date')
       or entry->>'assigneeId' is not null or entry->>'occurrenceOn' is not null
       or (previous_end is null and entry->>'startOn'<>first_day) or entry->>'startOn'<=previous_end
       or entry->>'startOn'>entry->>'dueOn' or entry->>'dueOn'>last_day then
      raise exception using errcode='22023',message='invalid roadmap week';
    end if;
    if (entry->>'dueOn')::date-(entry->>'startOn')::date>6 then
      raise exception using errcode='22023',message='roadmap week too long';
    end if;
    previous_end:=entry->>'dueOn';
  end loop;
  if previous_end<>last_day then raise exception using errcode='22023',message='invalid roadmap end'; end if;
  -- The normal calendar service validates each step and DOT identity, creates
  -- dates and event receipts, and rolls back everything if a DOT is invalid.
  result:=portal_private.staff_workflow_create_with_dot_plans(p_project,p_actor,p_request,cmd);
  insert into portal_private.roadmap_calendar_links(project_id,item_id,actor_id,case_id,request_id)
    values(p_project,p_item,p_actor,(result->>'id')::uuid,p_request)
    on conflict(project_id,item_id,actor_id) do update set case_id=excluded.case_id,request_id=excluded.request_id;
  return result;
end;
$$;

-- Read the same live timeline as the calendar. Checking, undoing, moving,
-- adding or removing a DOT needs no mirrored state or edits to the sheet.
create function portal_private.roadmap_progress_v1(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  full_sheet boolean; can_register boolean; doc jsonb; rows_ jsonb;
begin
  if p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode='42501',message='roadmap access required';
  end if;
  select exists(select from public.portal_memberships where project_id=p_project and user_id=p_actor
      and role in ('coordinator','developer','reviewer')) into full_sheet;
  if full_sheet then
    doc:=portal_private.roadmap_sheet_v1(p_project,p_actor,null,null)->'document';
  else
    perform portal_private.roadmap_calendar_actor(p_project,p_actor,false);
    select document into doc from portal_private.roadmap_sheets where project_id=p_project;
  end if;
  select exists(
    select from portal_private.staff_duty_people(p_project,p_actor)
    where not exists(select from public.portal_role_page_settings
      where project_id=p_project and (blocked_pages->portal_private.role_page_role(p_project,p_actor)) ? 'roadmap')
  ) into can_register;
  select coalesce(jsonb_agg(jsonb_build_object(
    'itemId',l.item_id,'assigneeId',l.actor_id,'done',p.done,'total',p.total,
    'startOn',d.calendar->>'startOn','dueOn',d.due_on,
    'dutyId',case when can_register and l.actor_id=p_actor then l.case_id end
  ) order by l.item_id),'[]') into rows_
    from jsonb_array_elements(nullif(doc->'items','null')) i
    join portal_private.roadmap_calendar_links l
      on l.project_id=p_project and l.item_id=i->>'id' and l.actor_id::text=i->>'assigneeId'
    join portal_private.staff_duty_tasks d
      on (d.project_id,d.id,d.assignee_id)=(l.project_id,l.case_id,l.actor_id)
    cross join lateral (
      select count(*) filter(where dot->'done'='true'::jsonb) done,count(*) total
      from portal_private.staff_workflow_steps s cross join lateral jsonb_array_elements(s.timeline->'subtasks') dot
      where (s.project_id,s.case_id)=(l.project_id,l.case_id)
    ) p
    where (full_sheet or l.actor_id=p_actor) and d.deleted_at is null;
  return jsonb_build_object('rows',rows_,'canRegister',can_register);
end;
$$;
revoke all on function portal_private.roadmap_calendar_actor(uuid,uuid,boolean),
  portal_private.roadmap_staff_v1(uuid,uuid,text,integer,boolean),
  portal_private.roadmap_progress_v1(uuid,uuid),
  portal_private.roadmap_plan_create_v1(uuid,uuid,uuid,jsonb,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.roadmap_staff_v1(uuid,uuid,text,integer,boolean),
  portal_private.roadmap_progress_v1(uuid,uuid),
  portal_private.roadmap_plan_create_v1(uuid,uuid,uuid,jsonb,text,integer) to authenticated;

reset role;
do $leave$
begin
  if current_setting('roadmap_plan.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('roadmap_plan.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('roadmap_plan.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_roadmap_staff_v1(p_project_id uuid,p_expected_actor_id uuid,p_claim_item_id text default null,
    p_sheet_revision integer default null,p_release boolean default false)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.roadmap_staff_v1(p_project_id,p_expected_actor_id,p_claim_item_id,p_sheet_revision,p_release);
$$;
create function public.portal_roadmap_progress_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.roadmap_progress_v1(p_project_id,p_expected_actor_id);
$$;
create function public.portal_roadmap_plan_create_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,
    p_command jsonb,p_item_id text,p_sheet_revision integer)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.roadmap_plan_create_v1(p_project_id,p_expected_actor_id,p_request_id,p_command,p_item_id,p_sheet_revision);
$$;
revoke all on function public.portal_roadmap_staff_v1(uuid,uuid,text,integer,boolean),
  public.portal_roadmap_progress_v1(uuid,uuid),
  public.portal_roadmap_plan_create_v1(uuid,uuid,uuid,jsonb,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.portal_roadmap_staff_v1(uuid,uuid,text,integer,boolean),
  public.portal_roadmap_progress_v1(uuid,uuid),
  public.portal_roadmap_plan_create_v1(uuid,uuid,uuid,jsonb,text,integer) to authenticated;
notify pgrst,'reload schema';
commit;

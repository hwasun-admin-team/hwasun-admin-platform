begin;

create table portal_private.staff_duty_board_defaults (
  project_id uuid not null references public.portal_projects(id),
  actor_id uuid not null references auth.users(id),
  task_id text not null,
  item_key text not null,
  preferences jsonb not null check (jsonb_typeof(preferences) = 'object' and preferences <> '{}'::jsonb),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (project_id,actor_id,task_id,item_key)
);

create table portal_private.staff_duty_day_memos (
  project_id uuid not null references public.portal_projects(id),
  actor_id uuid not null references auth.users(id),
  memo_date date not null check (memo_date between date '1900-01-01' and date '2200-12-31'),
  body text not null check (char_length(body) between 1 and 1000),
  primary key (project_id,actor_id,memo_date)
);

alter table portal_private.staff_duty_board_defaults enable row level security;
alter table portal_private.staff_duty_day_memos enable row level security;
revoke all on portal_private.staff_duty_board_defaults,portal_private.staff_duty_day_memos
  from public,anon,authenticated,service_role;
grant select,insert,delete on portal_private.staff_duty_board_defaults,portal_private.staff_duty_day_memos
  to portal_foundation_executor;
grant update (preferences,updated_at) on portal_private.staff_duty_board_defaults to portal_foundation_executor;
grant update (body) on portal_private.staff_duty_day_memos to portal_foundation_executor;

-- The guarded RPCs filter the read by verified role. Even their shared executor
-- can only write preferences and read/write private memos for the active actor.
create policy staff_duty_default_read on portal_private.staff_duty_board_defaults for select to portal_foundation_executor
  using (actor_id = (select portal_private.foundation_actor()) or portal_private.access_admin(project_id));
create policy staff_duty_default_insert on portal_private.staff_duty_board_defaults for insert to portal_foundation_executor
  with check (actor_id = (select portal_private.foundation_actor()));
create policy staff_duty_default_update on portal_private.staff_duty_board_defaults for update to portal_foundation_executor
  using (actor_id = (select portal_private.foundation_actor())) with check (actor_id = (select portal_private.foundation_actor()));
create policy staff_duty_default_delete on portal_private.staff_duty_board_defaults for delete to portal_foundation_executor
  using (actor_id = (select portal_private.foundation_actor()));
create policy staff_duty_memo_owner on portal_private.staff_duty_day_memos to portal_foundation_executor
  using (actor_id = (select portal_private.foundation_actor())) with check (actor_id = (select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_duty_board_role(p_plan jsonb,p_role text)
returns text language sql immutable security invoker set search_path='' as $fn$
  select candidate.id
  from unnest(case p_role
    when 'operator' then array['director']
    when 'deputy' then array['administration-lead','administration']
    when 'education-lead' then array['education-lead','education']
    when 'education' then array['lifelong-educator','educator']
    when 'staff' then array['new-staff','new-role']
    else array[]::text[]
  end) with ordinality as candidate(id,priority)
  where exists (select from jsonb_array_elements(p_plan->'roles') role(value) where role.value->>'id'=candidate.id)
  order by candidate.priority limit 1
$fn$;

create function portal_private.staff_duty_board_source(p_plan jsonb,p_task_id text,p_item_id text)
returns jsonb language sql immutable security invoker set search_path='' as $fn$
  select case when p_item_id is null then task.value else (
    select item.value from jsonb_array_elements(task.value->'checklist') item(value) where item.value->>'id'=p_item_id
  ) end
  from jsonb_array_elements(p_plan->'tasks') task(value)
  where task.value->>'id'=p_task_id
$fn$;

create function portal_private.staff_duty_default_values_valid(p_values jsonb)
returns boolean language sql immutable security invoker set search_path='' as $fn$
  select coalesce(jsonb_typeof(p_values)='object'
    and p_values - array['title','domainId','domainLabel','workType','recurring']='{}'::jsonb
    and (not p_values ? 'title' or (
      portal_private.ops_text(p_values->'title',1000,true) and p_values->>'title' !~ '[[:cntrl:]]'))
    and (not p_values ? 'domainId' or p_values->'domainId'='null'::jsonb or (
      jsonb_typeof(p_values->'domainId')='string' and p_values->>'domainId' ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'))
    and (not p_values ? 'domainLabel' or (
      portal_private.ops_text(p_values->'domainLabel',100,true) and p_values->>'domainLabel' !~ '[[:cntrl:]]'))
    and (not p_values ? 'workType' or p_values->'workType'='null'::jsonb or p_values->>'workType' in ('primary','secondary'))
    and (not p_values ? 'recurring' or jsonb_typeof(p_values->'recurring')='boolean'),false)
$fn$;

create function portal_private.staff_duty_default_delta(p_plan jsonb,p_task jsonb,p_item jsonb,p_values jsonb)
returns jsonb language plpgsql immutable security invoker set search_path='' as $fn$
declare
  result jsonb := coalesce(p_values,'{}'::jsonb);
  base_title text := coalesce(p_item->>'title',p_task->>'title');
  base_domain jsonb := p_task->'domainId';
  base_work_type jsonb := coalesce(nullif(p_item->'workType','null'::jsonb),p_task->'workType');
  base_cadence text := coalesce(p_item->'schedule'->>'kind',p_task->'schedule'->>'kind');
  domain_title text;
begin
  if result ? 'title' then
    if btrim(result->>'title')=base_title then result := result - 'title';
    else result := jsonb_set(result,'{title}',to_jsonb(btrim(result->>'title'))); end if;
  end if;

  if result ? 'domainId' and (result->'domainId' is not distinct from base_domain or (
    result->'domainId' <> 'null'::jsonb and not exists (
      select from jsonb_array_elements(p_plan->'domains') d(value) where d.value->>'id'=result->>'domainId'
    )
  )) then result := result - 'domainId'; end if;
  if result ? 'domainLabel' then
    select d.value->>'title' into domain_title from jsonb_array_elements(p_plan->'domains') d(value)
      where d.value->'id'=coalesce(result->'domainId',base_domain);
    if btrim(result->>'domainLabel')=coalesce(domain_title,'미지정') then result := result - 'domainLabel';
    else result := jsonb_set(result,'{domainLabel}',to_jsonb(btrim(result->>'domainLabel'))); end if;
  end if;

  if result ? 'workType' and result->'workType' is not distinct from base_work_type then result := result - 'workType'; end if;
  if result ? 'recurring' and (result->>'recurring')::boolean is not distinct from
    coalesce(base_cadence in ('daily','weekly','monthly'),false) then result := result - 'recurring'; end if;
  return result;
end;
$fn$;

create function portal_private.staff_duty_defaults_get(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $fn$
declare
  can_manage boolean;
  actor_role text;
  plan jsonb;
  overrides jsonb;
begin
  select actor.can_manage into strict can_manage from portal_private.staff_duty_actor(p_project,p_actor,false) actor;
  actor_role := portal_private.role_page_role(p_project,p_actor);
  select b.plan into plan from portal_private.staff_duty_boards b where b.project_id=p_project;
  with task_sources as materialized (
    select t.value->>'id' as task_id,t.value as source from jsonb_array_elements(plan->'tasks') t(value)
  ), visible as materialized (
    select d.actor_id,d.task_id,d.item_key,d.preferences,t.source as task,c.source as item
    from portal_private.staff_duty_board_defaults d
    join task_sources t using (task_id)
    left join lateral (
      select child.value as source from jsonb_array_elements(t.source->'checklist') child(value)
      where child.value->>'id'=d.item_key
    ) c on d.item_key <> ''
    where d.project_id=p_project and (can_manage or d.actor_id=p_actor) and (d.item_key='' or c.source is not null)
  ), normalized as materialized (
    select v.*, portal_private.staff_duty_default_delta(plan,v.task,v.item,v.preferences) as delta from visible v
  )
  select coalesce(jsonb_agg(jsonb_build_object('actorId',n.actor_id,'taskId',n.task_id,
    'itemId',nullif(n.item_key,''),'own',n.actor_id=p_actor) || n.delta order by n.actor_id,n.task_id,n.item_key),'[]'::jsonb)
  into overrides from normalized n where n.delta <> '{}'::jsonb;
  return jsonb_build_object('role',actor_role,'boardRoleId',portal_private.staff_duty_board_role(plan,actor_role),'overrides',overrides);
end;
$fn$;

create function portal_private.staff_duty_defaults_set(p_project uuid,p_actor uuid,p_task_id text,p_item_id text,p_values jsonb,p_expected jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $fn$
declare
  can_manage boolean;
  actor_role text;
  board_role text;
  plan jsonb;
  task jsonb;
  item jsonb;
  current_values jsonb;
  next_values jsonb;
  item_key_ text := coalesce(p_item_id,'');
begin
  select actor.can_manage into strict can_manage from portal_private.staff_duty_actor(p_project,p_actor,true) actor;
  if p_task_id is null or p_task_id !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'
    or (p_item_id is not null and p_item_id !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$')
    or not portal_private.staff_duty_default_values_valid(p_values)
    or (p_expected is not null and not portal_private.staff_duty_default_values_valid(p_expected)) then
    raise exception using errcode='22023',message='staff_duty_defaults_invalid';
  end if;
  actor_role := portal_private.role_page_role(p_project,p_actor);
  select b.plan into plan from portal_private.staff_duty_boards b where b.project_id=p_project for share;
  board_role := portal_private.staff_duty_board_role(plan,actor_role);
  task := portal_private.staff_duty_board_source(plan,p_task_id,null);
  if p_item_id is not null then item := portal_private.staff_duty_board_source(plan,p_task_id,p_item_id); end if;
  if task is null or (p_item_id is not null and item is null)
    or (not can_manage and task->>'roleId' is not null and task->>'roleId' is distinct from board_role) then
    raise exception using errcode='42501',message='staff_duty_defaults_unavailable';
  end if;
  if p_values->>'domainId' is not null and not exists (
    select from jsonb_array_elements(plan->'domains') d(value) where d.value->>'id'=p_values->>'domainId'
  ) then raise exception using errcode='22023',message='staff_duty_defaults_invalid'; end if;

  select d.preferences into current_values from portal_private.staff_duty_board_defaults d
  where d.project_id=p_project and d.actor_id=p_actor and d.task_id=p_task_id and d.item_key=item_key_;
  current_values := portal_private.staff_duty_default_delta(plan,task,item,current_values);
  next_values := portal_private.staff_duty_default_delta(plan,task,item,p_values);
  if p_expected is not null and current_values is distinct from p_expected and current_values is distinct from next_values then
    raise exception using errcode='40001',message='staff_duty_defaults_conflict';
  end if;

  if next_values='{}'::jsonb then
    delete from portal_private.staff_duty_board_defaults d
    where d.project_id=p_project and d.actor_id=p_actor and d.task_id=p_task_id and d.item_key=item_key_;
  else
    insert into portal_private.staff_duty_board_defaults as d (project_id,actor_id,task_id,item_key,preferences)
    values (p_project,p_actor,p_task_id,item_key_,next_values)
    on conflict (project_id,actor_id,task_id,item_key) do update set preferences=excluded.preferences,updated_at=statement_timestamp()
    where d.preferences is distinct from excluded.preferences;
  end if;
  return portal_private.staff_duty_defaults_get(p_project,p_actor);
end;
$fn$;

create function portal_private.staff_duty_memo_read(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $fn$
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  return jsonb_build_object('memos',(
    select coalesce(jsonb_agg(jsonb_build_object('date',m.memo_date,'text',m.body) order by m.memo_date),'[]'::jsonb)
    from portal_private.staff_duty_day_memos m where m.project_id=p_project and m.actor_id=p_actor
  ));
end;
$fn$;

create function portal_private.staff_duty_memo_set(p_project uuid,p_actor uuid,p_date date,p_text text,p_expected text)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $fn$
declare current_text text;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_date is null or p_date not between date '1900-01-01' and date '2200-12-31'
    or (p_text is not null and (p_text !~ '[^[:space:]]' or portal_private.ops_text(to_jsonb(p_text),1000,true) is not true))
    or (p_expected is not null and char_length(p_expected)>1000) then
    raise exception using errcode='22023',message='staff_duty_memo_invalid';
  end if;
  select m.body into current_text from portal_private.staff_duty_day_memos m
    where m.project_id=p_project and m.actor_id=p_actor and m.memo_date=p_date;
  if current_text is distinct from p_expected and current_text is distinct from p_text then
    raise exception using errcode='40001',message='staff_duty_memo_conflict';
  end if;
  if p_text is null then
    delete from portal_private.staff_duty_day_memos where project_id=p_project and actor_id=p_actor and memo_date=p_date;
  elsif current_text is distinct from p_text then
    insert into portal_private.staff_duty_day_memos (project_id,actor_id,memo_date,body)
    values (p_project,p_actor,p_date,p_text)
    on conflict (project_id,actor_id,memo_date) do update set body=excluded.body;
  end if;
  return jsonb_build_object('date',p_date,'text',p_text);
end;
$fn$;

create function public.portal_staff_duty_defaults_get_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $fn$
  select portal_private.staff_duty_defaults_get(p_project_id,p_expected_actor_id)
$fn$;

create function public.portal_staff_duty_defaults_set_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_task_id text,p_item_id text,p_values jsonb,p_expected_values jsonb default null
) returns jsonb language sql volatile security invoker set search_path='' as $fn$
  select portal_private.staff_duty_defaults_set(p_project_id,p_expected_actor_id,p_task_id,p_item_id,p_values,p_expected_values)
$fn$;

create function public.portal_staff_duty_memo_read_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $fn$
  select portal_private.staff_duty_memo_read(p_project_id,p_expected_actor_id)
$fn$;

create function public.portal_staff_duty_memo_set_v1(p_project_id uuid,p_expected_actor_id uuid,p_date date,p_text text,p_expected_text text)
returns jsonb language sql volatile security invoker set search_path='' as $fn$
  select portal_private.staff_duty_memo_set(p_project_id,p_expected_actor_id,p_date,p_text,p_expected_text)
$fn$;

revoke all on function portal_private.staff_duty_board_role(jsonb,text),portal_private.staff_duty_board_source(jsonb,text,text),
  portal_private.staff_duty_default_values_valid(jsonb),portal_private.staff_duty_default_delta(jsonb,jsonb,jsonb,jsonb),
  portal_private.staff_duty_defaults_get(uuid,uuid),portal_private.staff_duty_defaults_set(uuid,uuid,text,text,jsonb,jsonb),
  portal_private.staff_duty_memo_read(uuid,uuid),portal_private.staff_duty_memo_set(uuid,uuid,date,text,text),
  public.portal_staff_duty_defaults_get_v1(uuid,uuid),public.portal_staff_duty_defaults_set_v1(uuid,uuid,text,text,jsonb,jsonb),
  public.portal_staff_duty_memo_read_v1(uuid,uuid),public.portal_staff_duty_memo_set_v1(uuid,uuid,date,text,text)
  from public,anon,authenticated,service_role;

grant execute on function portal_private.staff_duty_defaults_get(uuid,uuid),portal_private.staff_duty_defaults_set(uuid,uuid,text,text,jsonb,jsonb),
  portal_private.staff_duty_memo_read(uuid,uuid),portal_private.staff_duty_memo_set(uuid,uuid,date,text,text),
  public.portal_staff_duty_defaults_get_v1(uuid,uuid),public.portal_staff_duty_defaults_set_v1(uuid,uuid,text,text,jsonb,jsonb),
  public.portal_staff_duty_memo_read_v1(uuid,uuid),public.portal_staff_duty_memo_set_v1(uuid,uuid,date,text,text) to authenticated;

-- Unclassified calendar work can be moved to a published category even
-- when the department has not defined a separate workflow procedure yet.
do $migration$
declare
  definition text := pg_get_functiondef('portal_private.staff_duty_edit_details(uuid,uuid,uuid,jsonb)'::regprocedure);
  previous text := $previous$
     and next_section not in ('기타','구매·검수','행사·홍보','공통 업무')
     and not exists (select from portal_private.staff_workflow_procedures p
       where p.project_id=p_project and p.section=next_section) then$previous$;
  revised text := $revised$
     and next_section not in ('기타','구매·검수','행사·홍보','공통 업무','미지정')
     and not exists (select from portal_private.staff_workflow_procedures p
       where p.project_id=p_project and p.section=next_section)
     and not exists (
       select from portal_private.staff_duty_boards b
       cross join lateral jsonb_array_elements(b.plan->'domains') d(value)
       where b.project_id=p_project and d.value->>'title'=next_section
     ) then$revised$;
begin
  if cardinality(string_to_array(definition,previous)) <> 2 then
    raise exception 'Unexpected duty category edit definition';
  end if;
  execute replace(definition,previous,revised);
end;
$migration$;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

begin;

create table portal_private.staff_duty_boards (
  project_id uuid primary key references public.portal_projects(id),
  revision uuid not null,
  previous_revision uuid,
  plan jsonb not null,
  updated_at timestamptz not null default clock_timestamp()
);

-- A previously used revision must never become current again. Keep only its ID.
create table portal_private.staff_duty_board_revisions (
  project_id uuid not null references public.portal_projects(id),
  revision uuid not null,
  primary key (project_id, revision)
);

alter table portal_private.staff_duty_boards enable row level security;
alter table portal_private.staff_duty_board_revisions enable row level security;
revoke all on portal_private.staff_duty_boards, portal_private.staff_duty_board_revisions from public, anon, authenticated, service_role;
grant select, insert on portal_private.staff_duty_boards, portal_private.staff_duty_board_revisions to portal_foundation_executor;
grant update (revision, previous_revision, plan, updated_at) on portal_private.staff_duty_boards to portal_foundation_executor;
create policy duty_board_executor on portal_private.staff_duty_boards to portal_foundation_executor using (true) with check (true);
create policy duty_board_revisions_executor on portal_private.staff_duty_board_revisions to portal_foundation_executor using (true) with check (true);

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.duty_board_dates(days jsonb, minimum integer)
returns boolean language plpgsql immutable security invoker set search_path='' as $fn$
begin
  if jsonb_typeof(days) is distinct from 'array' then return false; end if;
  return jsonb_array_length(days) between minimum and 366
    and not exists (select from jsonb_array_elements(days) v(d)
                    where not portal_private.ops_date(d) or d #>> '{}' < '2000-01-01')
    and (select count(distinct d) from jsonb_array_elements(days) v(d)) = jsonb_array_length(days);
end;
$fn$;

create function portal_private.duty_board_schedule(s jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $fn$
declare kind text := s->>'kind'; field_name text; values_ jsonb; max_value integer;
begin
  if kind = 'none' then
    return portal_private.ops_keys(s, array['kind','dueDate']) and
      (s->'dueDate' = 'null'::jsonb or (portal_private.ops_date(s->'dueDate') and s->>'dueDate' >= '2000-01-01'));
  elsif kind = 'dates' then
    return portal_private.ops_keys(s, array['kind','dates']) and portal_private.duty_board_dates(s->'dates',1);
  elsif kind is null or kind not in ('daily','weekly','monthly') then return false;
  end if;

  field_name := case kind when 'daily' then 'weekdaysOnly' when 'weekly' then 'weekdays' else 'days' end;
  if not portal_private.ops_keys(s, array['kind','startDate','endDate',field_name])
    or not portal_private.ops_date(s->'startDate') or s->>'startDate' < '2000-01-01'
    or (s->'endDate' <> 'null'::jsonb and
        (not portal_private.ops_date(s->'endDate') or s->>'endDate' < s->>'startDate')) then
    return false;
  end if;
  values_ := s->field_name;
  if kind = 'daily' then return jsonb_typeof(values_) = 'boolean'; end if;
  if jsonb_typeof(values_) is distinct from 'array' then return false; end if;
  max_value := case kind when 'weekly' then 7 else 31 end;
  return jsonb_array_length(values_) between 1 and max_value
    and not exists (select from jsonb_array_elements(values_) n(v) where not portal_private.ops_integer(v,1,max_value))
    and (select count(distinct v) from jsonb_array_elements(values_) n(v)) = jsonb_array_length(values_);
end;
$fn$;

create function portal_private.duty_board_item(item jsonb)
returns boolean language sql immutable security invoker set search_path='' as $fn$
  select coalesce(
    jsonb_typeof(item->'id')='string' and item->>'id' ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'
    and portal_private.ops_text(item->'title',1000,true)
    and (item->'workType' = 'null'::jsonb or item->>'workType' in ('primary','secondary'))
    and (not item ? 'extraDates' or portal_private.duty_board_dates(item->'extraDates',0))
    and (not item ? 'excludedDates' or portal_private.duty_board_dates(item->'excludedDates',0)), false)
$fn$;

create function portal_private.staff_duty_board_valid(p jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $fn$
declare
  r jsonb; d jsonb; t jsonb; c jsonb; origin_ jsonb;
  role_ids text[]; domain_ids text[];
  overrides text[] := array['extraDates','excludedDates'];
begin
  if jsonb_typeof(p) is distinct from 'object' then return false; end if;
  if octet_length(p::text) > 5242880 or
    not portal_private.ops_keys(p - array['handoffs','tips'],array['version','year','roles','domains','tasks','progress','instructions'])
    or p->'version' <> '6'::jsonb or not portal_private.ops_integer(p->'year',2000,2200)
    or p->'progress' <> '[]'::jsonb or p->'instructions' <> '[]'::jsonb
    or coalesce(p->'handoffs','[]'::jsonb) <> '[]'::jsonb or coalesce(p->'tips','[]'::jsonb) <> '[]'::jsonb
    or jsonb_typeof(p->'roles') <> 'array' or jsonb_typeof(p->'domains') <> 'array' or jsonb_typeof(p->'tasks') <> 'array' then
    return false;
  end if;
  if jsonb_array_length(p->'roles') <> 5 or jsonb_array_length(p->'domains') > 40 or jsonb_array_length(p->'tasks') > 2000 then
    return false;
  end if;
  select array_agg(distinct row_->>'id') into role_ids from jsonb_array_elements(p->'roles') v(row_);
  select coalesce(array_agg(distinct row_->>'id'),'{}') into domain_ids from jsonb_array_elements(p->'domains') v(row_);
  if cardinality(role_ids) <> 5 or cardinality(domain_ids) <> jsonb_array_length(p->'domains')
    or (select count(distinct task->>'id') from jsonb_array_elements(p->'tasks') q(task)) <> jsonb_array_length(p->'tasks') then
    return false;
  end if;

  for r in select * from jsonb_array_elements(p->'roles') loop
    if not portal_private.ops_keys(r,array['id','title','subtitle'])
      or jsonb_typeof(r->'id') <> 'string' or r->>'id' !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'
      or not portal_private.ops_text(r->'title',100,true) or not portal_private.ops_text(r->'subtitle',240)
    then return false; end if;
  end loop;
  for d in select * from jsonb_array_elements(p->'domains') loop
    if not portal_private.ops_keys(d,array['id','title','menuKey'])
      or jsonb_typeof(d->'id') <> 'string' or d->>'id' !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'
      or not portal_private.ops_text(d->'title',100,true)
      or (d->'menuKey' <> 'null'::jsonb and d->>'menuKey' not in ('approval','education','learners','instructors','hr','finance','duty','operations','documents','evaluation'))
    then return false; end if;
  end loop;
  for t in select * from jsonb_array_elements(p->'tasks') loop
    if jsonb_typeof(t) <> 'object' then return false; end if;
    if not portal_private.ops_keys(t - overrides,array['id','title','roleId','domainId','origin','workType','schedule','scheduleVersion','checklist'])
      or not portal_private.duty_board_item(t)
      or (t->'roleId' <> 'null'::jsonb and (jsonb_typeof(t->'roleId') <> 'string' or not (t->>'roleId' = any(role_ids))))
      or (t->'domainId' <> 'null'::jsonb and (jsonb_typeof(t->'domainId') <> 'string' or not (t->>'domainId' = any(domain_ids))))
      or not portal_private.duty_board_schedule(t->'schedule')
      or not portal_private.ops_integer(t->'scheduleVersion',0,9007199254740991)
      or jsonb_typeof(t->'checklist') <> 'array' then return false; end if;
    origin_ := t->'origin';
    if jsonb_typeof(origin_) <> 'object' then return false; end if;
    if not portal_private.ops_keys(origin_ - 'detail',array['kind','title','role'])
      or (origin_->>'kind' in ('hwp','site','manual')) is not true
      or not portal_private.ops_text(origin_->'title',2000) or not portal_private.ops_text(origin_->'role',100)
      or (origin_ ? 'detail' and not portal_private.ops_text(origin_->'detail',5000))
      or jsonb_array_length(t->'checklist') > 100
      or (select count(distinct item->>'id') from jsonb_array_elements(t->'checklist') q(item)) <> jsonb_array_length(t->'checklist') then
      return false;
    end if;
    for c in select * from jsonb_array_elements(t->'checklist') loop
      if jsonb_typeof(c) <> 'object' then return false; end if;
      if not portal_private.ops_keys(c - overrides,array['id','title','workType','schedule']) or not portal_private.duty_board_item(c)
        or (c->'schedule' <> 'null'::jsonb and (not portal_private.duty_board_schedule(c->'schedule') or
          (c->'schedule'->>'kind' <> t->'schedule'->>'kind' and not
           (c->'schedule'->>'kind'='dates' and t->'schedule'->>'kind' in ('none','daily'))))) then
        return false;
      end if;
    end loop;
  end loop;
  return true;
end;
$fn$;

create function portal_private.staff_duty_board_json(b portal_private.staff_duty_boards)
returns jsonb language sql stable strict security invoker set search_path='' as $fn$
  select jsonb_build_object('revision',b.revision,'plan',b.plan,'updatedAt',b.updated_at)
$fn$;

create function portal_private.staff_duty_board_get(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $fn$
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  return jsonb_build_object('board',(select portal_private.staff_duty_board_json(b) from portal_private.staff_duty_boards b where b.project_id=p_project));
end;
$fn$;

create function portal_private.staff_duty_board_save(p_project uuid,p_actor uuid,p_expected uuid,p_revision uuid,p_plan jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $fn$
declare b portal_private.staff_duty_boards; manager boolean;
begin
  select can_manage into strict manager from portal_private.staff_duty_actor(p_project,p_actor,true);
  if manager is not true then raise exception using errcode='42501',message='staff_duty_manager_required'; end if;
  if p_revision is null or portal_private.staff_duty_board_valid(p_plan) is not true then
    raise exception using errcode='22023',message='staff_duty_board_invalid';
  end if;
  select * into b from portal_private.staff_duty_boards where project_id=p_project for update;
  if b.revision = p_revision and b.previous_revision is not distinct from p_expected and b.plan = p_plan then
    return jsonb_build_object('board',portal_private.staff_duty_board_json(b));
  end if;
  if p_expected is distinct from b.revision or exists (select from portal_private.staff_duty_board_revisions where project_id=p_project and revision=p_revision) then
    raise exception using errcode='40001',message='staff_duty_board_conflict';
  end if;
  insert into portal_private.staff_duty_board_revisions values (p_project,p_revision);
  insert into portal_private.staff_duty_boards as current_board (project_id,revision,previous_revision,plan) values (p_project,p_revision,p_expected,p_plan)
    on conflict (project_id) do update set revision=excluded.revision, previous_revision=excluded.previous_revision, plan=excluded.plan, updated_at=clock_timestamp()
    returning current_board.* into strict b;
  return jsonb_build_object('board',portal_private.staff_duty_board_json(b));
end;
$fn$;

create function public.portal_staff_duty_board_get_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $fn$
  select portal_private.staff_duty_board_get(p_project_id,p_expected_actor_id)
$fn$;
create function public.portal_staff_duty_board_save_v1(p_project_id uuid,p_expected_actor_id uuid,p_expected_revision uuid,p_revision uuid,p_plan jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $fn$
  select portal_private.staff_duty_board_save(p_project_id,p_expected_actor_id,p_expected_revision,p_revision,p_plan)
$fn$;

revoke all on function portal_private.duty_board_dates(jsonb,integer),portal_private.duty_board_schedule(jsonb),
  portal_private.duty_board_item(jsonb),portal_private.staff_duty_board_valid(jsonb),portal_private.staff_duty_board_json(portal_private.staff_duty_boards),
  portal_private.staff_duty_board_get(uuid,uuid),portal_private.staff_duty_board_save(uuid,uuid,uuid,uuid,jsonb),
  public.portal_staff_duty_board_get_v1(uuid,uuid),public.portal_staff_duty_board_save_v1(uuid,uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_board_get(uuid,uuid),portal_private.staff_duty_board_save(uuid,uuid,uuid,uuid,jsonb),
  public.portal_staff_duty_board_get_v1(uuid,uuid),public.portal_staff_duty_board_save_v1(uuid,uuid,uuid,uuid,jsonb) to authenticated;

-- A verified administrator may maintain the institution's active timelines.
-- Step completion, evidence, and approved exception rules keep their own checks.
do $migration$
declare
  definition text := pg_get_functiondef('portal_private.staff_workflow_edit_timeline(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor text := 'if not scope.can_edit then';
begin
  if cardinality(string_to_array(definition,anchor)) <> 2 then
    raise exception 'Unexpected timeline edit permission definition';
  end if;
  execute replace(definition,anchor,'if not (scope.can_edit or scope.can_manage) then');
end;
$migration$;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

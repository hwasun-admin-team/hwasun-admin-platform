begin;

-- An actor's presentation order is independent of assignments, deadlines and team access.
-- Only scoped opaque identifiers are stored. No task data is selected by this function.
create table portal_private.staff_duty_day_orders (
  project_id uuid not null references public.portal_projects(id),
  actor_id uuid not null references auth.users(id),
  work_date date not null check (work_date between date '1900-01-01' and date '2200-12-31'),
  ordered_keys text[] not null default '{}' check (cardinality(ordered_keys) <= 3000),
  revision integer not null default 0 check (revision >= 0),
  primary key(project_id,actor_id,work_date)
);
alter table portal_private.staff_duty_day_orders enable row level security;
revoke all on portal_private.staff_duty_day_orders from public,anon,authenticated,service_role;
grant select,insert,update(ordered_keys,revision) on portal_private.staff_duty_day_orders to portal_foundation_executor;
create policy staff_day_order_owner on portal_private.staff_duty_day_orders to portal_foundation_executor
  using (actor_id=(select portal_private.foundation_actor()))
  with check (actor_id=(select portal_private.foundation_actor()));

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('staff_day_order.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('staff_day_order.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

create function portal_private.staff_duty_day_order(
  p_project uuid,p_actor uuid,p_day date,p_expected integer,p_keys text[]
) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $order$
declare
  v_order text[];
  v_revision integer;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,p_keys is not null);
  if p_day is null or p_day not between date '1900-01-01' and date '2200-12-31'
      or (p_keys is null) <> (p_expected is null) then
    raise exception using errcode='22023',message='staff_day_order_invalid';
  end if;
  if p_keys is not null then
    if p_expected < 0 or cardinality(p_keys)>3000 or coalesce(array_ndims(p_keys),1)<>1
        or exists(select from unnest(p_keys) k where k is null or k !~ '^[a-f0-9]{64}$')
        or (select count(distinct k) from unnest(p_keys) k)<>cardinality(p_keys) then
      raise exception using errcode='22023',message='staff_day_order_invalid';
    end if;
    insert into portal_private.staff_duty_day_orders(project_id,actor_id,work_date)
      values(p_project,p_actor,p_day) on conflict do nothing;
    select ordered_keys,revision into strict v_order,v_revision from portal_private.staff_duty_day_orders
      where project_id=p_project and actor_id=p_actor and work_date=p_day for update;
    if v_order is distinct from p_keys then
      if v_revision<>p_expected then
        raise exception using errcode='40001',message='staff_day_order_conflict';
      end if;
      update portal_private.staff_duty_day_orders set ordered_keys=p_keys,revision=revision+1
        where project_id=p_project and actor_id=p_actor and work_date=p_day
        returning ordered_keys,revision into strict v_order,v_revision;
    end if;
  else
    select ordered_keys,revision into v_order,v_revision from portal_private.staff_duty_day_orders
      where project_id=p_project and actor_id=p_actor and work_date=p_day;
  end if;
  return jsonb_build_object('date',p_day,'revision',coalesce(v_revision,0),'keys',coalesce(v_order,'{}'::text[]));
end;
$order$;
revoke all on function portal_private.staff_duty_day_order(uuid,uuid,date,integer,text[]) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_day_order(uuid,uuid,date,integer,text[]) to authenticated;

reset role;
do $leave$
begin
  if current_setting('staff_day_order.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('staff_day_order.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('staff_day_order.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_staff_duty_day_order_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_day date,p_expected_revision integer,p_keys text[]
) returns jsonb language sql security invoker volatile set search_path='' as $order$
  select portal_private.staff_duty_day_order(p_project_id,p_expected_actor_id,p_day,p_expected_revision,p_keys)
$order$;
revoke all on function public.portal_staff_duty_day_order_v1(uuid,uuid,date,integer,text[]) from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_duty_day_order_v1(uuid,uuid,date,integer,text[]) to authenticated;
notify pgrst,'reload schema';
commit;

begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
create policy access_alert_pending_self on public.portal_access_alerts for select to portal_foundation_executor
  using (actor_id=portal_private.foundation_actor());
set local role portal_foundation_executor;

-- Independent throttle for the institution's test button, never a real applicant or a role grant.
create table portal_private.access_alert_checks (
  project_id uuid primary key,
  attempted_at timestamptz not null
);
revoke all on portal_private.access_alert_checks from public,anon,authenticated,service_role;
alter table portal_private.access_alert_checks enable row level security;
create function portal_private.reserve_access_alert_check(p_project_id uuid,p_expected_actor_id uuid)
returns text language plpgsql security definer set search_path='' set row_security=on as $$
declare actor uuid:=portal_private.foundation_actor();
begin
  if actor is null or actor is distinct from p_expected_actor_id
    or portal_private.access_verified(actor) is not true
    or portal_private.access_admin(p_project_id) is not true
    or not exists(select from public.portal_access_institutions where project_id=p_project_id and code='hwasun' and enabled)
  then return 'denied'; end if;
  insert into portal_private.access_alert_checks as c values(p_project_id,now())
    on conflict(project_id) do update set attempted_at=excluded.attempted_at
      where c.attempted_at <= now()-interval '1 minute';
  if not found then return 'busy'; end if;
  return 'claimed';
end;$$;
create function public.portal_reserve_access_alert_check(p_project_id uuid,p_expected_actor_id uuid)
returns text language sql security invoker set search_path='' as $$
  select portal_private.reserve_access_alert_check(p_project_id,p_expected_actor_id);
$$;
revoke all on function portal_private.reserve_access_alert_check(uuid,uuid),public.portal_reserve_access_alert_check(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.reserve_access_alert_check(uuid,uuid),public.portal_reserve_access_alert_check(uuid,uuid) to authenticated;
-- The applicant only needs to know whether to show the request button again.
create function portal_private.access_request_registered(p_expected_actor_id uuid)
returns boolean language sql stable security definer set search_path='' set row_security=on as $$
  select exists(select from public.portal_access_alerts a
    join public.portal_access_link_requests q on q.id=a.request_id and q.user_id=a.actor_id
    join public.portal_access_institutions i on i.project_id=q.project_id
    where a.actor_id=p_expected_actor_id
      and a.actor_id=portal_private.foundation_actor() and portal_private.access_verified(a.actor_id)
      and q.status='pending' and i.code='hwasun' and i.enabled);
$$;
create function public.portal_access_request_registered(p_expected_actor_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select portal_private.access_request_registered(p_expected_actor_id);
$$;
revoke all on function portal_private.access_request_registered(uuid),public.portal_access_request_registered(uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.access_request_registered(uuid),public.portal_access_request_registered(uuid) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

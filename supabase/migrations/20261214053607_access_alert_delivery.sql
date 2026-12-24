-- Only the authenticated Edge Function service may reserve a delivery.
-- No addresses, names, phone numbers or tokens are stored in this ledger.
create table public.portal_access_alerts (
  actor_id uuid primary key references auth.users(id) on delete cascade,
  request_id uuid not null references public.portal_access_link_requests(id) on delete cascade,
  attempt_id uuid not null,
  attempted_at timestamptz not null default now(),
  sent_at timestamptz
);
alter table public.portal_access_alerts enable row level security;
revoke all on public.portal_access_alerts from public, anon, authenticated, service_role;
grant select, insert, update on public.portal_access_alerts to service_role;
create index portal_access_alerts_request_idx on public.portal_access_alerts(request_id);

-- The caller already verified the user and their own pending request with Auth
-- and portal_account_entry. A concurrent tab must not send a second email.
create function public.portal_claim_access_alert(p_actor uuid, p_request uuid, p_attempt uuid)
returns text language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.portal_access_alerts as a (actor_id, request_id, attempt_id)
    values (p_actor, p_request, p_attempt)
    on conflict (actor_id) do update
      set request_id = excluded.request_id, attempt_id = excluded.attempt_id,
          attempted_at = now(), sent_at = null
      where a.attempted_at <= now() - interval '1 minute'
        and (a.sent_at is null or
          (a.request_id <> excluded.request_id and a.sent_at <= now() - interval '1 hour'));
  if found then return 'claimed'; end if;
  if exists (select from public.portal_access_alerts
    where actor_id = p_actor and request_id = p_request and sent_at is not null)
    then return 'sent'; end if;
  return 'busy';
end;
$$;
revoke all on function public.portal_claim_access_alert(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.portal_claim_access_alert(uuid,uuid,uuid) to service_role;

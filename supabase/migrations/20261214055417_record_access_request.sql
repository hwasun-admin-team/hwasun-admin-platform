-- Record a button press only against the caller's verified, pending application.
-- This action has no external side effects and never edits an account or role.
alter table public.portal_access_alerts add column requested_at timestamptz not null default now();

create function portal_private.record_access_request(p_expected_actor_id uuid)
returns text language plpgsql security definer set search_path='' set row_security=on as $$
declare
  actor uuid := auth.uid();
  pending_id uuid;
  snapshot jsonb;
begin
  if actor is null or actor is distinct from p_expected_actor_id
     or actor is distinct from portal_private.foundation_actor()
     or not portal_private.access_verified(actor) then
    raise exception using errcode='42501',message='Verified session required';
  end if;
  snapshot := portal_private.access_entry(actor);
  if jsonb_array_length(snapshot->'projects') is distinct from 0 then return 'unavailable'; end if;
  select q.id into pending_id from public.portal_access_link_requests q
    join public.portal_access_institutions i on i.project_id=q.project_id
    where q.user_id=actor and q.status='pending' and i.enabled and i.code='hwasun'
    for update of q;
  if pending_id is null then return 'unavailable'; end if;
  insert into public.portal_access_alerts as a(actor_id,request_id,attempt_id,attempted_at)
    values(actor,pending_id,gen_random_uuid(),'-infinity')
    on conflict(actor_id) do update set
      request_id=excluded.request_id, requested_at=now(),
      attempt_id=excluded.attempt_id,
      attempted_at=case when a.sent_at > now()-interval '1 hour' then a.sent_at+interval '59 minutes'
                        else a.attempted_at end, sent_at=null
    where a.request_id <> excluded.request_id;
  return 'registered';
end;
$$;
revoke all on function portal_private.record_access_request(uuid) from public, anon, authenticated;
grant execute on function portal_private.record_access_request(uuid) to authenticated;

create function public.portal_record_access_request(p_expected_actor_id uuid)
returns text language sql security invoker set search_path='' as $$
  select portal_private.record_access_request(p_expected_actor_id);
$$;
revoke all on function public.portal_record_access_request(uuid) from public, anon, authenticated;
grant execute on function public.portal_record_access_request(uuid) to authenticated;

-- Require explicit registration. A browser cannot reserve or complete delivery.
create or replace function public.portal_claim_access_alert(p_actor uuid, p_request uuid, p_attempt uuid)
returns text language plpgsql security invoker set search_path='' as $$
begin
  update public.portal_access_alerts set attempt_id=p_attempt, attempted_at=now()
    where actor_id=p_actor and request_id=p_request and sent_at is null
      and attempted_at <= now()-interval '1 minute';
  if found then return 'claimed'; end if;
  if exists(select from public.portal_access_alerts where actor_id=p_actor and request_id=p_request)
    then return case when exists(select from public.portal_access_alerts where actor_id=p_actor
          and request_id=p_request and sent_at is not null) then 'sent' else 'busy' end; end if;
  return 'unavailable';
end;
$$;

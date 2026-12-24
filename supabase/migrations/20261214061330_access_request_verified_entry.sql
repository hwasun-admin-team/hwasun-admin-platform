-- Keep the original RPC permissions and use the existing verified entry point.
create or replace function portal_private.record_access_request(p_expected_actor_id uuid)
returns text language plpgsql security definer set search_path='' set row_security=on as $$
declare
  actor uuid := auth.uid();
  pending_id uuid;
  snapshot jsonb;
begin
  if actor is null or actor is distinct from p_expected_actor_id then
    raise exception using errcode='42501',message='Verified session required';
  end if;

  -- access_entry is the same SECURITY DEFINER check used to enter the app.
  -- It rejects an unconfirmed, anonymous, banned, deleted or mismatched user.
  -- Its private auth lookups remain exclusive to portal_foundation_executor.
  snapshot := portal_private.access_entry(actor);
  if snapshot->>'actorId' is distinct from actor::text then
    raise exception using errcode='42501',message='Verified session required';
  end if;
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

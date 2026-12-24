begin;

-- Service updates are matched to the current attempt. Never retain a previous
-- attempt's failure on retry, even when the request belongs to the same person.
alter table public.portal_access_alerts add column failed_at timestamptz;
create function portal_private.access_alert_reset_failure() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  new.failed_at := null;
  return new;
end;
$$;
revoke all on function portal_private.access_alert_reset_failure() from public,anon,authenticated,service_role;
create trigger access_alert_reset_failure before update of attempt_id on public.portal_access_alerts
  for each row when (old.attempt_id is distinct from new.attempt_id)
  execute function portal_private.access_alert_reset_failure();

grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
grant select(actor_id,request_id,attempted_at,sent_at,failed_at)
  on public.portal_access_alerts to portal_foundation_executor;
create policy access_alert_pending_admin on public.portal_access_alerts for select to portal_foundation_executor
  using (exists(select 1 from public.portal_access_link_requests q
    where q.id=request_id and q.user_id=actor_id and q.status='pending'
      and portal_private.access_admin(q.project_id)));

set local role portal_foundation_executor;
create function portal_private.access_alert_admin(p_project uuid,p_actor uuid,p_signups boolean,p_receiving boolean,
  p_receiving_defaults boolean,p_alerts boolean)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb;
begin
  -- The existing admin reader checks the caller, locks the project, and
  -- verifies approval authority before selecting the visible requests.
  result := portal_private.inventory_receiving_team_admin(p_project,p_actor,p_signups,p_receiving,p_receiving_defaults);
  if p_alerts is not true then return result; end if;
  return jsonb_set(result,'{requests}',coalesce((select jsonb_agg(
    case when r.value->>'status'='pending' then r.value || jsonb_build_object('alertStatus',case
      when a.request_id is null then 'unrequested'
      when a.sent_at is not null then 'sent'
      when a.failed_at is not null then 'failed'
      when isfinite(a.attempted_at) and a.attempted_at<=statement_timestamp()-interval '5 minutes' then 'unconfirmed'
      else 'pending' end)
    else r.value end order by r.n)
    from jsonb_array_elements(result->'requests') with ordinality r(value,n)
    left join public.portal_access_alerts a on a.request_id=(r.value->>'id')::uuid
      and a.actor_id=(r.value->>'userId')::uuid and (r.value->>'projectId')::uuid=p_project),'[]'::jsonb));
end;
$$;

create function public.portal_account_admin(p_project_id uuid,p_expected_actor_id uuid,p_include_signups boolean,
  p_include_receiving boolean,p_include_receiving_defaults boolean,p_include_access_alerts boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.access_alert_admin(p_project_id,p_expected_actor_id,p_include_signups,p_include_receiving,
    p_include_receiving_defaults,p_include_access_alerts);
$$;
revoke all on function portal_private.access_alert_admin(uuid,uuid,boolean,boolean,boolean,boolean),
  public.portal_account_admin(uuid,uuid,boolean,boolean,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function portal_private.access_alert_admin(uuid,uuid,boolean,boolean,boolean,boolean),
  public.portal_account_admin(uuid,uuid,boolean,boolean,boolean,boolean) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

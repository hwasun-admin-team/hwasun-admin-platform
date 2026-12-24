-- One project-scoped snapshot for the administrator's account review page.
begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema public, portal_private to portal_foundation_executor;

create index account_profile_changes_recent on portal_private.account_profile_changes(project_id, changed_at desc);
create index access_audit_auto_links_recent on public.portal_access_audit(project_id, created_at desc, id desc)
  where entity='signupApproval' and data->>'method'='autoLink';

create function portal_private.account_review_overview(p_project_id uuid, p_expected_actor_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor uuid := portal_private.foundation_actor(); as_of timestamptz;
begin
  if actor is null or actor is distinct from p_expected_actor_id or p_project_id is null then
    raise exception using errcode='42501', message='Account authentication changed';
  end if;
  perform portal_private.access_lock(p_project_id, false);
  if portal_private.access_verified(actor) is not true or portal_private.access_admin(p_project_id) is not true then
    raise exception using errcode='42501', message='Verified account administrator required';
  end if;
  as_of := clock_timestamp();

  return (
    -- Legacy instructor links also have signup_kind='instructor'. Keep this
    -- split aligned with isQuickSignup in account-access-workspace.ts.
    with pending as (
      select signup_kind in ('staff','volunteer')
        or (signup_kind='instructor' and request_source='verified_signup') as signup
      from public.portal_access_link_requests
      where project_id=p_project_id and status='pending'
    ), auto_links as not materialized (
      select a.id, a.actor_id, a.created_at, a.data->>'signupKind' as kind, a.revision, a.request_id
      from public.portal_access_audit a
      where a.project_id=p_project_id and a.entity='signupApproval' and a.data->>'method'='autoLink'
        and a.data->>'signupKind' in ('staff','instructor') and a.data->>'applicantId'=a.actor_id::text
        and a.created_at<=as_of
    ), recent as (
      -- Read the name confirmed in this exact approval, even if the account
      -- or underlying directory record has changed since then.
      select a.id, a.actor_id, a.kind, a.created_at, r.data->>'name' as name
      from auto_links a
      join public.portal_access_audit r on r.project_id=p_project_id and r.entity='linkRequest'
        and r.id=a.id and r.revision=a.revision and r.request_id=a.request_id
        and r.data->>'status'='approved' and r.data->>'user_id'=a.actor_id::text
      order by a.created_at desc, a.id desc limit 30
    )
    select jsonb_build_object(
      'actorId', actor, 'projectId', p_project_id, 'asOf', as_of,
      'signups', count(*) filter (where signup), 'links', count(*) filter (where not signup),
      'pages', (select count(*) from portal_private.account_page_requests where project_id=p_project_id and status='pending'),
      'changes', (select count(*) from portal_private.account_profile_changes
        where project_id=p_project_id and changed_at between as_of - interval '168 hours' and as_of),
      'autoLinks', (select count(*) from auto_links where created_at >= as_of - interval '168 hours'),
      'activity', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'userId', actor_id, 'kind', kind, 'at', created_at
      ) order by created_at desc, id desc) from recent), '[]'::jsonb)
    ) from pending
  );
end;
$$;

create function public.portal_account_review_overview(p_project_id uuid, p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.account_review_overview(p_project_id,p_expected_actor_id);
$$;
alter function portal_private.account_review_overview(uuid,uuid) owner to portal_foundation_executor;
alter function public.portal_account_review_overview(uuid,uuid) owner to portal_foundation_executor;
do $acl$
declare migrator text:=current_user;
begin
  set local role portal_foundation_executor;
  revoke all on function portal_private.account_review_overview(uuid,uuid), public.portal_account_review_overview(uuid,uuid)
    from public, anon, authenticated, service_role;
  grant execute on function portal_private.account_review_overview(uuid,uuid), public.portal_account_review_overview(uuid,uuid)
    to authenticated;
  execute format('set local role %I',migrator);
end;
$acl$;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

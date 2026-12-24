-- Record committed Auth changes, not the browser's intention to change them.
-- Membership is evaluated at event time. Joining a project later does not
-- disclose past activity there, and revocation stops future events.
begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema public, portal_private to portal_foundation_executor;

create table portal_private.account_profile_changes (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.portal_projects(id),
  user_id uuid not null,
  account_label text not null,
  field text not null check (field in ('display_name', 'email', 'password')),
  previous_value text,
  current_value text,
  changed_at timestamptz not null default statement_timestamp(),
  check (field <> 'password' or (previous_value is null and current_value is null))
);
create index account_profile_changes_by_project on portal_private.account_profile_changes(project_id, id desc);
alter table portal_private.account_profile_changes enable row level security;
revoke all on portal_private.account_profile_changes from public, anon, authenticated, service_role;
grant select, insert on portal_private.account_profile_changes to portal_foundation_executor;
create policy account_profile_changes_read on portal_private.account_profile_changes
  for select to portal_foundation_executor using (portal_private.access_admin(project_id));
create policy account_profile_changes_insert on portal_private.account_profile_changes
  for insert to portal_foundation_executor with check (true);

-- NEW / OLD are used only inside this trigger. No password value, hash,
-- token, pending address or complete email is ever copied into the ledger.
create function portal_private.capture_account_profile_change() returns trigger
language plpgsql security definer set search_path='' set row_security=on as $$
declare
  before_name text;
  after_name text;
  before_email text;
  after_email text;
  changed_password boolean;
begin
  if tg_table_schema <> 'auth' or tg_table_name <> 'users' or tg_op <> 'UPDATE' then
    raise exception 'Invalid profile change source';
  end if;
  if old.email_confirmed_at is null or new.email_confirmed_at is null or new.deleted_at is not null
    or coalesce(new.is_anonymous, false) then return new; end if;

  if jsonb_typeof(old.raw_user_meta_data->'display_name')='string' then
    before_name := nullif(left(btrim(old.raw_user_meta_data->>'display_name'), 120), '');
  end if;
  if jsonb_typeof(new.raw_user_meta_data->'display_name')='string' then
    after_name := nullif(left(btrim(new.raw_user_meta_data->>'display_name'), 120), '');
  end if;
  changed_password := old.encrypted_password is distinct from new.encrypted_password;
  if old.email is not distinct from new.email and before_name is not distinct from after_name and not changed_password then
    return new;
  end if;
  before_email := left(old.email, 1) || '***@' || left(split_part(old.email, '@', 2), 1) || '***';
  after_email := left(new.email, 1) || '***@' || left(split_part(new.email, '@', 2), 1) || '***';

  insert into portal_private.account_profile_changes(project_id, user_id, account_label, field, previous_value, current_value)
  select linked.project_id, new.id, coalesce(nullif(left(linked.name,120),''), after_email, '계정'),
         delta.field, delta.previous_value, delta.current_value
  from (
    select distinct on (project_id) project_id, name from (
      select project_id, name, 1 as priority from public.portal_access_accounts
        where user_id = new.id and status = 'active'
      union all select project_id, null, 2 from public.portal_memberships
        where user_id = new.id and role in ('coordinator','developer','reviewer')
      union all select project_id, name, 3 from public.portal_access_link_requests
        where user_id = new.id and status = 'pending' and request_source = 'verified_signup'
    ) candidates order by project_id, priority
  ) linked
  cross join (values
    ('display_name', before_name, after_name, before_name is distinct from after_name),
    ('email', before_email, after_email, old.email is distinct from new.email),
    ('password', null, null, changed_password)
  ) as delta(field, previous_value, current_value, changed)
  where delta.changed;
  return new;
end;
$$;
create trigger capture_account_profile_change after update of raw_user_meta_data, email, encrypted_password on auth.users
  for each row execute function portal_private.capture_account_profile_change();

create function portal_private.account_profile_history(
  p_project_id uuid, p_expected_actor_id uuid, p_before bigint, p_field text, p_search text
) returns jsonb language plpgsql stable security definer set search_path='' set row_security=on as $$
declare actor uuid := portal_private.foundation_actor();
begin
  if actor is null or actor is distinct from p_expected_actor_id or p_project_id is null
    or portal_private.access_verified(actor) is not true or portal_private.access_admin(p_project_id) is not true then
    raise exception using errcode='42501', message='Verified account administrator required';
  end if;
  if p_field not in ('display_name','email','password') or length(p_search) > 120 or p_before <= 0 then
    raise exception using errcode='22023', message='Invalid account change filter';
  end if;
  return (
    with changes as (
      select * from portal_private.account_profile_changes
      where project_id=p_project_id and (p_before is null or id < p_before)
        and (p_field is null or field=p_field)
        and (p_search is null or strpos(lower(account_label || ' ' || user_id::text), lower(btrim(p_search))) > 0)
      order by id desc limit 31
    )
    select jsonb_build_object(
      'actorId', actor, 'projectId', p_project_id, 'hasMore', (select count(*) > 30 from changes),
      'changes', coalesce(jsonb_agg(jsonb_build_object(
        'id', id::text, 'userId', user_id, 'label', account_label, 'field', field,
        'previous', previous_value, 'current', current_value, 'changedAt', changed_at
      ) order by id desc), '[]'::jsonb))
    from (select * from changes order by id desc limit 30) page
  );
end;
$$;
create function public.portal_account_profile_history(
  p_project_id uuid, p_expected_actor_id uuid, p_before bigint default null, p_field text default null, p_search text default null
) returns jsonb language sql stable security invoker set search_path='' as $$
  select portal_private.account_profile_history(p_project_id,p_expected_actor_id,p_before,p_field,p_search);
$$;

alter function portal_private.capture_account_profile_change() owner to portal_foundation_executor;
alter function portal_private.account_profile_history(uuid,uuid,bigint,text,text) owner to portal_foundation_executor;
alter function public.portal_account_profile_history(uuid,uuid,bigint,text,text) owner to portal_foundation_executor;
do $acl$
declare migrator text:=current_user;
begin
  set local role portal_foundation_executor;
  revoke all on function portal_private.capture_account_profile_change(),
    portal_private.account_profile_history(uuid,uuid,bigint,text,text),
    public.portal_account_profile_history(uuid,uuid,bigint,text,text) from public, anon, authenticated, service_role;
  grant execute on function portal_private.account_profile_history(uuid,uuid,bigint,text,text),
    public.portal_account_profile_history(uuid,uuid,bigint,text,text) to authenticated;
  execute format('set local role %I',migrator);
end;
$acl$;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;

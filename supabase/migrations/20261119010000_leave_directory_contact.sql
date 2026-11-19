-- Self-only phone projection. Keep v3 unchanged for the existing published app.
begin;
select set_config('leave_contact.migration_role', current_user, true);
grant portal_leave_executor to current_user with inherit false, set true;
grant create on schema public to portal_leave_executor;
set local role portal_leave_executor;

create function public.portal_leave_read_v4(p_project_id uuid, p_expected_actor_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = '' set row_security = on as $$
declare snapshot jsonb; person jsonb; contact text;
begin
  -- This validates the exact authenticated actor and project before any roster read.
  snapshot := portal_private.leave_sheet_snapshot(p_project_id,
    portal_private.leave_read_v2(p_project_id, p_expected_actor_id));
  person := portal_private.leave_directory_match(p_project_id);
  if person is null then
    contact := null;
  elsif person = '{}'::jsonb then
    contact := ''; -- A revoked, ambiguous or archived match must not reuse old PII.
  else
    select coalesce(data->>'phone', '') into contact
      from public.portal_staff_directory_records
      where project_id = p_project_id and id = (person->>'id')::uuid
        and account_user_id = p_expected_actor_id;
  end if;
  return snapshot || jsonb_build_object('directoryContact', contact);
end;
$$;
revoke all on function public.portal_leave_read_v4(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.portal_leave_read_v4(uuid, uuid) to authenticated;

do $$begin execute format('set local role %I', current_setting('leave_contact.migration_role')); end;$$;
revoke create on schema public from portal_leave_executor;
grant portal_leave_executor to current_user with inherit false, set false;
notify pgrst, 'reload schema';
commit;

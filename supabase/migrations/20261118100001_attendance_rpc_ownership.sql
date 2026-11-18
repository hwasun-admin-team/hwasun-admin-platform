begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema portal_private, public to portal_foundation_executor;

-- Attendance reads and writes run under the same restricted role as the operations ledger.
revoke all on public.portal_attendance_sessions, public.portal_attendance_history from public, anon, authenticated, service_role;
grant select, insert, update on public.portal_attendance_sessions to portal_foundation_executor;
grant insert on public.portal_attendance_history to portal_foundation_executor;
create policy attendance_executor_sessions on public.portal_attendance_sessions
  to portal_foundation_executor using (true) with check (true);
create policy attendance_executor_history on public.portal_attendance_history
  for insert to portal_foundation_executor with check (true);

alter function public.portal_attendance_session(uuid,uuid,uuid,date,integer,jsonb,boolean) set schema portal_private;
alter function public.portal_attendance_today_count(uuid,uuid) set schema portal_private;
alter function portal_private.portal_attendance_session(uuid,uuid,uuid,date,integer,jsonb,boolean) owner to portal_foundation_executor;
alter function portal_private.portal_attendance_today_count(uuid,uuid) owner to portal_foundation_executor;

set local role portal_foundation_executor;
alter function portal_private.portal_attendance_session(uuid,uuid,uuid,date,integer,jsonb,boolean) set row_security=on;
alter function portal_private.portal_attendance_today_count(uuid,uuid) set row_security=on;
create function public.portal_attendance_session(
  p_project_id uuid, p_actor_id uuid, p_program_id uuid, p_date date,
  p_expected_revision integer default null, p_marks jsonb default null, p_confirm boolean default false
) returns jsonb language sql volatile security invoker set search_path='' as $$
  select result || jsonb_build_object(
    'canWrite',coalesce((result->>'canWrite')::boolean,false),
    'canConfirm',coalesce((result->>'canConfirm')::boolean,false)
  )
  from portal_private.portal_attendance_session(p_project_id,p_actor_id,p_program_id,p_date,p_expected_revision,p_marks,p_confirm) as session(result)
$$;
create function public.portal_attendance_today_count(p_project_id uuid, p_actor_id uuid)
returns integer language sql volatile security invoker set search_path='' as $$
  select portal_private.portal_attendance_today_count(p_project_id,p_actor_id)
$$;
revoke all on function public.portal_attendance_session(uuid,uuid,uuid,date,integer,jsonb,boolean),
  public.portal_attendance_today_count(uuid,uuid),
  portal_private.portal_attendance_session(uuid,uuid,uuid,date,integer,jsonb,boolean),
  portal_private.portal_attendance_today_count(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.portal_attendance_session(uuid,uuid,uuid,date,integer,jsonb,boolean),
  public.portal_attendance_today_count(uuid,uuid),
  portal_private.portal_attendance_session(uuid,uuid,uuid,date,integer,jsonb,boolean),
  portal_private.portal_attendance_today_count(uuid,uuid) to authenticated;

reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;

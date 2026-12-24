begin;
-- The calendar RPCs own the projection, not the staff tables. Keep the existing
-- session, role, page and lock checks inside the non-login staff executor.
-- Only the projection owner may call this adapter. No HR grants or client APIs.
grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.institution_calendar_actor(p_project uuid, p_actor uuid, p_write boolean)
returns table(can_manage boolean)
language sql volatile security definer set search_path = '' set row_security = on as $actor$
  -- staff_duty_actor enforces p_actor = foundation_actor() (auth.uid()).
  select a.can_manage from portal_private.staff_duty_actor(p_project,p_actor,p_write) a;
$actor$;
revoke all on function portal_private.institution_calendar_actor(uuid,uuid,boolean)
  from public, anon, authenticated, service_role;
grant execute on function portal_private.institution_calendar_actor(uuid,uuid,boolean) to postgres;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;

-- Preserve the projection, revision checks and existing client ACLs unchanged.
do $update$
declare
  target regprocedure;
  body text;
  old_call constant text := 'portal_private.staff_duty_actor(p_project_id,p_expected_actor_id,';
  new_call constant text := 'portal_private.institution_calendar_actor(p_project_id,p_expected_actor_id,';
begin
  foreach target in array array[
    'public.portal_institution_calendar_read_v1(uuid,uuid,date,date)'::regprocedure,
    'public.portal_institution_calendar_save_v1(uuid,uuid,uuid,integer,jsonb)'::regprocedure
  ] loop
    select pg_get_functiondef(p.oid) into strict body
    from pg_proc p where p.oid=target and p.proowner='postgres'::regrole and p.prosecdef;
    if position(old_call in body)=0 then raise exception 'Unexpected calendar function %', target; end if;
    execute replace(body,old_call,new_call);
  end loop;
end;
$update$;
commit;

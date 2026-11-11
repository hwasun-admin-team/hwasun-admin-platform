-- A bounded exemption for the checked People RPC, without changing any role/global timeout.
-- PostgREST applies function settings before the request. REST requests remain capped at 60s.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
do $$ declare original_role text:=current_user;begin
 set local role portal_foundation_executor;
 alter function public.portal_people_command(uuid,uuid,uuid,jsonb) set statement_timeout='55s';
 execute format('set local role %I',original_role);
end $$;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

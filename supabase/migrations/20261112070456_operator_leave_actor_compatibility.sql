-- Keep leave's actor lookup OID-bound when the fixed executor cannot USE auth.
-- No Auth/schema privileges, policies, identities, or operational rows change.
begin;
grant portal_leave_executor to current_user with inherit false,set true;
grant usage,create on schema portal_private to portal_leave_executor;
do $leave_actor_compatibility$
declare original_role text:=current_user;auth_acl aclitem[];before_functions jsonb;after_functions jsonb;f record;definition text;changed integer:=0;
begin
 select nspacl into auth_acl from pg_namespace where nspname='auth';
 if not has_function_privilege('portal_leave_executor','auth.uid()','execute') then raise exception 'Existing leave Auth UID execution prerequisite is missing';end if;
 select coalesce(jsonb_agg(to_jsonb(p)-'prosrc'-'prosqlbody' order by p.oid),'[]'::jsonb) into before_functions
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where p.proowner='portal_leave_executor'::regrole and ((n.nspname='portal_private' and p.proname like 'leave_%') or (n.nspname='public' and p.proname like 'portal_leave_%'));
 -- Parse under the migrator's existing auth USAGE, then transfer the safe
 -- invoker to the same non-login/non-bypass leave executor. The parsed UID OID
 -- needs function EXECUTE at runtime, but does not re-resolve the auth schema.
 create function portal_private.leave_actor() returns uuid language sql stable security invoker set search_path='' begin atomic select auth.uid();end;
 alter function portal_private.leave_actor() owner to portal_leave_executor;
 set local role portal_leave_executor;
 revoke all on function portal_private.leave_actor() from public,anon,authenticated,service_role;
 for f in
  select p.oid,pg_get_functiondef(p.oid) body from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='portal_private' and p.proowner='portal_leave_executor'::regrole and p.proname like 'leave_%' and p.proname<>'leave_actor' and p.prosqlbody is null
   and p.prosrc ~* 'auth[[:space:]]*[.][[:space:]]*uid[[:space:]]*[(][[:space:]]*[)]'
 loop
  definition:=regexp_replace(f.body,'auth[[:space:]]*[.][[:space:]]*uid[[:space:]]*[(][[:space:]]*[)]','portal_private.leave_actor()','gi');
  execute definition;changed:=changed+1;
 end loop;
 if changed<5 then raise exception 'Expected owned runtime leave actor lookups were not found';end if;
 select coalesce(jsonb_agg(to_jsonb(p)-'prosrc'-'prosqlbody' order by p.oid),'[]'::jsonb) into after_functions
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where p.proowner='portal_leave_executor'::regrole and p.proname<>'leave_actor' and ((n.nspname='portal_private' and p.proname like 'leave_%') or (n.nspname='public' and p.proname like 'portal_leave_%'));
 if before_functions is distinct from after_functions then raise exception 'Existing leave function identity or authorization metadata changed';end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and p.proowner='portal_leave_executor'::regrole and p.proname like 'leave_%' and p.proname<>'leave_actor' and p.prosqlbody is null and p.prosrc ~* 'auth[[:space:]]*[.][[:space:]]*uid[[:space:]]*[(][[:space:]]*[)]') then raise exception 'Runtime Auth namespace lookup remains in leave functions';end if;
 execute format('set local role %I',original_role);
 if (select nspacl from pg_namespace where nspname='auth') is distinct from auth_acl then raise exception 'Auth namespace ACL changed unexpectedly';end if;
 if has_function_privilege('anon','portal_private.leave_actor()','execute') or has_function_privilege('authenticated','portal_private.leave_actor()','execute') or has_function_privilege('service_role','portal_private.leave_actor()','execute') then raise exception 'Leave actor lookup must remain executor-only';end if;
end $leave_actor_compatibility$;
revoke create on schema portal_private from portal_leave_executor;
grant portal_leave_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;

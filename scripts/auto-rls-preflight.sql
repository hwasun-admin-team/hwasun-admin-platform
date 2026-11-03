-- Read-only. A fresh PostgreSQL database may not have this platform-created function.
select to_regprocedure('public.rls_auto_enable()') as platform_auto_rls_function;
select e.evtname,e.evtenabled,p.prorettype::regtype,p.prosecdef,p.proconfig
from pg_event_trigger e join pg_proc p on p.oid=e.evtfoid
where e.evtname='ensure_rls';
-- If NULL/missing: do not blindly replay 20261103025600 on a clean local database.
-- See docs/database-connection.md. Do not modify the remote ledger or invent a platform function.

-- Read-only. Execute ONLY via the hwasun-admin-dev connection.
-- Verify project metadata/organization/region with get_project BEFORE this query.
select tablename,rowsecurity from pg_tables where schemaname='public' order by tablename;
select n.nspname,p.proname,p.prosecdef,p.proacl
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','portal_private') order by 1,2;
select evtname,evtenabled from pg_event_trigger;
select defaclrole::regrole,defaclnamespace::regnamespace,defaclobjtype,defaclacl from pg_default_acl;
select current_setting('pgrst.db_schemas',true) as exposed_schemas_if_visible;
-- This setting may be NULL: do not infer the platform Data API toggle from NULL.

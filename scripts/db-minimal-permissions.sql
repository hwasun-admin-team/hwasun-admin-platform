-- SQL/JWT simulation only. No accounts or permanent records are created.
-- Run ONLY on hwasun-admin-dev AFTER applying the migration.
begin;
select count(*)=9 and bool_and(rowsecurity) as all_nine_tables_have_rls
from pg_tables where schemaname='public' and tablename like 'portal_%';
select
 not has_table_privilege('anon','public.portal_feedback','SELECT') as anon_read_denied,
 not has_table_privilege('authenticated','public.portal_memberships','INSERT') as membership_insert_denied,
 not has_any_column_privilege('authenticated','public.portal_memberships','UPDATE') as membership_update_denied,
 not has_column_privilege('authenticated','public.portal_feedback','author_id','INSERT') as author_override_denied,
 not has_column_privilege('authenticated','public.portal_feedback','project_id','UPDATE') as project_reassignment_denied,
 not has_column_privilege('authenticated','public.portal_feedback','revision','UPDATE') as revision_override_denied,
 not has_table_privilege('authenticated','public.portal_feedback','DELETE') as delete_denied,
 not has_function_privilege('anon','portal_private.has_role(uuid,text[])','EXECUTE') as anon_helper_denied;
select count(*)=0 as no_security_definer_helpers
from pg_proc where pronamespace='portal_private'::regnamespace and prosecdef;
-- This UUID is a claim fixture, not an auth.users row or an actual login.
set local role authenticated;
select set_config('request.jwt.claim.sub','99999999-0000-4000-8000-000000000099',true);
select set_config('request.jwt.claims','{"sub":"99999999-0000-4000-8000-000000000099","role":"authenticated","user_metadata":{"role":"coordinator"}}',true);
select auth.uid()='99999999-0000-4000-8000-000000000099'::uuid as mock_identity_set;
select count(*)=0 as nonmember_tasks_hidden from public.portal_tasks;
select count(*)=0 as nonmember_project_hidden from public.portal_projects;
with changed as (update public.portal_tasks set status='완료' returning id)
select count(*)=0 as nonmember_update_denied from changed;
reset role;
set local role anon;
do $$ begin
 begin
  perform 1 from public.portal_feedback limit 1;
  raise exception 'FAIL: anonymous read was allowed';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
rollback;

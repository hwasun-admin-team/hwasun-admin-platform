begin;
-- Check the existing authorization predicates once per candidate project in
-- the current statement. Project reads can contain thousands of records.
-- The WITH CHECK rules and role grants on writes remain in force.
alter policy operations_executor on public.portal_operations_records using (
  project_id in (select o.project_id from public.portal_foundation_operators o
    where o.user_id=(select portal_private.foundation_actor()) and portal_private.foundation_operator(o.project_id))
);
alter policy access_managed_operations on public.portal_operations_records using (
  project_id in (select a.project_id from public.portal_access_accounts a
    where a.user_id=(select portal_private.foundation_actor()) and portal_private.access_managed_active(a.project_id))
);
alter policy operations_executor on public.portal_operations_audit using (
  project_id in (select o.project_id from public.portal_foundation_operators o
    where o.user_id=(select portal_private.foundation_actor()) and portal_private.foundation_operator(o.project_id))
);
alter policy access_managed_operations on public.portal_operations_audit using (
  project_id in (select a.project_id from public.portal_access_accounts a
    where a.user_id=(select portal_private.foundation_actor()) and portal_private.access_managed_active(a.project_id))
);
commit;

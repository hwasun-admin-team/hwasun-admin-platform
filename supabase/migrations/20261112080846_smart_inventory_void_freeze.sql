-- Freeze a cancelled transaction even for a legacy same-body save. Keep the
-- deployed inventory migration unchanged and preserve this trigger's identity.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema portal_private to portal_foundation_executor;
-- Explicitly cover the composite learner reference for FK checks/advisors.
create index inventory_qr_learner_reference on public.portal_inventory_recipient_qr(project_id,entity,learner_id);
do $migration$declare original_role text:=current_user;begin
 set local role portal_foundation_executor;
 execute $definition$create or replace function portal_private.inventory_record_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare flags jsonb;begin
 if old.inventory_voided then raise exception using errcode='23514',message='cancelled inventory transaction is immutable';end if;
 if new.entity='purchase' and new.data->'lines' is distinct from old.data->'lines' then
  select coalesce(jsonb_agg(case when old.inventory_price_known->((n-1)::integer)='false'::jsonb and old.data->'lines'->((n-1)::integer)->'itemId'=line->'itemId' and old.data->'lines'->((n-1)::integer)->'unitPrice'=line->'unitPrice' then false else true end order by n),'[]'::jsonb)
   into flags from jsonb_array_elements(new.data->'lines') with ordinality a(line,n);
  new.inventory_price_known:=flags;
 end if;
 return new;
end;$$;
$definition$;
 -- CREATE OR REPLACE preserves existing ACLs. Reassert the closed trigger-only
 -- boundary and check ownership without granting a new client entrypoint.
 revoke all on function portal_private.inventory_record_guard() from public,anon,authenticated,service_role;
 if (select proowner from pg_proc where oid='portal_private.inventory_record_guard()'::regprocedure)<>'portal_foundation_executor'::regrole
  or has_function_privilege('anon','portal_private.inventory_record_guard()','execute')
  or has_function_privilege('authenticated','portal_private.inventory_record_guard()','execute')
  or has_function_privilege('service_role','portal_private.inventory_record_guard()','execute') then raise exception 'inventory freeze ACL postcondition failed';end if;
 execute format('set local role %I',original_role);
end;$migration$;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;

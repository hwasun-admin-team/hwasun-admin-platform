import { readFileSync } from "node:fs";
import { colleague, db, manager } from "./staff-workflow-db-fixture";

export async function loadPurchaseExecutionDatabase() {
  // External inventory tables are populated with synthetic, canonical order
  // terms. Load the shipped PO parser, receipt validation and balance SQL.
  await db.exec(`
    alter table public.portal_operations_records add column inventory_voided boolean not null default false;
    create table public.portal_inventory_item_numbers(project_id uuid,item_id uuid,primary key(project_id,item_id));
    create table public.portal_inventory_reorder_intents(project_id uuid,item_id uuid,status text,note text,primary key(project_id,item_id));
    create table public.portal_inventory_closed_orders(project_id uuid,item_id uuid,order_id uuid,order_note text,primary key(project_id,order_id));
    grant select on public.portal_inventory_reorder_intents,public.portal_inventory_item_numbers,public.portal_inventory_closed_orders to portal_foundation_executor;
    create policy purchase_fixture_actor_read on public.portal_operations_records for select to portal_foundation_executor using (true);
    create function portal_private.inventory_can_read(uuid) returns boolean language sql stable as
      $$select portal_private.foundation_actor() <> '${colleague}'::uuid$$;
    create function portal_private.inventory_lock(uuid,uuid,boolean) returns void language plpgsql as
      $$begin if not portal_private.inventory_can_read($1) or $2 is distinct from portal_private.foundation_actor() then
        raise exception using errcode='42501',message='inventory permission required';end if;end;$$;
    create or replace function portal_private.role_page_role(uuid,uuid) returns text language sql as
      $$select case when $2='${colleague}'::uuid then 'admin' when $2='${manager}'::uuid then 'operator' else 'education' end$$;
  `);
  await db.exec(readFileSync("supabase/migrations/20261120090112_inventory_order_receipt_guard.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261202061105_staff_purchase_execution.sql","utf8"));
}

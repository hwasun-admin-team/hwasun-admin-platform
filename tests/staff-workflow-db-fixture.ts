import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

export const project = randomUUID(), owner = randomUUID(), colleague = randomUUID(), manager = randomUUID();
export let db: PGlite;

export async function openStaffWorkflowDatabase() {
  db = new PGlite();
  // Only external account and organization services are fixtures. Duty tables,
  // grants, policies, validators, workflow cases and command handlers are real.
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create role portal_foundation_executor;
    create schema auth; create schema portal_private; create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,owner_id text,metadata jsonb,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon,authenticated,portal_foundation_executor;
    grant select on storage.objects to portal_foundation_executor;
    grant select,insert,update,delete on storage.objects to authenticated,anon;
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated,portal_foundation_executor;
    create table auth.users(id uuid primary key);
    create table public.portal_projects(id uuid primary key);
    create table public.portal_memberships(project_id uuid,user_id uuid,role text);
    create table public.portal_foundation_operators(project_id uuid,user_id uuid,can_approve boolean);
    create table public.portal_operator_records(project_id uuid,user_id uuid,name text,status text);
    create table public.portal_access_accounts(project_id uuid,user_id uuid,name text,kind text,status text,personal_pages_only boolean);
    create table public.portal_role_page_settings(project_id uuid,blocked_pages jsonb);
    create table portal_private.inventory_tester_accounts(user_id uuid);
    create function portal_private.foundation_actor() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function portal_private.access_admin(uuid) returns boolean language sql stable as
      $$select exists (select from public.portal_foundation_operators where project_id=$1
        and user_id=portal_private.foundation_actor() and can_approve)$$;
    create function portal_private.foundation_operator(uuid) returns boolean language sql stable as
      $$select portal_private.access_admin($1)$$;
    create function portal_private.access_lock(uuid,boolean) returns void language sql as
      $$select pg_advisory_xact_lock(hashtextextended($1::text,0))$$;
    create function portal_private.role_page_role(uuid,uuid) returns text language sql as
      $$select case when exists(select from public.portal_memberships where project_id=$1 and user_id=$2)
        then 'operator' else 'education' end$$;
    grant usage on schema portal_private to authenticated,portal_foundation_executor;
    grant select on all tables in schema public,portal_private to portal_foundation_executor;
    insert into auth.users values ('${owner}'),('${colleague}'),('${manager}');
    insert into public.portal_projects values ('${project}');
    insert into public.portal_access_accounts values
      ('${project}','${owner}','담당자','staff','active',false),('${project}','${colleague}','열람자','staff','active',false);
    insert into public.portal_memberships values ('${project}','${manager}','coordinator');
    insert into public.portal_foundation_operators values ('${project}','${manager}',true);
  `);
  for (const migration of [
    "20261111090835_operations_ledger", "20261130010544_staff_duty_assignments", "20261130040845_staff_duty_structure",
    "20261130054018_staff_workflow_cases", "20261130054207_staff_workflow_files", "20261130070817_staff_duty_calendar_edits", "20261130070955_staff_workflow_procedures",
    "20261130072821_staff_duty_checklist_actions", "20261130073013_staff_workflow_attach",
    "20261130074602_staff_duty_calendar_settings", "20261201060634_staff_duty_details",
    "20261201075712_staff_duty_calendar_default_color", "20261201075745_staff_workflow_timeline",
    "20261201080034_staff_workflow_approved_step_lock", "20261201101630_staff_duty_shared_board",
    "20261201122454_staff_duty_date_plan", "20261202003444_staff_duty_calendar_preferences",
    "20261202003519_staff_duty_date_presence", "20261202042550_workflow_dot_material_hint",
    "20261202042555_staff_workflow_dot_files", "20261202042603_staff_workflow_flow",
    "20261202042813_staff_duty_board_association","20261202060443_workflow_evidence_bundle",
    "20261202074054_staff_workflow_stage_controls",
    "20261207090000_staff_workflow_general_stage_titles",
  ]) {
    await db.exec(readFileSync("supabase/migrations/" + migration + ".sql", "utf8"));
  }
}

export async function asActor<T>(actor: string, query: string, args: unknown[], instance: PGlite = db) {
  await instance.exec("set role authenticated");
  try {
    await instance.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
    const result = await instance.query<{result: T}>(query, args);
    return result.rows[0].result;
  } finally {
    await instance.exec("reset role");
  }
}

export async function openWorkflowMapDatabase(loadPurchase?: () => Promise<void>) {
  await openStaffWorkflowDatabase();
  if (loadPurchase) await loadPurchase();
  // Lightweight register for flow tests that do not use purchase records.
  else await db.exec("create table portal_private.staff_purchase_executions(project_id uuid,case_id uuid,state text); grant select on portal_private.staff_purchase_executions to portal_foundation_executor;");
  for (const migration of [
    "20261202074312_staff_workflow_stage_help", "20261202074455_staff_workflow_expenditure",
    "20261202074735_staff_workflow_document_formats", "20261203031500_staff_workflow_material_library",
    "20261203051000_staff_workflow_map",
  ]) {
    await db.exec(readFileSync("supabase/migrations/" + migration + ".sql", "utf8"));
  }
}

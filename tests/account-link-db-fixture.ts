import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

export let db: PGlite;
export const project = randomUUID(), other = randomUUID(), admin = randomUUID();

// Keep the production RLS policies and function owners. Only Auth, Storage and
// initial operator setup are fixtures. Test calls run as the authenticated user.
export async function openAccountLinkDatabase(extra: string[]) {
  db = new PGlite();
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create role account_migrator nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to account_migrator;
    alter schema public owner to account_migrator;
    create schema auth authorization account_migrator;
    create schema storage authorization account_migrator;
    set session authorization account_migrator;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,
      banned_until timestamptz,is_anonymous boolean default false,raw_user_meta_data jsonb default '{}',
      encrypted_password text,phone text,phone_confirmed_at timestamptz,email_change text);
    alter table auth.users enable row level security;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,storage to authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),
      name text,owner_id text,metadata jsonb,unique(bucket_id,name));
    alter table storage.objects enable row level security;
    grant select,insert,update,delete on storage.objects to authenticated;
    set createrole_self_grant='';
    alter default privileges in schema public grant execute on functions to service_role;
  `);
  const migrations = new Set([
    "collaboration_portal", "actual_document_library", "protected_foundation_library", "foundation_member_enrollment",
    "operations_ledger", "leave_service", "leave_hourly_approvals", "people_directory", "people_api_timeout",
    "account_access", "people_lifecycle", "account_auth_lookup", "hr_leave_travel", "operator_appointments",
    "operator_leave_actor_compatibility", "smart_inventory", "smart_inventory_void_freeze", "staff_directory",
    "staff_account_link", "leave_directory_applicant", "verified_signup_queue", "private_instructor_birth_dates", "staff_duty_assignments",
    "role_page_access", "personal_page_permissions", "individual_page_exceptions", "role_page_exceptions",
    "role_page_blocks", "personal_only_page_policy", "inventory_field_operations", "inventory_catalog_quarterly",
    "inventory_item_numbers_reorders", "inventory_order_receipt_guard", "inventory_order_closures", "inventory_transaction_line_corrections",
    "inventory_category_group_moves", "inventory_stock_expiries", "inventory_audit_methods", "inventory_dispatch_review",
    "inventory_project_read_plans", "inventory_quick_receive_names", "inventory_item_purposes", "inventory_dispatch_roster",
    "inventory_quick_item_rename", "library_circulation", "library_barcode_scope", "library_shelf_walk",
    "inventory_tester_scope", "inventory_tester_recipients", "inventory_receiving_permission", "inventory_team_receiving_default",
    "access_alert_delivery", "record_access_request", "access_request_verified_entry", "access_alert_admin_status", "access_alert_mail_check",
  ]);
  const files = readdirSync("supabase/migrations").sort();
  async function apply(name: string) {
    const file = files.find(f => f.slice(15, -4) === name);
    if (!file) throw new Error("Missing account migration " + name);
    try { await db.exec(readFileSync("supabase/migrations/" + file, "utf8")); }
    catch (error) { throw new Error("Account test migration failed: " + name, { cause: error }); }
  }
  for (const file of files) {
    const name = file.slice(15, -4);
    if (!migrations.delete(name)) continue;
    if (name === "operator_appointments") {
      await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'operator@example.invalid',now())", [admin]);
      await db.query("insert into public.portal_projects values ($1,'Synthetic institution'),($2,'Other institution')", [project, other]);
      await db.query("insert into public.portal_memberships (project_id,user_id,role) values ($1,$3,'coordinator'),($2,$3,'coordinator')", [project, other, admin]);
      await db.query("insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values ($1,$3,true,$3),($2,$3,true,$3)", [project, other, admin]);
      await db.query("insert into public.portal_hr_roles (project_id,user_id,hr,admin) values ($1,$2,true,true)", [project, admin]);
    }
    await apply(name);
  }
  if (migrations.size) throw new Error("Missing account dependencies: " + [...migrations].join(", "));
  for (const name of extra) await apply(name);
  await db.exec("set session authorization postgres");
  for (const [scope, code] of [[project, "hwasun"], [other, "synthetic-other"]]) {
    await asActor(admin, "select public.portal_account_command($1,$2,$3,$4) result", [
      scope, admin, randomUUID(), JSON.stringify({ type: "configureInstitution", expectedRevision: 0, code, label: "Synthetic institution", enabled: true }),
    ]);
  }
}

export async function asActor<T>(userId: string, query: string, args: unknown[]) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [userId]);
    return (await tx.query<{ result: T }>(query, args)).rows[0].result;
  });
}

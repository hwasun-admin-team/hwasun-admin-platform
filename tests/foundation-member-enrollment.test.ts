import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

// Isolated synthetic identities only. No accounts or access grants in the live service.
let db: PGlite;
const runner = "enrollment_fixture_migrator", executor = "portal_foundation_executor";
const project = "71000000-0000-4000-8000-000000000001", other = "71000000-0000-4000-8000-000000000002";
const owner = "72000000-0000-4000-8000-000000000001", approver = "72000000-0000-4000-8000-000000000002", writer = "72000000-0000-4000-8000-000000000003", coordinator = "72000000-0000-4000-8000-000000000004";
const newOperator = "72000000-0000-4000-8000-000000000005", newTeacher = "72000000-0000-4000-8000-000000000006", unverified = "72000000-0000-4000-8000-000000000007", absent = "72000000-0000-4000-8000-000000000008", outsider = "72000000-0000-4000-8000-000000000009", existing = "72000000-0000-4000-8000-000000000010", rollbackTarget = "72000000-0000-4000-8000-000000000011";
async function command(actor: string, value: unknown, projectId = project) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  try { return (await db.query<{ result: unknown }>("select public.portal_foundation_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result", [projectId, actor, randomUUID(), JSON.stringify(value)])).rows[0].result; }
  finally { await db.exec("reset role"); }
}
async function memberships(target: string) { return (await db.query<{ role: string }>("select role from public.portal_memberships where project_id=$1 and user_id=$2", [project, target])).rows; }

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create role ${runner} nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to ${runner};alter schema public owner to ${runner};
    create schema auth;create table auth.users(id uuid primary key,email_confirmed_at timestamptz,email text);alter table auth.users enable row level security;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;grant usage on schema auth to ${runner} with grant option;
    grant references on auth.users to ${runner};grant select(id,email_confirmed_at) on auth.users to ${runner} with grant option;
    create schema storage authorization ${runner};
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));
    alter table storage.buckets owner to ${runner};alter table storage.objects owner to ${runner};alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;
    set createrole_self_grant='';set role ${runner};create schema portal_private;grant usage on schema public,portal_private to authenticated;
    create table public.portal_projects(id uuid primary key,name text);
    create table public.portal_memberships(project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),role text not null check(role in ('coordinator','developer','reviewer')),primary key(project_id,user_id));
    alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;
    create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));
    alter default privileges in schema public,portal_private grant execute on functions to service_role;`);
  const initial = readdirSync("supabase/migrations").filter(name => /^\d{14}_protected_foundation_library.sql$/.test(name));
  expect(initial).toHaveLength(1); await db.exec(readFileSync(`supabase/migrations/${initial[0]}`, "utf8"));
  const followup = readdirSync("supabase/migrations").filter(name => /^\d{14}_foundation_member_enrollment.sql$/.test(name));
  const draft = followup.length === 0 && process.env.FOUNDATION_ENROLLMENT_DRAFT_TEST === "1" && !process.env.CI && !process.env.GITHUB_ACTIONS;
  expect(followup.length === 1 || draft, "Canonical enrollment migration required except explicit local draft verification").toBe(true);
  await db.exec("reset role");
  await db.exec(readFileSync(draft ? "supabase/foundation_member_enrollment.draft.sql" : `supabase/migrations/${followup[0]}`, "utf8"));
  await db.exec("reset role");
  await db.query("insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()", [[owner, approver, writer, coordinator, newOperator, newTeacher, outsider, existing, rollbackTarget]]);
  await db.query("insert into auth.users(id) values($1)", [unverified]);
  await db.query("insert into public.portal_projects(id,name) values($1,'synthetic'),($2,'other-synthetic')", [project, other]);
  await db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'coordinator'),($1,$3,'developer'),($1,$4,'developer'),($1,$5,'coordinator'),($1,$6,'reviewer')", [project, owner, approver, writer, coordinator, existing]);
  await command(owner, { type: "bootstrap" });
  await command(owner, { type: "grantOperator", userId: approver, canApprove: true });
  await command(owner, { type: "grantOperator", userId: writer, canApprove: false });
}, 30000);
afterAll(async () => { await db?.close(); });

it("connects a verified operator and teacher through existing commands without coordinator escalation", async () => {
  expect(await command(owner, { type: "grantOperator", userId: newOperator, canApprove: true })).toEqual({ granted: true });
  expect(await memberships(newOperator)).toEqual([{ role: "developer" }]);
  expect(await command(owner, { type: "assignTeacher", userId: newTeacher, programId: "synthetic-program" })).toEqual({ assigned: true });
  expect(await memberships(newTeacher)).toEqual([{ role: "reviewer" }]);
  expect((await db.query("select can_approve from public.portal_foundation_operators where project_id=$1 and user_id=$2", [project, newOperator])).rows).toEqual([{ can_approve: true }]);
});

it("rejects nonexistent, unverified and missing targets without partial membership", async () => {
  for (const target of [unverified, absent, null]) {
    await expect(command(owner, { type: "grantOperator", userId: target, canApprove: false })).rejects.toMatchObject({ code: "42501" });
    await expect(command(owner, { type: "assignTeacher", userId: target, programId: "synthetic-program" })).rejects.toMatchObject({ code: "42501" });
  }
  expect(await memberships(unverified)).toEqual([]); expect(await memberships(absent)).toEqual([]);
});

it("preserves existing project roles and allows a noncoordinator approver to grant an existing member", async () => {
  expect(await command(approver, { type: "grantOperator", userId: existing, canApprove: false })).toEqual({ granted: true });
  expect(await memberships(existing)).toEqual([{ role: "reviewer" }]);
  expect(await command(owner, { type: "grantOperator", userId: coordinator, canApprove: false })).toEqual({ granted: true });
  expect(await memberships(coordinator)).toEqual([{ role: "coordinator" }]);
  expect(await command(owner, { type: "assignTeacher", userId: coordinator, programId: "synthetic-program" })).toEqual({ assigned: true });
  expect(await memberships(coordinator)).toEqual([{ role: "coordinator" }]);
});

it("denies new enrollment by noncoordinator approvers, nonapprovers, outsiders or another project", async () => {
  for (const actor of [approver, writer, coordinator, outsider]) {
    await expect(command(actor, { type: "grantOperator", userId: outsider, canApprove: false })).rejects.toMatchObject({ code: "42501" });
    await expect(command(actor, { type: "assignTeacher", userId: outsider, programId: "synthetic-program" })).rejects.toMatchObject({ code: "42501" });
  }
  await expect(command(owner, { type: "grantOperator", userId: outsider, canApprove: false }, other)).rejects.toMatchObject({ code: "42501" });
  expect(await memberships(outsider)).toEqual([]);
});

it("keeps enrollment private, column limited and unavailable as direct membership writes", async () => {
  expect((await db.query("select has_column_privilege($1,'auth.users','id','select') id,has_column_privilege($1,'auth.users','email_confirmed_at','select') confirmed,has_column_privilege($1,'auth.users','email','select') email", [executor])).rows[0]).toEqual({ id: true, confirmed: true, email: false });
  expect((await db.query("select relrowsecurity from pg_class where oid='auth.users'::regclass")).rows[0]).toEqual({ relrowsecurity: true });
  await db.exec("set role portal_foundation_executor");
  try {
    expect((await db.query("select id from auth.users where id=$1", [unverified])).rows).toEqual([]);
    expect((await db.query("select id from auth.users where id=$1", [owner])).rows).toEqual([{ id: owner }]);
  } finally { await db.exec("reset role"); }
  const fn = "portal_private.foundation_enroll_member(uuid,uuid,text)";
  for (const role of ["anon", "authenticated", "service_role"]) expect((await db.query("select has_function_privilege($1,$2,'execute') allowed", [role, fn])).rows[0]).toEqual({ allowed: false });
  await db.exec("set role authenticated");
  try {
    await expect(db.query("select id,email_confirmed_at from auth.users")).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'coordinator')", [project, outsider])).rejects.toMatchObject({ code: "42501" }); }
  finally { await db.exec("reset role"); }
});

it("rolls back a newly inserted membership if the subsequent registry write fails", async () => {
  // A synthetic constraint failure after enrollment proves statement atomicity.
  await db.exec(`alter table public.portal_foundation_operators add constraint synthetic_registration_failure check(user_id<>'${rollbackTarget}'::uuid)`);
  try { await expect(command(owner, { type: "grantOperator", userId: rollbackTarget, canApprove: false })).rejects.toMatchObject({ code: "23514" }); }
  finally { await db.exec("alter table public.portal_foundation_operators drop constraint synthetic_registration_failure"); }
  expect(await memberships(rollbackTarget)).toEqual([]);
});

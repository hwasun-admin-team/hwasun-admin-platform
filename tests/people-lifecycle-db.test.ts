import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { emptyPeopleData, parsePeopleSnapshot } from "../src/people-model";
import { parseOpsSnapshot, stockQuantity, itemLoanBalance } from "../src/operations-model";
import type { PeopleSnapshot } from "../src/people-types";
import type { OpsEntityMap, OpsSnapshot } from "../src/operations-types";
import type { LifecycleCommand, LifecycleReceipt, LifecycleSnapshot } from "../src/account-access-types";

let db: PGlite;
const project = "a1000000-0000-4000-8000-000000000001", other = "a1000000-0000-4000-8000-000000000002";
const owner = "a2000000-0000-4000-8000-000000000001", manager = "a2000000-0000-4000-8000-000000000002", outsider = "a2000000-0000-4000-8000-000000000003";
const permissions = (category = "learners", action = "delete") => Object.fromEntries(["programs", "learners", "enrollments", "instructors", "inventory", "documents"].map(key => [key, { read: key === category, write: key === category && action === "write", delete: key === category && action === "delete" }]));
function migration(name: string, draftFlag?: string) {
  const files = readdirSync("supabase/migrations").filter(file => new RegExp(`^\\d{14}_${name}\\.sql$`).test(file));
  if (files.length === 1) return readFileSync("supabase/migrations/" + files[0], "utf8");
  const draft = files.length === 0 && !!draftFlag && process.env[draftFlag] === "1" && !process.env.CI && !process.env.GITHUB_ACTIONS;
  expect(draft, `Canonical ${name} migration required outside explicit local draft testing`).toBe(true);
  return readFileSync("supabase/" + name + ".draft.sql", "utf8");
}
async function applyMigration(name: string, draftFlag?: string) {
  const sql = migration(name, draftFlag);
  try { await db.exec(sql); } catch (error) {
    const value = error as { message?: string; position?: string; where?: string; internalPosition?: string; internalQuery?: string };
    const offset = Number(value.position || value.internalPosition || 0);
    const source = value.internalQuery || sql;
    throw new Error(`${name}: ${value.message}; position=${offset}; context=${value.where || ""}; nearby=${source.slice(Math.max(0, offset - 100), offset + 100)}`);
  }
}
async function actor<T>(user: string, sql: string, args: unknown[] = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  try { return await db.query<T>(sql, args); } finally { await db.exec("reset role"); }
}
async function life(input: LifecycleCommand, user = owner, request: string = randomUUID(), pid = project, expected = user): Promise<LifecycleReceipt> {
  return (await actor<{ value: LifecycleReceipt }>(user, "select public.portal_people_lifecycle_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) value", [pid, expected, request, JSON.stringify(input)])).rows[0].value;
}
async function lifecycleRead(user = owner, pid = project): Promise<LifecycleSnapshot> {
  return (await actor<{ value: LifecycleSnapshot }>(user, "select public.portal_people_lifecycle_read($1::uuid,$2::uuid) value", [pid, user])).rows[0].value;
}
async function peopleRead(): Promise<PeopleSnapshot> {
  return (await actor<{ value: PeopleSnapshot }>(owner, "select public.portal_people_read($1::uuid,$2::uuid) value", [project, owner])).rows[0].value;
}
async function opsRead(): Promise<OpsSnapshot> {
  return (await actor<{ value: OpsSnapshot }>(owner, "select public.portal_operations_read($1::uuid,$2::uuid) value", [project, owner])).rows[0].value;
}
async function people(input: unknown, request: string = randomUUID()) {
  return (await actor<{ value: unknown }>(owner, "select public.portal_people_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) value", [project, owner, request, JSON.stringify(input)])).rows[0].value;
}
async function ops(input: unknown, request: string = randomUUID()) {
  return (await actor<{ value: unknown }>(owner, "select public.portal_operations_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) value", [project, owner, request, JSON.stringify(input)])).rows[0].value;
}
const program = (capacity: number | null = null): OpsEntityMap["program"] => ({ sourceId: null, title: "SYNTHETIC_LIFECYCLE_PROGRAM", category: "", academicYear: 2026, semester: 2, weekday: 1, startTime: "10:00", endTime: "11:00", room: "", active: true, scheduleMode: "weekly", sessionDates: [], capacity, instructorName: "", notes: "" });
async function person(kind: "learner" | "instructor" = "learner", status: "active" | "inactive" = "active", id: string = randomUUID()) {
  const data = { ...emptyPeopleData(), name: "SYNTHETIC_LIFECYCLE_PERSON", status };
  await people({ type: "savePerson", id, kind, expectedRevision: 0, expectedBaseRevision: kind === "learner" ? 0 : null, data });
  return id;
}
async function intent(id: string, type: "delete" | "restore" = "delete"): Promise<LifecycleCommand> {
  const row = (await peopleRead()).people.find(p => p.id === id)!;
  const current = (await lifecycleRead()).records.find(r => r.id === id);
  return { type, id, kind: row.kind, expectedRevision: current?.revision || 0, expectedPersonRevision: row.revision, expectedBaseRevision: row.baseRevision, reason: "SYNTHETIC_LIFECYCLE_REASON" };
}
async function enrollment(learnerId: string, programId: string, status: "active" | "waitlisted" = "active", id: string = randomUUID()) {
  await ops({ type: "save", entity: "enrollment", id, expectedRevision: 0, data: { learnerId, programId, assignedFrom: "", assignedTo: "", status, notes: "" } });
  return id;
}
async function saveProgram(capacity: number | null = null) {
  const id = randomUUID(); await ops({ type: "save", entity: "program", id, expectedRevision: 0, data: program(capacity) }); return id;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create role lifecycle_fixture_migrator nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to lifecycle_fixture_migrator;alter schema public owner to lifecycle_fixture_migrator;
    create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean not null default false,encrypted_password text);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;grant usage on schema auth to lifecycle_fixture_migrator with grant option;
    grant references,select on auth.users to lifecycle_fixture_migrator with grant option;
    create schema storage authorization lifecycle_fixture_migrator;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));
    alter table storage.buckets owner to lifecycle_fixture_migrator;alter table storage.objects owner to lifecycle_fixture_migrator;alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;
    set createrole_self_grant='';set role lifecycle_fixture_migrator;create schema portal_private;grant usage on schema public,portal_private to authenticated;
    create table public.portal_projects(id uuid primary key,name text);
    create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));
    alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;
    create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));
    alter default privileges in schema public,portal_private grant execute on functions to service_role;`);
  await applyMigration("protected_foundation_library");
  // The deployed foundation_member_enrollment migration already installs this
  // confirmed-user policy on Auth's separately owned, RLS-enabled table. Model
  // that existing prerequisite without granting the new migrator Auth ownership.
  await db.exec("reset role;alter table auth.users enable row level security;grant usage on schema auth to portal_foundation_executor;grant select(id,email_confirmed_at) on auth.users to portal_foundation_executor;create policy foundation_verified_account_lookup on auth.users for select to portal_foundation_executor using(email_confirmed_at is not null);set role lifecycle_fixture_migrator;");
  for (const name of ["operations_ledger", "people_directory", "people_api_timeout"]) await applyMigration(name);
  await applyMigration("account_access", "ACCOUNT_ACCESS_DRAFT_TEST");
  await applyMigration("people_lifecycle", "PEOPLE_LIFECYCLE_DRAFT_TEST");
  // Reproduce the managed Auth boundary: the migrator may resolve Auth objects
  // but cannot delegate schema USAGE, and the restricted executor has no USAGE.
  await db.exec("reset role;revoke grant option for usage on schema auth from lifecycle_fixture_migrator cascade;revoke usage on schema auth from portal_foundation_executor;");
  const authACL = (await db.query<{ acl: string }>("select nspacl::text acl from pg_namespace where nspname='auth'")).rows[0].acl;
  const authColumns = (await db.query("select attname,attacl::text from pg_attribute where attrelid='auth.users'::regclass and attnum>0 order by attnum")).rows;
  const authTableACL = (await db.query("select relacl::text from pg_class where oid='auth.users'::regclass")).rows;
  expect((await db.query<{ executor: boolean; migrator: boolean; grantable: boolean }>("select has_schema_privilege('portal_foundation_executor','auth','usage') executor,has_schema_privilege('lifecycle_fixture_migrator','auth','usage') migrator,has_schema_privilege('lifecycle_fixture_migrator','auth','usage with grant option') grantable")).rows[0]).toEqual({ executor: false, migrator: true, grantable: false });
  await db.exec("set role lifecycle_fixture_migrator");
  await applyMigration("account_auth_lookup");
  await db.exec("reset role");
  expect((await db.query<{ acl: string }>("select nspacl::text acl from pg_namespace where nspname='auth'")).rows[0].acl).toBe(authACL);
  expect((await db.query("select attname,attacl::text from pg_attribute where attrelid='auth.users'::regclass and attnum>0 order by attnum")).rows).toEqual(authColumns);
  expect((await db.query("select relacl::text from pg_class where oid='auth.users'::regclass")).rows).toEqual(authTableACL);
  expect((await db.query<{ allowed: boolean }>("select has_column_privilege('portal_foundation_executor','auth.users','encrypted_password','select') allowed")).rows[0].allowed).toBe(false);
  expect((await db.query<{ usage: boolean; owner: string; definer: boolean; bound: boolean; exposed: boolean }>("select has_schema_privilege('portal_foundation_executor','auth','usage') usage,p.proowner::regrole::text owner,p.prosecdef definer,p.prosqlbody is not null bound,has_function_privilege('authenticated',p.oid,'execute') exposed from pg_proc p where p.oid='portal_private.access_auth_lookup(uuid)'::regprocedure")).rows[0]).toEqual({ usage: false, owner: "portal_foundation_executor", definer: false, bound: true, exposed: false });
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'synthetic-owner@example.invalid',statement_timestamp()),($2,'synthetic-manager@example.invalid',statement_timestamp()),($3,'synthetic-outsider@example.invalid',statement_timestamp())", [owner, manager, outsider]);
  await db.query("insert into public.portal_projects values($1,'SYNTHETIC_LIFECYCLE_PROJECT'),($2,'SYNTHETIC_OTHER_PROJECT')", [project, other]);
  await db.query("insert into public.portal_memberships values($1,$2,'coordinator')", [project, owner]);
  await db.query("insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values($1,$2,true,$2)", [project, owner]);
  await db.query("insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values($1,$2,'SYNTHETIC_DELETE_ONLY_MANAGER','staff','active',null,$3::jsonb,1,$4)", [project, manager, JSON.stringify(permissions()), owner]);
}, 30000);
afterAll(async () => { await db?.close(); });

it("keeps all lifecycle tables and helpers private and filters category-scoped metadata", async () => {
  const learner = await person(), teacher = await person("instructor");
  await life(await intent(learner)); await life(await intent(teacher));
  expect((await lifecycleRead(manager)).records.every(row => row.kind === "learner")).toBe(true);
  await expect(life(await intent(teacher, "restore"), manager)).rejects.toMatchObject({ code: "42501" });
  await expect(lifecycleRead(outsider)).rejects.toMatchObject({ code: "42501" });
  await expect(lifecycleRead(owner, other)).rejects.toMatchObject({ code: "42501" });
  await expect(life(await intent(learner, "restore"), owner, randomUUID(), project, manager)).rejects.toMatchObject({ code: "42501" });
  for (const table of ["portal_people_lifecycle", "portal_people_lifecycle_requests", "portal_people_lifecycle_audit"]) await expect(actor(owner, `select * from public.${table}`)).rejects.toMatchObject({ code: "42501" });
  await expect(actor(owner, "select portal_private.lifecycle_record(null::public.portal_people_lifecycle)")).rejects.toMatchObject({ code: "42501" });
  const acl = (await db.query<{ bypass: boolean; anon: boolean; service: boolean; direct: boolean }>("select (select rolbypassrls from pg_roles where rolname='portal_foundation_executor') bypass,has_function_privilege('anon','public.portal_people_lifecycle_read(uuid,uuid)','execute') anon,has_function_privilege('service_role','public.portal_people_lifecycle_command(uuid,uuid,uuid,jsonb)','execute') service,has_table_privilege('authenticated','public.portal_people_lifecycle','select') direct")).rows[0];
  expect(acl).toEqual({ bypass: false, anon: false, service: false, direct: false });
});

it("lets a delete-only manager end enrollment atomically while retaining v21 references, history, stock and exact replay", async () => {
  const learner = await person(), programId = await saveProgram(1), enrollmentId = await enrollment(learner, programId);
  const command = await intent(learner), request = randomUUID();
  const result = await life(command, manager, request);
  expect(result).toMatchObject({ revision: 1, endedEnrollments: 1, revokedAccounts: 0 });
  const snapshot = await opsRead(), directory = await peopleRead();
  expect(parseOpsSnapshot(snapshot, project)).toBeTruthy(); expect(parsePeopleSnapshot(directory, project)).toBeTruthy();
  expect(snapshot.learners.find(row => row.id === learner)).toMatchObject({ revision: 2, data: { status: "inactive" } });
  expect(snapshot.enrollments.find(row => row.id === enrollmentId)).toMatchObject({ revision: 2, data: { status: "withdrawn" } });
  expect(await life(command, manager, request)).toEqual(result);
  await expect(life({ ...command, reason: "SYNTHETIC_DIFFERENT_COMMAND" }, manager, request)).rejects.toMatchObject({ code: "40001" });
  const nextLearner = await person(); await enrollment(nextLearner, programId);
  const restore = await intent(learner, "restore"); await life(restore, manager);
  expect(await life(command, manager, request)).toEqual(result);
  expect((await lifecycleRead()).records.find(row => row.id === learner)?.deleted).toBe(false);
  expect((await opsRead()).enrollments.find(row => row.id === enrollmentId)?.data.status).toBe("withdrawn");
  const oldEnrollment = (await opsRead()).enrollments.find(row => row.id === enrollmentId)!;
  await expect(ops({ type: "save", entity: "enrollment", id: enrollmentId, expectedRevision: oldEnrollment.revision, data: { ...oldEnrollment.data, status: "active" } })).rejects.toMatchObject({ code: "23514" });
  await expect(life(command, manager)).rejects.toMatchObject({ code: "40001" });
});

it("preserves originally inactive status, materializes legacy profiles, and rejects ordinary reactivation and stale dual-CAS deletion", async () => {
  const inactive = await person("learner", "inactive"); await life(await intent(inactive)); await life(await intent(inactive, "restore"));
  expect((await peopleRead()).people.find(row => row.id === inactive)?.data.status).toBe("inactive");
  const legacy = randomUUID();
  await ops({ type: "save", entity: "learner", id: legacy, expectedRevision: 0, data: { institutionNumber: "", name: "SYNTHETIC_LEGACY_LEARNER", phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "" } });
  const original = (await peopleRead()).people.find(row => row.id === legacy)!; expect(original.revision).toBe(0);
  const stale = await intent(legacy);
  await ops({ type: "save", entity: "learner", id: legacy, expectedRevision: 1, data: { ...(await opsRead()).learners.find(row => row.id === legacy)!.data, notes: "SYNTHETIC_NEWER_BASE" } });
  await expect(life(stale)).rejects.toMatchObject({ code: "40001" });
  expect((await lifecycleRead()).records.some(row => row.id === legacy)).toBe(false);
  await life(await intent(legacy));
  const deleted = (await peopleRead()).people.find(row => row.id === legacy)!;
  expect(deleted).toMatchObject({ revision: 1, baseRevision: 3, institutionNumber: original.institutionNumber, data: { status: "inactive", notes: "SYNTHETIC_NEWER_BASE" } });
  await expect(people({ type: "savePerson", id: legacy, kind: "learner", expectedRevision: deleted.revision, expectedBaseRevision: deleted.baseRevision, data: { ...deleted.data, status: "active" } })).rejects.toMatchObject({ code: "23514" });
  const base = (await opsRead()).learners.find(row => row.id === legacy)!;
  await expect(ops({ type: "save", entity: "learner", id: legacy, expectedRevision: base.revision, data: { ...base.data, status: "active" } })).rejects.toMatchObject({ code: "23514" });
  await life(await intent(legacy, "restore"));
  const active = (await peopleRead()).people.find(row => row.id === legacy)!;
  expect(active.revision).toBe(2); expect(active.data.status).toBe("active");
  await expect(life({ ...(await intent(legacy)), expectedRevision: 0 })).rejects.toMatchObject({ code: "40001" });
});

it("retains source identity across deletion/import and permits old loan return without issuing new goods", async () => {
  const sourceId = "SYNTHETIC_DELETED_SOURCE_LEARNER";
  const source = { system: "hamkke-baeum-platform", sourceRevision: 1, extractedAt: "2026-11-12T00:00:00Z", people: [{ sourceId, kind: "learner", data: { ...emptyPeopleData(), name: "SYNTHETIC_SOURCE_PERSON" }, maskedPhone: "" }], assignments: [], enrollments: [] };
  await people({ type: "importPeople", payload: source });
  const learner = (await peopleRead()).people.find(row => row.source?.id === sourceId)!.id;
  const itemId = randomUUID();
  await ops({ type: "save", entity: "item", id: itemId, expectedRevision: 0, data: { name: "SYNTHETIC_LOAN_ITEM", spec: "", unit: "개", kind: "loan", location: "", minimumQuantity: 0, active: true, notes: "" } });
  const purchaseId = randomUUID();
  await ops({ type: "save", entity: "purchase", id: purchaseId, expectedRevision: 0, data: { date: "2026-11-12", vendor: "SYNTHETIC_VENDOR", documentType: "manual", reference: "", evidenceId: null, notes: "", lines: [{ itemId, quantity: 2, unitPrice: 100 }] } });
  const movement = (kind: "issue" | "return") => ({ type: "save", entity: "movement", id: randomUUID(), expectedRevision: 0, data: { date: "2026-11-12", itemId, learnerId: learner, kind, quantity: 1, reason: "SYNTHETIC_LOAN_ACTION" } });
  await ops(movement("issue")); await life(await intent(learner));
  await expect(ops(movement("issue"))).rejects.toMatchObject({ code: "23514" }); await ops(movement("return"));
  const sourceProgram = randomUUID();
  await ops({ type: "save", entity: "program", id: sourceProgram, expectedRevision: 0, data: { ...program(), sourceId: "SYNTHETIC_LIFECYCLE_SOURCE_PROGRAM" } });
  const second = await people({ type: "importPeople", payload: { ...source, enrollments: [{ sourceProgramId: "SYNTHETIC_LIFECYCLE_SOURCE_PROGRAM", sourceLearnerId: sourceId }] } }) as { imported: number; skipped: number; unresolved: number };
  expect(second).toMatchObject({ imported: 0, skipped: 1, unresolved: 1 });
  expect((await peopleRead()).people.filter(row => row.source?.id === sourceId)).toHaveLength(1);
  expect((await lifecycleRead()).records.find(row => row.id === learner)?.deleted).toBe(true);
  const snapshot = parseOpsSnapshot(await opsRead(), project);
  expect(stockQuantity(snapshot, itemId)).toBe(2); expect(itemLoanBalance(snapshot, itemId, learner)).toBe(0);
});

it("does not let legacy receipt replay revive a deleted record and rechecks current authorization before lifecycle replay", async () => {
  const id = randomUUID(), request = randomUUID();
  const oldSave = { type: "savePerson", id, kind: "learner", expectedRevision: 0, expectedBaseRevision: 0, data: { ...emptyPeopleData(), name: "SYNTHETIC_REPLAY_PERSON" } };
  const originalReceipt = await people(oldSave, request);
  const deletion = await intent(id), deletionRequest = randomUUID(); await life(deletion, manager, deletionRequest);
  expect(await people(oldSave, request)).toEqual(originalReceipt);
  expect((await peopleRead()).people.find(row => row.id === id)?.data.status).toBe("inactive");
  expect((await lifecycleRead()).records.find(row => row.id === id)?.deleted).toBe(true);
  await db.query("update public.portal_access_accounts set permissions=$3::jsonb,revision=revision+1 where project_id=$1 and user_id=$2", [project, manager, JSON.stringify(permissions("learners", "read"))]);
  await expect(life(deletion, manager, deletionRequest)).rejects.toMatchObject({ code: "42501" });
  await db.query("update public.portal_access_accounts set permissions=$3::jsonb,revision=revision+1 where project_id=$1 and user_id=$2", [project, manager, JSON.stringify(permissions())]);
  await db.query("update auth.users set banned_until=statement_timestamp()+interval '1 hour' where id=$1", [manager]);
  await expect(lifecycleRead(manager)).rejects.toMatchObject({ code: "42501" });
  await db.query("update auth.users set banned_until=null where id=$1", [manager]);
});

it("revokes linked instructor accounts without deleting Auth and leaves restored access revoked", async () => {
  const teacher = await person("instructor"), user = randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'synthetic-linked-instructor@example.invalid',statement_timestamp())", [user]);
  await db.query("insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values($1,$2,'SYNTHETIC_LINKED_TEACHER','instructor','active',$3,$4::jsonb,1,$5)", [project, user, teacher, JSON.stringify(permissions("programs", "read")), owner]);
  await actor(user, "select public.portal_teacher_programs($1::uuid,$2::uuid)", [project, user]);
  const result = await life(await intent(teacher)); expect(result.revokedAccounts).toBe(1);
  const revoked = (await db.query<{ status: string; revision: number }>("select status,revision from public.portal_access_accounts where project_id=$1 and user_id=$2", [project, user])).rows[0]; expect(revoked).toEqual({ status: "revoked", revision: 2 });
  await expect(actor(user, "select public.portal_teacher_programs($1::uuid,$2::uuid)", [project, user])).rejects.toMatchObject({ code: "42501" });
  expect((await db.query("select id from auth.users where id=$1", [user])).rows).toHaveLength(1);
  await life(await intent(teacher, "restore"));
  expect((await db.query<{ status: string }>("select status from public.portal_access_accounts where project_id=$1 and user_id=$2", [project, user])).rows[0].status).toBe("revoked");
  await expect(actor(user, "select public.portal_teacher_programs($1::uuid,$2::uuid)", [project, user])).rejects.toMatchObject({ code: "42501" });
  const linkedAudit = (await db.query("select revision from public.portal_access_audit where project_id=$1 and entity='account' and id=$2", [project, user])).rows;
  expect(linkedAudit).toEqual([{ revision: 2 }]);
});

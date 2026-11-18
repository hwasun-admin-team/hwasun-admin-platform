import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

let db: PGlite;
const project = "81000000-0000-4000-8000-000000000001";
const other = "81000000-0000-4000-8000-000000000002";
const accounts = Object.fromEntries(["owner", "developer", "reviewer", "writer", "reader", "suspended", "outsider", "unverified"].map((name, index) => [name, `82000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`]));
const programId = randomUUID(), learnerId = randomUUID(), enrollmentId = randomUUID();
let today: string, past: string, future: string;
type Session = { roster: Record<string, string>; marks: Record<string, string>; revision: number; confirmed: boolean; canWrite: boolean; canConfirm: boolean; notices: { enrollmentId: string; threshold: number; dates: string[] }[] };

async function actor<T>(user: string, sql: string, args: unknown[] = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  try { return await db.query<T>(sql, args); } finally { await db.exec("reset role"); }
}
async function session(name = "owner", options: { pid?: string; expectedActor?: string; program?: string; date?: string; revision?: number; marks?: unknown; confirm?: boolean } = {}) {
  const result = await actor<{ result: Session }>(accounts[name], "select public.portal_attendance_session($1::uuid,$2::uuid,$3::uuid,$4::date,$5::integer,$6::jsonb,$7::boolean) result", [options.pid ?? project, options.expectedActor ?? accounts[name], options.program ?? programId, options.date ?? today, options.revision ?? null, options.marks === undefined ? null : JSON.stringify(options.marks), options.confirm ?? false]);
  return result.rows[0].result;
}
async function total(name = "owner", pid = project, expectedActor = accounts[name]) {
  return (await actor<{ total: number | null }>(accounts[name], "select public.portal_attendance_today_count($1::uuid,$2::uuid) total", [pid, expectedActor])).rows[0].total;
}
async function save(entity: string, id: string, data: unknown) {
  return actor(accounts.owner, "select public.portal_operations_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb)", [project, accounts.owner, randomUUID(), JSON.stringify({ type: "save", entity, id, expectedRevision: 0, data })]);
}
const program = () => ({ sourceId: null, title: "Synthetic attendance program", category: "Synthetic", academicYear: Number(today.slice(0, 4)), semester: 2, weekday: 3, startTime: "09:00", endTime: "10:00", room: "Synthetic room", active: true, scheduleMode: "specific_dates", sessionDates: [past, today, future], capacity: 10, instructorName: "", notes: "" });
const learner = () => ({ institutionNumber: "", name: "Synthetic learner", phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "" });
const enrollment = (pid = programId, lid = learnerId) => ({ programId: pid, learnerId: lid, assignedFrom: "", assignedTo: "", status: "active", notes: "" });
async function migration(suffix: string, directory = "supabase/migrations") {
  const names = readdirSync(directory).filter(name => name.endsWith(`_${suffix}.sql`));
  expect(names, suffix).toHaveLength(1);
  await db.exec(readFileSync(`${directory}/${names[0]}`, "utf8"));
}

beforeAll(async () => {
  db = new PGlite();
  // Same non-superuser, NOINHERIT migration boundary as the operations/field
  // fixtures. Default service grants deliberately model hosted schema defaults.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create role ops_fixture_migrator nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to ops_fixture_migrator;
    alter schema public owner to ops_fixture_migrator;
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean default false);
    alter table auth.users enable row level security;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    grant usage on schema auth to ops_fixture_migrator with grant option;
    alter table auth.users owner to ops_fixture_migrator;
    grant references on auth.users to ops_fixture_migrator;
    grant select(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous) on auth.users to ops_fixture_migrator with grant option;
    create schema storage authorization ops_fixture_migrator;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));
    alter table storage.buckets owner to ops_fixture_migrator;
    alter table storage.objects owner to ops_fixture_migrator;
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select,insert,update,delete on storage.objects to authenticated;
    set createrole_self_grant=''; set role ops_fixture_migrator;
    create schema portal_private;
    grant usage on schema public,portal_private to authenticated;
    create table public.portal_projects(id uuid primary key,name text);
    create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));
    alter table public.portal_memberships enable row level security;
    grant select on public.portal_memberships to authenticated;
    create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));
    alter default privileges in schema public,portal_private grant execute on functions to service_role;
  `);
  for (const suffix of ["protected_foundation_library", "foundation_member_enrollment", "actual_document_library", "operations_ledger", "leave_service", "leave_hourly_approvals", "people_directory", "people_api_timeout", "account_access", "people_lifecycle", "account_auth_lookup", "hr_leave_travel"]) await migration(suffix);
  await db.exec("reset role");
  for (const [name, id] of Object.entries(accounts)) await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,$3)", [id, `${name}@fixture.invalid`, name === "unverified" ? null : new Date().toISOString()]);
  await db.query("insert into public.portal_projects values($1,$2),($3,$4)", [project, "Synthetic attendance", other, "Synthetic other"]);
  for (const name of ["owner", "developer", "reviewer"]) {
    await db.query("insert into public.portal_memberships values($1,$2,$3)", [project, accounts[name], name === "owner" ? "coordinator" : name]);
    await db.query("insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values($1,$2,$3,$4)", [project, accounts[name], name === "owner", accounts.owner]);
  }
  for (const name of ["writer", "reader", "suspended", "unverified"]) await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
    values($1,$2,$3,'staff',$4,null,jsonb_set(jsonb_set(jsonb_set(portal_private.access_none(),'{programs}', '{"read":true,"write":false,"delete":false}'),'{learners}', '{"read":true,"write":false,"delete":false}'),'{enrollments}', $5::jsonb),1,$6)`, [project, accounts[name], `Synthetic ${name}`, name === "suspended" ? "suspended" : "active", JSON.stringify({ read: true, write: name === "writer", delete: false }), accounts.owner]);
  await db.exec("set role ops_fixture_migrator");
  for (const suffix of ["operator_appointments", "operator_leave_actor_compatibility"]) await migration(suffix);
  // The override only supports reviewing immutable PR migrations before they
  // are integrated. Normal CI reads all three from this repository's ledger.
  for (const suffix of ["attendance_ledger", "attendance_today_count"]) await migration(suffix, process.env.ATTENDANCE_REVIEW_MIGRATION_DIR ?? "supabase/migrations");
  await migration("attendance_rpc_ownership");
  await db.exec("reset role");
  ({ today, past, future } = (await db.query<{ today: string; past: string; future: string }>("select (now() at time zone 'Asia/Seoul')::date::text today,((now() at time zone 'Asia/Seoul')::date-1)::text past,((now() at time zone 'Asia/Seoul')::date+1)::text future")).rows[0]);
  await save("program", programId, program());
  await save("learner", learnerId, learner());
  await save("enrollment", enrollmentId, enrollment());
}, 30000);
beforeEach(async () => {
  await db.exec("delete from public.portal_attendance_history; delete from public.portal_attendance_sessions");
});
afterAll(async () => { await db?.close(); });

it("runs migrated attendance RPCs as the non-login executor and closes default service/anonymous and direct-table access", async () => {
  const functions = (await db.query<{ schema: string; name: string; owner: string; definer: boolean; authenticated: boolean; anon: boolean; service: boolean }>(`select n.nspname schema,p.proname name,p.proowner::regrole::text owner,p.prosecdef definer,has_function_privilege('authenticated',p.oid,'execute') authenticated,has_function_privilege('anon',p.oid,'execute') anon,has_function_privilege('service_role',p.oid,'execute') service from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname in ('portal_attendance_session','portal_attendance_today_count','attendance_session','attendance_today_count') order by n.nspname,p.proname`)).rows;
  expect(functions).toHaveLength(4);
  for (const fn of functions) {
    expect(fn).toMatchObject({ owner: "portal_foundation_executor", anon: false, service: false });
    if (fn.schema === "public") expect(fn).toMatchObject({ definer: false, authenticated: true });
  }
  for (const table of ["sessions", "history"]) {
    expect((await db.query<{ rls: boolean }>("select relrowsecurity rls from pg_class where oid=$1::regclass", [`public.portal_attendance_${table}`])).rows[0].rls).toBe(true);
    await expect(actor(accounts.owner, `select * from public.portal_attendance_${table}`)).rejects.toMatchObject({ code: "42501" });
    expect((await db.query<{ service: boolean }>("select has_table_privilege('service_role',$1,'select,insert,update,delete') service", [`public.portal_attendance_${table}`])).rows[0].service).toBe(false);
  }
  expect(await session()).toMatchObject({ revision: 0, canWrite: true, canConfirm: true });
});

it("keeps developer draft, coordinator confirmation and ordinary read-only staff capabilities distinct", async () => {
  expect(await session("developer")).toMatchObject({ canWrite: true, canConfirm: false });
  for (const name of ["reviewer", "writer", "reader"]) expect(await session(name)).toMatchObject({ canWrite: false, canConfirm: false, revision: 0 });
  for (const name of ["reviewer", "writer", "reader"]) await expect(session(name, { revision: 0, marks: { [enrollmentId]: "present" } })).rejects.toMatchObject({ code: "42501" });
  expect(await session("developer", { revision: 0, marks: { [enrollmentId]: "present" } })).toMatchObject({ revision: 1, confirmed: false });
  await expect(session("developer", { revision: 1, marks: { [enrollmentId]: "present" }, confirm: true })).rejects.toMatchObject({ code: "42501" });
  expect(await session("owner", { revision: 1, marks: { [enrollmentId]: "present" }, confirm: true })).toMatchObject({ revision: 2, confirmed: true });
  await expect(session("developer", { revision: 2, marks: { [enrollmentId]: "absent" } })).rejects.toMatchObject({ code: "42501" });
});

it("rejects wrong actors, other projects, suspended and unverified accounts before either attendance read", async () => {
  await expect(session("owner", { expectedActor: accounts.developer })).rejects.toMatchObject({ code: "42501" });
  await expect(total("owner", project, accounts.developer)).rejects.toMatchObject({ code: "42501" });
  await expect(session("owner", { pid: other })).rejects.toMatchObject({ code: "42501" });
  await expect(total("owner", other)).rejects.toMatchObject({ code: "42501" });
  for (const name of ["suspended", "outsider", "unverified"]) {
    await expect(session(name)).rejects.toMatchObject({ code: "42501" });
    await expect(total(name)).rejects.toMatchObject({ code: "42501" });
  }
});

it("rechecks all three education read permissions after a live permission or status change", async () => {
  expect((await session("reader")).roster[enrollmentId]).toBe(learnerId);
  const original = (await db.query<{ permissions: unknown }>("select permissions from public.portal_access_accounts where project_id=$1 and user_id=$2", [project, accounts.reader])).rows[0].permissions;
  try {
    for (const category of ["programs", "learners", "enrollments"]) {
      await db.query("update public.portal_access_accounts set permissions=jsonb_set($3::jsonb,$4::text[],'false') where project_id=$1 and user_id=$2", [project, accounts.reader, JSON.stringify(original), [category, "read"]]);
      await expect(session("reader")).rejects.toMatchObject({ code: "42501" });
      await expect(total("reader")).rejects.toMatchObject({ code: "42501" });
    }
    await db.query("update public.portal_access_accounts set permissions=$3::jsonb,status='suspended' where project_id=$1 and user_id=$2", [project, accounts.reader, JSON.stringify(original)]);
    await expect(session("reader")).rejects.toMatchObject({ code: "42501" });
  } finally {
    await db.query("update public.portal_access_accounts set permissions=$3::jsonb,status='active' where project_id=$1 and user_id=$2", [project, accounts.reader, JSON.stringify(original)]);
  }
  expect((await session("reader")).roster[enrollmentId]).toBe(learnerId);
});

it("keeps invalid, partial, future, foreign-roster and stale writes out of both sessions and immutable history", async () => {
  for (const options of [
    { revision: 0, marks: {}, confirm: true },
    { revision: 0, marks: { [randomUUID()]: "present" } },
    { revision: 0, marks: { [enrollmentId]: "unknown" } },
    { date: future, revision: 0, marks: { [enrollmentId]: "present" } },
  ]) await expect(session("owner", options)).rejects.toMatchObject({ code: "22023" });
  await expect(session("developer", { revision: 0, marks: { [enrollmentId]: "unexcused" } })).rejects.toMatchObject({ code: "22023" });
  expect((await db.query<{ count: number }>("select count(*)::int count from public.portal_attendance_history")).rows[0].count).toBe(0);
  await session("developer", { revision: 0, marks: { [enrollmentId]: "present" } });
  await expect(session("owner", { revision: 0, marks: { [enrollmentId]: "absent" }, confirm: true })).rejects.toMatchObject({ code: "40001" });
  expect(await session()).toMatchObject({ revision: 1, confirmed: false, marks: { [enrollmentId]: "present" } });
  expect((await db.query<{ count: number }>("select count(*)::int count from public.portal_attendance_history")).rows[0].count).toBe(1);
});

it("records coordinator corrections as new history and counts only confirmed attendance without duplicating learners across courses", async () => {
  expect(await total()).toBeNull();
  await session("developer", { revision: 0, marks: { [enrollmentId]: "present" } });
  expect(await total()).toBeNull();
  await session("owner", { revision: 1, marks: { [enrollmentId]: "present" }, confirm: true });
  const anotherProgram = randomUUID(), anotherEnrollment = randomUUID();
  await save("program", anotherProgram, program());
  await save("enrollment", anotherEnrollment, enrollment(anotherProgram));
  await session("owner", { program: anotherProgram, revision: 0, marks: { [anotherEnrollment]: "present" }, confirm: true });
  expect(await total()).toBe(1);
  await session("owner", { revision: 2, marks: { [enrollmentId]: "absent" }, confirm: true });
  expect(await total()).toBe(1);
  await session("owner", { program: anotherProgram, revision: 1, marks: { [anotherEnrollment]: "absent" }, confirm: true });
  expect(await total()).toBe(0);
  const history = (await db.query<{ revision: number; confirmed: boolean; marks: Record<string, string>; actor_id: string }>("select revision,confirmed,marks,actor_id from public.portal_attendance_history where project_id=$1 and program_id=$2 order by revision", [project, programId])).rows;
  expect(history).toEqual([
    { revision: 1, confirmed: false, marks: { [enrollmentId]: "present" }, actor_id: accounts.developer },
    { revision: 2, confirmed: true, marks: { [enrollmentId]: "present" }, actor_id: accounts.owner },
    { revision: 3, confirmed: true, marks: { [enrollmentId]: "absent" }, actor_id: accounts.owner },
  ]);
});

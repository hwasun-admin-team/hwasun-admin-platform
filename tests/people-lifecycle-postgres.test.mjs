/** Isolated PostgreSQL 17 lifecycle verification with synthetic records only.
 * No external database URL or network connection is accepted by this harness.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

if (process.env.HWASUN_LIFECYCLE_PG_TEST !== "1") throw new Error("Explicit synthetic-only HWASUN_LIFECYCLE_PG_TEST=1 is required");
const container = "hwasun-lifecycle-pg", taskLabel = "account-link-and-scoped-access";
const image = "postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994";
const executor = "portal_foundation_executor", suffix = randomUUID().replaceAll("-", "");
const database = `lifecycle_fake_${suffix}`, runner = `lifecycle_migrate_${suffix}`, authOwner = `lifecycle_auth_${suffix}`;
const owner = "b1000000-0000-4000-8000-000000000001", manager = "b1000000-0000-4000-8000-000000000002", viewer = "b1000000-0000-4000-8000-000000000003";
const project = "b2000000-0000-4000-8000-000000000001";
const env = { ...process.env }, children = new Set();
for (const name of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete env[name];
function launch(args, input) {
  const child = spawn("docker", ["--host=unix:///var/run/docker.sock", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
  children.add(child); const state = { child, output: "", error: "", done: null };
  child.stdout.on("data", value => state.output += value); child.stderr.on("data", value => state.error += value);
  state.done = new Promise((resolve, reject) => {
    child.on("error", error => { children.delete(child); reject(error); });
    child.on("close", code => { children.delete(child); resolve({ code, output: state.output, error: state.error }); });
  });
  if (input !== undefined) child.stdin.end(input); return state;
}
function psql(sql, db = database, user = "postgres") {
  return launch(["exec", "-e", "PGOPTIONS=-c statement_timeout=15000 -c idle_in_transaction_session_timeout=15000", "-i", container, "psql", "-X", "-qAt", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-P", "pager=off"], sql);
}
async function run(sql, db = database, user = "postgres") {
  const result = await psql(sql, db, user).done; assert.equal(result.code, 0, result.error || result.output); assert.doesNotMatch(result.error, /WARNING/); return result.output.trim();
}
const q = value => "'" + value.replaceAll("'", "''") + "'";
const auth = (actor = owner, app = "lifecycle-fixture") => `set role authenticated;select set_config('request.jwt.claim.sub',${q(actor)},false);set application_name=${q(app)};`;
const rpc = (name, command, request = randomUUID(), actor = owner) => `select public.${name}('${project}','${actor}','${request}',${q(JSON.stringify(command))}::jsonb);`;
const lifecycleSQL = (command, request = randomUUID(), actor = owner) => rpc("portal_people_lifecycle_command", command, request, actor);
const peopleSQL = command => rpc("portal_people_command", command);
const opsSQL = command => rpc("portal_operations_command", command);
const personData = (status = "active") => ({ name: "SYNTHETIC_LIFECYCLE_PERSON", phone: "", email: "", gender: "", birthDate: "", address: "", status, guardianName: "", guardianPhone: "", guardianRelationship: "", specialty: "", qualifications: "", engagementType: "unspecified", startDate: "", endDate: "", notes: "", extraValues: {} });
const newPerson = (id, kind = "learner", status = "active") => ({ type: "savePerson", id, kind, expectedRevision: 0, expectedBaseRevision: kind === "learner" ? 0 : null, data: personData(status) });
const change = (id, type = "delete", expectedRevision = 0, expectedPersonRevision = 1, expectedBaseRevision = 1, kind = "learner") => ({ type, id, kind, expectedRevision, expectedPersonRevision, expectedBaseRevision, reason: "SYNTHETIC_LIFECYCLE_REASON" });
const save = (entity, id, data, expectedRevision = 0) => ({ type: "save", entity, id, expectedRevision, data });
const json = output => JSON.parse(output.split("\n").find(line => line.startsWith("{")));
async function execute(command, request = randomUUID(), actor = owner) { return json(await run(auth(actor) + lifecycleSQL(command, request, actor))); }
async function snapshot() { return json(await run(auth() + `select public.portal_people_read('${project}','${owner}');`)); }
async function operations() { return json(await run(auth() + `select public.portal_operations_read('${project}','${owner}');`)); }
async function rejects(sql, state) { const result = await psql(sql).done; assert.equal(result.code, 3, result.output || result.error); assert.match(result.error, new RegExp(state)); return result; }
async function until(check, message) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw new Error(message);
}
async function ready(connection, marker) { await until(() => connection.output.includes(marker) || connection.error, "PostgreSQL holder did not become ready"); assert.equal(connection.error, ""); }
async function waitLock(app, connection) {
  await until(async () => (await run(`select coalesce(wait_event_type,'') from pg_stat_activity where application_name=${q(app)}`, "postgres")) === "Lock" || connection.error, "Independent lifecycle lock was not observed"); assert.equal(connection.error, "");
}
function migration(name, flag) {
  const matches = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter(value => new RegExp("^\\d{14}_" + name + "\\.sql$").test(value));
  const draft = matches.length === 0 && !!flag && process.env[flag] === "1" && !process.env.CI && !process.env.GITHUB_ACTIONS;
  assert.ok(matches.length === 1 || draft, `Canonical ${name} migration required outside explicit local draft testing`);
  return readFileSync(draft ? new URL(`../supabase/${name}.draft.sql`, import.meta.url) : new URL("../supabase/migrations/" + matches[0], import.meta.url), "utf8");
}
const permissions = () => Object.fromEntries(["programs", "learners", "enrollments", "instructors", "inventory", "documents"].map(key => [key, { read: key === "learners", write: false, delete: key === "learners" }]));

test("PostgreSQL 17 recoverable directory deletion preserves legacy references, exact receipts, permissions and concurrent revocation", { timeout: 180000 }, async context => {
  const inspected = await launch(["inspect", "--format", "{{json .}}", container], "").done;
  assert.equal(inspected.code, 0, inspected.error); const info = JSON.parse(inspected.output);
  assert.equal(info.Name, "/" + container); assert.equal(info.Config.Labels?.["hwasun.task"], taskLabel); assert.equal(info.Config.Image, image);
  assert.equal(info.HostConfig.NetworkMode, "none"); assert.equal(Object.keys(info.HostConfig.PortBindings ?? {}).length, 0);
  for (const option of ["rw", "noexec", "nosuid", "nodev", "size=256m"]) assert.ok(info.HostConfig.Tmpfs?.["/var/lib/postgresql/data"]?.split(",").includes(option));
  assert.equal(Boolean(info.HostConfig.Privileged), false); assert.equal((info.HostConfig.Binds ?? []).length, 0); assert.equal((info.Mounts ?? []).length, 0);
  assert.match(await run("show server_version", "postgres"), /^17\./); assert.equal(await run("show data_directory", "postgres"), "/var/lib/postgresql/data");
  const guard = psql(undefined, "postgres"); guard.child.stdin.write("select pg_try_advisory_lock(193720714,12112026);select 'LIFECYCLE_GUARD_READY';\n");
  let createdRoles = false, createdDatabase = false;
  try {
    await ready(guard, "LIFECYCLE_GUARD_READY"); assert.equal(guard.output.split("\n")[0], "t", "Another test owns this fixture");
    assert.equal(await run(`select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','${executor}')`, "postgres"), "0", "Refuse existing fixture roles");
    await run(`begin;create role anon nologin;create role authenticated nologin;alter role authenticated set statement_timeout='8s';create role service_role nologin;create role ${runner} login nosuperuser createrole noinherit nobypassrls;create role ${authOwner} nologin nosuperuser noinherit nobypassrls;commit;`, "postgres"); createdRoles = true;
    await run(`create database ${database} owner ${runner};`, "postgres"); createdDatabase = true;
    await run(`create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean not null default false,encrypted_password text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;alter schema auth owner to ${authOwner};alter table auth.users owner to ${authOwner};alter table auth.users enable row level security;alter function auth.uid() owner to ${authOwner};grant usage on schema auth to authenticated;grant usage on schema auth to ${runner} with grant option;grant references,select on auth.users to ${runner} with grant option;create schema storage authorization ${runner};create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));alter table storage.buckets owner to ${runner};alter table storage.objects owner to ${runner};alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
    await run(`create schema portal_private;grant usage on schema public,portal_private to authenticated;create table public.portal_projects(id uuid primary key,name text);create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));alter default privileges in schema public,portal_private grant execute on functions to service_role;set createrole_self_grant='';${migration("protected_foundation_library")}`, database, runner);
    // Existing deployed foundation_member_enrollment prerequisite, installed by
    // Auth's owner; the new migration role receives no Auth-table ownership.
    await run(`grant usage on schema auth to ${executor};grant select(id,email_confirmed_at) on auth.users to ${executor};create policy foundation_verified_account_lookup on auth.users for select to ${executor} using(email_confirmed_at is not null);`);
    for (const name of ["operations_ledger", "people_directory", "people_api_timeout"]) await run(migration(name), database, runner);
    const access = migration("account_access", "ACCOUNT_ACCESS_DRAFT_TEST"), lifecycle = migration("people_lifecycle", "PEOPLE_LIFECYCLE_DRAFT_TEST");
    context.diagnostic("Account migration SHA256: " + createHash("sha256").update(access).digest("hex"));
    context.diagnostic("Lifecycle migration SHA256: " + createHash("sha256").update(lifecycle).digest("hex"));
    await run(access, database, runner); await run(lifecycle, database, runner);
    // The real managed Auth schema grants its migration role USAGE without
    // grant option. The executor must continue working with schema USAGE=false.
    await run(`revoke grant option for usage on schema auth from ${runner} cascade;revoke usage on schema auth from ${executor};`);
    const authACL = await run("select nspacl::text from pg_namespace where nspname='auth'");
    const authColumns = await run("select jsonb_agg(jsonb_build_object('name',attname,'acl',attacl) order by attnum) from pg_attribute where attrelid='auth.users'::regclass and attnum>0");
    const authTableACL = await run("select relacl::text from pg_class where oid='auth.users'::regclass");
    assert.equal(await run(`select has_schema_privilege('${executor}','auth','usage')`), "f");
    assert.equal(await run(`select has_schema_privilege('${runner}','auth','usage') and not has_schema_privilege('${runner}','auth','usage with grant option')`), "t");
    const lookup = migration("account_auth_lookup");
    context.diagnostic("Auth lookup migration SHA256: " + createHash("sha256").update(lookup).digest("hex"));
    await run(lookup, database, runner);
    assert.equal(await run("select nspacl::text from pg_namespace where nspname='auth'"), authACL);
    assert.equal(await run("select jsonb_agg(jsonb_build_object('name',attname,'acl',attacl) order by attnum) from pg_attribute where attrelid='auth.users'::regclass and attnum>0"), authColumns);
    assert.equal(await run("select relacl::text from pg_class where oid='auth.users'::regclass"), authTableACL);
    assert.equal(await run(`select has_column_privilege('${executor}','auth.users','encrypted_password','select')`), "f");
    assert.equal(await run(`select has_schema_privilege('${executor}','auth','usage')`), "f");
    const lookupBoundary = json(await run(`select jsonb_build_object('owner',p.proowner::regrole::text,'definer',p.prosecdef,'bound',p.prosqlbody is not null,'authenticated',has_function_privilege('authenticated',p.oid,'execute'),'anon',has_function_privilege('anon',p.oid,'execute'),'service',has_function_privilege('service_role',p.oid,'execute'),'rls',(select relrowsecurity from pg_class where oid='auth.users'::regclass)) from pg_proc p where p.oid='portal_private.access_auth_lookup(uuid)'::regprocedure;`));
    assert.deepEqual(lookupBoundary, { owner: executor, definer: false, bound: true, authenticated: false, anon: false, service: false, rls: true });
    assert.equal(await run(`select rolcanlogin or rolbypassrls from pg_roles where rolname='${executor}'`), "f");
    assert.equal(await run(`select count(*) from pg_auth_members where roleid='${executor}'::regrole and member='${runner}'::regrole and (set_option or inherit_option)`), "0");
    for (const table of ["portal_people_lifecycle", "portal_people_lifecycle_requests", "portal_people_lifecycle_audit"]) {
      assert.equal(await run(`select relrowsecurity from pg_class where oid='public.${table}'::regclass`), "t");
      assert.equal(await run(`select has_table_privilege('authenticated','public.${table}','select,insert,update,delete') or has_table_privilege('anon','public.${table}','select,insert,update,delete')`), "f");
    }
    const acl = JSON.parse(await run(`select json_agg(json_build_object('name',p.proname,'anon',has_function_privilege('anon',p.oid,'execute'),'service',has_function_privilege('service_role',p.oid,'execute'),'authenticated',has_function_privilege('authenticated',p.oid,'execute'),'grantable',has_function_privilege('authenticated',p.oid,'execute with grant option'),'public',exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0))) from pg_proc p where p.proowner='${executor}'::regrole and (left(p.proname,10)='lifecycle_' or p.proname in ('portal_people_lifecycle_read','portal_people_lifecycle_command'));`));
    for (const fn of acl) { assert.equal(fn.anon, false, fn.name); assert.equal(fn.service, false, fn.name); assert.equal(fn.public, false, fn.name); assert.equal(fn.grantable, false, fn.name); assert.equal(fn.authenticated, ["lifecycle_read", "lifecycle_command", "portal_people_lifecycle_read", "portal_people_lifecycle_command"].includes(fn.name), fn.name); }
    await run(`insert into auth.users(id,email,email_confirmed_at) values('${owner}','synthetic-owner@example.invalid',statement_timestamp()),('${manager}','synthetic-manager@example.invalid',statement_timestamp()),('${viewer}','synthetic-viewer@example.invalid',statement_timestamp());insert into public.portal_projects values('${project}','SYNTHETIC_LIFECYCLE_PROJECT');insert into public.portal_memberships values('${project}','${owner}','coordinator');insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}');insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values('${project}','${manager}','SYNTHETIC_DELETE_MANAGER','staff','active',null,${q(JSON.stringify(permissions()))}::jsonb,1,'${owner}');`);
    await rejects(auth(viewer) + `select public.portal_people_lifecycle_read('${project}','${viewer}');`, "42501");
    await rejects(auth() + `select * from public.portal_people_lifecycle;`, "42501");

    const learner = randomUUID(), programId = randomUUID(), enrollmentId = randomUUID();
    await run(auth() + peopleSQL(newPerson(learner)));
    const program = { sourceId: null, title: "SYNTHETIC_LIFECYCLE_CLASS", category: "", academicYear: 2026, semester: 2, weekday: 1, startTime: "10:00", endTime: "11:00", room: "", active: true, scheduleMode: "weekly", sessionDates: [], capacity: 1, instructorName: "", notes: "" };
    await run(auth() + opsSQL(save("program", programId, program)) + opsSQL(save("enrollment", enrollmentId, { learnerId: learner, programId, assignedFrom: "", assignedTo: "", status: "active", notes: "" })));
    const deletion = change(learner), deletionId = randomUUID(), first = await execute(deletion, deletionId, manager);
    assert.equal(first.endedEnrollments, 1); assert.equal(first.revision, 1); assert.deepEqual(await execute(deletion, deletionId, manager), first);
    const oldOps = await operations(), oldPeople = await snapshot();
    assert.deepEqual(Object.keys(oldOps).sort(), ["contractVersion", "projectId", "role", "programs", "learners", "enrollments", "items", "purchases", "movements"].sort());
    assert.equal(oldOps.learners.find(row => row.id === learner).data.status, "inactive"); assert.equal(oldOps.enrollments.find(row => row.id === enrollmentId).data.status, "withdrawn");
    assert.equal(oldPeople.people.find(row => row.id === learner).revision, 2);
    await rejects(auth() + peopleSQL({ ...newPerson(learner), expectedRevision: 2, expectedBaseRevision: 2 }), "23514");
    await execute(change(learner, "restore", 1, 2, 2), randomUUID(), manager);
    assert.equal((await operations()).enrollments.find(row => row.id === enrollmentId).data.status, "withdrawn");
    assert.deepEqual(await execute(deletion, deletionId, manager), first);
    assert.equal(await run(`select deleted from public.portal_people_lifecycle where project_id='${project}' and id='${learner}'`), "f");

    // Independent requests serialize on the same project and cannot both delete
    // from the same People/base/lifecycle revisions.
    const raced = randomUUID(); await run(auth() + peopleSQL(newPerson(raced)));
    const casBody = change(raced), holder = psql(undefined), casApp = "lifecycle-cas-" + suffix;
    holder.child.stdin.write("begin;" + auth(manager, casApp + "-holder") + lifecycleSQL(casBody, randomUUID(), manager) + "select 'LIFECYCLE_CAS_READY';\n");
    await ready(holder, "LIFECYCLE_CAS_READY"); const stale = psql(auth(manager, casApp) + lifecycleSQL(casBody, randomUUID(), manager));
    await waitLock(casApp, stale); holder.child.stdin.end("commit;\n");
    const [won, lost] = await Promise.all([holder.done, stale.done]); assert.equal(won.code, 0, won.error); assert.equal(lost.code, 3); assert.match(lost.error, /40001/);
    assert.equal(await run(`select count(*) from public.portal_people_lifecycle_audit where project_id='${project}' and id='${raced}'`), "1");

    // Account revocation takes the same project lock. Once it commits, queued
    // reads and writes both fail instead of using the previously active row.
    const candidate = randomUUID(); await run(auth() + peopleSQL(newPerson(candidate)));
    const revoker = psql(undefined), revokeApp = "lifecycle-revoke-" + suffix;
    revoker.child.stdin.write(`begin;select pg_advisory_xact_lock(hashtextextended('${project}',0));update public.portal_access_accounts set status='revoked',revision=revision+1 where project_id='${project}' and user_id='${manager}';select 'LIFECYCLE_REVOKE_READY';\n`);
    await ready(revoker, "LIFECYCLE_REVOKE_READY");
    const deniedWrite = psql(auth(manager, revokeApp) + lifecycleSQL(change(candidate), randomUUID(), manager)); await waitLock(revokeApp, deniedWrite);
    const deniedRead = psql(auth(manager, revokeApp + "-read") + `select public.portal_people_lifecycle_read('${project}','${manager}');`); await waitLock(revokeApp + "-read", deniedRead);
    revoker.child.stdin.end("commit;\n");
    const [revoked, rejectedWrite, rejectedRead] = await Promise.all([revoker.done, deniedWrite.done, deniedRead.done]); assert.equal(revoked.code, 0, revoked.error);
    for (const result of [rejectedWrite, rejectedRead]) { assert.equal(result.code, 3); assert.match(result.error, /42501/); }
    assert.equal(await run(`select count(*) from public.portal_people_lifecycle where project_id='${project}' and id='${candidate}'`), "0");
    assert.equal(await run(`select count(*) from auth.users`), "3", "Directory deletion never creates or removes Auth accounts");
  } finally {
    for (const child of children) if (child !== guard.child && child.exitCode === null) child.kill("SIGTERM");
    if (createdDatabase) await run(`drop database if exists ${database} with (force);`, "postgres");
    if (createdRoles) await run(`drop role if exists ${executor};drop role if exists ${runner};drop role if exists ${authOwner};drop role if exists anon;drop role if exists authenticated;drop role if exists service_role;`, "postgres");
    guard.child.stdin.end("select pg_advisory_unlock(193720714,12112026);\n"); await guard.done;
  }
});

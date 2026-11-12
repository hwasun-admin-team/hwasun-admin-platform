/** PostgreSQL 17 authority transitions, using only an isolated synthetic fixture.
 * No URL, host override, published port or external database is accepted.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

if (process.env.HWASUN_OPERATOR_ACCESS_PG_TEST !== "1") throw new Error("Explicit synthetic-only HWASUN_OPERATOR_ACCESS_PG_TEST=1 is required");
const container = "hwasun-operator-access-pg", taskLabel = "operator-appointments";
const image = "postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994";
const suffix = randomUUID().replaceAll("-", ""), database = `operator_fake_${suffix}`, runner = `operator_migrate_${suffix}`, authOwner = `operator_auth_${suffix}`;
const executor = "portal_foundation_executor";
const owner = "a1000000-0000-4000-8000-000000000001", staff = "a1000000-0000-4000-8000-000000000002", writer = "a1000000-0000-4000-8000-000000000003", outsider = "a1000000-0000-4000-8000-000000000004", legacy = "a1000000-0000-4000-8000-000000000005";
const project = "a2000000-0000-4000-8000-000000000001", otherProject = "a2000000-0000-4000-8000-000000000002";
const env = { ...process.env }, children = new Set();
for (const key of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete env[key];
const q = value => "'" + value.replaceAll("'", "''") + "'";
function launch(args, input) {
  const child = spawn("docker", ["--host=unix:///var/run/docker.sock", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
  children.add(child);
  const state = { child, output: "", error: "", done: null };
  child.stdout.on("data", value => state.output += value); child.stderr.on("data", value => state.error += value);
  state.done = new Promise((resolve, reject) => {
    child.on("error", error => { children.delete(child); reject(error); });
    child.on("close", code => { children.delete(child); resolve({ code, output: state.output, error: state.error }); });
  });
  if (input !== undefined) child.stdin.end(input);
  return state;
}
function psql(sql, db = database, user = "postgres") {
  return launch(["exec", "-e", "PGOPTIONS=-c statement_timeout=20000 -c idle_in_transaction_session_timeout=20000", "-i", container, "psql", "-X", "-qAt", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-P", "pager=off"], sql);
}
async function run(sql, db = database, user = "postgres", legacyOwnerRepairs = false) {
  const result = await psql(sql, db, user).done;
  assert.equal(result.code, 0, result.error || result.output);
  if (!legacyOwnerRepairs) assert.doesNotMatch(result.error, /WARNING/);
  else for (const warning of result.error.matchAll(/^WARNING:\s+([A-Z0-9]{5}):/gm)) assert.ok(["01006", "01007"].includes(warning[1]), "Only pre-existing owner ACL grant/revoke warnings may be repaired");
  return result.output.trim();
}
async function rejects(sql, state) {
  const result = await psql(sql).done;
  assert.equal(result.code, 3, result.output || result.error); assert.match(result.error, new RegExp(state)); return result;
}
async function until(check, message) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw new Error(message);
}
async function ready(connection, marker) {
  await until(() => connection.output.includes(marker) || connection.error, "Synthetic PostgreSQL holder did not become ready"); assert.equal(connection.error, "");
}
async function waitLock(app, connection) {
  await until(async () => {
    if (connection.child.exitCode !== null) throw new Error(`Independent session ended before the expected lock: ${connection.error || connection.output}`);
    return await run(`select coalesce(wait_event_type,'') from pg_stat_activity where application_name=${q(app)}`, "postgres") === "Lock" || connection.error;
  }, "Expected independent-session lock was not observed");
  assert.equal(connection.error, "");
}
function migration(name) {
  const matches = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter(value => new RegExp("^\\d{14}_" + name + "\\.sql$").test(value));
  assert.equal(matches.length, 1, `Exactly one canonical ${name} migration is required`);
  return readFileSync(new URL("../supabase/migrations/" + matches[0], import.meta.url), "utf8");
}
const hash = value => createHash("sha256").update(value).digest("hex");
const auth = (actor = owner, app = "operator-fixture") => `set role authenticated;select set_config('request.jwt.claim.sub',${q(actor)},false);set application_name=${q(app)};`;
const json = output => JSON.parse(output.split("\n").find(line => line.startsWith("{")));
const none = () => Object.fromEntries(["programs", "learners", "enrollments", "instructors", "inventory", "documents"].map(category => [category, { read: false, write: false, delete: false }]));
const opCommand = (command, actor = owner, request = randomUUID(), pid = project) => `select public.portal_operator_command('${pid}','${actor}','${request}',${q(JSON.stringify(command))}::jsonb);`;
const accountCommand = (command, actor = owner, request = randomUUID()) => `select public.portal_account_command('${project}','${actor}','${request}',${q(JSON.stringify(command))}::jsonb);`;
const readAdmin = (actor = owner) => `select public.portal_operator_admin('${project}','${actor}');`;
async function admin(actor = owner) { return json(await run(auth(actor) + readAdmin(actor))); }
async function command(value, actor = owner, request = randomUUID()) { return json(await run(auth(actor) + opCommand(value, actor, request))); }
const newAccount = (id, expectedRevision = 0) => ({ type: "saveAccount", userId: id, expectedRevision, name: "Synthetic staff", kind: "staff", status: "active", instructorId: null, permissions: none() });
async function appoint(actor = owner, target = staff) {
  const candidate = (await admin(actor)).candidates.find(row => row.userId === target); assert.ok(candidate, "Verified staff candidate must exist");
  return command({ type: "appointOperator", userId: target, expectedAccountRevision: candidate.revision, expectedOperatorRevision: candidate.operatorRevision, reason: "Synthetic institutional appointment" }, actor);
}
async function revoke(actor = owner, target = staff) {
  const entry = (await admin(actor)).operators.find(row => row.userId === target); assert.ok(entry);
  return command({ type: "revokeOperator", userId: target, expectedRevision: entry.revision, reason: "Synthetic institutional revocation" }, actor);
}
const hrCommand = (actor, value, request = randomUUID()) => `select public.portal_hr_command('${project}','${actor}','${request}',${q(JSON.stringify(value))}::jsonb);`;
const leaveCommand = (actor, value, request = randomUUID()) => `select public.portal_leave_command_v2('${project}','${actor}','${request}',${q(JSON.stringify(value))}::jsonb);`;
const foundationCommand = (actor, value, request = randomUUID()) => `select public.portal_foundation_command('${project}','${actor}','${request}',${q(JSON.stringify(value))}::jsonb);`;

test("PostgreSQL 17 full-operator appointments, immutable history, strict ACLs and independent authority races", { timeout: 180000 }, async context => {
  const inspected = await launch(["inspect", "--format", "{{json .}}", container], "").done;
  assert.equal(inspected.code, 0, inspected.error); const info = JSON.parse(inspected.output);
  assert.equal(info.Name, "/" + container); assert.equal(info.Config.Labels?.["hwasun.task"], taskLabel); assert.equal(info.Config.Image, image);
  assert.equal(info.HostConfig.NetworkMode, "none"); assert.equal(Object.keys(info.HostConfig.PortBindings ?? {}).length, 0);
  for (const option of ["rw", "noexec", "nosuid", "nodev", "size=256m"]) assert.ok(info.HostConfig.Tmpfs?.["/var/lib/postgresql/data"]?.split(",").includes(option));
  assert.equal(Boolean(info.HostConfig.Privileged), false); assert.equal((info.HostConfig.Binds ?? []).length, 0); assert.equal((info.Mounts ?? []).length, 0);
  assert.match(await run("show server_version", "postgres"), /^17\./);
  assert.equal(await run("show data_directory", "postgres"), "/var/lib/postgresql/data");
  const guard = psql(undefined, "postgres"); guard.child.stdin.write("select pg_try_advisory_lock(193720713,17112027);select 'OPERATOR_GUARD_READY';\n");
  let rolesCreated = false, databaseCreated = false;
  try {
    await ready(guard, "OPERATOR_GUARD_READY"); assert.equal(guard.output.split("\n")[0], "t", "Another test owns this fixture");
    assert.equal(await run(`select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','${executor}','portal_leave_executor')`, "postgres"), "0", "Refuse existing fixture roles");
    await run(`create role anon nologin;create role authenticated nologin;create role service_role nologin;create role ${runner} login nosuperuser createrole noinherit nobypassrls;create role ${authOwner} nologin nosuperuser noinherit nobypassrls;`, "postgres"); rolesCreated = true;
    await run(`create database ${database} owner ${runner};`, "postgres"); databaseCreated = true;
    await run(`create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean default false);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;alter schema auth owner to ${authOwner};alter table auth.users owner to ${authOwner};alter table auth.users enable row level security;alter function auth.uid() owner to ${authOwner};grant usage on schema auth to authenticated;grant usage on schema auth to ${runner} with grant option;grant references on auth.users to ${runner};grant select(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous) on auth.users to ${runner} with grant option;create schema storage authorization ${runner};create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));alter table storage.buckets owner to ${runner};alter table storage.objects owner to ${runner};alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
    await run(`create schema portal_private;grant usage on schema public,portal_private to authenticated;create table public.portal_projects(id uuid primary key,name text);create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));alter default privileges in schema public,portal_private grant execute on functions to service_role;set createrole_self_grant='';${migration("protected_foundation_library")}`, database, runner);
    // Legacy Auth policy creation requires its owner. The new migration and all
    // authorization under test run as the non-superuser migrator/executors.
    await run(migration("foundation_member_enrollment"));
    for (const name of ["actual_document_library", "operations_ledger", "people_directory", "people_api_timeout", "account_access"]) await run(migration(name), database, runner);
    await run(`revoke grant option for usage on schema auth from ${runner} cascade;revoke usage on schema auth from ${executor};`);
    await run(migration("account_auth_lookup"), database, runner);
    await run(migration("people_lifecycle"), database, runner);
    // These legacy migrations were applied by a privileged owner in production.
    // Their function-owner transfer precedes final ACL changes, so materialize
    // only those prerequisite owner ACLs here; new migration remains strict.
    for (const name of ["leave_service", "leave_hourly_approvals", "hr_leave_travel"]) await run(migration(name), database, runner, true);
    await run(`revoke usage on schema auth from portal_leave_executor;do $$declare p record;begin
      for p in select oid::regprocedure signature from pg_proc where pronamespace in ('public'::regnamespace,'portal_private'::regnamespace) and (proname like 'leave_%' or proname like 'portal_leave_%' or proname like 'hr_%' or proname like 'portal_hr_%') loop
        execute format('revoke all on function %s from public,anon,authenticated,service_role',p.signature);
      end loop;end$$;
      grant execute on function public.portal_leave_read(uuid,uuid),public.portal_leave_command(uuid,uuid,uuid,jsonb),public.portal_leave_read_v2(uuid,uuid),public.portal_leave_command_v2(uuid,uuid,uuid,jsonb),portal_private.leave_read(uuid,uuid),portal_private.leave_command(uuid,uuid,uuid,jsonb),portal_private.leave_read_v2(uuid,uuid),portal_private.leave_command_v2(uuid,uuid,uuid,jsonb),public.portal_hr_read(uuid,uuid),public.portal_hr_command(uuid,uuid,uuid,jsonb) to authenticated;`);
    // Model the existing institution and managed account BEFORE the new migration.
    await run(`insert into auth.users(id,email,email_confirmed_at) values('${owner}','synthetic-owner@example.invalid',now()),('${staff}','synthetic-staff@example.invalid',now()),('${writer}','synthetic-writer@example.invalid',now()),('${outsider}','synthetic-outsider@example.invalid',now()),('${legacy}','synthetic-legacy@example.invalid',now());insert into public.portal_projects(id,name) values('${project}','Synthetic institution'),('${otherProject}','Synthetic other institution');insert into public.portal_memberships(project_id,user_id,role) values('${project}','${owner}','coordinator'),('${project}','${writer}','developer'),('${project}','${legacy}','coordinator'),('${otherProject}','${outsider}','coordinator');insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}'),('${project}','${writer}',false,'${owner}'),('${project}','${legacy}',false,'${owner}'),('${otherProject}','${outsider}',true,'${outsider}');`);
    await run(auth() + accountCommand(newAccount(staff)));
    const authAcl = await run("select nspacl::text from pg_namespace where nspname='auth';");
    const source = migration("operator_appointments"); context.diagnostic("Operator migration SHA256: " + hash(source));
    await run(source, database, runner);
    assert.equal(await run("select nspacl::text from pg_namespace where nspname='auth';"), authAcl, "No Auth namespace widening");
    assert.equal(await run(`select has_schema_privilege('${executor}','auth','usage');`), "f");
    assert.equal(await run(`select rolcanlogin or rolbypassrls or rolsuper from pg_roles where rolname='${executor}';`), "f");
    assert.equal(await run(`select count(*) from pg_auth_members where roleid='${executor}'::regrole and member='${runner}'::regrole and (set_option or inherit_option);`), "0");
    for (const table of ["records", "commands", "audit"]) {
      assert.equal(await run(`select relrowsecurity from pg_class where oid='public.portal_operator_${table}'::regclass`), "t");
      assert.equal(await run(`select has_table_privilege('authenticated','public.portal_operator_${table}','select,insert,update,delete') or has_table_privilege('anon','public.portal_operator_${table}','select,insert,update,delete')`), "f");
    }
    assert.equal(await run(`select has_table_privilege('${executor}','public.portal_operator_audit','update,delete') or has_table_privilege('${executor}','public.portal_operator_commands','update,delete')`), "f");
    for (const name of ["portal_operator_admin(uuid,uuid)", "portal_operator_command(uuid,uuid,uuid,jsonb)"]) {
      assert.equal(await run(`select has_function_privilege('anon','public.${name}','execute') or has_function_privilege('service_role','public.${name}','execute');`), "f");
    }
    const functions = JSON.parse(await run(`select json_agg(json_build_object('name',p.proname,'owner',p.proowner::regrole::text,'anon',has_function_privilege('anon',p.oid,'execute'),'service',has_function_privilege('service_role',p.oid,'execute'),'authenticated',has_function_privilege('authenticated',p.oid,'execute'),'grantable',has_function_privilege('authenticated',p.oid,'execute with grant option'),'public',exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('portal_private','public') and (p.proname like 'operator_%' or p.proname like 'portal_operator_%');`));
    const exposed = new Set(["operator_admin_read", "operator_command", "portal_operator_admin", "portal_operator_command"]);
    for (const fn of functions) { assert.equal(fn.owner, executor, fn.name); assert.equal(fn.anon, false, fn.name); assert.equal(fn.service, false, fn.name); assert.equal(fn.public, false, fn.name); assert.equal(fn.grantable, false, fn.name); assert.equal(fn.authenticated, exposed.has(fn.name), fn.name); }
    assert.equal(await run(`select has_table_privilege('authenticated','public.portal_memberships','insert,update,delete');`), "f");
    await rejects(auth(owner) + `select portal_private.operator_effective('${project}','${owner}');`, "42501");
    await rejects(readAdmin(), "42501"); await rejects(auth(staff) + readAdmin(staff), "42501");
    await rejects(auth(owner) + readAdmin(staff), "42501");
    await rejects(auth(owner) + `select public.portal_operator_admin('${otherProject}','${owner}');`, "42501");
    await rejects(auth(outsider) + readAdmin(outsider), "42501");
    const initial = await admin(); assert.equal(initial.operators.length, 1); assert.equal(initial.operators[0].revision, 0); assert.ok(initial.candidates.some(row => row.userId === staff));
    assert.equal(initial.candidates.find(row => row.userId === writer)?.source, "legacy");
    await allRowLockAndAppointment(context);
    const compatibility = await coldLeaveNamespaceCompatibility(context);
    await guardsHistoryAndReplay(context);
    await legacyRaces(context);
    await legacyAppointmentAndGainGuards(context);
    assert.equal(hash(migration("operator_appointments")), hash(source), "Migration changed while verification was running");
    assert.equal(hash(migration("operator_leave_actor_compatibility")), hash(compatibility), "Compatibility migration changed while verification was running");
  } finally {
    for (const child of children) if (child !== guard.child && child.exitCode === null) child.kill("SIGTERM");
    if (databaseCreated) await run(`drop database if exists ${database} with (force);`, "postgres");
    if (rolesCreated) await run(`drop role if exists portal_leave_executor;drop role if exists portal_document_executor;drop role if exists ${executor};drop role if exists ${runner};drop role if exists ${authOwner};drop role if exists anon;drop role if exists authenticated;drop role if exists service_role;`, "postgres");
    guard.child.stdin.end("select pg_advisory_unlock(193720713,17112027);\n"); await guard.done;
  }
});

async function coldLeaveNamespaceCompatibility(context) {
  const usage = `select has_schema_privilege('${executor}','auth','usage') or has_schema_privilege('portal_leave_executor','auth','usage');`;
  assert.equal(await run(usage), "f", "Neither executor has Auth namespace access before the first leave RPC");
  // Each run launches a new psql process. The first-ever public leave V2 call
  // cannot inherit a warmed PL/pgSQL expression or connection-local plan.
  const read = `select public.portal_leave_read_v2('${project}','${staff}');`;
  const failedRead = await rejects(auth(staff) + read, "42501");
  assert.match(failedRead.error, /permission denied for schema auth/);
  const benign = { type: "setManager", userId: owner, enabled: true };
  const failedCommand = await rejects(auth(staff) + leaveCommand(staff, benign), "42501");
  assert.match(failedCommand.error, /permission denied for schema auth/);
  const authAcl = await run("select nspacl::text from pg_namespace where nspname='auth';");
  const oldFunctions = await run(`select jsonb_agg(jsonb_build_object('oid',p.oid,'owner',p.proowner,'config',p.proconfig,'acl',p.proacl,'definer',p.prosecdef,'volatile',p.provolatile,'args',p.proargtypes::text,'returns',p.prorettype) order by p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','portal_private') and (p.proname like 'leave_%' or p.proname like 'portal_leave_%');`);
  const oldIds = JSON.parse(oldFunctions).map(fn => fn.oid).join(",");
  const policies = await run(`select jsonb_agg(to_jsonb(p) order by schemaname,tablename,policyname) from pg_policies p where schemaname='public' and (tablename like 'portal_leave_%' or tablename in ('portal_memberships','portal_foundation_operators'));`);
  const source = migration("operator_leave_actor_compatibility");
  context.diagnostic("Leave compatibility SHA256: " + hash(source));
  await run(source, database, runner);
  assert.equal(await run("select nspacl::text from pg_namespace where nspname='auth';"), authAcl, "Compatibility must not widen Auth namespace ACLs");
  assert.equal(await run(`select jsonb_agg(jsonb_build_object('oid',p.oid,'owner',p.proowner,'config',p.proconfig,'acl',p.proacl,'definer',p.prosecdef,'volatile',p.provolatile,'args',p.proargtypes::text,'returns',p.prorettype) order by p.oid) from pg_proc p where p.oid in (${oldIds});`), oldFunctions, "Existing function identities, owners, ACLs and execution settings must be preserved");
  assert.equal(await run(`select jsonb_agg(to_jsonb(p) order by schemaname,tablename,policyname) from pg_policies p where schemaname='public' and (tablename like 'portal_leave_%' or tablename in ('portal_memberships','portal_foundation_operators'));`), policies, "Leave policies must not widen");
  assert.equal(await run(usage), "f");
  const fresh = json(await run(auth(staff) + read));
  assert.equal(fresh.contractVersion, "leave-2"); assert.equal(fresh.actorId, staff); assert.equal(fresh.projectId, project); assert.equal(fresh.canManage, true);
  const checked = json(await run(auth(staff) + leaveCommand(staff, benign)));
  assert.equal(checked.canManage, true); assert.ok(checked.managerIds.includes(owner)); assert.ok(checked.managerIds.includes(staff));
  await rejects(auth(staff) + `select public.portal_leave_read_v2('${project}','${owner}');`, "42501");
  await rejects(auth(staff) + `select public.portal_leave_read_v2('${otherProject}','${staff}');`, "42501");
  await rejects(auth(outsider) + `select public.portal_leave_read_v2('${project}','${outsider}');`, "42501");
  await rejects(`set role anon;${read}`, "42501");
  await rejects(auth(staff) + "select portal_private.leave_actor();", "42501");
  for (const name of ["portal_leave_read_v2(uuid,uuid)", "portal_leave_command_v2(uuid,uuid,uuid,jsonb)"]) {
    assert.equal(await run(`select has_function_privilege('anon','public.${name}','execute') or has_function_privilege('service_role','public.${name}','execute') or has_function_privilege('authenticated','public.${name}','execute with grant option');`), "f");
  }
  context.diagnostic("Cold leave V2 read and command reproduced Auth denial, then passed from fresh sessions without Auth namespace grants; actor/project denials remain enforced.");
  return source;
}

async function allRowLockAndAppointment(context) {
  const holder = psql(undefined), app = "operator-all-members-" + suffix;
  // Match the internal lock of an older checked RPC. Do not grant client DML
  // merely to create the holder; the fixed executor has the required row lock.
  holder.child.stdin.write(`set role ${executor};select set_config('request.jwt.claim.sub','${writer}',false);begin;select user_id from public.portal_memberships where project_id='${project}' and user_id='${writer}' for share;select 'OTHER_MEMBER_LOCKED';\n`);
  await ready(holder, "OTHER_MEMBER_LOCKED");
  const body = { type: "appointOperator", userId: staff, expectedAccountRevision: 1, expectedOperatorRevision: 0, reason: "Synthetic all-member locking" };
  const request = randomUUID(), incoming = psql(auth(owner, app) + opCommand(body, owner, request));
  await waitLock(app, incoming);
  holder.child.stdin.end("commit;\n");
  for (const r of await Promise.all([holder.done, incoming.done])) assert.equal(r.code, 0, r.error);
  const saved = await admin(); assert.equal(saved.operators.length, 2); assert.ok(!saved.candidates.some(row => row.userId === staff));
  assert.equal(await run(`select count(*) from public.portal_access_accounts where project_id='${project}' and user_id='${staff}';`), "0");
  assert.equal(await run(`select count(*) from public.portal_memberships m join public.portal_foundation_operators f using(project_id,user_id) join public.portal_hr_roles h using(project_id,user_id) join public.portal_leave_managers l using(project_id,user_id) where m.project_id='${project}' and m.user_id in ('${owner}','${staff}') and m.role='coordinator' and f.can_approve and h.hr and h.admin and l.enabled;`), "2", "Original owner retains institution management after first appointment");
  assert.equal(await run(`select count(*) from public.portal_hr_roles where project_id='${otherProject}';`), "0");
  assert.equal(await run(`select count(*) from public.portal_leave_managers where project_id='${otherProject}';`), "0");
  const savedReceipt = json((await incoming.done).output);
  assert.deepEqual(await command(body, owner, request), savedReceipt);
  await rejects(auth(owner) + opCommand({ ...body, reason: "Different synthetic request body" }, owner, request), "40001");
  await rejects(auth(owner) + accountCommand(newAccount(staff, 1)), "42501|23514");
  context.diagnostic("Non-actor membership SHARE blocked appointment: executor really locks all RLS-visible member rows.");
}

async function guardsHistoryAndReplay(context) {
  await run(`update auth.users set banned_until=now()+interval '1 day' where id='${staff}';`);
  assert.equal((await admin()).operators.length, 1, "Banned operator cannot satisfy last verified operator count");
  await rejects(`delete from public.portal_foundation_operators where project_id='${project}' and user_id='${owner}';`, "23514");
  await run(`update auth.users set banned_until=null where id='${staff}';`);
  await rejects(`delete from public.portal_hr_roles where project_id='${project}' and user_id='${owner}';`, "23514");
  await rejects(auth(staff) + hrCommand(staff, { type: "role", userId: owner, hr: false, admin: false }), "23514");
  // The older leave wrapper maps check violations to its public 22023 contract.
  await rejects(auth(staff) + leaveCommand(staff, { type: "setManager", userId: owner, enabled: false }), "22023|23514");
  assert.equal(await run(`select enabled from public.portal_leave_managers where project_id='${project}' and user_id='${owner}';`), "t");
  await run(`insert into public.portal_hr_profiles(project_id,user_id,data) values('${project}','${staff}','{"name":"Synthetic preserved staff history"}');insert into public.portal_hr_grants(project_id,user_id,year,days) values('${project}','${staff}',2026,3);insert into public.portal_hr_trips(project_id,id,user_id,data) values('${project}','${randomUUID()}','${staff}','{"purpose":"Synthetic historical trip"}');insert into public.portal_leave_profiles(project_id,user_id,display_name,affiliation,job_title,hired_on,verified) values('${project}','${staff}','Synthetic signer','Synthetic institution','Synthetic role','2020-01-01',true);insert into public.portal_leave_approvers(project_id,user_id,stage,enabled,granted_by) values('${project}','${staff}','vice',true,'${owner}');`);
  const staffEntry = (await admin()).operators.find(row => row.userId === staff);
  await rejects(auth() + opCommand({ type: "revokeOperator", userId: staff, expectedRevision: staffEntry.revision, reason: "Synthetic active signer refusal" }), "23514");
  await run(auth() + leaveCommand(owner, { type: "setApprover", userId: staff, stage: "vice", enabled: false }));
  const request = randomUUID(), body = { type: "revokeOperator", userId: staff, expectedRevision: staffEntry.revision, reason: "Synthetic self revocation" };
  const receipt = await command(body, staff, request);
  assert.equal(receipt.status, "revoked");
  assert.deepEqual(await command(body, staff, request), receipt, "Confirmed self revocation can replay after access is gone");
  await rejects(auth(staff) + readAdmin(staff), "42501");
  await rejects(auth(staff) + `select public.portal_hr_read('${project}','${staff}');`, "42501");
  await rejects(auth(staff) + `select public.portal_leave_read_v2('${project}','${staff}');`, "42501");
  const partial = json(await run(`select jsonb_build_object('revision',revision,'permissions',permissions,'kind',kind) from public.portal_access_accounts where project_id='${project}' and user_id='${staff}';`));
  assert.equal(partial.revision, 2); assert.deepEqual(partial.permissions, none()); assert.equal(partial.kind, "staff");
  await run(`update auth.users set banned_until=now()+interval '1 day' where id='${staff}';`);
  assert.ok(!(await admin()).candidates.some(row => row.userId === staff));
  await rejects(auth() + opCommand({ type: "appointOperator", userId: staff, expectedAccountRevision: 2, expectedOperatorRevision: 2, reason: "Synthetic banned target refusal" }), "23514");
  await run(`update auth.users set banned_until=null where id='${staff}';`);
  await rejects(auth() + accountCommand({ ...newAccount(staff, 1), permissions: { ...none(), inventory: { read: true, write: true, delete: false } } }), "40001");
  assert.equal(await run(`select count(*) from public.portal_hr_profiles where project_id='${project}' and user_id='${staff}';`), "1");
  assert.equal(await run(`select count(*) from public.portal_hr_grants where project_id='${project}' and user_id='${staff}';`), "1");
  assert.equal(await run(`select count(*) from public.portal_hr_trips where project_id='${project}' and user_id='${staff}';`), "1");
  assert.equal(await run(`select count(*) from public.portal_leave_approvers where project_id='${project}' and user_id='${staff}' and not enabled;`), "1");
  await rejects(`insert into public.portal_hr_profiles(project_id,user_id,data) values('${project}','${outsider}','{}');`, "23514");
  await rejects(`delete from public.portal_foundation_operators where project_id='${project}' and user_id='${owner}';`, "23514");
  await rejects(`update public.portal_memberships set role='developer' where project_id='${project}' and user_id='${owner}';`, "23514");
  await rejects(auth() + `select public.portal_foundation_command('${project}','${owner}','${randomUUID()}','{"type":"grantOperator","userId":"${owner}","canApprove":false}');`, "22023|23514");
  assert.equal((await admin()).operators.length, 1);
  context.diagnostic("History, named signer separation, empty demotion, monotonic account CAS and last-operator legacy guards passed.");
}

async function legacyAppointmentAndGainGuards(context) {
  // The previous foundation API cannot make a non-full coordinator a new full
  // operator, nor can changing membership finish an old partial foundation grant.
  await rejects(auth() + foundationCommand(owner, { type: "grantOperator", userId: legacy, canApprove: true }), "23514");
  await rejects(`update public.portal_foundation_operators set can_approve=true where project_id='${project}' and user_id='${legacy}';`, "23514");
  await run(auth() + foundationCommand(owner, { type: "grantOperator", userId: writer, canApprove: true }));
  await rejects(`update public.portal_memberships set role='coordinator' where project_id='${project}' and user_id='${writer}';`, "23514");
  await run(auth() + foundationCommand(owner, { type: "grantOperator", userId: writer, canApprove: false }));
  const candidate = (await admin()).candidates.find(row => row.userId === writer);
  assert.equal(candidate.source, "legacy"); assert.equal(candidate.revision, 0); assert.equal(candidate.operatorRevision, 0);
  await appoint(owner, writer);
  assert.equal(await run(`select role from public.portal_memberships where project_id='${project}' and user_id='${writer}';`), "coordinator");
  assert.equal(await run(`select count(*) from public.portal_access_accounts where project_id='${project}' and user_id='${writer}';`), "0");
  await rejects(auth() + foundationCommand(owner, { type: "grantOperator", userId: writer, canApprove: false }), "23514");
  await revoke(owner, writer);
  const partial = json(await run(`select jsonb_build_object('revision',revision,'permissions',permissions) from public.portal_access_accounts where project_id='${project}' and user_id='${writer}';`));
  assert.equal(partial.revision, 1); assert.deepEqual(partial.permissions, none());
  context.diagnostic("Existing legacy members use the checked appointment; old foundation/role gain and partial-revocation bypasses are blocked.");
}

async function legacyRaces(context) {
  // HR takes its actor membership UPDATE before project-12. Revoke must wait
  // for that writer before taking either project-0 or project-12.
  await appoint();
  await run(`insert into public.portal_hr_roles(project_id,user_id,hr,admin) values('${project}','${writer}',false,false);`);
  let holder = psql(undefined); holder.child.stdin.write(`begin;select user_id from public.portal_hr_roles where project_id='${project}' and user_id='${writer}' for update;select 'HR_ENTITY_LOCKED';\n`); await ready(holder, "HR_ENTITY_LOCKED");
  let oldApp = "operator-legacy-hr-" + suffix, newApp = "operator-after-hr-" + suffix;
  let old = psql(auth(staff, oldApp) + hrCommand(staff, { type: "role", userId: writer, hr: true, admin: false })); await waitLock(oldApp, old);
  let revision = (await admin()).operators.find(row => row.userId === staff).revision;
  let next = psql(auth(owner, newApp) + opCommand({ type: "revokeOperator", userId: staff, expectedRevision: revision, reason: "Synthetic HR race revoke" })); await waitLock(newApp, next);
  holder.child.stdin.end("commit;\n"); for (const r of await Promise.all([holder.done, old.done, next.done])) assert.equal(r.code, 0, r.error);
  assert.equal(await run(`select hr from public.portal_hr_roles where project_id='${project}' and user_id='${writer}';`), "t");
  await rejects(auth(staff) + hrCommand(staff, { type: "role", userId: writer, hr: false, admin: false }), "42501");

  // Leave uses its advisory lock before membership SHARE.
  await appoint(); await run(`insert into public.portal_leave_managers(project_id,user_id,enabled,granted_by) values('${project}','${writer}',true,'${owner}');`);
  holder = psql(undefined); holder.child.stdin.write(`begin;select user_id from public.portal_leave_managers where project_id='${project}' and user_id='${writer}' for update;select 'LEAVE_ENTITY_LOCKED';\n`); await ready(holder, "LEAVE_ENTITY_LOCKED");
  oldApp = "operator-legacy-leave-" + suffix; newApp = "operator-after-leave-" + suffix;
  old = psql(auth(staff, oldApp) + leaveCommand(staff, { type: "setManager", userId: writer, enabled: true })); await waitLock(oldApp, old);
  revision = (await admin()).operators.find(row => row.userId === staff).revision;
  next = psql(auth(owner, newApp) + opCommand({ type: "revokeOperator", userId: staff, expectedRevision: revision, reason: "Synthetic leave race revoke" })); await waitLock(newApp, next);
  holder.child.stdin.end("commit;\n"); for (const r of await Promise.all([holder.done, old.done, next.done])) assert.equal(r.code, 0, r.error);

  // Foundation/account writers take actor SHARE before project-0. Holding
  // project-0 makes that ordering observable rather than relying on timing.
  await appoint(); revision = (await admin()).operators.find(row => row.userId === staff).revision;
  holder = psql(undefined); holder.child.stdin.write(`begin;select pg_advisory_xact_lock(hashtextextended('${project}',0));select 'PROJECT_ZERO_LOCKED';\n`); await ready(holder, "PROJECT_ZERO_LOCKED");
  oldApp = "operator-legacy-account-" + suffix; newApp = "operator-after-account-" + suffix;
  old = psql(auth(staff, oldApp) + accountCommand({ type: "configureInstitution", expectedRevision: 0, code: "synthetic-operator", label: "Synthetic operator institution", enabled: true }, staff)); await waitLock(oldApp, old);
  next = psql(auth(owner, newApp) + opCommand({ type: "revokeOperator", userId: staff, expectedRevision: revision, reason: "Synthetic account race revoke" })); await waitLock(newApp, next);
  holder.child.stdin.end("commit;\n"); for (const r of await Promise.all([holder.done, old.done, next.done])) assert.equal(r.code, 0, r.error);

  await appoint(); revision = (await admin()).operators.find(row => row.userId === staff).revision;
  holder = psql(undefined); holder.child.stdin.write(`begin;select pg_advisory_xact_lock(hashtextextended('${project}',0));select 'FOUNDATION_ZERO_LOCKED';\n`); await ready(holder, "FOUNDATION_ZERO_LOCKED");
  oldApp = "operator-legacy-foundation-" + suffix; newApp = "operator-after-foundation-" + suffix;
  old = psql(auth(staff, oldApp) + foundationCommand(staff, { type: "grantOperator", userId: writer, canApprove: false })); await waitLock(oldApp, old);
  next = psql(auth(owner, newApp) + opCommand({ type: "revokeOperator", userId: staff, expectedRevision: revision, reason: "Synthetic foundation race revoke" })); await waitLock(newApp, next);
  holder.child.stdin.end("commit;\n"); for (const r of await Promise.all([holder.done, old.done, next.done])) assert.equal(r.code, 0, r.error);

  // A duplicate self-revocation can begin before the winning receipt commits.
  // It must return that exact receipt even after its own authority is gone.
  await appoint(); revision = (await admin()).operators.find(row => row.userId === staff).revision;
  const selfRequest = randomUUID(), selfBody = { type: "revokeOperator", userId: staff, expectedRevision: revision, reason: "Synthetic concurrent self receipt" };
  holder = psql(undefined); holder.child.stdin.write(auth(staff) + `begin;${opCommand(selfBody, staff, selfRequest)}select 'SELF_REVOKE_HELD';\n`); await ready(holder, "SELF_REVOKE_HELD");
  const duplicateApp = "operator-self-duplicate-" + suffix;
  const duplicate = psql(auth(staff, duplicateApp) + opCommand(selfBody, staff, selfRequest)); await waitLock(duplicateApp, duplicate);
  holder.child.stdin.end("commit;\n"); const originalReceipt = await holder.done, duplicateReceipt = await duplicate.done;
  assert.equal(originalReceipt.code, 0, originalReceipt.error); assert.equal(duplicateReceipt.code, 0, duplicateReceipt.error);
  assert.deepEqual(json(duplicateReceipt.output), json(originalReceipt.output));

  // A transaction that starts before revocation must recheck actor authority
  // after waiting. Two operators cannot concurrently leave the project ownerless.
  await appoint(); revision = (await admin()).operators.find(row => row.userId === staff).revision;
  holder = psql(undefined); holder.child.stdin.write(auth() + `begin;${opCommand({ type: "revokeOperator", userId: staff, expectedRevision: revision, reason: "Synthetic winning revoke" })}select 'WINNING_REVOKE_HELD';\n`); await ready(holder, "WINNING_REVOKE_HELD");
  const loserApp = "operator-losing-revoke-" + suffix;
  const loser = psql(auth(staff, loserApp) + opCommand({ type: "revokeOperator", userId: owner, expectedRevision: 0, reason: "Synthetic stale actor revoke" }, staff)); await waitLock(loserApp, loser);
  holder.child.stdin.end("commit;\n"); const won = await holder.done, lost = await loser.done;
  assert.equal(won.code, 0, won.error); assert.equal(lost.code, 3, lost.error); assert.match(lost.error, /42501/);
  assert.equal((await admin()).operators.length, 1);
  context.diagnostic("Independent HR, leave, account, foundation, concurrent self-replay and mutual-revocation transactions passed without deadlock or stale authority.");
}

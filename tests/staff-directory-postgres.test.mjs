/** Real PostgreSQL 17, isolated synthetic staff records only. No DB URL is accepted. */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

if (process.env.HWASUN_STAFF_DIRECTORY_PG_TEST !== "1") throw new Error("Explicit synthetic-only HWASUN_STAFF_DIRECTORY_PG_TEST=1 is required");
const container = "hwasun-staff-directory-pg", taskLabel = "staff-directory-import";
const image = "postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994";
const suffix = randomUUID().replaceAll("-", ""), database = `staff_fake_${suffix}`, runner = `staff_migrate_${suffix}`, authOwner = `staff_auth_${suffix}`;
const executor = "portal_foundation_executor";
const owner = "b1000000-0000-4000-8000-000000000001", member = "b1000000-0000-4000-8000-000000000002", outsider = "b1000000-0000-4000-8000-000000000003";
const project = "b2000000-0000-4000-8000-000000000001", otherProject = "b2000000-0000-4000-8000-000000000002";
const env = { ...process.env }, children = new Set();
for (const key of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete env[key];
const q = value => "'" + value.replaceAll("'", "''") + "'";
const hash = value => createHash("sha256").update(value).digest("hex");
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
  return launch(["exec", "-e", "PGOPTIONS=-c statement_timeout=20000 -c idle_in_transaction_session_timeout=20000", "-i", container, "psql", "-X", "-qAt", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-P", "pager=off"], sql);
}
async function run(sql, db = database, user = "postgres", legacyOwnerRepairs = false) {
  const result = await psql(sql, db, user).done; assert.equal(result.code, 0, result.error || result.output);
  if (!legacyOwnerRepairs) assert.doesNotMatch(result.error, /WARNING/);
  else for (const warning of result.error.matchAll(/^WARNING:\s+([A-Z0-9]{5}):/gm)) assert.ok(["01006", "01007"].includes(warning[1]), "Only known prerequisite function-owner warnings are permitted");
  return result.output.trim();
}
async function rejects(sql, code) { const result = await psql(sql).done; assert.equal(result.code, 3, result.output || result.error); assert.match(result.error, new RegExp(code)); return result; }
function migration(name) {
  const matches = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter(value => new RegExp("^\\d{14}_" + name + "\\.sql$").test(value));
  assert.equal(matches.length, 1, `Exactly one canonical ${name} migration is required`);
  return readFileSync(new URL("../supabase/migrations/" + matches[0], import.meta.url), "utf8");
}
const auth = (actor = owner, app = "staff-directory-fixture") => `set role authenticated;select set_config('request.jwt.claim.sub',${q(actor)},false);set application_name=${q(app)};`;
const read = (actor = owner, pid = project) => `select public.portal_staff_directory_read('${pid}','${actor}');`;
const cmd = (value, request = randomUUID(), actor = owner, pid = project) => `select public.portal_staff_directory_command('${pid}','${actor}','${request}',${q(JSON.stringify(value))}::jsonb);`;
const json = output => JSON.parse(output.split("\n").find(line => line.startsWith("{")));
const snapshot = async () => json(await run(auth() + read()));
const execute = async (value, request = randomUUID()) => json(await run(auth() + cmd(value, request)));
const data = (employeeNumber = "SYNTHETIC-001", overrides = {}) => ({ employeeNumber, name: "SYNTHETIC_STAFF", department: "SYNTHETIC_TEAM", position: "", hireDate: null, email: "synthetic@example.invalid", phone: "", notes: "", status: "unknown", ...overrides });
const source = key => ({ sourceName: "synthetic-roster.xlsx", sourceSha256: hash("synthetic-source-file"), sheet: "Synthetic staff", row: key + 2, sourceKey: hash(`synthetic-staff-row-${key}`) });
const save = (id, values = data(), revision = 0) => ({ type: "saveStaff", id, expectedRevision: revision, data: values });
const archive = (id, revision, type = "archiveStaff") => ({ type, id, expectedRevision: revision, reason: "SYNTHETIC_REASON" });
async function until(check, message) { const deadline = Date.now() + 10000; while (Date.now() < deadline) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(message); }
async function ready(connection, marker) { await until(() => connection.output.includes(marker) || connection.error, "Synthetic PostgreSQL holder did not become ready"); assert.equal(connection.error, ""); }
async function waitLock(app, connection) {
  await until(async () => { if (connection.child.exitCode !== null) throw new Error(connection.error || connection.output); return await run(`select coalesce(wait_event_type,'') from pg_stat_activity where application_name=${q(app)}`, "postgres") === "Lock"; }, "Expected independent PostgreSQL lock was not observed");
}

test("PostgreSQL 17 internal staff import protects identity, permissions, atomicity, idempotency and edits", { timeout: 180000 }, async context => {
  const inspected = await launch(["inspect", "--format", "{{json .}}", container], "").done;
  assert.equal(inspected.code, 0, inspected.error); const info = JSON.parse(inspected.output);
  assert.equal(info.Name, "/" + container); assert.equal(info.Config.Labels?.["hwasun.task"], taskLabel); assert.equal(info.Config.Image, image);
  assert.equal(info.HostConfig.NetworkMode, "none"); assert.equal(Object.keys(info.HostConfig.PortBindings ?? {}).length, 0);
  for (const option of ["rw", "noexec", "nosuid", "nodev", "size=256m"]) assert.ok(info.HostConfig.Tmpfs?.["/var/lib/postgresql/data"]?.split(",").includes(option));
  assert.equal(Boolean(info.HostConfig.Privileged), false); assert.equal((info.HostConfig.Binds ?? []).length, 0); assert.equal((info.Mounts ?? []).length, 0);
  assert.match(await run("show server_version", "postgres"), /^17\./); assert.equal(await run("show data_directory", "postgres"), "/var/lib/postgresql/data");
  const guard = psql(undefined, "postgres"); guard.child.stdin.write("select pg_try_advisory_lock(193720713,17112028);select 'STAFF_GUARD_READY';\n");
  let rolesCreated = false, databaseCreated = false;
  try {
    await ready(guard, "STAFF_GUARD_READY"); assert.equal(guard.output.split("\n")[0], "t", "Another test owns this fixture");
    assert.equal(await run(`select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','${executor}')`, "postgres"), "0", "Refuse existing fixture roles");
    await run(`create role anon nologin;create role authenticated nologin;create role service_role nologin;create role ${runner} login nosuperuser createrole noinherit nobypassrls;create role ${authOwner} nologin nosuperuser noinherit nobypassrls;`, "postgres"); rolesCreated = true;
    await run(`create database ${database} owner ${runner};`, "postgres"); databaseCreated = true;
    await run(`create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean default false);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;alter schema auth owner to ${authOwner};alter table auth.users owner to ${authOwner};alter table auth.users enable row level security;alter function auth.uid() owner to ${authOwner};grant usage on schema auth to authenticated;grant usage on schema auth to ${runner} with grant option;grant references on auth.users to ${runner};grant select(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous) on auth.users to ${runner} with grant option;create schema storage authorization ${runner};create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));alter table storage.buckets owner to ${runner};alter table storage.objects owner to ${runner};alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
    await run(`create schema portal_private;grant usage on schema public,portal_private to authenticated;create table public.portal_projects(id uuid primary key,name text);create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));alter default privileges in schema public,portal_private grant execute on functions to service_role;set createrole_self_grant='';${migration("protected_foundation_library")}`, database, runner);
    await run(migration("foundation_member_enrollment"));
    for (const name of ["actual_document_library", "operations_ledger", "people_directory", "people_api_timeout", "account_access"]) await run(migration(name), database, runner);
    await run(`revoke grant option for usage on schema auth from ${runner} cascade;revoke usage on schema auth from ${executor};`);
    await run(migration("account_auth_lookup"), database, runner);
    await run(migration("hr_leave_travel"), database, runner, true);
    await run(`insert into auth.users(id,email,email_confirmed_at) values('${owner}','synthetic-owner@example.invalid',now()),('${member}','synthetic-member@example.invalid',now()),('${outsider}','synthetic-outsider@example.invalid',now());insert into public.portal_projects values('${project}','Synthetic staff institution'),('${otherProject}','Synthetic other institution');insert into public.portal_memberships values('${project}','${owner}','coordinator'),('${project}','${member}','developer'),('${otherProject}','${outsider}','coordinator');insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}'),('${project}','${member}',false,'${owner}'),('${otherProject}','${outsider}',true,'${outsider}');insert into public.portal_hr_roles values('${project}','${owner}',true,true),('${project}','${member}',false,true),('${otherProject}','${outsider}',true,true);`);
    const migrationSource = migration("staff_directory"), authAcl = await run("select nspacl::text from pg_namespace where nspname='auth';");
    context.diagnostic("Staff directory migration SHA256: " + hash(migrationSource));
    await run(migrationSource, database, runner);
    assert.equal(await run("select nspacl::text from pg_namespace where nspname='auth';"), authAcl, "No Auth namespace widening");
    assert.equal(await run(`select rolcanlogin or rolbypassrls or rolsuper from pg_roles where rolname='${executor}';`), "f");
    assert.equal(await run(`select count(*) from pg_auth_members where roleid='${executor}'::regrole and member='${runner}'::regrole and (set_option or inherit_option);`), "0");
    for (const table of ["records", "receipts", "audit"]) {
      assert.equal(await run(`select relrowsecurity from pg_class where oid='public.portal_staff_directory_${table}'::regclass`), "t", table);
      assert.equal(await run(`select has_table_privilege('authenticated','public.portal_staff_directory_${table}','select,insert,update,delete') or has_table_privilege('anon','public.portal_staff_directory_${table}','select,insert,update,delete')`), "f", table);
    }
    assert.equal(await run(`select has_table_privilege('${executor}','public.portal_staff_directory_audit','update,delete') or has_table_privilege('${executor}','public.portal_staff_directory_receipts','update,delete')`), "f");
    for (const name of ["portal_staff_directory_read(uuid,uuid)", "portal_staff_directory_command(uuid,uuid,uuid,jsonb)"]) assert.equal(await run(`select has_function_privilege('anon','public.${name}','execute') or has_function_privilege('service_role','public.${name}','execute');`), "f");
    await rejects(read(), "42501"); await rejects(auth(member) + read(member), "42501"); await rejects(auth(outsider) + read(outsider), "42501");
    await rejects(auth() + read(member), "42501"); await rejects(auth() + read(owner, otherProject), "42501");
    await rejects(auth() + "select * from public.portal_staff_directory_records;", "42501");
    const initial = await snapshot(); assert.equal(initial.contractVersion, "staff-directory-1"); assert.equal(initial.actorId, owner); assert.equal(initial.projectId, project); assert.deepEqual(initial.staff, []);
    const authorityCounts = await run("select jsonb_build_object('auth',(select count(*) from auth.users),'memberships',(select count(*) from public.portal_memberships),'roles',(select count(*) from public.portal_hr_roles),'accounts',(select count(*) from public.portal_access_accounts));");
    const firstId = randomUUID(), secondId = randomUUID(), importCommand = { type: "importStaff", rows: [{ id: firstId, data: data(), source: source(1) }, { id: secondId, data: data("SYNTHETIC-002"), source: source(2) }] };
    const importRequest = randomUUID(), firstReceipt = await execute(importCommand, importRequest);
    assert.equal(firstReceipt.imported, 2); assert.equal(firstReceipt.skipped, 0); assert.deepEqual(await execute(importCommand, importRequest), firstReceipt);
    const loaded = await snapshot(); assert.equal(loaded.staff.length, 2); assert.ok(loaded.staff.every(row => row.accountUserId === null && row.data.hireDate === null && row.data.status === "unknown"));
    assert.equal(loaded.staff[0].data.name, loaded.staff[1].data.name, "Same name alone never merges different employee numbers");
    await rejects(auth() + cmd({ ...importCommand, rows: importCommand.rows.slice(0, 1) }, importRequest), "22023");
    await execute(save(firstId, data("SYNTHETIC-001", { name: "SYNTHETIC_RENAMED_STAFF", hireDate: "2024-02-29" }), 1));
    const reimported = await execute(importCommand); assert.equal(reimported.imported, 0); assert.equal(reimported.skipped, 2);
    assert.equal((await snapshot()).staff.find(row => row.id === firstId).data.name, "SYNTHETIC_RENAMED_STAFF", "Re-import never overwrites a local edit");
    await rejects(auth() + cmd(save(firstId, data(), 1)), "40001");
    await rejects(auth() + cmd(save(randomUUID(), data())), "40001");
    await rejects(auth() + cmd({ type: "importStaff", rows: [{ id: randomUUID(), data: data(), source: source(3) }] }), "40001");
    const pendingId = randomUUID(), countsBefore = (await snapshot()).staff.length;
    await rejects(auth() + cmd({ type: "importStaff", rows: [{ id: pendingId, data: data("SYNTHETIC-003"), source: source(3) }, { id: randomUUID(), data: { ...data("SYNTHETIC-004"), bankAccount: "SYNTHETIC_FORBIDDEN" }, source: source(4) }] }), "22023");
    assert.equal((await snapshot()).staff.length, countsBefore, "Invalid last row rolls back the entire import");
    await rejects(auth() + cmd(save(pendingId, { ...data("SYNTHETIC-003"), nationalId: "SYNTHETIC_FORBIDDEN" })), "22023");
    await rejects(auth() + cmd({ ...save(pendingId, data("SYNTHETIC-003")), accountUserId: owner }), "22023");
    await rejects(auth() + cmd(save(pendingId, data("SYNTHETIC-003", { hireDate: "2024-02-30" }))), "22023");
    await rejects(auth() + cmd({ ...archive(firstId, 2), reason: "" }), "22023");
    await execute(archive(firstId, 2));
    let stored = (await snapshot()).staff.find(row => row.id === firstId); assert.equal(stored.revision, 3); assert.ok(stored.archivedAt); assert.equal(stored.source.sourceKey, source(1).sourceKey);
    await rejects(auth() + cmd(archive(firstId, 2, "restoreStaff")), "40001");
    await execute(archive(firstId, 3, "restoreStaff")); stored = (await snapshot()).staff.find(row => row.id === firstId);
    assert.equal(stored.revision, 4); assert.equal(stored.archivedAt, null); assert.equal(stored.accountUserId, null);
    assert.equal(await run("select jsonb_build_object('auth',(select count(*) from auth.users),'memberships',(select count(*) from public.portal_memberships),'roles',(select count(*) from public.portal_hr_roles),'accounts',(select count(*) from public.portal_access_accounts));"), authorityCounts, "Import, edit and restore never create login accounts or grant authority");
    // A stale second writer must wait for the winning transaction and then fail CAS.
    const winner = psql(undefined), losingApp = "staff-cas-" + suffix;
    winner.child.stdin.write("begin;" + auth() + cmd(save(firstId, data("SYNTHETIC-001", { name: "SYNTHETIC_WINNER" }), 4)) + "select 'STAFF_CAS_HELD';\n");
    await ready(winner, "STAFF_CAS_HELD"); const loser = psql(auth(owner, losingApp) + cmd(save(firstId, data("SYNTHETIC-001", { name: "SYNTHETIC_LOSER" }), 4)));
    await waitLock(losingApp, loser); winner.child.stdin.end("commit;\n"); const [won, lost] = await Promise.all([winner.done, loser.done]);
    assert.equal(won.code, 0, won.error); assert.equal(lost.code, 3, lost.error); assert.match(lost.error, /40001/);
    assert.equal((await snapshot()).staff.find(row => row.id === firstId).data.name, "SYNTHETIC_WINNER");
    await run(`update auth.users set email_confirmed_at=null where id='${owner}';`); await rejects(auth() + read(), "42501");
    await run(`update auth.users set email_confirmed_at=now() where id='${owner}';update public.portal_hr_roles set hr=false where project_id='${project}' and user_id='${owner}';`);
    await rejects(auth() + read(), "42501"); await rejects(auth() + cmd(save(randomUUID(), data("SYNTHETIC-005"))), "42501");
    assert.equal(hash(migration("staff_directory")), hash(migrationSource), "Migration changed while the fixture was running");
    context.diagnostic("No real accounts, employee files or remote databases were used.");
  } finally {
    for (const child of children) if (child !== guard.child && child.exitCode === null) child.kill("SIGTERM");
    if (databaseCreated) await run(`drop database if exists ${database} with (force);`, "postgres");
    if (rolesCreated) await run(`drop role if exists portal_document_executor;drop role if exists ${executor};drop role if exists ${runner};drop role if exists ${authOwner};drop role if exists anon;drop role if exists authenticated;drop role if exists service_role;`, "postgres");
    guard.child.stdin.end("select pg_advisory_unlock(193720713,17112028);\n"); await guard.done;
  }
});

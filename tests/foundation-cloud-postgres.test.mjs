/** Synthetic-only PostgreSQL 17 regression. No external database or actual file.
 * Run with HWASUN_FOUNDATION_PG_TEST=1 after the workflow starts its own container.
 * Container contract: hwasun-foundation-pg, label hwasun.task=foundation-data-intake,
 * The pinned PostgreSQL 17 image below, network none, no host ports,
 * tmpfs /var/lib/postgresql/data.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

if (process.env.HWASUN_FOUNDATION_PG_TEST !== "1") throw new Error("Explicit synthetic-only HWASUN_FOUNDATION_PG_TEST=1 is required");
const container = "hwasun-foundation-pg", taskLabel = "foundation-data-intake", executor = "portal_foundation_executor";
const image = "postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994";
const suffix = randomUUID().replaceAll("-", ""), database = `foundation_fake_${suffix}`, runner = `foundation_migrate_${suffix}`, authOwner = `foundation_auth_${suffix}`;
const owner = "64000000-0000-4000-8000-000000000001", writer = "64000000-0000-4000-8000-000000000002", teacher = "64000000-0000-4000-8000-000000000003";
const newOperator = "64000000-0000-4000-8000-000000000004", newTeacher = "64000000-0000-4000-8000-000000000005", unverified = "64000000-0000-4000-8000-000000000006";
const project = "65000000-0000-4000-8000-000000000001", program = "66000000-0000-4000-8000-000000000001";
const env = { ...process.env }, children = new Set();
for (const name of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete env[name];
function launch(args, input) {
  const child = spawn("docker", ["--host=unix:///var/run/docker.sock", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
  children.add(child);
  const state = { child, output: "", error: "", done: null };
  child.stdout.on("data", value => { state.output += value; });
  child.stderr.on("data", value => { state.error += value; });
  state.done = new Promise((resolve, reject) => {
    child.on("error", error => { children.delete(child); reject(error); });
    child.on("close", code => { children.delete(child); resolve({ code, output: state.output, error: state.error }); });
  });
  if (input !== undefined) child.stdin.end(input);
  return state;
}
function psql(sql, db = database, user = "postgres") {
  return launch(["exec", "-e", "PGOPTIONS=-c statement_timeout=15000 -c idle_in_transaction_session_timeout=15000", "-i", container, "psql", "-X", "-qAt", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-P", "pager=off"], sql);
}
async function run(sql, db = database, user = "postgres") {
  const result = await psql(sql, db, user).done;
  assert.equal(result.code, 0, result.error || result.output);
  assert.doesNotMatch(result.error, /WARNING/);
  return result.output.trim();
}
const quote = value => `'${value.replaceAll("'", "''")}'`;
const auth = (actor = writer, app = "foundation-fixture") => `set role authenticated;select set_config('request.jwt.claim.sub',${quote(actor)},false);set application_name=${quote(app)};`;
const cmd = (id, value, actor = writer) => `select public.portal_foundation_command('${project}','${actor}','${id}',${quote(JSON.stringify(value))}::jsonb);`;
const read = (actor = writer, itemId = null) => `select public.portal_foundation_read('${project}','${actor}',${itemId ? quote(itemId) : "null"});`;
const jsonResult = output => JSON.parse(output.split("\n").find(line => line.startsWith("{")));
const metadata = (overrides = {}) => ({ bundleId: "programs", programId: program, title: "Synthetic source form", documentKind: "blankForm", visibility: "operators", ...overrides });
async function until(check, message) {
  const limit = Date.now() + 10000;
  while (Date.now() < limit) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw new Error(message);
}
async function waitLock(app, child) {
  await until(async () => (await run(`select coalesce(wait_event_type,'') from pg_stat_activity where application_name=${quote(app)}`, "postgres")) === "Lock" || child.error, "PostgreSQL child did not wait on the expected real lock");
  assert.equal(child.error, "");
}
async function prepare(itemId = randomUUID(), expectedRevision = 0, meta = metadata(), sha = "a".repeat(64)) {
  const id = randomUUID();
  const prepared = jsonResult(await run(`${auth()}${cmd(id, { type: "prepare", itemId, expectedRevision, filename: "synthetic.pdf", mime: "application/pdf", size: 24, sha256: sha, metadata: meta })}`));
  await run(`${auth()}insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-foundation',${quote(prepared.path)},'${writer}','{"size":24,"mimetype":"application/pdf"}');`);
  return { id, itemId, path: prepared.path };
}
async function commit(upload) { return jsonResult(await run(`${auth()}${cmd(upload.id, { type: "commit" })}`)); }
async function restoreWriter() {
  await run(`insert into public.portal_memberships(project_id,user_id,role) values('${project}','${writer}','developer') on conflict(project_id,user_id) do update set role='developer';`);
  await run(`${auth(owner)}${cmd(randomUUID(), { type: "grantOperator", userId: writer, canApprove: false }, owner)}`);
}

// One test owns the entire synthetic fixture lifetime. Fixed platform role names
// are accepted only when absent beforehand and held behind a dedicated session lock.
test("PostgreSQL 17 protected library CAS, revocation locks, immutable objects and historical-version ACL", { timeout: 120000 }, async () => {
  const inspected = await launch(["inspect", "--format", "{{json .}}", container], "").done;
  assert.equal(inspected.code, 0, inspected.error);
  const info = JSON.parse(inspected.output);
  assert.equal(info.Name, `/${container}`);
  assert.equal(info.Config.Labels?.["hwasun.task"], taskLabel);
  assert.equal(info.Config.Image, image);
  assert.equal(info.HostConfig.NetworkMode, "none");
  assert.equal(Object.keys(info.HostConfig.PortBindings ?? {}).length, 0);
  const tmpfsOptions = info.HostConfig.Tmpfs?.["/var/lib/postgresql/data"]?.split(",") ?? [];
  for (const option of ["rw", "noexec", "nosuid", "nodev", "size=256m"]) assert.ok(tmpfsOptions.includes(option), `Missing PGDATA tmpfs option: ${option}`);
  assert.equal(Boolean(info.HostConfig.Privileged), false);
  assert.equal((info.HostConfig.Binds ?? []).length, 0);
  assert.match(await run("show server_version", "postgres"), /^17\./);
  assert.equal(await run("show data_directory", "postgres"), "/var/lib/postgresql/data");
  assert.match(database, /^foundation_fake_[a-f0-9]{32}$/);
  assert.match(runner, /^foundation_migrate_[a-f0-9]{32}$/);
  assert.match(authOwner, /^foundation_auth_[a-f0-9]{32}$/);
  const guard = psql(undefined, "postgres");
  guard.child.stdin.write("select pg_try_advisory_lock(193720711,17112026);select 'FOUNDATION_GUARD_READY';\n");
  let createdRoles = false, createdDatabase = false;
  try {
    await until(() => guard.output.includes("FOUNDATION_GUARD_READY") || guard.error, "Fixture guard did not become ready");
    assert.equal(guard.error, "");
    assert.equal(guard.output.split("\n")[0], "t", "Another run owns this dedicated fixture container");
    assert.equal(await run(`select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','${executor}')`, "postgres"), "0", "Refuse to alter pre-existing fixture/platform roles");
    await run(`begin;create role anon nologin;create role authenticated nologin;create role service_role nologin;create role ${runner} login nosuperuser createrole noinherit nobypassrls;create role ${authOwner} nologin nosuperuser noinherit nobypassrls;commit;`, "postgres");
    createdRoles = true;
    await run(`create database ${database} owner ${runner};`, "postgres"); createdDatabase = true;
    await run(`create schema auth;create table auth.users(id uuid primary key,email_confirmed_at timestamptz);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;alter schema auth owner to ${authOwner};alter table auth.users owner to ${authOwner};alter table auth.users enable row level security;alter function auth.uid() owner to ${authOwner};grant usage on schema auth to authenticated;grant usage on schema auth to ${runner} with grant option;grant references on auth.users to ${runner};grant select(id,email_confirmed_at) on auth.users to ${runner} with grant option;
      create schema storage authorization ${runner};create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));alter table storage.buckets owner to ${runner};alter table storage.objects owner to ${runner};alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
    const files = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter(name => /^\d{14}_(protected_foundation_library|foundation_member_enrollment)\.sql$/.test(name)).sort();
    assert.equal(files.filter(name => name.endsWith("_protected_foundation_library.sql")).length, 1, "Real PostgreSQL verification requires the canonical library migration");
    const enrollmentCount = files.filter(name => name.endsWith("_foundation_member_enrollment.sql")).length;
    const useEnrollmentDraft = enrollmentCount === 0 && process.env.FOUNDATION_ENROLLMENT_DRAFT_TEST === "1" && !process.env.CI && !process.env.GITHUB_ACTIONS;
    assert.ok(enrollmentCount === 1 || useEnrollmentDraft, "Canonical member enrollment is required except for explicit local FOUNDATION_ENROLLMENT_DRAFT_TEST=1");
    const source = readFileSync(new URL(`../supabase/migrations/${files.find(name => name.endsWith("_protected_foundation_library.sql"))}`, import.meta.url), "utf8");
    const enrollmentPath = useEnrollmentDraft ? new URL("../supabase/foundation_member_enrollment.draft.sql", import.meta.url) : new URL(`../supabase/migrations/${files.find(name => name.endsWith("_foundation_member_enrollment.sql"))}`, import.meta.url);
    await run(`create schema portal_private;grant usage on schema public,portal_private to authenticated;create table public.portal_projects(id uuid primary key,name text);create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));alter default privileges in schema public,portal_private grant execute on functions to service_role;set createrole_self_grant='';${source}`, database, runner);
    // The supplementary Auth policy needs the native migration-admin boundary.
    // The original library above remains verified as a non-superuser migration.
    await run(readFileSync(enrollmentPath, "utf8"), database, "postgres");
    const acls = JSON.parse(await run(`select json_agg(json_build_object('name',p.proname,'anon',has_function_privilege('anon',p.oid,'execute'),'service',has_function_privilege('service_role',p.oid,'execute'),'authenticated',has_function_privilege('authenticated',p.oid,'execute'),'grantable',has_function_privilege('authenticated',p.oid,'execute with grant option'),'public',exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0))) from pg_proc p where p.proowner='${executor}'::regrole;`));
    assert.ok(acls.length > 4);
    for (const fn of acls) {
      assert.equal(fn.anon, false); assert.equal(fn.service, false); assert.equal(fn.public, false); assert.equal(fn.grantable, false);
      assert.equal(fn.authenticated, ["foundation_storage_allowed", "foundation_read", "foundation_command", "portal_foundation_read", "portal_foundation_command"].includes(fn.name));
    }
    assert.equal(await run(`select count(*) from pg_auth_members where roleid='${executor}'::regrole and member='${runner}'::regrole and (set_option or inherit_option)`), "0");
    await run(`insert into auth.users(id,email_confirmed_at) values('${owner}',now()),('${writer}',now()),('${teacher}',now()),('${newOperator}',now()),('${newTeacher}',now()),('${unverified}',null);insert into public.portal_projects(id,name) values('${project}','synthetic-project');insert into public.portal_memberships(project_id,user_id,role) values('${project}','${owner}','coordinator'),('${project}','${writer}','developer'),('${project}','${teacher}','reviewer');`);
    await run(`${auth(owner)}${cmd(randomUUID(), { type: "bootstrap" }, owner)}`); await restoreWriter();
    // Missing memberships are created only by an explicitly authorized project
    // coordinator for verified Auth accounts. A developer has no enrollment path.
    const unauthorizedEnrollment = await psql(`${auth()}${cmd(randomUUID(), { type: "grantOperator", userId: newOperator, canApprove: false })}`).done;
    assert.equal(unauthorizedEnrollment.code, 3); assert.match(unauthorizedEnrollment.error, /42501.*foundation approval authority required/);
    assert.equal(await run(`select count(*) from public.portal_memberships where project_id='${project}' and user_id='${newOperator}'`), "0");
    await run(`${auth(owner)}${cmd(randomUUID(), { type: "grantOperator", userId: newOperator, canApprove: false }, owner)}`);
    assert.equal(await run(`select role from public.portal_memberships where project_id='${project}' and user_id='${newOperator}'`), "developer");
    assert.equal(jsonResult(await run(`${auth(newOperator)}${read(newOperator)}`)).role, "operator");
    await run(`${auth(owner)}${cmd(randomUUID(), { type: "assignTeacher", userId: newTeacher, programId: program }, owner)}`);
    assert.equal(await run(`select role from public.portal_memberships where project_id='${project}' and user_id='${newTeacher}'`), "reviewer");
    const unverifiedEnrollment = await psql(`${auth(owner)}${cmd(randomUUID(), { type: "grantOperator", userId: unverified, canApprove: false }, owner)}`).done;
    assert.equal(unverifiedEnrollment.code, 3); assert.match(unverifiedEnrollment.error, /42501.*verified target account required/);
    assert.equal(await run(`select count(*) from public.portal_memberships where project_id='${project}' and user_id='${unverified}'`), "0");
    const original = await prepare(); const first = await commit(original); assert.equal(first.revision, 1);

    // Independent sessions reserve against one revision; the winner retains its
    // transaction, proving the loser really waits rather than racing two mock calls.
    const left = await prepare(first.id, 1, metadata(), "b".repeat(64)), right = await prepare(first.id, 1, metadata(), "c".repeat(64));
    const casApp = `foundation-cas-${suffix}`, holder = psql(undefined);
    holder.child.stdin.write(`begin;${auth(writer, `${casApp}-holder`)}${cmd(left.id, { type: "commit" })}select 'HOLDER_READY';\n`);
    await until(() => holder.output.includes("HOLDER_READY") || holder.error, "CAS holder did not become ready"); assert.equal(holder.error, "");
    const waiter = psql(`${auth(writer, casApp)}${cmd(right.id, { type: "commit" })}`);
    await waitLock(casApp, waiter); holder.child.stdin.end("commit;\n");
    const [won, lost] = await Promise.all([holder.done, waiter.done]);
    assert.equal(won.code, 0, won.error); assert.equal(lost.code, 3); assert.match(lost.error, /40001.*foundation revision conflict/);
    assert.equal(await run(`select revision from public.portal_foundation_items where id='${first.id}'`), "2");
    assert.equal(await run(`select count(*) from public.portal_foundation_versions where item_id='${first.id}'`), "2");
    assert.equal(jsonResult(await run(`${auth()}${cmd(original.id, { type: "commit" })}`)).currentVersionId, original.id);

    // Revocation acquires membership first. A blocked writer must observe the
    // committed deletion and fail; a stale operator row must not authorize it.
    const pending = await prepare(first.id, 2, metadata(), "d".repeat(64)), revokeApp = `foundation-revoke-${suffix}`;
    const deleter = psql(undefined);
    deleter.child.stdin.write(`begin;delete from public.portal_memberships where project_id='${project}' and user_id='${writer}';select 'DELETE_READY';\n`);
    await until(() => deleter.output.includes("DELETE_READY") || deleter.error, "Revoker did not become ready"); assert.equal(deleter.error, "");
    const denied = psql(`${auth(writer, revokeApp)}${cmd(pending.id, { type: "commit" })}`);
    await waitLock(revokeApp, denied); deleter.child.stdin.end("commit;\n");
    const [deleted, rejected] = await Promise.all([deleter.done, denied.done]);
    assert.equal(deleted.code, 0, deleted.error); assert.equal(rejected.code, 3); assert.match(rejected.error, /42501.*foundation membership required/);
    assert.equal(await run(`select revision from public.portal_foundation_items where id='${first.id}'`), "2"); await restoreWriter();

    // Conversely, once a writer holds membership and waits on the item row,
    // deletion must wait until its commit; all later access then fails closed.
    const itemLock = psql(undefined), writeApp = `foundation-writer-${suffix}`, deleteApp = `foundation-after-${suffix}`;
    itemLock.child.stdin.write(`begin;select id from public.portal_foundation_items where id='${first.id}' for update;select 'ITEM_READY';\n`);
    await until(() => itemLock.output.includes("ITEM_READY") || itemLock.error, "Item lock did not become ready"); assert.equal(itemLock.error, "");
    const writing = psql(`${auth(writer, writeApp)}${cmd(pending.id, { type: "commit" })}`); await waitLock(writeApp, writing);
    const deleting = psql(`set application_name=${quote(deleteApp)};delete from public.portal_memberships where project_id='${project}' and user_id='${writer}';`); await waitLock(deleteApp, deleting);
    itemLock.child.stdin.end("commit;\n");
    for (const result of await Promise.all([itemLock.done, writing.done, deleting.done])) assert.equal(result.code, 0, result.error);
    assert.equal(await run(`select revision from public.portal_foundation_items where id='${first.id}'`), "3");
    const afterRevoke = await psql(`${auth()}${read()}`).done; assert.equal(afterRevoke.code, 3); assert.match(afterRevoke.error, /42501.*foundation access required/);
    assert.equal(await run(`${auth()}select count(*) from storage.objects where name=${quote(original.path)};`), `${writer}\n0`);
    await restoreWriter();

    // A new teaching-visible revision must not reveal the older operators-only
    // original or any finance file, even for a teacher assigned to this program.
    const restricted = await prepare(randomUUID(), 0, metadata({ bundleId: "contracts", documentKind: "signedCopy" })); const old = await commit(restricted);
    const shared = await prepare(old.id, 1, metadata({ bundleId: "attendance", visibility: "teaching" }), "e".repeat(64)); await commit(shared);
    await run(`${auth(owner)}${cmd(randomUUID(), { type: "assignTeacher", userId: teacher, programId: program }, owner)}`);
    const teacherRead = jsonResult(await run(`${auth(teacher)}${read(teacher, old.id)}`));
    assert.deepEqual(teacherRead.versions.map(version => version.id), [shared.id]);
    assert.equal(await run(`${auth(teacher)}select count(*) from storage.objects where name=${quote(restricted.path)};`), `${teacher}\n0`);
    assert.equal(await run(`${auth(teacher)}select count(*) from storage.objects where name=${quote(shared.path)};`), `${teacher}\n1`);
    assert.equal(await run(`${auth()}update storage.objects set metadata='{}' where name=${quote(original.path)} returning name;`), writer);
    assert.equal(await run(`${auth()}delete from storage.objects where name=${quote(original.path)} returning name;`), writer);
    assert.equal(await run(`select original_version_id from public.portal_foundation_items where id='${first.id}'`), original.id);
  } finally {
    // Terminate only this script's psql/Docker child processes before dropping
    // its own UUID database. No user database, role or other container is touched.
    for (const child of children) if (child !== guard.child && child.exitCode === null) child.kill("SIGTERM");
    if (createdDatabase) await run(`drop database if exists ${database} with (force);`, "postgres");
    if (createdRoles) await run(`drop role if exists ${executor};drop role if exists ${runner};drop role if exists ${authOwner};drop role if exists anon;drop role if exists authenticated;drop role if exists service_role;`, "postgres");
    guard.child.stdin.end("select pg_advisory_unlock(193720711,17112026);\n"); await guard.done;
  }
});

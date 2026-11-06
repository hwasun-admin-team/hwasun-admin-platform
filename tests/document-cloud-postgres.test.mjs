/** Local fake-only PostgreSQL 17 verification, never connects to Supabase.
 * Opt in: HWASUN_DOCUMENT_PG_TEST=1 node --test tests/document-cloud-postgres.test.mjs
 * Requires hwasun-document-pg, label hwasun.task=actual-document-editor,
 * network none, tmpfs PGDATA, no ports. Uses a real non-superuser migration LOGIN.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
if (process.env.HWASUN_DOCUMENT_PG_TEST !== "1") throw new Error("Explicit local-only HWASUN_DOCUMENT_PG_TEST=1 required");
const container = "hwasun-document-pg", taskLabel = "actual-document-editor";
const suffix = randomUUID().replaceAll("-", ""), database = `document_fake_${suffix}`, runner = `document_migrate_${suffix}`, authOwner = `document_auth_${suffix}`;
const actor = "44000000-0000-4000-8000-000000000001", project = "55000000-0000-4000-8000-000000000001";
const env = { ...process.env };
for (const name of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete env[name];
function launch(args, input) {
  const child = spawn("docker", ["--host=unix:///var/run/docker.sock", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
  const state = { child, output: "", error: "", done: null };
  child.stdout.on("data", v => { state.output += v; });child.stderr.on("data", v => { state.error += v; });
  state.done = new Promise((resolve, reject) => { child.on("error", reject);child.on("close", code => resolve({ code, output: state.output, error: state.error })); });
  if (input !== undefined) child.stdin.end(input);return state;
}
function psql(sql, db = database, user = "postgres") { return launch(["exec", "-i", container, "psql", "-X", "-qAt", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-P", "pager=off"], sql); }
async function run(sql, db = database, user = "postgres") { const r = await psql(sql, db, user).done;assert.equal(r.code, 0, r.error || r.output);assert.doesNotMatch(r.error, /WARNING/);return r.output.trim(); }
const quote = v => `'${v.replaceAll("'", "''")}'`;
const auth = app => `set role authenticated;select set_config('request.jwt.claim.sub','${actor}',false);set application_name=${quote(app)};`;
const cmd = (id, value) => `select public.portal_document_command('${project}','${actor}','${id}',${quote(JSON.stringify(value))}::jsonb);`;
const jsonResult = output => JSON.parse(output.split("\n").find(l => l.startsWith("{")));
async function until(check, message) { const limit = Date.now() + 10000;while (Date.now() < limit) { if (await check()) return;await new Promise(resolve => setTimeout(resolve, 25)); }throw new Error(message); }
async function waitLock(app, child) {
  await until(async () => (await run(`select coalesce(wait_event_type,'') from pg_stat_activity where application_name=${quote(app)}`, "postgres")) === "Lock" || child.error, "PostgreSQL child never waited on a real lock");
  assert.equal(child.error, "");
}
async function prepare(doc = randomUUID(), revision = 0) {
  const id = randomUUID(), result = jsonResult(await run(`${auth("document-fixture")} ${cmd(id, { type: "prepare", documentId: doc, expectedRevision: revision, filename: "test.pdf", mime: "application/pdf", size: 20, sha256: "b".repeat(64) })}`));
  await run(`insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-documents',${quote(result.path)},'${actor}','{"size":20,"mimetype":"application/pdf"}');`);
  return { id, doc };
}
async function commit(upload) { return jsonResult(await run(`${auth("document-commit")} ${cmd(upload.id, { type: "commit" })}`)); }
async function membership() { await run(`insert into public.portal_memberships(project_id,user_id,role) values('${project}','${actor}','developer') on conflict(project_id,user_id) do update set role='developer';`); }

test("PostgreSQL 17 non-superuser ACLs, immutable versions, real CAS and membership lock races", { timeout: 60000 }, async () => {
  const inspected = await launch(["inspect", "--format", "{{json .}}", container], "").done;assert.equal(inspected.code, 0, inspected.error);
  const metadata = JSON.parse(inspected.output);assert.equal(metadata.Config.Labels?.["hwasun.task"], taskLabel);assert.equal(metadata.HostConfig.NetworkMode, "none");assert.equal(Object.keys(metadata.HostConfig.PortBindings ?? {}).length, 0);assert.ok(metadata.HostConfig.Tmpfs?.["/var/lib/postgresql/data"]);
  assert.match(await run("show server_version", "postgres"), /^17\./);
  assert.equal(await run("select count(*) from pg_roles where rolname='portal_document_executor'", "postgres"), "0", "Refuse to alter another run's executor");
  let created = false;
  try {
    await run(`create role anon nologin;create role authenticated nologin;create role service_role nologin;create role ${runner} login nosuperuser createrole noinherit nobypassrls;create role ${authOwner} nologin nosuperuser noinherit nobypassrls;create database ${database} owner ${runner};`, "postgres");created = true;
    await run(`create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;alter schema auth owner to ${authOwner};alter table auth.users owner to ${authOwner};alter function auth.uid() owner to ${authOwner};grant usage on schema auth to authenticated,${runner};grant references on auth.users to ${runner};
      create schema storage authorization ${runner};create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));alter table storage.buckets owner to ${runner};alter table storage.objects owner to ${runner};alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
    const migration = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter(f => /^\d{14}_actual_document_library.sql$/.test(f));assert.equal(migration.length, 1);
    await run(`create schema portal_private;grant usage on schema public,portal_private to authenticated;create table public.portal_projects(id uuid primary key,name text);create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));alter default privileges in schema public,portal_private grant execute on functions to service_role;set createrole_self_grant='';${readFileSync(new URL(`../supabase/migrations/${migration[0]}`, import.meta.url), "utf8")}`, database, runner);
    const acls = JSON.parse(await run(`select json_agg(json_build_object('name',p.proname,'anon',has_function_privilege('anon',p.oid,'execute'),'service',has_function_privilege('service_role',p.oid,'execute'),'authenticated',has_function_privilege('authenticated',p.oid,'execute'),'grantable',has_function_privilege('authenticated',p.oid,'execute with grant option'),'public',exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0))) from pg_proc p where p.proowner='portal_document_executor'::regrole;`));
    assert.equal(acls.length, 9);for (const fn of acls) { assert.equal(fn.anon, false);assert.equal(fn.service, false);assert.equal(fn.public, false);assert.equal(fn.grantable, false);assert.equal(fn.authenticated, ["document_storage_allowed", "document_read", "document_command", "portal_document_read", "portal_document_command"].includes(fn.name)); }
    assert.equal(await run(`select count(*) from pg_auth_members where roleid='portal_document_executor'::regrole and member='${runner}'::regrole and (set_option or inherit_option)`), "0");
    await run(`insert into auth.users(id) values('${actor}');insert into public.portal_projects(id,name) values('${project}','test-project');`);await membership();
    const original = await prepare();const first = await commit(original);assert.equal(first.revision, 1);
    const left = await prepare(first.id, 1), right = await prepare(first.id, 1), app = `document-cas-${suffix}`;
    const holder = psql(undefined);holder.child.stdin.write(`begin;${auth(`${app}-holder`)}${cmd(left.id, { type: "commit" })}select 'HOLDER_READY';\n`);await until(() => holder.output.includes("HOLDER_READY") || holder.error, "CAS holder not ready");assert.equal(holder.error, "");
    const waiter = psql(`${auth(app)}${cmd(right.id, { type: "commit" })}`);await waitLock(app, waiter);holder.child.stdin.end("commit;\n");const [won, lost] = await Promise.all([holder.done, waiter.done]);assert.equal(won.code, 0, won.error);assert.equal(lost.code, 3);assert.match(lost.error, /40001.*document revision conflict/);
    assert.equal(await run(`select revision from public.portal_documents where id='${first.id}'`), "2");assert.equal(await run(`select count(*) from public.portal_document_versions where document_id='${first.id}'`), "2");assert.equal(jsonResult(await run(`${auth("document-replay")}${cmd(original.id, { type: "commit" })}`)).currentVersionId, original.id);
    // Revocation wins first: the writer blocks on membership, then observes deletion and denies.
    const revokePending = await prepare(first.id, 2), revokeApp = `document-revoke-${suffix}`;
    const deleter = psql(undefined);deleter.child.stdin.write(`begin;delete from public.portal_memberships where project_id='${project}' and user_id='${actor}';select 'DELETE_READY';\n`);await until(() => deleter.output.includes("DELETE_READY"), "revoker not ready");
    const denied = psql(`${auth(revokeApp)}${cmd(revokePending.id, { type: "commit" })}`);await waitLock(revokeApp, denied);deleter.child.stdin.end("commit;\n");const [deleted, deniedResult] = await Promise.all([deleter.done, denied.done]);assert.equal(deleted.code, 0, deleted.error);assert.equal(deniedResult.code, 3);assert.match(deniedResult.error, /42501.*document write role required/);assert.equal(await run(`select revision from public.portal_documents where id='${first.id}'`), "2");await membership();
    // Role downgrades use NO KEY UPDATE locks, which FOR KEY SHARE would not block.
    const changeApp = `document-role-${suffix}`, roleChange = psql(undefined);roleChange.child.stdin.write(`begin;update public.portal_memberships set role='reviewer' where project_id='${project}' and user_id='${actor}';select 'ROLE_READY';\n`);await until(() => roleChange.output.includes("ROLE_READY"), "role change not ready");
    const downgraded = psql(`${auth(changeApp)}${cmd(revokePending.id, { type: "commit" })}`);await waitLock(changeApp, downgraded);roleChange.child.stdin.end("commit;\n");const [changed, roleDenied] = await Promise.all([roleChange.done, downgraded.done]);assert.equal(changed.code, 0, changed.error);assert.equal(roleDenied.code, 3);assert.match(roleDenied.error, /42501.*document write role required/);await membership();
    // Writer acquires membership first then waits on document; revocation must wait until it completes.
    const documentLock = psql(undefined), waitingApp = `document-writer-${suffix}`, deletingApp = `document-after-${suffix}`;
    documentLock.child.stdin.write(`begin;select id from public.portal_documents where id='${first.id}' for update;select 'DOC_READY';\n`);await until(() => documentLock.output.includes("DOC_READY"), "document lock not ready");
    const writing = psql(`${auth(waitingApp)}${cmd(revokePending.id, { type: "commit" })}`);await waitLock(waitingApp, writing);
    const deleting = psql(`set application_name=${quote(deletingApp)};delete from public.portal_memberships where project_id='${project}' and user_id='${actor}';`);await waitLock(deletingApp, deleting);documentLock.child.stdin.end("commit;\n");
    const results = await Promise.all([documentLock.done, writing.done, deleting.done]);for (const result of results) assert.equal(result.code, 0, result.error);assert.equal(jsonResult(results[1].output).revision, 3);assert.equal(await run(`select count(*) from public.portal_memberships where project_id='${project}' and user_id='${actor}'`), "0");
  } finally {
    if (created) await run(`drop database if exists ${database} with (force);drop role if exists portal_document_executor;drop role if exists ${runner};drop role if exists ${authOwner};drop role if exists anon;drop role if exists authenticated;drop role if exists service_role;`, "postgres");
  }
});

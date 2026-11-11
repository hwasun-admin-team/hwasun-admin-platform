/** Synthetic-only PostgreSQL 17 verification; never connects to an external DB.
 * CI starts hwasun-operations-pg with the exact isolation contract below.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

if (process.env.HWASUN_OPERATIONS_PG_TEST !== "1") throw new Error("Explicit synthetic-only HWASUN_OPERATIONS_PG_TEST=1 is required");
const container = "hwasun-operations-pg", taskLabel = "editable-operations-ledger";
const image = "postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994";
const executor = "portal_foundation_executor", suffix = randomUUID().replaceAll("-", "");
const database = `operations_fake_${suffix}`, runner = `operations_migrate_${suffix}`, authOwner = `operations_auth_${suffix}`;
const owner = "71000000-0000-4000-8000-000000000001", writer = "71000000-0000-4000-8000-000000000002", viewer = "71000000-0000-4000-8000-000000000003";
const project = "72000000-0000-4000-8000-000000000001";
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
const auth = (actor = writer, app = "operations-fixture") => `set role authenticated;select set_config('request.jwt.claim.sub',${q(actor)},false);set application_name=${q(app)};`;
const cmd = (value, requestId = randomUUID(), actor = writer) => `select public.portal_operations_command('${project}','${actor}','${requestId}',${q(JSON.stringify(value))}::jsonb);`;
const read = (actor = writer) => `select public.portal_operations_read('${project}','${actor}');`;
const save = (entity, id, data, expectedRevision = 0) => ({ type: "save", entity, id, expectedRevision, data });
const json = output => JSON.parse(output.split("\n").find(line => line.startsWith("{")));
const program = overrides => ({ sourceId: null, title: "Synthetic class", category: "Synthetic", academicYear: 2026, semester: 2, weekday: 1, startTime: "10:00", endTime: "11:30", room: "", active: true, scheduleMode: "weekly", sessionDates: [], capacity: null, instructorName: "", notes: "", ...overrides });
const learner = overrides => ({ institutionNumber: "", name: "Synthetic learner", phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "", ...overrides });
const item = overrides => ({ name: "Synthetic item", spec: "", unit: "개", kind: "consumable", location: "", minimumQuantity: 0, active: true, notes: "", ...overrides });
const purchase = (itemId, quantity, overrides = {}) => ({ date: "2026-11-11", vendor: "", documentType: "manual", evidenceId: null, reference: "", lines: [{ itemId, quantity, unitPrice: 2500 }], notes: "", ...overrides });
const movement = (itemId, quantity, overrides = {}) => ({ date: "2026-11-11", itemId, learnerId: null, kind: "issue", quantity, reason: "Synthetic transaction", ...overrides });
const enrollment = (programId, learnerId, overrides = {}) => ({ programId, learnerId, assignedFrom: "", assignedTo: "", status: "active", notes: "", ...overrides });
async function execute(value, requestId = randomUUID(), actor = writer) { return json(await run(auth(actor) + cmd(value, requestId, actor))); }
async function rejects(sql, state) { const r = await psql(sql).done; assert.equal(r.code, 3, r.output || r.error); assert.match(r.error, new RegExp(state)); return r; }
async function until(check, message) {
 const deadline = Date.now() + 10000;
 while (Date.now() < deadline) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
 throw new Error(message);
}
async function ready(connection, marker) { await until(() => connection.output.includes(marker) || connection.error, "PostgreSQL holder did not become ready"); assert.equal(connection.error, ""); }
async function waitLock(app, connection) {
 await until(async () => (await run(`select coalesce(wait_event_type,'') from pg_stat_activity where application_name=${q(app)}`, "postgres")) === "Lock" || connection.error, "Expected independent PostgreSQL lock was not observed"); assert.equal(connection.error, "");
}
async function restoreWriter() {
 await run(`insert into public.portal_memberships(project_id,user_id,role) values('${project}','${writer}','developer') on conflict(project_id,user_id) do update set role='developer';insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${writer}',false,'${owner}') on conflict(project_id,user_id) do nothing;`);
}
async function race(first, second, expectedSecondState, app) {
 const holder = psql(undefined);
 holder.child.stdin.write("begin;" + auth(writer, app + "-holder") + cmd(first) + "select 'OPS_HOLDER_READY';\n");
 await ready(holder, "OPS_HOLDER_READY");
 const waiter = psql(auth(writer, app) + cmd(second));
 await waitLock(app, waiter); holder.child.stdin.end("commit;\n");
 const [won, lost] = await Promise.all([holder.done, waiter.done]);
 assert.equal(won.code, 0, won.error); assert.equal(lost.code, 3); assert.match(lost.error, new RegExp(expectedSecondState));
}

test("PostgreSQL 17 operating ledger CAS, inventory/capacity races, replay and revocation locks", { timeout: 150000 }, async context => {
 const inspected = await launch(["inspect", "--format", "{{json .}}", container], "").done;
 assert.equal(inspected.code, 0, inspected.error); const info = JSON.parse(inspected.output);
 assert.equal(info.Name, "/" + container); assert.equal(info.Config.Labels?.["hwasun.task"], taskLabel); assert.equal(info.Config.Image, image);
 assert.equal(info.HostConfig.NetworkMode, "none"); assert.equal(Object.keys(info.HostConfig.PortBindings ?? {}).length, 0);
 for (const option of ["rw", "noexec", "nosuid", "nodev", "size=256m"]) assert.ok(info.HostConfig.Tmpfs?.["/var/lib/postgresql/data"]?.split(",").includes(option));
 assert.equal(Boolean(info.HostConfig.Privileged), false); assert.equal((info.HostConfig.Binds ?? []).length, 0);
 assert.match(await run("show server_version", "postgres"), /^17\./); assert.equal(await run("show data_directory", "postgres"), "/var/lib/postgresql/data");
 const guard = psql(undefined, "postgres");
 guard.child.stdin.write("select pg_try_advisory_lock(193720712,17112026);select 'OPERATIONS_GUARD_READY';\n");
 let createdRoles = false, createdDatabase = false;
 try {
  await ready(guard, "OPERATIONS_GUARD_READY"); assert.equal(guard.output.split("\n")[0], "t", "Another test owns this fixture");
  assert.equal(await run(`select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','${executor}')`, "postgres"), "0", "Refuse existing fixture roles");
  await run(`begin;create role anon nologin;create role authenticated nologin;create role service_role nologin;create role ${runner} login nosuperuser createrole noinherit nobypassrls;create role ${authOwner} nologin nosuperuser noinherit nobypassrls;commit;`, "postgres"); createdRoles = true;
  await run(`create database ${database} owner ${runner};`, "postgres"); createdDatabase = true;
  await run(`create schema auth;create table auth.users(id uuid primary key,email_confirmed_at timestamptz);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;alter schema auth owner to ${authOwner};alter table auth.users owner to ${authOwner};alter table auth.users enable row level security;alter function auth.uid() owner to ${authOwner};grant usage on schema auth to authenticated;grant usage on schema auth to ${runner} with grant option;grant references on auth.users to ${runner};create schema storage authorization ${runner};create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));alter table storage.buckets owner to ${runner};alter table storage.objects owner to ${runner};alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
  const migrations = readdirSync(new URL("../supabase/migrations/", import.meta.url));
  const foundation = migrations.filter(name => /^\d{14}_protected_foundation_library\.sql$/.test(name)); assert.equal(foundation.length, 1);
  const canonical = migrations.filter(name => /^\d{14}_operations_ledger\.sql$/.test(name));
  const useDraft = canonical.length === 0 && process.env.OPS_LEDGER_DRAFT_TEST === "1" && !process.env.CI && !process.env.GITHUB_ACTIONS;
  assert.ok(canonical.length === 1 || useDraft, "Canonical operations migration required except explicit local OPS_LEDGER_DRAFT_TEST=1");
  const source = readFileSync(useDraft ? new URL("../supabase/operations_ledger.draft.sql", import.meta.url) : new URL("../supabase/migrations/" + canonical[0], import.meta.url), "utf8");
  await run(`create schema portal_private;grant usage on schema public,portal_private to authenticated;create table public.portal_projects(id uuid primary key,name text);create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));alter default privileges in schema public,portal_private grant execute on functions to service_role;set createrole_self_grant='';${readFileSync(new URL("../supabase/migrations/" + foundation[0], import.meta.url), "utf8")}`, database, runner);
  context.diagnostic("Operations migration SHA256: " + createHash("sha256").update(source).digest("hex"));
  await run(source, database, runner);
  assert.equal(await run(`select rolcanlogin or rolbypassrls from pg_roles where rolname='${executor}'`), "f");
  assert.equal(await run(`select count(*) from pg_auth_members where roleid='${executor}'::regrole and member='${runner}'::regrole and (set_option or inherit_option)`), "0");
  const acls = JSON.parse(await run(`select json_agg(json_build_object('name',p.proname,'anon',has_function_privilege('anon',p.oid,'execute'),'service',has_function_privilege('service_role',p.oid,'execute'),'authenticated',has_function_privilege('authenticated',p.oid,'execute'),'grantable',has_function_privilege('authenticated',p.oid,'execute with grant option'),'public',exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0))) from pg_proc p where p.proowner='${executor}'::regrole and (p.proname like 'ops_%' or p.proname like 'portal_operations_%');`));
  assert.ok(acls.length >= 2);
  for (const fn of acls) { assert.equal(fn.anon, false); assert.equal(fn.service, false); assert.equal(fn.public, false); assert.equal(fn.grantable, false); assert.equal(fn.authenticated, ["ops_read", "ops_command", "portal_operations_read", "portal_operations_command"].includes(fn.name)); }
  for (const table of ["records", "requests", "audit"]) {
   assert.equal(await run(`select has_table_privilege('authenticated','public.portal_operations_${table}','select') or has_table_privilege('anon','public.portal_operations_${table}','select')`), "f");
   assert.equal(await run(`select relrowsecurity from pg_class where oid='public.portal_operations_${table}'::regclass`), "t");
  }
  await run(`insert into auth.users(id,email_confirmed_at) values('${owner}',now()),('${writer}',now()),('${viewer}',now());insert into public.portal_projects(id,name) values('${project}','synthetic-project');insert into public.portal_memberships(project_id,user_id,role) values('${project}','${owner}','coordinator'),('${project}','${writer}','developer'),('${project}','${viewer}','developer');insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}'),('${project}','${writer}',false,'${owner}');`);
  await rejects(auth(viewer) + read(viewer), "42501"); await rejects(read(), "42501");
  await rejects(auth() + cmd(save("item", randomUUID(), item()), randomUUID(), owner), "42501");
  const importedSource = program({ sourceId: "synthetic-source-program" }), importRequestId = randomUUID();
  const importedReceipt = await execute({ type: "importPrograms", programs: [importedSource] }, importRequestId);
  assert.equal(importedReceipt.importedCount, 1);
  assert.deepEqual(await execute({ type: "importPrograms", programs: [importedSource] }, importRequestId), importedReceipt);
  const importedRecord = json(await run(auth() + read())).programs.find(row => row.data.sourceId === importedSource.sourceId);
  await execute(save("program", importedRecord.id, program({ sourceId: importedSource.sourceId, title: "Edited source program" }), 1));
  assert.equal((await execute({ type: "importPrograms", programs: [importedSource] })).importedCount, 0);
  assert.equal(json(await run(auth() + read())).programs.find(row => row.id === importedRecord.id).data.title, "Edited source program");
  const programId = "7abcdef0-0000-4000-8000-000000000001", learnerId = randomUUID(), learner2Id = randomUUID(), itemId = randomUUID(), purchaseId = randomUUID();
  await execute(save("program", programId, program({ capacity: 1 })));
  await execute(save("learner", learnerId, learner())); await execute(save("learner", learner2Id, learner({ name: "Another synthetic learner" })));
  const generated = json(await run(auth() + read())).learners.find(row => row.id === learnerId).data.institutionNumber;
  assert.match(generated, /^HSL-/);
  const sourceItem = item(), replayId = randomUUID(), replayBody = save("item", itemId, sourceItem), first = await execute(replayBody, replayId);
  assert.deepEqual(await execute(replayBody, replayId), first);
  await rejects(auth(owner) + cmd(replayBody, replayId, owner), "40001");
  await rejects(auth() + cmd(save("item", itemId, item({ name: "Changed payload" })), replayId), "40001");
  await execute(save("purchase", purchaseId, purchase(itemId, 10)));
  await race(save("program", programId, program({ title: "First writer", capacity: 1 }), 1), save("program", programId, program({ title: "Second writer", capacity: 1 }), 1), "40001", "ops-cas-" + suffix);
  assert.equal(await run(`select revision from public.portal_operations_records where project_id='${project}' and entity='program' and id='${programId}'`), "2");
  assert.equal(await run(`select count(*) from public.portal_operations_audit where project_id='${project}' and entity='program' and id='${programId}'`), "2");
  const issueId = randomUUID();
  await race(save("movement", issueId, movement(itemId, 6, { learnerId })), save("movement", randomUUID(), movement(itemId, 6, { learnerId })), "23514", "ops-stock-" + suffix);
  await rejects(auth() + cmd(save("purchase", purchaseId, purchase(itemId, 5), 1)), "23514");
  assert.equal(await run(`select data#>>'{lines,0,quantity}' from public.portal_operations_records where entity='purchase' and id='${purchaseId}'`), "10");
  const enrollmentId = randomUUID(), enrollment2Id = randomUUID();
  await race(save("enrollment", enrollmentId, enrollment(programId, learnerId)), save("enrollment", enrollment2Id, enrollment(programId, learner2Id)), "23514", "ops-capacity-" + suffix);
  await rejects(auth() + cmd(save("enrollment", randomUUID(), enrollment(programId.toUpperCase(), learner2Id))), "22023");
  await execute(save("enrollment", enrollmentId, enrollment(programId, learnerId, { status: "withdrawn" }), 1)); await execute(save("enrollment", enrollment2Id, enrollment(programId, learner2Id)));
  // Same SKU may appear at different actual prices; preserve both source rows.
  const mixedPriceItem = randomUUID(), mixedPricePurchase = randomUUID();
  await execute(save("item", mixedPriceItem, item({ name: "Synthetic mixed-price item" })));
  const mixedPriceData = purchase(mixedPriceItem, 1, { lines: [{ itemId: mixedPriceItem, quantity: 1, unitPrice: 100 }, { itemId: mixedPriceItem, quantity: 1, unitPrice: 101 }] });
  await execute(save("purchase", mixedPricePurchase, mixedPriceData));
  await execute(save("movement", randomUUID(), movement(mixedPriceItem, 2, { learnerId })));
  await rejects(auth() + cmd(save("movement", randomUUID(), movement(mixedPriceItem, 1, { learnerId }))), "23514");
  await rejects(auth() + cmd(save("purchase", mixedPricePurchase, purchase(mixedPriceItem, 1, { lines: mixedPriceData.lines.slice(0, 1) }), 1)), "23514");
  await execute(save("purchase", mixedPricePurchase, { ...mixedPriceData, lines: [{ itemId: mixedPriceItem, quantity: 1, unitPrice: 100 }, { itemId: mixedPriceItem, quantity: 1, unitPrice: 109 }] }, 1));
  assert.equal(await run(`select sum((l->>'quantity')::numeric*(l->>'unitPrice')::numeric) from public.portal_operations_audit a cross join lateral jsonb_array_elements(a.data->'lines') l where a.project_id='${project}' and a.entity='purchase' and a.id='${mixedPricePurchase}' and a.revision=1`), "201");
  assert.equal(await run(`select sum((l->>'quantity')::numeric*(l->>'unitPrice')::numeric) from public.portal_operations_records r cross join lateral jsonb_array_elements(r.data->'lines') l where r.project_id='${project}' and r.entity='purchase' and r.id='${mixedPricePurchase}'`), "209");
  const loanId = randomUUID(), loanPurchaseId = randomUUID(); await execute(save("item", loanId, item({ kind: "loan" }))); await execute(save("purchase", loanPurchaseId, purchase(loanId, 3)));
  await execute(save("movement", randomUUID(), movement(loanId, 2, { kind: "issue", learnerId })));
  await rejects(auth() + cmd(save("movement", randomUUID(), movement(loanId, 3, { kind: "return", learnerId }))), "23514");
  await execute(save("movement", randomUUID(), movement(loanId, 1, { kind: "return", learnerId })));
  await rejects(auth() + cmd(save("item", loanId, item({ kind: "consumable" }), 1)), "23514");
  await execute(save("item", loanId, item({ kind: "loan", active: false }), 1));
  await execute(save("learner", learnerId, learner({ institutionNumber: generated, status: "inactive" }), 1));
  await execute(save("movement", randomUUID(), movement(loanId, 1, { kind: "return", learnerId })));
  await rejects(auth() + cmd(save("movement", randomUUID(), movement(loanId, 1, { kind: "issue", learnerId }))), "23514");
  await execute(save("purchase", loanPurchaseId, purchase(loanId, 3, { vendor: "Edited retired purchase", lines: [{ itemId: loanId, quantity: 3, unitPrice: 3000 }] }), 1));

  // A revocation committed before authorization must win even when the writer
  // began while the old member/operator row still existed in another session.
  for (const table of ["portal_memberships", "portal_foundation_operators"]) {
   const revoker = psql(undefined), app = "ops-revoke-" + (table === "portal_memberships" ? "member" : "operator") + "-" + suffix;
   revoker.child.stdin.write(`begin;delete from public.${table} where project_id='${project}' and user_id='${writer}';select 'OPS_REVOKE_READY';\n`);
   await ready(revoker, "OPS_REVOKE_READY");
   const denied = psql(auth(writer, app) + cmd(save("item", randomUUID(), item())));
   await waitLock(app, denied);
   const readApp = app + "-read", deniedRead = psql(auth(writer, readApp) + read()); await waitLock(readApp, deniedRead);
   revoker.child.stdin.end("commit;\n");
   const [deleted, rejected, readRejected] = await Promise.all([revoker.done, denied.done, deniedRead.done]);
   assert.equal(deleted.code, 0, deleted.error);
   for (const result of [rejected, readRejected]) { assert.equal(result.code, 3); assert.match(result.error, /42501/); }
   await restoreWriter();
  }
  // Conversely, the authorized writer holds both membership and operator rows
  // while blocked on its record; revocation waits until that transaction ends.
  const recordHolder = psql(undefined), app = "ops-authorized-" + suffix, deleteApp = "ops-after-" + suffix;
  recordHolder.child.stdin.write(`begin;select id from public.portal_operations_records where project_id='${project}' and entity='item' and id='${itemId}' for update;select 'OPS_RECORD_READY';\n`);
  await ready(recordHolder, "OPS_RECORD_READY");
  const writing = psql(auth(writer, app) + cmd(save("item", itemId, item({ name: "Last authorized write" }), 1))); await waitLock(app, writing);
  const deleting = psql(`set application_name=${q(deleteApp)};delete from public.portal_memberships where project_id='${project}' and user_id='${writer}';`); await waitLock(deleteApp, deleting);
  recordHolder.child.stdin.end("commit;\n");
  for (const result of await Promise.all([recordHolder.done, writing.done, deleting.done])) assert.equal(result.code, 0, result.error);
  await rejects(auth() + read(), "42501");
  assert.equal(await run(`select revision from public.portal_operations_records where entity='item' and id='${itemId}'`), "2");
 } finally {
  for (const child of children) if (child !== guard.child && child.exitCode === null) child.kill("SIGTERM");
  if (createdDatabase) await run(`drop database if exists ${database} with (force);`, "postgres");
  if (createdRoles) await run(`drop role if exists ${executor};drop role if exists ${runner};drop role if exists ${authOwner};drop role if exists anon;drop role if exists authenticated;drop role if exists service_role;`, "postgres");
  guard.child.stdin.end("select pg_advisory_unlock(193720712,17112026);\n"); await guard.done;
 }
});

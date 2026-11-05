/**
 * Opt-in, fabricated-data PostgreSQL 17 race test. It never connects to Supabase.
 * Run: HWASUN_EDUCATION_PG_TEST=1 node --test tests/education-cloud-postgres.test.mjs
 * Requires the task-owned hwasun-education-pg container: network none, no ports,
 * label hwasun.task=education-shared-foundation. A unique fake DB is created/deleted.
 * No default Vitest/CI daemon dependency, and missing opt-in is an error, not a pass.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

if (process.env.HWASUN_EDUCATION_PG_TEST !== "1") {
  throw new Error("Explicit local-only opt-in required: HWASUN_EDUCATION_PG_TEST=1");
}
const container = "hwasun-education-pg";
const taskLabel = "education-shared-foundation";
const runId = randomUUID().replaceAll("-", "");
const database = `education_fake_${runId}`;
const migrationRunner = `education_migrate_${runId}`;
const authOwner = `education_auth_${runId}`;
const connectionRole = `education_connection_${runId}`;
const migrationDirectory = new URL("../supabase/migrations/", import.meta.url);
function migrationFor(slug) {
  const matches = readdirSync(migrationDirectory).filter(file => /^\d{14}_/.test(file) && file === `${file.slice(0, 14)}_${slug}.sql`);
  assert.equal(matches.length, 1, `Expected one migration with slug ${slug}`);
  return matches[0];
}
const actor = "50000000-0000-4000-8000-000000000001";
const reviewActor = "50000000-0000-4000-8000-000000000002";
const env = { ...process.env };
for (const name of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete env[name];
function launch(args, input) {
  const child = spawn("docker", ["--host=unix:///var/run/docker.sock", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
  const state = { child, output: "", error: "", done: null };
  child.stdout.on("data", part => { state.output += part.toString(); });
  child.stderr.on("data", part => { state.error += part.toString(); });
  state.done = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", code => resolve({ code, output: state.output, error: state.error }));
  });
  if (input !== undefined) child.stdin.end(input);
  return state;
}
function psql(sql, db = database, user = "postgres") {
  return launch(["exec", "-i", container, "psql", "-X", "-qAt", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-P", "pager=off"], sql);
}
async function run(sql, db = database, user = "postgres") {
  const result = await psql(sql, db, user).done;
  assert.equal(result.code, 0, result.error || result.output);
  return result.output.trim();
}
const quote = value => `'${value.replaceAll("'", "''")}'`;
const call = (project, requestId, command, expectedActor = actor) =>
  `select public.portal_education_command(${quote(project)}::uuid,${quote(requestId)}::uuid,${quote(expectedActor)}::uuid,${quote(JSON.stringify(command))}::jsonb);`;
const auth = (user, app) => `set role authenticated; select set_config('request.jwt.claim.sub',${quote(user)},false); set application_name=${quote(app)};`;
const jsonResult = output => JSON.parse(output.split("\n").find(line => line.startsWith("{")));
async function authenticated(project, command, user = actor) {
  return jsonResult(await run(`${auth(user, "education-fixture")} ${call(project, randomUUID(), command, user)}`));
}
async function until(check, detail) {
  const expires = Date.now() + 10000;
  while (Date.now() < expires) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out: ${detail}`);
}
async function race(project, firstCommand, secondCommand, { firstActor = actor, secondActor = actor, sameRequest = false, expectedCode = 0 } = {}) {
  const request = randomUUID(); const name = `education-race-${randomUUID()}`;
  const holder = psql(undefined);
  holder.child.stdin.write(`begin; ${auth(firstActor, `${name}-holder`)} ${call(project, request, firstCommand, firstActor)} select 'HOLDER_READY';\n`);
  await until(() => holder.output.includes("HOLDER_READY") || holder.error, "holder writes command before commit");
  assert.equal(holder.error, "", holder.error);
  const waiter = psql(`${auth(secondActor, name)} ${call(project, sameRequest ? request : randomUUID(), secondCommand, secondActor)}`);
  let observedWait = "";
  try {
    await until(async () => {
      observedWait = await run(`select coalesce(wait_event_type,'')||':'||coalesce(wait_event,'') from pg_stat_activity where application_name=${quote(name)};`, "postgres");
      return observedWait.startsWith("Lock:") || waiter.error;
    }, "second PostgreSQL session waits on first transaction");
    assert.match(observedWait, /^Lock:/, waiter.error || "second transaction did not actually wait");
  } finally {
    holder.child.stdin.end("commit;\n");
  }
  const [winner, loser] = await Promise.all([holder.done, waiter.done]);
  assert.equal(winner.code, 0, winner.error);
  assert.equal(loser.code, expectedCode, loser.error);
  return { winner: jsonResult(winner.output), loser, observedWait };
}

test("PostgreSQL 17: migrations plus real independent-session CAS/idempotency/cancellation races", { timeout: 60000 }, async () => {
  const inspected = await launch(["inspect", "--format", "{{json .}}", container], "").done;
  assert.equal(inspected.code, 0, inspected.error);
  const metadata = JSON.parse(inspected.output);
  assert.equal(metadata.Config.Labels?.["hwasun.task"], taskLabel);
  assert.equal(metadata.HostConfig.NetworkMode, "none");
  assert.equal(Object.keys(metadata.HostConfig.PortBindings ?? {}).length, 0);
  assert.ok(metadata.HostConfig.Tmpfs?.["/var/lib/postgresql/data"]);
  const version = await run("show server_version;", "postgres");
  assert.match(version, /^17\./);
  const rolesBefore = new Set((await run("select rolname from pg_roles where rolname in ('anon','authenticated','service_role','portal_education_executor');", "postgres")).split("\n"));
  assert.ok(!rolesBefore.has("portal_education_executor"), "Existing executor belongs to another local run; refuse to alter it.");
  let created = false; let executorCreated = false; let localRolesCreated = false;
  try {
    for (const role of ["anon", "authenticated", "service_role"]) if (!rolesBefore.has(role)) await run(`create role ${role} nologin;`, "postgres");
    await run(`create role ${migrationRunner} login nosuperuser createrole noinherit nobypassrls; create role ${authOwner} nologin nosuperuser noinherit nobypassrls; create role ${connectionRole} login nosuperuser nocreaterole noinherit nobypassrls; grant ${migrationRunner} to ${connectionRole} with inherit false,set true;`, "postgres"); localRolesCreated = true;
    await run(`create database ${database} owner ${migrationRunner};`, "postgres"); created = true;
    await run(`create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      alter schema auth owner to ${authOwner}; alter table auth.users owner to ${authOwner}; alter function auth.uid() owner to ${authOwner};
      grant usage on schema auth to authenticated,${migrationRunner};
      grant references on auth.users to ${migrationRunner};
      create function public.rls_auto_enable() returns event_trigger language plpgsql as $$ begin return; end; $$; alter function public.rls_auto_enable() owner to ${migrationRunner};`);
    for (const migration of ["20261103025346_collaboration_portal.sql", "20261103025600_restrict_auto_rls_function_execution.sql", migrationFor("education_shared_dev"), migrationFor("education_fk_indexes")]) {
      if (migration.includes("education_shared")) await run("alter default privileges in schema public,portal_private grant execute on functions to service_role;", database, migrationRunner);
      await run(`set createrole_self_grant='';
${readFileSync(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8")}`, database, migrationRunner);
      if (migration.includes("education_shared")) executorCreated = true;
    }
    const aclQuery = `select json_agg(json_build_object(
      'schema',n.nspname,'name',p.proname,'signature',p.oid::regprocedure::text,
      'publicExecute',exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'),
      'anonExecute',has_function_privilege('anon',p.oid,'EXECUTE'),
      'serviceExecute',has_function_privilege('service_role',p.oid,'EXECUTE'),
      'authenticatedExecute',has_function_privilege('authenticated',p.oid,'EXECUTE'),
      'authenticatedGrant',has_function_privilege('authenticated',p.oid,'EXECUTE WITH GRANT OPTION'),
      'acl',(select json_agg(json_build_object('grantee',pg_get_userbyid(a.grantee),'grantor',pg_get_userbyid(a.grantor),'privilege',a.privilege_type,'grantable',a.is_grantable) order by pg_get_userbyid(a.grantee)) from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a)
      ) order by n.nspname,p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and p.proname like 'education_%') or (n.nspname='public' and p.proname like 'portal_education_%');`;
    const beforeAcl = JSON.parse(await run(aclQuery));
    assert.equal(beforeAcl.length, 13);
    assert.ok(beforeAcl.every(fn => fn.publicExecute && fn.anonExecute && fn.serviceExecute && fn.authenticatedExecute), "The preserved non-inheriting foundation reproduces the pre-correction PUBLIC EXECUTE gap.");
    const membershipQuery = `select json_agg(json_build_object('grantor',pg_get_userbyid(grantor),'set',set_option,'inherit',inherit_option,'admin',admin_option) order by grantor) from pg_auth_members where roleid='portal_education_executor'::regrole and member='${migrationRunner}'::regrole;`;
    const membershipsBeforeCorrection = JSON.parse(await run(membershipQuery));
    const correctionSql = readFileSync(new URL(migrationFor("education_function_acl"), migrationDirectory), "utf8");
    assert.doesNotMatch(correctionSql, /^\s*(?:begin|commit)\s*;/im, "The correction must be one DO statement, without committing a caller's transaction.");
    const faultMarker = " -- RESET ROLE would restore session_user";
    assert.ok(correctionSql.includes(faultMarker));
    const injectedFailure = correctionSql.replace(faultMarker, " raise exception using errcode='22023',message='fabricated ACL postcondition failure';\n" + faultMarker);
    // Continue after the expected statement error so the same non-superuser connection
    // proves SET LOCAL ROLE and all ACL/membership changes rolled back together.
    const failedCorrection = await psql(`set role ${migrationRunner};\n\\set ON_ERROR_STOP off\n${injectedFailure}\n\\set ON_ERROR_STOP on\nselect json_build_object('sessionUser',session_user,'currentUser',current_user);`, database, connectionRole).done;
    assert.equal(failedCorrection.code, 0, failedCorrection.error);
    assert.match(failedCorrection.error, /22023.*fabricated ACL postcondition failure/);
    assert.doesNotMatch(failedCorrection.error, /WARNING/i);
    assert.deepEqual(jsonResult(failedCorrection.output), { sessionUser: connectionRole, currentUser: migrationRunner });
    assert.deepEqual(JSON.parse(await run(aclQuery)), beforeAcl, "A failed correction must leave every original ACL unchanged.");
    assert.deepEqual(JSON.parse(await run(membershipQuery)), membershipsBeforeCorrection, "A failed correction must roll back temporary SET membership.");
    // Connect through a real NONsuperuser login, then SET ROLE to a different migration runner.
    // This exposes both superuser masking and an incorrect RESET ROLE to session_user.
    const correction = await psql(`set role ${migrationRunner};
${correctionSql}
select json_build_object('sessionUser',session_user,'currentUser',current_user,'sessionSuperuser',(select rolsuper from pg_roles where rolname=session_user));`, database, connectionRole).done;
    assert.equal(correction.code, 0, correction.error);
    assert.doesNotMatch(correction.error, /WARNING|no privileges were (?:granted|revoked)/i);
    assert.deepEqual(jsonResult(correction.output), { sessionUser: connectionRole, currentUser: migrationRunner, sessionSuperuser: false });
    const afterAcl = JSON.parse(await run(aclQuery));
    assert.equal(afterAcl.length, 13);
    const entries = new Set(["portal_private.education_command", "portal_private.education_read", "public.portal_education_command", "public.portal_education_read"]);
    for (const fn of afterAcl) {
      const isEntry = entries.has(`${fn.schema}.${fn.name}`);
      assert.equal(fn.publicExecute, false, fn.signature); assert.equal(fn.anonExecute, false, fn.signature); assert.equal(fn.serviceExecute, false, fn.signature);
      assert.equal(fn.authenticatedExecute, isEntry, fn.signature); assert.equal(fn.authenticatedGrant, false, fn.signature);
      const expected = [{ grantee: "portal_education_executor", grantor: "portal_education_executor", privilege: "EXECUTE", grantable: false }];
      if (isEntry) expected.unshift({ grantee: "authenticated", grantor: "portal_education_executor", privilege: "EXECUTE", grantable: false });
      assert.deepEqual(fn.acl, expected, fn.signature);
    }
    const memberships = JSON.parse(await run(`select json_agg(json_build_object('grantor',pg_get_userbyid(grantor),'set',set_option,'inherit',inherit_option,'admin',admin_option) order by grantor) from pg_auth_members where roleid='portal_education_executor'::regrole and member='${migrationRunner}'::regrole;`));
    assert.ok(memberships.length > 0); assert.ok(memberships.every(row => row.set === false && row.inherit === false));
    assert.equal(await run(`select pg_has_role('${migrationRunner}','portal_education_executor','SET') or pg_has_role('${migrationRunner}','portal_education_executor','USAGE');`), "f");
    const deniedHelper = await psql(`${auth(actor, "education-private-denial")} select portal_private.education_actor();`).done;
    assert.equal(deniedHelper.code, 3); assert.match(deniedHelper.error, /42501/);
    const capability = JSON.parse(await run(`select json_build_object(
      'runnerSuperuser',(select rolsuper from pg_roles where rolname='${migrationRunner}'),
      'runnerCreateRole',(select rolcreaterole from pg_roles where rolname='${migrationRunner}'),
      'executorAuthUsage',has_schema_privilege('portal_education_executor','auth','USAGE'),
      'executorAuthUidExecute',has_function_privilege('portal_education_executor','auth.uid()','EXECUTE'),
      'runnerAuthGrant',has_schema_privilege('${migrationRunner}','auth','USAGE WITH GRANT OPTION'),
      'runnerFunctionGrant',has_function_privilege('${migrationRunner}','auth.uid()','EXECUTE WITH GRANT OPTION'),
      'runnerUserReferences',has_table_privilege('${migrationRunner}','auth.users','REFERENCES'),
      'runnerUserReferenceGrant',has_table_privilege('${migrationRunner}','auth.users','REFERENCES WITH GRANT OPTION'),
      'executorPrivateCreate',has_schema_privilege('portal_education_executor','portal_private','CREATE'),
      'executorPublicCreate',has_schema_privilege('portal_education_executor','public','CREATE'),
      'creatorSet',(select bool_or(set_option) from pg_auth_members where roleid='portal_education_executor'::regrole and member='${migrationRunner}'::regrole),
      'creatorInherit',(select bool_or(inherit_option) from pg_auth_members where roleid='portal_education_executor'::regrole and member='${migrationRunner}'::regrole));`));
    assert.deepEqual(capability, { runnerSuperuser: false, runnerCreateRole: true, executorAuthUsage: false, executorAuthUidExecute: true, runnerAuthGrant: false, runnerFunctionGrant: false, runnerUserReferences: true, runnerUserReferenceGrant: false, executorPrivateCreate: false, executorPublicCreate: false, creatorSet: false, creatorInherit: false });
    const project = await run("select id from public.portal_projects limit 1;");
    await run(`insert into auth.users values(${quote(actor)}),(${quote(reviewActor)}); insert into public.portal_memberships values(${quote(project)},${quote(actor)},'developer'),(${quote(project)},${quote(reviewActor)},'reviewer');`);
    let count = 0;
    const create = () => authenticated(project, { type: "createSession", input: { program: `가상 경쟁 ${++count}`, academicYear: "2026", date: "2026-11-05", periodLabel: "오전 1교시", instructorAlias: "가상 강사", status: "planned" } });
    const content = { activity: "가상 경쟁 검증 활동", nextPlan: "가상 계획", actualMinutes: 40 };
    const makeSave = (session, expectedJournalRevision = null) => ({ type: "saveJournal", sessionId: session.sessionId, expectedSessionRevision: session.sessionRevision, expectedJournalRevision, content });

    // A committed first save invalidates a second device's same null-head snapshot.
    const session1 = await create();
    const save1 = makeSave(session1);
    const cas = await race(project, save1, save1, { expectedCode: 3 });
    assert.match(cas.loser.error, /40001/);
    assert.equal(await run(`select count(*) from public.portal_education_versions where session_id=${quote(session1.sessionId)};`), "1");
    assert.equal(await run(`select count(*) from public.portal_education_events where session_id=${quote(session1.sessionId)};`), "1");

    // The same request blocks, then returns exactly the committed original receipt.
    const session2 = await create();
    const same = await race(project, makeSave(session2), makeSave(session2), { sameRequest: true });
    assert.deepEqual(jsonResult(same.loser.output), same.winner);
    assert.equal(await run(`select count(*) from public.portal_education_receipts where result->>'sessionId'=${quote(session2.sessionId)} and operation='saveJournal';`), "1");

    // Different payload under the same request cannot overwrite the first commit.
    const session3 = await create();
    const changed = { ...makeSave(session3), content: { ...content, activity: "다른 가상 내용" } };
    const conflict = await race(project, makeSave(session3), changed, { sameRequest: true, expectedCode: 3 });
    assert.match(conflict.loser.error, /23505/);

    // Cancellation wins: a previously valid submission fails after acquiring the row lock.
    const session4 = await create(); const draft4 = await authenticated(project, makeSave(session4));
    const submit4 = { type: "submitJournal", sessionId: session4.sessionId, expectedSessionRevision: 1, expectedJournalRevision: draft4.journalRevision, expectedContentVersion: draft4.contentVersion };
    const cancel4 = { type: "setSessionStatus", sessionId: session4.sessionId, expectedSessionRevision: 1, status: "cancelled" };
    const cancellation = await race(project, cancel4, submit4, { expectedCode: 3 });
    assert.match(cancellation.loser.error, /40001/);
    assert.equal(await run(`select s.status||':'||h.status from public.portal_education_sessions s join public.portal_education_journals h on h.session_id=s.id where s.id=${quote(session4.sessionId)};`), "cancelled:draft");

    // Submission wins: cancellation cannot make the exact submitted snapshot read-only/cancelled.
    const session5 = await create(); const draft5 = await authenticated(project, makeSave(session5));
    const submit5 = { ...submit4, sessionId: session5.sessionId, expectedJournalRevision: draft5.journalRevision, expectedContentVersion: draft5.contentVersion };
    const cancel5 = { ...cancel4, sessionId: session5.sessionId };
    const submission = await race(project, submit5, cancel5, { expectedCode: 3 });
    assert.match(submission.loser.error, /40001/);
    assert.equal(await run(`select s.status||':'||h.status from public.portal_education_sessions s join public.portal_education_journals h on h.session_id=s.id where s.id=${quote(session5.sessionId)};`), "planned:submitted");

    // A waiting mutation must recheck membership after its session lock is released.
    // This is a specific READ COMMITTED wait boundary, not a claim of linearizable global revocation.
    const session6 = await create(); const revokeRequest = randomUUID();
    const revokeName = `education-revoke-${randomUUID()}`;
    const revokeHolder = psql(undefined);
    revokeHolder.child.stdin.write(`begin; select id from public.portal_education_sessions where id=${quote(session6.sessionId)} for update; select 'HOLDER_READY';\n`);
    await until(() => revokeHolder.output.includes("HOLDER_READY") || revokeHolder.error, "revocation fixture takes row lock");
    assert.equal(revokeHolder.error, "");
    const revokeWaiter = psql(`${auth(actor, revokeName)} ${call(project, revokeRequest, makeSave(session6))}`);
    let revoked = false;
    try {
      await until(async () => (await run(`select coalesce(wait_event_type,'') from pg_stat_activity where application_name=${quote(revokeName)};`, "postgres")) === "Lock", "mutation waits before membership revocation");
      await run(`delete from public.portal_memberships where project_id=${quote(project)} and user_id=${quote(actor)};`); revoked = true;
    } finally { revokeHolder.child.stdin.end("commit;\n"); }
    try {
      const [released, denied] = await Promise.all([revokeHolder.done, revokeWaiter.done]);
      assert.equal(released.code, 0, released.error); assert.equal(denied.code, 3, denied.error); assert.match(denied.error, /42501/);
      assert.equal(await run(`select count(*) from public.portal_education_journals where session_id=${quote(session6.sessionId)};`), "0");
      assert.equal(await run(`select count(*) from public.portal_education_receipts where request_id=${quote(revokeRequest)};`), "0");
    } finally {
      if (revoked) await run(`insert into public.portal_memberships values(${quote(project)},${quote(actor)},'developer');`);
    }

    // A reviewer really can acquire session/head locks and finalize the submitted version.
    const finalized = await authenticated(project, { type: "finalizeJournal", sessionId: session5.sessionId, expectedSessionRevision: 1, expectedJournalRevision: submission.winner.journalRevision, expectedContentVersion: submission.winner.contentVersion, reason: "가상 검증" }, reviewActor);
    assert.equal(finalized.journalRevision, 3);
    console.log(JSON.stringify({ postgres: version, independentSessionRaces: 6, verified: ["same-head CAS", "same-request replay", "changed-payload rejection", "cancel before submit", "submit before cancel", "membership revoked during row-lock wait", "reviewer finalize"], localOnly: true, nonSuperuserMigration: capability, exactFunctionAclCount: afterAcl.length, correctionRestoresEffectiveRole: true, failedCorrectionAtomicRollback: true }));
  } finally {
    if (created) await run(`drop database ${database} with (force);`, "postgres");
    if (executorCreated) await run("drop role portal_education_executor;", "postgres");
    if (localRolesCreated) await run(`drop role ${connectionRole}; drop role ${migrationRunner}; drop role ${authOwner};`, "postgres");
    for (const role of ["anon", "authenticated", "service_role"]) if (!rolesBefore.has(role)) await run(`drop role ${role};`, "postgres");
  }
});

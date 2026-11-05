import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { SessionInput } from "../src/education-journal";
import {
  parseEducationCloudReceipt,
  parseEducationCloudSnapshot,
  type EducationCloudCommand,
  type EducationCloudReceipt,
} from "../src/education-cloud-repository";

// Fabricated Auth claims exercise SQL authorization, not real account login.
const reviewer = "10000000-0000-4000-8000-000000000001";
const developer = "10000000-0000-4000-8000-000000000002";
const coordinator = "10000000-0000-4000-8000-000000000003";
const outsider = "10000000-0000-4000-8000-000000000004";
const otherCoordinator = "10000000-0000-4000-8000-000000000005";
let db: PGlite, project: string;
const otherProject = "20000000-0000-4000-8000-000000000001";
const migrationRunner = "education_fixture_migrator";
const functionAcl = [
  ["portal_private.education_actor()", false],
  ["portal_private.education_role(uuid)", false],
  ["portal_private.education_trim(text)", false],
  ["portal_private.education_key(text)", false],
  ["portal_private.education_text_length(text)", false],
  ["portal_private.education_immutable()", false],
  ["portal_private.education_guard_session()", false],
  ["portal_private.education_guard_journal()", false],
  ["portal_private.education_integer(jsonb,integer,integer)", false],
  ["portal_private.education_command(uuid,uuid,uuid,jsonb)", true],
  ["portal_private.education_read(uuid,uuid)", true],
  ["public.portal_education_command(uuid,uuid,uuid,jsonb)", true],
  ["public.portal_education_read(uuid,uuid)", true],
] as const;
function migrationSource(slug: string): string {
  const files = readdirSync("supabase/migrations").filter(file => new RegExp(`^\\d{14}_${slug}\\.sql$`).test(file));
  expect(files, `Exactly one migration must implement ${slug}`).toHaveLength(1);
  return readFileSync(`supabase/migrations/${files[0]}`, "utf8");
}
let fixture = 0;
const sampleInput = (): SessionInput => ({
  program: `가상 교육 ${++fixture}`, academicYear: "2026", date: "2026-11-05",
  periodLabel: "오전 1교시", instructorAlias: "가상 강사", status: "planned",
});
const sampleContent = { activity: "가상 카드 활동", nextPlan: "다음 가상 활동", actualMinutes: 40 };
async function asUser<T>(actor: string, sql: string, params: unknown[] = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  try { return await db.query<T>(sql, params); }
  finally { await db.exec("reset role"); }
}
async function command(actor: string, value: unknown, requestId = randomUUID(), projectId = project) {
  const result = await asUser<{ result: unknown }>(actor,
    "select public.portal_education_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) as result",
    [projectId, requestId, actor || null, JSON.stringify(value)]);
  return parseEducationCloudReceipt(result.rows[0].result);
}
async function read(actor = developer, projectId = project) {
  const result = await asUser<{ result: unknown }>(actor,
    "select public.portal_education_read($1::uuid,$2::uuid) as result", [projectId, actor || null]);
  return parseEducationCloudSnapshot(result.rows[0].result);
}
async function create(actor = developer, input = sampleInput(), projectId = project) {
  return command(actor, { type: "createSession", input }, randomUUID(), projectId);
}
function save(session: EducationCloudReceipt, revision: number | null = null, content = sampleContent): EducationCloudCommand {
  return { type: "saveJournal", sessionId: session.sessionId, expectedSessionRevision: session.sessionRevision, expectedJournalRevision: revision, content };
}
function transition(session: EducationCloudReceipt, type: "submitJournal" | "returnJournal" | "finalizeJournal", reason = ""): EducationCloudCommand {
  const fields = { sessionId: session.sessionId, expectedSessionRevision: session.sessionRevision, expectedJournalRevision: session.journalRevision!, expectedContentVersion: session.contentVersion! };
  return type === "submitJournal" ? { type, ...fields } : { type, ...fields, reason };
}
const code = (value: Promise<unknown>, expected: string) => expect(value).rejects.toMatchObject({ code: expected });
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create role ${migrationRunner} nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to ${migrationRunner};
    alter schema public owner to ${migrationRunner};
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated,${migrationRunner};
    grant references on auth.users to ${migrationRunner};
    create function public.rls_auto_enable() returns event_trigger language plpgsql as $$ begin return; end; $$;
    alter function public.rls_auto_enable() owner to ${migrationRunner};
    set createrole_self_grant='';
    set role ${migrationRunner};
  `);
  for (const migration of ["collaboration_portal", "restrict_auto_rls_function_execution", "education_shared_dev", "education_fk_indexes"]) {
    await db.exec(migrationSource(migration));
  }
  // Preserve the already-applied migration unchanged and reproduce the discovered defect:
  // after ALTER OWNER, a NOINHERIT creator's REVOKE ran without the owner's privileges.
  expect((await db.query<{ role: string }>("select current_user as role")).rows[0].role).toBe(migrationRunner);
  for (const [signature] of functionAcl) {
    expect((await db.query<{ allowed: boolean }>("select has_function_privilege('anon',$1,'EXECUTE') as allowed", [signature])).rows[0].allowed).toBe(true);
  }
  await db.exec(migrationSource("education_function_acl"));
  expect((await db.query<{ role: string }>("select current_user as role")).rows[0].role).toBe(migrationRunner);
  await db.exec("reset role");
  project = (await db.query<{ id: string }>("select id from public.portal_projects")).rows[0].id;
  await db.query("insert into auth.users(id) select unnest($1::uuid[])", [[reviewer, developer, coordinator, outsider, otherCoordinator]]);
  await db.query("insert into public.portal_projects(id,name) values($1,'가상 독립 프로젝트')", [otherProject]);
  await db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'reviewer'),($1,$3,'developer'),($1,$4,'coordinator'),($5,$6,'coordinator')", [project, reviewer, developer, coordinator, otherProject, otherCoordinator]);
}, 30000);
afterAll(async () => { await db?.close(); });

it("corrects effective and direct function ACLs as the actual owner without changing applied history or leaving SET privileges", async () => {
  const catalog = await db.query<{ signature: string }>(`
    select p.oid::regprocedure::text as signature from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='portal_private' and p.proname like 'education_%')
       or (n.nspname='public' and p.proname in ('portal_education_command','portal_education_read'))
  `);
  expect(catalog.rows).toHaveLength(13);
  for (const [signature, authenticated] of functionAcl) {
    const result = await db.query<{ anon: boolean; authenticated: boolean; service: boolean; auth_grant: boolean; public_grants: number; acl_count: number; unexpected_acl: number; owner: string }>(`
      select has_function_privilege('anon',p.oid,'EXECUTE') as anon,
        has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
        has_function_privilege('service_role',p.oid,'EXECUTE') as service,
        has_function_privilege('authenticated',p.oid,'EXECUTE WITH GRANT OPTION') as auth_grant,
        (select count(*)::integer from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0) as public_grants,
        (select count(*)::integer from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))) as acl_count,
        (select count(*)::integer from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          where a.grantor<>p.proowner or a.privilege_type<>'EXECUTE' or a.is_grantable
             or not(a.grantee=p.proowner or (a.grantee='authenticated'::regrole and $2::boolean))) as unexpected_acl,
        pg_get_userbyid(p.proowner) as owner
      from pg_proc p where p.oid=$1::regprocedure
    `, [signature, authenticated]);
    expect(result.rows[0], signature).toEqual({ anon: false, authenticated, service: false, auth_grant: false, public_grants: 0, acl_count: authenticated ? 2 : 1, unexpected_acl: 0, owner: "portal_education_executor" });
  }
  const membership = await db.query<{ inheriting: boolean; can_set: boolean }>(`
    select coalesce(bool_or(inherit_option),false) as inheriting,coalesce(bool_or(set_option),false) as can_set
    from pg_auth_members where roleid='portal_education_executor'::regrole and member=$1::regrole
  `, [migrationRunner]);
  expect(membership.rows[0]).toEqual({ inheriting: false, can_set: false });
  // Function-ACL denial is checked separately from the RPC body's auth/membership rejection.
  await db.exec("set role anon");
  try { await expect(db.query("select public.portal_education_read($1::uuid,$2::uuid)", [project, developer])).rejects.toMatchObject({ code: "42501", message: expect.stringContaining("permission denied for function") }); }
  finally { await db.exec("reset role"); }
});

it("uses a non-login non-bypass executor, RLS, fixed function search paths and RPC-only client grants", async () => {
  expect((await db.query("select rolcanlogin,rolsuper,rolbypassrls,rolinherit from pg_roles where rolname='portal_education_executor'")).rows[0]).toEqual({ rolcanlogin: false, rolsuper: false, rolbypassrls: false, rolinherit: false });
  expect((await db.query("select has_schema_privilege('portal_education_executor','auth','usage') as auth_usage,has_schema_privilege('portal_education_executor','public','create') as public_create,has_schema_privilege('portal_education_executor','portal_private','create') as private_create")).rows[0]).toEqual({ auth_usage: false, public_create: false, private_create: false });
  expect((await db.query("select prosqlbody is not null as bound from pg_proc where pronamespace='portal_private'::regnamespace and proname='education_actor'")).rows[0]).toEqual({ bound: true });
  const tables = await db.query<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where relname like 'portal_education_%' and relkind='r'");
  expect(tables.rows).toHaveLength(5);
  expect(tables.rows.every(v => v.relrowsecurity)).toBe(true);
  const functions = await db.query<{ owner: string; prosecdef: boolean; proconfig: string[] }>("select pg_get_userbyid(proowner) as owner,prosecdef,proconfig from pg_proc where proname in ('portal_education_command','portal_education_read')");
  expect(functions.rows).toHaveLength(2);
  for (const fn of functions.rows) {
    expect(fn.owner).toBe("portal_education_executor"); expect(fn.prosecdef).toBe(false);
    expect(fn.proconfig).toContain('search_path=""');
  }
  const privileged = await db.query<{ owner: string; prosecdef: boolean; proconfig: string[] }>("select pg_get_userbyid(proowner) as owner,prosecdef,proconfig from pg_proc where pronamespace='portal_private'::regnamespace and proname in ('education_command','education_read')");
  expect(privileged.rows).toHaveLength(2);
  for (const fn of privileged.rows) {
    expect(fn.owner).toBe("portal_education_executor"); expect(fn.prosecdef).toBe(true);
    expect(fn.proconfig).toEqual(expect.arrayContaining(['search_path=""', 'row_security=on']));
  }
  for (const table of ["sessions", "journals", "versions", "events", "receipts"]) {
    for (const privilege of ["select", "insert", "update", "delete"]) {
      expect((await db.query<{ allowed: boolean }>("select has_table_privilege('authenticated',$1,$2) as allowed", [`public.portal_education_${table}`, privilege])).rows[0].allowed).toBe(false);
    }
  }
  await code(asUser(developer, "select portal_private.education_role($1::uuid)", [project]), "42501");
  await code(asUser(developer, "update public.portal_education_sessions set status='cancelled'"), "42501");
});
it("denies anonymous, missing claims, nonmembers, cross-project access and user_metadata promotion", async () => {
  await code(read(outsider), "42501");
  await code(read(""), "42501");
  await code(create(outsider), "42501");
  await db.exec("set role anon");
  try { await code(db.query("select public.portal_education_read($1::uuid,$2::uuid)", [project, developer]), "42501"); }
  finally { await db.exec("reset role"); }
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ user_metadata: { role: "coordinator" } })]);
  await code(create(reviewer), "42501");
  await code(asUser(developer, "select public.portal_education_read($1::uuid,$2::uuid)", [project, reviewer]), "42501");
  await code(asUser(developer, "select public.portal_education_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb)", [project, randomUUID(), reviewer, JSON.stringify({ type: "createSession", input: sampleInput() })]), "42501");
  await code(read(developer, otherProject), "42501");
  const foreign = await create(otherCoordinator, sampleInput(), otherProject);
  await code(command(developer, save(foreign)), "P0002");
  const absent = { ...foreign, sessionId: randomUUID() };
  await code(command(developer, save(absent)), "P0002");
});
it("returns server UUIDs, actor, time and parser-compatible snapshots without changing the portal fixtures", async () => {
  const original = (await db.query("select * from public.portal_tasks order by id")).rows;
  const result = await create();
  expect(result.actorId).toBe(developer);
  expect(result.sessionRevision).toBe(1);
  expect(result.contentVersion).toBeNull();
  expect(result.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  const saved = await command(developer, save(result));
  const snapshot = await read();
  expect(snapshot.sessions.find(v => v.id === result.sessionId)).toMatchObject({ createdBy: developer, revision: 1, periodLabel: "오전 1교시" });
  expect(snapshot.journals.find(v => v.sessionId === result.sessionId)).toMatchObject({ revision: 1, status: "draft", versions: [{ ...sampleContent, version: 1, templateVersion: "education-dev-1", createdBy: developer }], events: [{ action: "save", sequence: 1, actorId: developer }] });
  expect(saved.journalRevision).toBe(1);
  expect((await db.query("select * from public.portal_tasks order by id")).rows).toEqual(original);
});
it("supports save, submit, reasoned return, corrected resubmission and immutable exact-version finalization", async () => {
  const session = await create();
  const v1 = await command(developer, save(session));
  const submitted = await command(developer, transition(v1, "submitJournal"));
  await code(command(developer, transition(submitted, "returnJournal", "이유")), "42501");
  await code(command(reviewer, save(submitted, submitted.journalRevision)), "42501");
  await code(command(reviewer, transition(submitted, "returnJournal", "  ")), "22023");
  const returned = await command(reviewer, transition(submitted, "returnJournal", "가상 보완 요청"));
  await code(command(developer, transition(returned, "submitJournal")), "40001");
  const v2 = await command(developer, save(returned, returned.journalRevision, { ...sampleContent, activity: "가상 보완 활동" }));
  const submittedAgain = await command(developer, transition(v2, "submitJournal"));
  await code(command(reviewer, { ...transition(submittedAgain, "finalizeJournal"), expectedContentVersion: 1 }), "40001");
  const finalized = await command(reviewer, transition(submittedAgain, "finalizeJournal", "가상 검토 완료"));
  await code(command(developer, save(finalized, finalized.journalRevision)), "40001");
  await code(command(reviewer, transition(finalized, "returnJournal", "이미 확정됨")), "40001");
  const journal = (await read(reviewer)).journals.find(v => v.sessionId === session.sessionId)!;
  expect(journal).toMatchObject({ revision: 6, status: "finalized", submittedVersion: 2, finalizedVersion: 2 });
  expect(journal.versions.map(v => v.activity)).toEqual([sampleContent.activity, "가상 보완 활동"]);
  expect(journal.events.map(v => [v.sequence, v.action, v.version])).toEqual([[1, "save", 1], [2, "submit", 1], [3, "return", 1], [4, "save", 2], [5, "submit", 2], [6, "finalize", 2]]);
  await code(db.query("update public.portal_education_versions set activity='changed' where session_id=$1", [session.sessionId]), "40001");
  await code(db.query("update public.portal_education_receipts set result='{}'::jsonb where result->>'sessionId'=$1", [session.sessionId]), "40001");
  await code(db.query("delete from public.portal_education_events where session_id=$1", [session.sessionId]), "40001");
  await code(db.query("update public.portal_education_journals set revision=revision+1,status='draft' where session_id=$1", [session.sessionId]), "40001");
});
it("coordinator can complete every operation and reviewer cannot create or change session status", async () => {
  const session = await create(coordinator);
  await code(command(reviewer, { type: "setSessionStatus", sessionId: session.sessionId, expectedSessionRevision: 1, status: "cancelled" }), "42501");
  let receipt = await command(coordinator, save(session));
  receipt = await command(coordinator, transition(receipt, "submitJournal"));
  receipt = await command(coordinator, transition(receipt, "returnJournal", "가상 수정"));
  receipt = await command(coordinator, save(receipt, receipt.journalRevision));
  receipt = await command(coordinator, transition(receipt, "submitJournal"));
  receipt = await command(coordinator, transition(receipt, "finalizeJournal"));
  expect(receipt.journalRevision).toBe(6);
});
it("allows incomplete drafts, rejects incomplete submission and rolls failed saves back without head/event/receipt residue", async () => {
  const session = await create();
  const incomplete = await command(developer, save(session, null, { activity: "  ", nextPlan: "", actualMinutes: 0 }));
  await code(command(developer, transition(incomplete, "submitJournal")), "22023");
  const blank = await create(); const badRequest = randomUUID();
  await code(command(developer, { ...save(blank), content: { ...sampleContent, actualMinutes: 721 } }, badRequest), "22023");
  expect((await db.query("select session_id from public.portal_education_journals where session_id=$1", [blank.sessionId])).rows).toHaveLength(0);
  expect((await db.query("select request_id from public.portal_education_receipts where request_id=$1", [badRequest])).rows).toHaveLength(0);
  expect((await db.query("select session_id from public.portal_education_events where session_id=$1", [blank.sessionId])).rows).toHaveLength(0);
  // A failure after writing the head/version must also roll the entire command back.
  await db.exec("create function public.education_test_fail_event() returns trigger language plpgsql as $$ begin raise exception using errcode='22023',message='fabricated event failure'; end $$; create trigger education_test_fail_event before insert on public.portal_education_events for each row execute function public.education_test_fail_event();");
  try { await code(command(developer, save(blank), badRequest), "22023"); }
  finally { await db.exec("drop trigger education_test_fail_event on public.portal_education_events; drop function public.education_test_fail_event();"); }
  for (const table of ["journals", "versions", "events"]) expect((await db.query(`select session_id from public.portal_education_${table} where session_id=$1`, [blank.sessionId])).rows).toHaveLength(0);
  expect((await db.query("select request_id from public.portal_education_receipts where request_id=$1", [badRequest])).rows).toHaveLength(0);
  expect((await command(developer, save(blank), badRequest)).journalRevision).toBe(1);
});
it("rejects stale session, head and content snapshots while replaying the original receipt without duplicating history", async () => {
  const session = await create(); const requestId = randomUUID(); const input = save(session);
  const first = await command(developer, input, requestId);
  const second = await command(developer, save(first, first.journalRevision));
  expect(await command(developer, input, requestId)).toEqual(first);
  await code(command(developer, { ...input, content: { ...sampleContent, activity: "다른 입력" } }, requestId), "23505");
  await code(command(developer, input), "40001");
  await code(command(developer, save(first, first.journalRevision)), "40001");
  await code(command(developer, { ...transition(second, "submitJournal"), expectedContentVersion: 1 }), "40001");
  const cancelled = await command(developer, { type: "setSessionStatus", sessionId: second.sessionId, expectedSessionRevision: 1, status: "cancelled" });
  const restored = await command(developer, { type: "setSessionStatus", sessionId: second.sessionId, expectedSessionRevision: cancelled.sessionRevision, status: "planned" });
  expect(restored.sessionRevision).toBe(3);
  await code(command(developer, save(second, second.journalRevision)), "40001");
  const journal = (await read()).journals.find(v => v.sessionId === session.sessionId)!;
  expect(journal.versions).toHaveLength(2); expect(journal.events).toHaveLength(2);
});
it("marks cancelled schedules distinctly, preserves old draft history and prevents cancellation of submitted/finalized journals", async () => {
  const input = sampleInput(); const cancelled = await create(developer, { ...input, status: "cancelled" });
  await code(command(developer, save(cancelled)), "40001");
  const session = await create(); const draft = await command(developer, save(session));
  const stopped = await command(developer, { type: "setSessionStatus", sessionId: session.sessionId, expectedSessionRevision: 1, status: "cancelled" });
  expect((await read()).journals.find(v => v.sessionId === session.sessionId)?.status).toBe("draft");
  await code(command(developer, save(stopped, draft.journalRevision)), "40001");
  const resumed = await command(developer, { type: "setSessionStatus", sessionId: session.sessionId, expectedSessionRevision: 2, status: "planned" });
  const submitted = await command(developer, transition({ ...draft, sessionRevision: resumed.sessionRevision }, "submitJournal"));
  await code(command(developer, { type: "setSessionStatus", sessionId: session.sessionId, expectedSessionRevision: 3, status: "cancelled" }), "40001");
  await command(reviewer, transition(submitted, "finalizeJournal"));
  await code(command(developer, { type: "setSessionStatus", sessionId: session.sessionId, expectedSessionRevision: 3, status: "cancelled" }), "40001");
});
it("validates strict keys, real dates, bounds and server-owned identity while allowing distinct periods and blocking NFKC duplicates", async () => {
  const input = sampleInput();
  for (const bad of [{ ...input, date: "2026-02-30" }, { ...input, program: " " }, { ...input, periodLabel: "x".repeat(41) }, { ...input, program: "😀".repeat(41) }, { ...input, academicYear: "1899" }, { ...input, createdBy: outsider }]) {
    await code(command(developer, { type: "createSession", input: bad }), "22023");
  }
  const session = await create(developer, { ...input, periodLabel: "교시 Ａ" });
  await code(command(developer, { type: "createSession", input: { ...input, periodLabel: "교시 A" } }), "23505");
  await create(developer, { ...input, periodLabel: "교시 B" });
  await code(command(developer, { ...save(session), actorId: outsider }), "22023");
  await code(command(developer, { ...save(session), expectedJournalRevision: 0 }), "22023");
  await code(command(developer, { ...save(session), content: { ...sampleContent, actualMinutes: 1.5 } }), "22023");
  const draft = await command(developer, save(session));
  await code(command(developer, { ...transition(draft, "submitJournal"), reason: "forbidden" }), "22023");
});

it("accepts the database-authoritative Unicode session identity without rejecting a valid whole snapshot", async () => {
  const input = sampleInput();
  await create(developer, { ...input, program: "ΟΣ", periodLabel: input.program });
  await create(developer, { ...input, program: "ος", periodLabel: input.program });
  // JS contextual final sigma folds these together, PostgreSQL lower does not.
  // The cloud parser must preserve server UUIDs and validate history, without re-deduplicating by JS locale.
  const snapshot = await read();
  expect(snapshot.sessions.filter(session => session.periodLabel === input.program).map(session => session.program).sort()).toEqual(["ΟΣ", "ος"].sort());
});

it("rechecks current membership and operation role before replaying an otherwise valid receipt", async () => {
  const requestId = randomUUID(); const cmd = { type: "createSession", input: sampleInput() };
  await command(developer, cmd, requestId);
  await db.query("update public.portal_memberships set role='reviewer' where project_id=$1 and user_id=$2", [project, developer]);
  try { await code(command(developer, cmd, requestId), "42501"); }
  finally { await db.query("update public.portal_memberships set role='developer' where project_id=$1 and user_id=$2", [project, developer]); }
  await db.query("delete from public.portal_memberships where project_id=$1 and user_id=$2", [project, developer]);
  try { await code(command(developer, cmd, requestId), "42501"); await code(read(developer), "42501"); }
  finally { await db.query("insert into public.portal_memberships values($1,$2,'developer')", [project, developer]); }
});

it("bounds DEV session and immutable-version history without silently truncating the snapshot", async () => {
  const cappedProject = randomUUID();
  await db.query("insert into public.portal_projects values($1,'가상 한도 검증')", [cappedProject]);
  await db.query("insert into public.portal_memberships values($1,$2,'developer')", [cappedProject, developer]);
  // Seed fabricated schedules directly as fixture setup; all tested writes still go through the RPC.
  await db.query(`insert into public.portal_education_sessions(project_id,program,academic_year,session_date,period_label,instructor_alias,status,created_by)
    select $1,'가상 한도 '||n,'2026','2026-11-05','오전 1교시','가상 강사','planned',$2 from generate_series(1,200) n`, [cappedProject, developer]);
  await code(create(developer, sampleInput(), cappedProject), "22023");
  expect((await read(developer, cappedProject)).sessions).toHaveLength(200);
  const session = await create(); let journal = await command(developer, save(session));
  for (let version = 2; version <= 100; version++) journal = await command(developer, save(journal, journal.journalRevision));
  await code(command(developer, save(journal, journal.journalRevision)), "22023");
  const snapshot = await read();
  const full = snapshot.journals.find(value => value.sessionId === session.sessionId)!;
  expect(full.versions).toHaveLength(100); expect(full.events).toHaveLength(100);
});

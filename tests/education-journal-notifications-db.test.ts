import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { JournalCommand, JournalSnapshot } from "../src/journal-model";
import { admin, asActor, db, openAccountLinkDatabase, other, project } from "./account-link-db-fixture";

const teacher = randomUUID(), peer = randomUUID(), worker = randomUUID(), lead = randomUUID(), deputy = randomUUID();
const substitute = randomUUID(), office = randomUUID(), volunteer = randomUUID(), another = randomUUID();
const instructor = randomUUID(), second = randomUUID(), program = randomUUID();
const denied = { code: "42501" };
const base = { programId: program, instructorId: instructor, session: 1, title: "합성 강좌", instructorName: "동명이인" };
type Item = typeof base & { status: "submitted" | "returned"; at: string | null };
type Feed = { projectId: string; actorId: string; items: Item[] };
const feed = (actor: string, scope = project, expected = actor) => asActor<Feed>(actor,
  "select public.portal_journal_notifications(p_project_id=>$1,p_expected_actor_id=>$2) result", [scope, expected]);
const items = async (actor: string) => (await feed(actor)).items;

const snapshot = (actor: string) =>
  asActor<JournalSnapshot>(actor, "select public.portal_journal_snapshot($1,$2) result", [project, actor]);
const overview = (actor: string, scope = project, expected = actor) =>
  asActor<Pick<JournalSnapshot, "instructors" | "programs" | "journals">>(actor,
    "select public.portal_journal_overview(p_project_id=>$1,p_expected_actor_id=>$2) result", [scope, expected]);
const setManager = (actor: string, manager: string | null, revision: number | null,
    person: string = instructor, scope = project, expected = actor) =>
  asActor<JournalSnapshot>(actor, `select public.portal_journal_assign_manager(
    p_project_id=>$1,p_expected_actor_id=>$2,p_instructor_id=>$3,p_manager_id=>$4,p_expected_revision=>$5) result`,
    [scope, expected, person, manager, revision]);
const assigned = (data: JournalSnapshot, person: string = instructor) => data.instructors.find(row => row.id === person);
const grantJournal = (actor: string, enabled: boolean) => db.query(
  "select portal_private.role_page_store_personal_v3($1,$2,$3,'staff',$4,$4)", [project, actor, admin, enabled ? ["education-journal"] : []]);
const suspend = (actor: string, suspended: boolean) => db.query(
  "update public.portal_access_accounts set status=$3 where project_id=$1 and user_id=$2", [project, actor, suspended ? "suspended" : "active"]);

async function command(actor: string, type: JournalCommand["type"], expectedRevision: number, session = 1,
    id: string = randomUUID(), programId: string = program) {
  const input = {
    type, expectedRevision, session, programId, instructorId: programId === program ? instructor : second, programRevision: 3, assignmentRevision: 2,
    ...(type === "save" ? { topic: "비공개 주제", content: "비공개 본문", photos: [null, null] } : {}),
    ...(type === "return" ? { reason: "비공개 사유" } : {}),
  };
  const view = await asActor<JournalSnapshot>(actor, "select public.portal_journal_command($1,$2,$3,$4) result",
    [project, actor, id, input]);
  return view.journals.find(row => row.programId === programId && row.session === session)!;
}

let historical: { at: string; list: Item[] };
beforeAll(async () => {
  await openAccountLinkDatabase(["account_auto_link", "attendance_ledger", "attendance_today_count", "attendance_rpc_ownership"]);
  await db.exec("set session authorization account_migrator");
  await db.exec("create function storage.allow_only_operation(op text) returns boolean language sql stable as $$select false$$");
  await db.exec(readFileSync("supabase/migrations/20261224012000_education_journal_workflow.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261224031600_journal_photo_authenticated_info.sql", "utf8"));
  await db.exec("set session authorization postgres");
  for (const id of [instructor, second]) {
    await db.query(`insert into public.portal_people_records(project_id,id,kind,data,revision,updated_by)
      values ($1,$2,'instructor',$3,1,$4)`, [project, id, { name: base.instructorName, status: "active" }, admin]);
  }
  for (const [id, person, name] of [
    [teacher, instructor, "강사1"], [peer, second, "강사2"], [worker, null, "교육 담당"], [lead, null, "교육팀장"],
    [deputy, null, "부원장"], [substitute, null, "일반 직원"], [office, null, "행정 담당"], [volunteer, null, "자원봉사자"],
  ]) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [id, id + "@example.invalid"]);
    await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
      values($1,$2,$5,case when $3::uuid is null then 'staff' else 'instructor' end,'active',$3,
        case when $3 is null then portal_private.access_signup_permissions('education') else portal_private.access_teacher_defaults() end,1,$4)`,
      [project, id, person, admin, name]);
  }
  await db.query(`insert into public.portal_role_page_assignments(project_id,user_id,role,updated_by)
    values($1,$2,'education-lead',$4),($1,$3,'deputy',$4),($1,$5,'staff',$4),($1,$6,'admin',$4),($1,$7,'deputy',$4)`,
    [project, lead, deputy, admin, substitute, office, volunteer]);
  // Even a stale deputy assignment must not override an approved volunteer's identity.
  await db.query(`insert into public.portal_access_link_requests(id,project_id,user_id,name,phone,status,revision,signup_kind)
    values($1,$2,$3,'합성 자원봉사자','00000000000','approved',1,'volunteer')`, [randomUUID(), project, volunteer]);
  await grantJournal(substitute, true);
  for (const [id, person] of [[program, instructor], [another, second]]) {
    await db.query("insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by) values ($1,'program',$2,$3,3,$4)",
      [project, id, {
        title: base.title, category: "미술", sourceId: null, academicYear: 2025, semester: 1, active: true,
        weekday: 1, startTime: "10:00", endTime: "11:00", room: "강의실", capacity: 10, instructorName: "옛 이름",
        scheduleMode: "specific_dates", sessionDates: ["2001-01-01", "2001-01-08"], notes: "내부 메모",
      }, admin]);
    await db.query(`insert into public.portal_people_assignments(project_id,program_id,instructor_id,revision,notes,updated_by)
      values($1,$2,$3,2,'',$4)`, [project, id, person, admin]);
  }

  // Existing returned work may already have a newer autosave.
  await command(teacher, "save", 0);
  await command(teacher, "submit", 1);
  const previous = await command(lead, "return", 2);
  await command(teacher, "save", 3);
  await db.exec("set session authorization account_migrator");
  await db.exec(readFileSync("supabase/migrations/20261224050000_education_journal_notifications.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261224060000_education_journal_managers.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261224060100_education_journal_overview.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261224070000_journal_flex_and_statistics.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261224080000_journal_operator_duty.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261224090000_journal_save_submit.sql", "utf8"));
  await db.exec("set session authorization postgres");
  historical = { at: previous.updatedAt, list: await items(teacher) };
}, 90_000);
beforeEach(async () => { await db.exec("truncate portal_private.journal_lessons,portal_private.journal_events,portal_private.journal_manager_assignments,portal_private.journal_flex_entries"); });
afterAll(async () => db?.close());

it("backfills the actual return event even if a later save retained the returned status", () => {
  expect(historical.list).toEqual([{ ...base, status: "returned", at: historical.at }]);
});

it("limits the candidate directory and assignment changes to authorized coordinators", async () => {
  const initial = await snapshot(admin);
  const managers = [
    { id: worker, name: "교육 담당", role: "education" }, { id: lead, name: "교육팀장", role: "education-lead" },
    { id: substitute, name: "일반 직원", role: "staff" }, { id: office, name: "행정 담당", role: "admin" },
  ];
  expect(initial).toMatchObject({ canAssignManagers: true, managers: expect.arrayContaining(managers) });
  expect(initial.managers).toHaveLength(4);
  expect(assigned(initial)).toMatchObject({ managerId: null, managerName: null, managerRevision: 0, managerUnavailable: false });
  expect(await snapshot(worker)).toMatchObject({ canAssignManagers: false, managers: [] });
  for (const actor of [worker, office, substitute, teacher, volunteer, deputy]) {
    await expect(setManager(actor, worker, 0)).rejects.toMatchObject(denied);
  }
  for (const candidate of [teacher, peer, admin, deputy, volunteer, randomUUID()]) {
    await expect(setManager(admin, candidate, 0)).rejects.toMatchObject(denied);
  }
  await expect(setManager(admin, worker, 0, randomUUID())).rejects.toMatchObject(denied);
  await expect(setManager(admin, worker, 0, instructor, other)).rejects.toMatchObject(denied);
  await expect(setManager(worker, worker, 0, instructor, project, admin)).rejects.toMatchObject(denied);
  for (const revision of [-1, null]) await expect(setManager(admin, worker, revision)).rejects.toMatchObject({ code: "22023" });
  const change = await setManager(lead, worker, 0);
  expect(assigned(change)).toMatchObject({ managerId: worker, managerName: "교육 담당", managerRevision: 1, managerUnavailable: false });
  expect(assigned(change, second)).toMatchObject({ managerId: null, managerRevision: 0 });
  const own = await snapshot(teacher);
  expect(own).toMatchObject({ canAssignManagers: false, managers: [] });
  expect(own.instructors).toEqual([{ id: instructor, name: base.instructorName, linked: true }]);
  expect(JSON.stringify(own)).not.toContain(worker);
  expect(assigned(await setManager(admin, worker, 1))).toMatchObject({ managerRevision: 1 });
  await expect(setManager(admin, office, 0)).rejects.toMatchObject({ code: "40001" });
  await grantJournal(deputy, true);
  try {
    expect(assigned(await setManager(deputy, office, 1))).toMatchObject({ managerId: office, managerRevision: 2 });
    await expect(setManager(deputy, deputy, 2)).rejects.toMatchObject(denied);
  } finally { await grantJournal(deputy, false); }
  expect(assigned(await setManager(admin, null, 2))).toMatchObject({ managerId: null, managerName: null, managerRevision: 3, managerUnavailable: false });
  await expect(setManager(lead, worker, 2)).rejects.toMatchObject({ code: "40001" });
  expect((await db.query("select revision,manager_id,assigned_by from portal_private.journal_manager_assignments order by revision")).rows)
    .toEqual([{ revision: 1, manager_id: worker, assigned_by: lead }, { revision: 2, manager_id: office, assigned_by: deputy },
      { revision: 3, manager_id: null, assigned_by: admin }]);
});

it("limits pending notices to the current named manager and transfers open work without copying private data", async () => {
  await command(teacher, "save", 0);
  const first = await command(teacher, "submit", 1);
  await command(teacher, "save", 0, 2);
  const last = await command(teacher, "submit", 1, 2);
  const expected = [
    { ...base, session: 2, status: "submitted", at: last.submittedAt },
    { ...base, status: "submitted", at: first.submittedAt },
  ];
  await expect(feed(deputy)).rejects.toMatchObject(denied);
  for (const actor of [teacher, peer, worker, lead, admin]) expect(await items(actor)).toEqual([]);
  await setManager(admin, worker, 0);
  expect(await feed(worker)).toEqual({ projectId: project, actorId: worker, items: expected });
  for (const actor of [lead, admin, substitute]) expect(await items(actor)).toEqual([]);
  await setManager(lead, substitute, 1);
  expect(await items(worker)).toEqual([]);
  await expect(command(worker, "return", 2)).rejects.toMatchObject(denied);
  expect(await items(substitute)).toEqual(expected);
  await command(substitute, "review", 2, 2);
  expect(await items(substitute)).toEqual([expected[1]]);
  await expect(command(substitute, "approve", 3, 2)).rejects.toMatchObject(denied);
  await command(admin, "approve", 3, 2);
  await setManager(admin, null, 2);
  expect(await items(substitute)).toEqual([]);
  await expect(command(substitute, "review", 2)).rejects.toMatchObject(denied);
  await command(lead, "review", 2);
});

it("separates same-name instructors and checks each lesson when delegated staff review or return it", async () => {
  await setManager(admin, worker, 0);
  await setManager(admin, office, 0, second);
  await command(teacher, "save", 0);
  await command(teacher, "submit", 1);
  await command(peer, "save", 0, 1, undefined, another);
  await command(peer, "submit", 1, 1, undefined, another);
  const view = await snapshot(worker);
  expect(view).not.toHaveProperty("assignedInstructors");
  expect(view.programs.find(p => p.id === program)?.assignedToMe).toBe(true);
  expect(view.programs.find(p => p.id === another)?.assignedToMe).toBe(false);
  expect(view).not.toHaveProperty("reviewAll");
  expect(view).toMatchObject({ canReview: true, canApprove: false, canAssignManagers: false });
  expect(view.journals.find(row => row.programId === program)).toMatchObject({ canReview: true });
  expect(view.journals.find(row => row.programId === another)).toMatchObject({ canReview: false });
  expect(await items(worker)).toMatchObject([{ programId: program, instructorId: instructor }]);
  expect(await items(office)).toMatchObject([{ programId: another, instructorId: second }]);
  for (const type of ["review", "return"] as const) {
    await expect(command(worker, type, 2, 1, undefined, another)).rejects.toMatchObject(denied);
    await expect(command(office, type, 2)).rejects.toMatchObject(denied);
  }
  await command(worker, "return", 2);
  expect(await items(worker)).toEqual([]);
  expect(await items(teacher)).toMatchObject([{ status: "returned", instructorId: instructor }]);
  expect(await items(peer)).toEqual([]);
  await command(office, "review", 2, 1, undefined, another);
  expect(await items(office)).toEqual([]);
});

it("rechecks manager eligibility, page grants and instructor directory access at action time", async () => {
  await setManager(admin, substitute, 0);
  await command(teacher, "save", 0);
  await command(teacher, "submit", 1);
  const unavailable = async () => {
    const view = await snapshot(admin);
    expect(assigned(view)).toMatchObject({ managerId: null, managerName: null, managerRevision: 1, managerUnavailable: true });
    expect(view.managers).not.toContainEqual(expect.objectContaining({ id: substitute }));
    await expect(setManager(admin, substitute, 0, second)).rejects.toMatchObject(denied);
    await expect(feed(substitute)).rejects.toMatchObject(denied);
    await expect(command(substitute, "return", 2)).rejects.toMatchObject(denied);
  };
  await suspend(substitute, true);
  try { await unavailable(); } finally { await suspend(substitute, false); }
  await grantJournal(substitute, false);
  try { await unavailable(); } finally { await grantJournal(substitute, true); }
  expect(await items(substitute)).toHaveLength(1);
  const enable = (value: boolean) => db.query(`update public.portal_access_accounts
    set permissions=jsonb_set(permissions,'{instructors,read}',to_jsonb($3::boolean)) where project_id=$1 and user_id=$2`,
    [project, lead, value]);
  await enable(false);
  try {
    expect(await snapshot(lead)).toMatchObject({ canAssignManagers: false, managers: [] });
    await expect(setManager(lead, null, 1)).rejects.toMatchObject(denied);
    await command(lead, "review", 2);
  } finally { await enable(true); }
});

it("keeps a single return time through replay and edits, then replaces it on resubmission and a new return", async () => {
  await setManager(admin, lead, 0);
  await command(teacher, "save", 0);
  const first = await command(teacher, "submit", 1);
  const request = randomUUID();
  const returned = await command(lead, "return", 2, 1, request);
  const expected = [{ ...base, status: "returned", at: returned.updatedAt }];
  expect(await items(teacher)).toEqual(expected);
  for (const actor of [admin, lead, worker, peer]) expect(await items(actor)).toEqual([]);
  await command(teacher, "save", 3);
  await command(lead, "return", 2, 1, request);
  expect(await items(teacher)).toEqual(expected);
  const next = await command(teacher, "submit", 4);
  expect(next.submittedAt).not.toBe(first.submittedAt);
  expect(await items(teacher)).toEqual([]);
  expect(await items(lead)).toEqual([{ ...base, status: "submitted", at: next.submittedAt }]);
  await command(lead, "review", 5);
  const revised = await command(admin, "return", 6);
  expect(revised.updatedAt).not.toBe(returned.updatedAt);
  expect(await items(teacher)).toEqual([{ ...base, status: "returned", at: revised.updatedAt }]);
});

it("excludes both staff author and submitter while preserving a permitted deputy review and instructor return", async () => {
  await setManager(admin, worker, 0);
  await command(worker, "save", 0);
  await command(lead, "submit", 1);
  await command(lead, "save", 0, 2);
  await command(worker, "submit", 1, 2);
  for (const actor of [worker, lead]) {
    expect(await items(actor)).toEqual([]);
    expect((await snapshot(actor)).journals).toMatchObject([{ canReview: false }, { canReview: false }]);
    for (const lesson of [1, 2]) await expect(command(actor, "review", 2, lesson)).rejects.toMatchObject(denied);
  }
  await setManager(admin, lead, 1);
  expect(await items(lead)).toEqual([]);
  await grantJournal(deputy, true);
  try {
    expect(await items(deputy)).toEqual([]);
    await command(deputy, "return", 2);
  } finally { await grantJournal(deputy, false); }
  await expect(feed(deputy)).rejects.toMatchObject(denied);
  expect(await items(teacher)).toHaveLength(1);
  expect(await items(lead)).toEqual([]);
  expect(await items(peer)).toEqual([]);
});

it("rechecks the institution, actor, active permissions and current assignment on every read", async () => {
  await setManager(admin, lead, 0);
  await command(teacher, "save", 0);
  await command(teacher, "submit", 1);
  await expect(feed(worker, project, lead)).rejects.toMatchObject(denied);
  await expect(feed(teacher, other)).rejects.toMatchObject(denied);
  expect(await items(lead)).toHaveLength(1);
  expect((await feed(admin, other)).items).toEqual([]);
  await command(lead, "return", 2);
  await suspend(teacher, true);
  try { await expect(feed(teacher)).rejects.toMatchObject(denied); }
  finally { await suspend(teacher, false); }
  const assign = (person: string) => db.query(
    "update public.portal_people_assignments set instructor_id=$3 where project_id=$1 and program_id=$2", [project, program, person]);
  await assign(second);
  try {
    expect(await items(teacher)).toEqual([]);
    expect(await items(peer)).toEqual([]);
  } finally { await assign(instructor); }
  expect(await items(teacher)).toHaveLength(1);
});

it("projects institution-wide progress to the director and default deputy without granting journal or file access", async () => {
  await setManager(admin, worker, 0);
  await command(teacher, "save", 0);
  await command(teacher, "submit", 1);
  await command(worker, "return", 2);
  await command(peer, "save", 0, 1, undefined, another);
  const submitted = await command(peer, "submit", 1, 1, undefined, another);
  for (const actor of [admin, deputy]) {
    const view = await overview(actor);
    expect(view).toMatchObject({ projectId: project, actorId: actor, overviewOnly: true,
      canManage: false, canReview: false, canApprove: false });
    expect(view).toMatchObject({ canAssignManagers: false });
    expect(view).not.toHaveProperty("managers");
    expect(view.programs).toHaveLength(2);
    for (const [id, instructorId] of [[program, instructor], [another, second]]) {
      expect(view.programs.find(row => row.id === id)).toMatchObject({
        instructorId, instructorName: base.instructorName, data: { title: base.title }, canWrite: false,
      });
    }
    expect(view.instructors.find(row => row.id === instructor)).toEqual({ id: instructor, name: base.instructorName, managerName: "교육 담당" });
    for (const record of view.journals) expect(Object.keys(record).sort()).toEqual(
      ["instructorId", "programId", "session", "sessionDate", "status", "submittedAt", "submittedByStaff"]);
    expect(view.journals.find(row => row.programId === program)).toMatchObject({ instructorId: instructor, session: 1, status: "returned" });
    expect(view.journals.find(row => row.programId === another)).toMatchObject({
      instructorId: second, session: 1, status: "submitted", submittedAt: submitted.submittedAt,
    });
    expect(JSON.stringify(view)).not.toMatch(/비공개|내부 메모|@example|"(topic|content|photos|reason|submittedBy|savedBy)":/);
  }
  await expect(snapshot(deputy)).rejects.toMatchObject(denied);
  await expect(command(deputy, "review", 2, 1, undefined, another)).rejects.toMatchObject(denied);
  for (const actor of [teacher, worker, lead, volunteer]) await expect(overview(actor)).rejects.toMatchObject(denied);
  await expect(overview(worker, project, admin)).rejects.toMatchObject(denied);
  await expect(overview(deputy, other)).rejects.toMatchObject(denied);
  expect((await overview(admin, other)).programs).toEqual([]);
});

it("denies the overview to a suspended or explicitly blocked deputy", async () => {
  await suspend(deputy, true);
  try { await expect(overview(deputy)).rejects.toMatchObject(denied); }
  finally { await suspend(deputy, false); }
  const restrict = (value: boolean) => db.query(
    "update public.portal_access_accounts set personal_pages_only=$3 where project_id=$1 and user_id=$2", [project, deputy, value]);
  await restrict(true);
  try {
    await expect(overview(deputy)).rejects.toMatchObject(denied);
    await grantJournal(deputy, true);
    expect(await overview(deputy)).toMatchObject({ overviewOnly: true });
  } finally { await grantJournal(deputy, false); await restrict(false); }
  await db.query(`insert into public.portal_role_page_settings(project_id,policies,blocked_pages,revision,updated_by)
    values($1,'{}','{"deputy":["education-journal"]}',1,$2)`, [project, admin]);
  try { await expect(overview(deputy)).rejects.toMatchObject(denied); }
  finally { await db.query("delete from public.portal_role_page_settings where project_id=$1", [project]); }
});

it.each(["journal_notifications", "journal_assign_manager", "journal_overview", "journal_command", "journal_flex"])(
  "limits %s to authenticated callers with a public invoker and a restricted private owner", async name => {
  const grants = await db.query(`select n.nspname, p.prosecdef, r.rolname, r.rolbypassrls,
      has_function_privilege('anon',p.oid,'execute') as anon,
      has_function_privilege('service_role',p.oid,'execute') as service,
      has_function_privilege('authenticated',p.oid,'execute') as app
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_roles r on r.oid=p.proowner
    where p.proname in ($1,$2) order by n.nspname`, [name, "portal_" + name]);
  const common = { anon: false, service: false, app: true, rolbypassrls: false };
  expect(grants.rows).toMatchObject([
    { ...common, nspname: "portal_private", prosecdef: true, rolname: "portal_foundation_executor" },
    { ...common, nspname: "public", prosecdef: false },
  ]);
});

it("denies direct access to private manager lookups and assignment history", async () => {
  await expect(asActor(admin, "select * from portal_private.journal_manager_current($1)", [project])).rejects.toMatchObject(denied);
  await expect(asActor(admin, "select * from portal_private.journal_manager_candidates($1)", [project])).rejects.toMatchObject(denied);
  await expect(asActor(teacher, "select * from portal_private.journal_lessons", [])).rejects.toMatchObject(denied);
  await expect(asActor(admin, "select * from portal_private.journal_manager_assignments", [])).rejects.toMatchObject(denied);
});

const flex = (actor: string, command: Record<string, unknown> | null = null, expected = actor) =>
  asActor<import("../src/journal-flex-model").FlexSnapshot>(actor,
    "select public.portal_journal_flex($1,$2,$3) result", [project, expected, command]);
const sample = () => ({ id: randomUUID(), type:"save", expectedRevision:0, kind:"특강", title:"특강 수업",
  date:"2026-01-06", startTime:"09:10", endTime:"12:15", topic:"현장 학습", content:"수업일지" });
it("keeps flexible entries separate, author-private until submission and revision-checked", async () => {
  const row = sample();
  const step = (type: string, expectedRevision: number) => ({ id:row.id, type, expectedRevision });
  await expect(flex(teacher,row,peer)).rejects.toMatchObject(denied);
  await expect(flex(teacher,{...row,kind:"교육보조"})).rejects.toMatchObject({code:"22023"});
  const initial = await flex(teacher,row);
  expect(initial).toMatchObject({canReview:false,canWrite:true,items:[{mine:true,status:"draft",startTime:"09:10"}]});
  expect((await flex(peer)).items).toEqual([]);
  expect((await flex(lead)).items).toEqual([]);
  await expect(flex(lead,step("review",1))).rejects.toMatchObject(denied);
  await expect(flex(peer,{...row,expectedRevision:1})).rejects.toMatchObject(denied);
  await expect(flex(teacher,row)).rejects.toMatchObject({code:"40001"});
  await expect(flex(teacher,{...row,id:randomUUID()})).rejects.toMatchObject({code:"23505"});
  await flex(teacher,{...row,expectedRevision:1,endTime:"12:35"});
  await flex(teacher,step("submit",2));
  await expect(flex(teacher,step("review",3))).rejects.toMatchObject(denied);
  expect((await flex(lead)).items).toMatchObject([{mine:false,status:"submitted",endTime:"12:35"}]);
  expect((await flex(worker)).items).toEqual([]);
  expect((await flex(peer)).items).toEqual([]);
  await flex(lead,{...step("return",3),reason:"보완해 주세요"});
  expect((await flex(lead)).items).toEqual([]);
  expect((await flex(teacher)).items[0].reason).toBe("보완해 주세요");
  await flex(teacher,{...row,expectedRevision:4,content:"보완함"});
  await flex(teacher,step("submit",5));
  await flex(admin,step("review",6));
  expect((await flex(teacher)).items[0].status).toBe("reviewed");
  await expect(flex(teacher,{...row,expectedRevision:7})).rejects.toMatchObject({code:"40001"});
  expect((await snapshot(admin)).journals).toEqual([]);
  expect((await overview(admin)).programs[0].data).toMatchObject({category:"미술",endTime:"11:00"});
});
it("limits a volunteer with an explicit journal menu to their own support entries", async () => {
  const allowSupport = (on:boolean) => db.query(
    "select portal_private.role_page_store_personal_v3($1,$2,$3,'volunteer',$4,$4)",[project,volunteer,admin,on ? ["education-journal"] : []]);
  await expect(flex(volunteer)).rejects.toMatchObject(denied);
  await allowSupport(true);
  try {
    const row = sample();
    await expect(flex(volunteer,row)).rejects.toMatchObject({code:"22023"});
    const accepted = await flex(volunteer,{...row,kind:"자원봉사", date:"2099-12-31"});
    expect(accepted).toMatchObject({canReview:false,role:"volunteer",items:[{status:"draft"}]});
    await expect(flex(volunteer,{id:row.id,expectedRevision:1,type:"submit"})).rejects.toMatchObject({code:"22023"});
    await expect(snapshot(volunteer)).rejects.toMatchObject(denied);
    await suspend(volunteer,true);
    await expect(flex(volunteer)).rejects.toMatchObject(denied);
  } finally {await suspend(volunteer,false);await allowSupport(false);}
});

it("requires weekly dates, updates drafts in place, rejects collisions, and allows the next unplanned lesson",async()=>{
  const data = (await db.query<{data:unknown}>("select data from public.portal_operations_records where project_id=$1 and id=$2",[project,program])).rows[0].data;
  const change = (value:unknown) => db.query("update public.portal_operations_records set data=$3 where project_id=$1 and id=$2",[project,program,value]);
  const save = (session: number, sessionDate: string, expectedRevision=0) =>
    asActor<JournalSnapshot>(teacher,"select public.portal_journal_command($1,$2,$3,$4) result",
      [project,teacher,randomUUID(),{type:"save",expectedRevision,session,programId:program,instructorId:instructor,
        programRevision:3,assignmentRevision:2,topic:"수업",content:"내용",photos:[null,null],sessionDate}]);
  await expect(save(1,"2001-01-01")).rejects.toMatchObject({code:"40001"});
  await change({...data as object,sessionDates:[],scheduleMode:"weekly"});
  try {
    await expect(command(teacher,"save",0)).rejects.toMatchObject({code:"22023"});
    await expect(save(1,"2099-03-01")).rejects.toMatchObject({code:"22023"});
    await save(1,"2025-03-03");
    await save(1,"2025-03-04",1);
    await expect(save(2,"2025-03-04")).rejects.toMatchObject({code:"22023"});
    expect((await command(teacher,"submit",2)).sessionDate).toBe("2025-03-04");
    await expect(save(1,"2025-03-05",3)).rejects.toMatchObject({code:"40001"});
    await save(2,"2025-03-10");
    await expect(save(4,"2025-03-24")).rejects.toMatchObject({code:"22023"});
    const next = await save(3,"2025-03-17");
    expect(next.journals.map(j=>j.sessionDate)).toEqual(["2025-03-04","2025-03-10","2025-03-17"]);
    expect((await command(lead,"review",3)).sessionDate).toBe("2025-03-04");
    expect((await snapshot(peer)).journals).toEqual([]);
  } finally { await change(data); }
});

it("keeps operator powers independent of an explicit education lead duty and routes only assigned notices", async () => {
  const op = randomUUID(), directory = randomUUID(), employeeNumber = directory.toUpperCase();
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [op, op + "@example.invalid"]);
  await db.transaction(async tx => {
    await tx.query(`insert into public.portal_operator_records(project_id,user_id,name,status,revision,updated_by)
      values ($1,$2,'fixture@example.invalid','active',1,$3)`, [project, op, admin]);
    await tx.query("insert into public.portal_memberships (project_id,user_id,role) values ($1,$2,'coordinator')", [project, op]);
    await tx.query("insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values ($1,$2,true,$3)", [project, op, admin]);
  });
  await db.query("select portal_private.role_page_store_personal_v3($1,$2,$3,'operator',$4,$4)", [project, op, admin, ["education-journal"]]);
  const data = { name: "합성팀장", phone: "01012345678", email: op + "@example.invalid", employeeNumber,
    status: "active", hireDate: null, position: "교육팀장", department: "교육팀", notes: "" };
  await db.query(`insert into public.portal_staff_directory_records(project_id,id,employee_number,data,updated_by,account_user_id)
    values ($1,$2,$3,$4,$5,$6)`, [project, directory, employeeNumber, JSON.stringify(data), admin, op]);
  const rights = { canManage: true, canReview: true, canApprove: true, canAssignManagers: true };
  expect(await snapshot(op)).toMatchObject(rights);
  expect((await snapshot(admin)).managers?.some(m => m.id === op)).toBe(false);
  await expect(setManager(admin, op, 0)).rejects.toMatchObject(denied);
  await db.query("insert into portal_private.journal_operator_duties(project_id,staff_id,user_id) values ($1,$2,$3)", [project, directory, op]);
  const candidate = { id: op, name: data.name, role: "education-lead" };
  expect((await snapshot(lead)).managers).toContainEqual(candidate);
  expect(await snapshot(op)).toMatchObject(rights);
  await command(teacher, "save", 0);
  await command(teacher, "submit", 1);
  expect(await items(op)).toEqual([]);
  const assignedView = await setManager(admin, op, 0);
  expect(assigned(assignedView)).toMatchObject({ managerId: op, managerName: data.name, managerUnavailable: false });
  expect(await items(op)).toMatchObject([{...base, status: "submitted"}]);
  expect(await items(admin)).toEqual([]);
  expect(await items(worker)).toEqual([]);
  for (const actor of [admin, deputy]) {
    const view = await overview(actor);
    expect(view.journals).toHaveLength(1);
    expect(assigned(view as JournalSnapshot)?.managerName).toBe(data.name);
  }
  await command(op, "return", 2);
  expect(await items(op)).toEqual([]);
  expect(await items(teacher)).toMatchObject([{...base, status: "returned"}]);
  await command(teacher, "save", 3);
  await command(teacher, "submit", 4);
  expect(await items(op)).toHaveLength(1);
  expect(await items(admin)).toEqual([]);
  await setManager(admin, worker, 1);
  expect(await items(op)).toEqual([]);
  expect(await items(worker)).toHaveLength(1);
  await setManager(admin, op, 2);
  await db.query("update public.portal_staff_directory_records set archived_at=now() where project_id=$1 and id=$2", [project, directory]);
  expect(await items(op)).toEqual([]);
  expect(await snapshot(op)).toMatchObject(rights);
  expect(assigned(await snapshot(admin))).toMatchObject({ managerUnavailable: true });
  expect((await db.query(`select has_table_privilege('authenticated','portal_private.journal_operator_duties','INSERT')
    or has_function_privilege('authenticated','portal_private.journal_lead_link(uuid)','EXECUTE')
    or has_function_privilege('authenticated','portal_private.journal_operator_candidates(uuid)','EXECUTE') as exposed`)).rows).toEqual([{ exposed: false }]);
});

const saveSubmit = (changes: Record<string, unknown> = {}, id: string = randomUUID(), actor = teacher) =>
  asActor<JournalSnapshot>(actor, "select public.portal_journal_command($1,$2,$3,$4) result", [
    project, actor, id, {
      type: "save_submit", programId: program, instructorId: instructor, session: 1,
      programRevision: 3, assignmentRevision: 2, expectedRevision: 0,
      topic: "수업 주제", content: "활동 내용", photos: [null, null], ...changes,
    },
  ]);

it("submits a valid save with its photo exactly once and rechecks assignment and revision on correction", async () => {
  await setManager(admin, worker, 0);
  const request = randomUUID();
  const photo = [project, program, instructor, 1, teacher, randomUUID() + ".jpg"].join("/");
  const payload = { photos: [photo, null] };
  await expect(saveSubmit(payload, request)).rejects.toMatchObject({ code: "22023" });
  await db.query(`insert into storage.objects(bucket_id,name,owner_id,metadata)
    values ('portal-journal-photos',$1,$2,$3)`, [photo, teacher, {size: 128, mimetype: "image/jpeg"}]);
  await expect(saveSubmit(payload, request, peer)).rejects.toMatchObject(denied);
  expect((await snapshot(teacher)).journals).toEqual([]);
  const row = (await saveSubmit(payload, request)).journals[0];
  expect(row).toMatchObject({ revision: 1, status: "submitted", submittedByStaff: false, topic: "수업 주제", ...payload });
  expect(row.submittedAt).toBe(row.updatedAt);
  expect((await saveSubmit(payload, request)).journals).toEqual([row]);
  await expect(saveSubmit({...payload, content: "다른 내용"}, request)).rejects.toMatchObject({code:"23505"});
  await expect(saveSubmit(payload)).rejects.toMatchObject({code:"40001"});
  await expect(saveSubmit({...payload, expectedRevision: 1})).rejects.toMatchObject({code:"40001"});
  expect(await items(worker)).toMatchObject([{ ...base, status: "submitted" }]);
  expect(await items(admin)).toEqual([]);
  await command(worker, "return", 1);
  expect((await saveSubmit(payload, request)).journals[0]).toMatchObject({status:"returned", revision:2});
  expect(await items(teacher)).toMatchObject([{ ...base, status: "returned" }]);
  const correction = {...payload, expectedRevision: 2, content: "보완한 내용"};
  await expect(saveSubmit({...correction, assignmentRevision: 1})).rejects.toMatchObject({code:"40001"});
  await expect(saveSubmit({...correction, topic: "  "})).rejects.toMatchObject({code:"22023"});
  expect((await snapshot(teacher)).journals[0]).toMatchObject({
    revision: 2, status: "returned", reason: "비공개 사유", content: "활동 내용", ...payload,
  });
  const corrected = (await saveSubmit(correction)).journals[0];
  expect(corrected).toMatchObject({revision: 3, status: "submitted", reason: "", content: "보완한 내용", ...payload});
  expect(await items(teacher)).toEqual([]);
  expect(await items(worker)).toMatchObject([{...base, status:"submitted", at:corrected.submittedAt}]);
  expect((await db.query(`select revision,command->>'type' as action,status from portal_private.journal_events
    where project_id=$1 and program_id=$2 order by revision`, [project, program])).rows).toEqual([
    {revision:1, action:"save_submit", status:"submitted"},
    {revision:2, action:"return", status:"returned"},
    {revision:3, action:"save_submit", status:"submitted"},
  ]);
  await command(worker, "review", 3);
  await command(admin, "approve", 4);
  await expect(saveSubmit({...correction, expectedRevision:5})).rejects.toMatchObject({code:"40001"});
});

it("leaves no partially saved lesson or notification on incomplete submission and upgrades an old draft", async () => {
  await setManager(admin, worker, 0);
  await expect(saveSubmit({content:"　"})).rejects.toMatchObject({code:"22023"});
  await expect(saveSubmit({reason:"추가 필드"})).rejects.toMatchObject({code:"22023"});
  expect((await snapshot(teacher)).journals).toEqual([]);
  expect(await items(worker)).toEqual([]);
  await command(teacher, "save", 0);
  const updated = await saveSubmit({expectedRevision:1});
  expect(updated.journals).toMatchObject([{revision:2, status:"submitted", content:"활동 내용"}]);
  expect(await items(worker)).toHaveLength(1);
  const assisted = await saveSubmit({session:2}, randomUUID(), worker);
  expect(assisted.journals.find(j => j.session===2)).toMatchObject({revision:1,status:"submitted",submittedByStaff:true});
  expect(await items(worker)).toHaveLength(1);
  await expect(command(worker,"review",1,2)).rejects.toMatchObject(denied);
});

it("checks weekly dates, sequence and collisions on the combined path", async () => {
  const data = (await db.query<{data:object}>("select data from public.portal_operations_records where project_id=$1 and id=$2",
    [project,program])).rows[0].data;
  const change = (value:object) => db.query("update public.portal_operations_records set data=$3 where project_id=$1 and id=$2",
    [project,program,value]);
  await change({...data,sessionDates:[],scheduleMode:"weekly"});
  try {
    await expect(saveSubmit()).rejects.toMatchObject({code:"22023"});
    await expect(saveSubmit({sessionDate:"2099-02-02"})).rejects.toMatchObject({code:"22023"});
    await expect(saveSubmit({session:3, sessionDate:"2025-02-03"})).rejects.toMatchObject({code:"22023"});
    const result = await saveSubmit({sessionDate:"2025-02-03"});
    expect(result.journals).toMatchObject([{revision:1,sessionDate:"2025-02-03",status:"submitted"}]);
    await expect(saveSubmit({session:2,sessionDate:"2025-02-03"})).rejects.toMatchObject({code:"22023"});
  } finally { await change(data); }
});

it("checks activity ownership, date and required fields before writing a single submitted revision", async () => {
  const row = {...sample(), type:"save_submit"};
  for (const invalid of [{topic:" "},{content:""},{date:"2099-01-01"},{kind:"교육보조"}]) {
    await expect(flex(teacher,{...row,...invalid})).rejects.toMatchObject({code:"22023"});
  }
  expect((await flex(teacher)).items).toEqual([]);
  expect((await flex(teacher,row)).items).toMatchObject([{revision:1,status:"submitted",mine:true}]);
  await expect(flex(teacher,row)).rejects.toMatchObject({code:"40001"});
  await expect(flex(teacher,{...row,id:randomUUID()})).rejects.toMatchObject({code:"23505"});
  await expect(flex(teacher,{...row,expectedRevision:1})).rejects.toMatchObject({code:"40001"});
  await flex(lead,{id:row.id,type:"return",expectedRevision:1,reason:"보완 내용"});
  await expect(flex(peer,{...row,expectedRevision:2})).rejects.toMatchObject(denied);
  await expect(flex(teacher,{...row,expectedRevision:2,content:""})).rejects.toMatchObject({code:"22023"});
  expect((await flex(teacher)).items).toMatchObject([{revision:2,status:"returned",reason:"보완 내용"}]);
  await flex(teacher,{...row,expectedRevision:2,content:"수정한 수업 내용"});
  expect((await flex(lead)).items).toMatchObject([{revision:3,status:"submitted",reason:"",content:"수정한 수업 내용"}]);
  expect((await snapshot(admin)).journals).toEqual([]);
});

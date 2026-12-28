import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { JournalSnapshot } from "../src/journal-model";
import { admin, asActor, db, openAccountLinkDatabase, other, project } from "./account-link-db-fixture";

const teacher = randomUUID(), peer = randomUUID(), worker = randomUUID(), lead = randomUUID(), outsider = randomUUID();
const instructor = randomUUID(), second = randomUUID(), offline = randomUUID();
const program = randomUUID(), another = randomUUID(), orphan = randomUUID(), assisted = randomUUID();
const denied = { code: "42501" }, conflict = { code: "40001" }, invalid = { code: "22023" };
const bucket = "portal-journal-photos";
const snapshot = (actor: string, scope = project, expected = actor) =>
  asActor<JournalSnapshot>(actor, "select public.portal_journal_snapshot($1,$2) result", [scope, expected]);
const command = (actor: string, input: object, id: string = randomUUID(), expected = actor) =>
  asActor<JournalSnapshot>(actor, "select public.portal_journal_command($1,$2,$3,$4) result", [project, expected, id, input]);
function step(type: string, expectedRevision: number, overrides = {}) {
  return { type, programId: program, instructorId: instructor, session: 1, expectedRevision,
    programRevision: 3, assignmentRevision: 2, ...overrides };
}
function save(expected = 0, overrides = {}) {
  return step("save", expected, { topic: "첫 수업", content: "기본 동작", photos: [null, null], ...overrides });
}
const lesson = (snapshot: JournalSnapshot) => snapshot.journals.find(row => row.programId === program && row.session === 1);
const pathFor = (actor: string, n = 1) => [project, program, instructor, n, actor, randomUUID() + ".jpg"].join("/");
function storage<T>(actor: string, operation: string, sql: string, args: unknown[]) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true),set_config('fixture.storage_operation',$2,true)",
      [actor, "storage.object." + operation]);
    return (await tx.query<{ result: T }>(sql, args)).rows[0].result;
  });
}
const upload = (actor: string, path: string, owner = actor, size = 128, mimetype = "image/jpeg") =>
  storage<string>(actor, "upload", "insert into storage.objects(bucket_id,name,owner_id,metadata) values ($1,$2,$3,$4) returning name result",
    [bucket, path, owner, { size, mimetype }]);
const readable = (actor: string, path: string, operation = "get_authenticated") =>
  storage<boolean>(actor, operation, "select exists(select from storage.objects where bucket_id=$1 and name=$2) result", [bucket, path]);

beforeAll(async () => {
  await openAccountLinkDatabase(["attendance_ledger", "attendance_today_count", "attendance_rpc_ownership"]);
  await db.exec("set session authorization account_migrator");
  await db.exec("create function storage.allow_only_operation(op text) returns boolean language sql stable as " +
    "$$ select coalesce(current_setting('fixture.storage_operation',true)=op,false) $$");
  await db.exec(readFileSync("supabase/migrations/20261224012000_education_journal_workflow.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261224031600_journal_photo_authenticated_info.sql", "utf8"));
  await db.exec("set session authorization postgres");
  for (const id of [teacher, peer, worker, lead, outsider]) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [id, id + "@example.invalid"]);
  }
  for (const id of [instructor, second, offline]) {
    await db.query(`insert into public.portal_people_records(project_id,id,kind,data,revision,updated_by)
      values ($1,$2,'instructor',$3,1,$4)`, [project, id,
      { name: "동명이인", phone: "01000000000", email: "private@example.invalid", status: "active" }, admin]);
  }
  for (const [id, person] of [[teacher, instructor], [peer, second], [worker, null], [lead, null]]) {
    await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
      values($1,$2,'합성 계정',case when $3::uuid is null then 'staff' else 'instructor' end,'active',$3,
        case when $3 is null then portal_private.access_signup_permissions('education') else portal_private.access_teacher_defaults() end,1,$4)`,
      [project, id, person, admin]);
  }
  await db.query("insert into public.portal_role_page_assignments(project_id,user_id,role,updated_by) values($1,$2,'education-lead',$3)",
    [project, lead, admin]);
  for (const [id, person] of [[program, instructor], [another, second], [orphan, null], [assisted, offline]]) {
    const data = {
      title: "합성 강좌", category: "미술", sourceId: null, academicYear: 2025, semester: 1, active: true,
      weekday: 1, startTime: "10:00", endTime: "11:00", room: "강의실", capacity: 10, instructorName: "옛 이름",
      scheduleMode: "specific_dates", sessionDates: ["2001-01-08", "2001-01-01", "2199-01-01"],
      notes: "내부용 메모\n학기 계획 강의 수: 4강",
    };
    await db.query("insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by) values ($1,'program',$2,$3,3,$4)",
      [project, id, data, admin]);
    if (person) await db.query(`insert into public.portal_people_assignments(project_id,program_id,instructor_id,revision,notes,updated_by)
      values($1,$2,$3,2,'',$4)`, [project, id, person, admin]);
  }
  await db.query(`insert into public.portal_attendance_sessions values
    ($1,$2,'2001-01-01',1,true,'{"a":"present","b":"absent","c":"present"}'),
    ($1,$2,'2001-01-08',1,false,'{"a":"present"}')`, [project, program]);
}, 90_000);
beforeEach(async () => {
  await db.exec("truncate portal_private.journal_lessons,portal_private.journal_events");
});
afterAll(async () => db?.close());

it("projects the exact active assignment, plan only, confirmed totals, and all admin rows including not started", async () => {
  const view = await snapshot(teacher);
  expect(view).toMatchObject({ actorId: teacher, projectId: project, canManage: false, canReview: false, canApprove: false, journals: [] });
  expect(view.programs).toHaveLength(1);
  expect(view.programs[0]).toMatchObject({ id: program, revision: 3, instructorId: instructor, assignmentRevision: 2, canWrite: true,
    data: { instructorName: "동명이인", notes: "학기 계획 강의 수: 4강" }, attendanceByDate: { "2001-01-01": 2 } });
  expect(view.programs[0].attendanceByDate).toEqual({ "2001-01-01": 2 });
  expect(view.instructors).toEqual([{ id: instructor, name: "동명이인", linked: true }]);
  const manager = await snapshot(admin);
  expect(manager).toMatchObject({ canManage: true, canReview: true, canApprove: true, journals: [] });
  expect(manager.programs).toHaveLength(4);
  expect(manager.programs.find(row => row.id === orphan)).toMatchObject({ instructorId: null, canWrite: false });
  expect(manager.instructors).toContainEqual({ id: offline, name: "동명이인", linked: false });
  expect(JSON.stringify(manager)).not.toMatch(/내부용|private@example|01000000000/);
  expect(await snapshot(worker)).toMatchObject({ canManage: true, canReview: false, canApprove: false });
  expect(await snapshot(lead)).toMatchObject({ canManage: true, canReview: true, canApprove: false });
});

it("saves a partial first lesson, reopens it, retries idempotently and submits only completed work", async () => {
  const id = randomUUID(), draft = save(0, { content: "" });
  const first = await command(teacher, draft, id);
  expect(lesson(first)).toMatchObject({ status: "draft", revision: 1, topic: "첫 수업", content: "", submittedAt: null });
  expect(await snapshot(teacher)).toEqual(first);
  expect(await command(teacher, draft, id)).toEqual(first);
  await expect(command(teacher, save(), id)).rejects.toMatchObject({ code: "23505" });
  await expect(command(teacher, step("submit", 1))).rejects.toMatchObject(invalid);
  await expect(command(teacher, save())).rejects.toMatchObject(conflict);
  const two = await command(teacher, save(0, { session: 2 }));
  expect(two.journals).toHaveLength(2);
  await command(teacher, save(1));
  const submitted = await command(teacher, step("submit", 2));
  expect(lesson(submitted)).toMatchObject({ status: "submitted", revision: 3, submittedAt: expect.any(String),
    submittedByStaff: false, sessionDate: "2001-01-01" });
  expect(await command(teacher, draft, id)).toEqual(submitted);
  await expect(command(teacher, save(3))).rejects.toMatchObject(conflict);
});


it("rejects unapproved, distant, impersonated, inactive, menu-blocked and reassigned actors", async () => {
  await command(teacher, save());
  for (const attempt of [
    () => snapshot(outsider), () => snapshot(teacher, other), () => snapshot(teacher, project, peer),
    () => command(teacher, save(), randomUUID(), peer), () => command(peer, save(1)),
    () => command(teacher, save(1, { instructorId: second })), () => command(admin, save(0, { programId: orphan })),
    () => asActor(admin, "select * from portal_private.journal_lessons", []),
    () => asActor(teacher, "select * from portal_private.journal_events", []),
    () => asActor(teacher, "select portal_private.journal_result($1) result", [{ projectId: project, canManage: true }]),
  ]) await expect(attempt()).rejects.toMatchObject(denied);
  expect((await snapshot(peer)).journals).toEqual([]);
  for (const [change, restore] of [
    ["status='suspended'", "status='active'"],
    ["personal_pages_only=true", "personal_pages_only=false"],
    ["permissions=jsonb_set(permissions,'{documents,read}','false')", "permissions=portal_private.access_teacher_defaults()"],
    ["permissions=jsonb_set(permissions,'{programs,read}','false')", "permissions=portal_private.access_teacher_defaults()"],
  ]) {
    const update = (set: string) => db.query("update public.portal_access_accounts set " + set + " where project_id=$1 and user_id=$2", [project, teacher]);
    await update(change);
    try { await expect(snapshot(teacher)).rejects.toMatchObject(denied); }
    finally { await update(restore); }
  }
  const assign = (id: string, revision: number) => db.query(
    "update public.portal_people_assignments set instructor_id=$3,revision=$4 where project_id=$1 and program_id=$2",
    [project, program, id, revision]);
  await assign(second, 3);
  try {
    expect((await snapshot(teacher)).programs).toEqual([]);
    expect((await snapshot(peer)).journals).toEqual([]);
    await expect(command(teacher, save(1))).rejects.toMatchObject(denied);
    await expect(command(peer, save(0, { instructorId: second }))).rejects.toMatchObject(conflict);
    expect((await command(peer, save(0, { instructorId: second, assignmentRevision: 3 }))).journals)
      .toMatchObject([{ instructorId: second, revision: 1 }]);
  } finally { await assign(instructor, 2); }
  expect(lesson(await snapshot(teacher))).toMatchObject({ instructorId: instructor, revision: 1 });
});

it("observes A4 line limits, planned dates, stale program revisions and exact command shape", async () => {
  for (const fields of [{ topic: "가".repeat(41) }, { topic: "가\n나" }, { content: "가".repeat(253) },
    { content: "\n".repeat(6) }, { content: "가".repeat(43) + "\n".repeat(5) },
    { session: 0 }, { session: 3 }, { session: 4 }, { session: 501 }, { photos: [null] },
    { photos: [null, "blob:temp"] }, { status: "approved" }, { expectedRevision: null }]) {
    await expect(command(teacher, save(0, fields))).rejects.toMatchObject(invalid);
  }
  await expect(command(teacher, save(0, { programRevision: 2 }))).rejects.toMatchObject(conflict);
  await expect(command(teacher, save(0, { assignmentRevision: 1 }))).rejects.toMatchObject(conflict);
  expect((await snapshot(teacher)).journals).toHaveLength(0);
  const fits = { content: "가".repeat(252), topic: "나".repeat(40) };
  expect(lesson(await command(teacher, save(0, fits)))).toMatchObject(fits);
  await expect(command(teacher, step("submit", 1, { content: "수정" }))).rejects.toMatchObject(invalid);
});

it("keeps returned feedback until resubmission, locks submitted text and reserves final approval to the director", async () => {
  await command(teacher, save());
  await command(teacher, step("submit", 1));
  for (const actor of [worker, teacher]) await expect(command(actor, step("review", 2))).rejects.toMatchObject(denied);
  await expect(command(admin, step("approve", 2))).rejects.toMatchObject(conflict);
  await expect(command(lead, step("return", 2, { reason: "  " }))).rejects.toMatchObject(invalid);
  await command(lead, step("return", 2, { reason: "내용 확인" }));
  const revised = await command(teacher, save(3, { content: "동작 실습" }));
  expect(lesson(revised)).toMatchObject({ status: "returned", reason: "내용 확인" });
  expect(lesson(await command(teacher, step("submit", 4)))).toMatchObject({ status: "submitted", reason: "" });
  expect(lesson(await command(lead, step("review", 5)))).toMatchObject({ status: "reviewed", reviewedAt: expect.any(String) });
  await expect(command(lead, step("approve", 6))).rejects.toMatchObject(denied);
  expect(lesson(await command(admin, step("approve", 6)))).toMatchObject({ status: "approved", approvedAt: expect.any(String) });
  await expect(command(admin, step("return", 7, { reason: "수정" }))).rejects.toMatchObject(conflict);
  await expect(command(teacher, save(7))).rejects.toMatchObject(conflict);
});

it("records staff assistance, permits offline instructors, and prevents reviewing one's own work", async () => {
  await command(worker, save(0, { programId: assisted, instructorId: offline }));
  expect((await db.query("select actor_id,instructor_id from portal_private.journal_events")).rows)
    .toEqual([{ actor_id: worker, instructor_id: offline }]);
  await command(admin, save());
  await command(lead, step("submit", 1));
  expect(lesson(await snapshot(admin))).toMatchObject({ canReview: false, canApprove: false, submittedByStaff: true });
  expect(JSON.stringify(lesson(await snapshot(teacher)))).not.toContain(lead);
  for (const actor of [lead, admin]) await expect(command(actor, step("review", 2))).rejects.toMatchObject(denied);
});

it("protects the bucket, validates ownership and JPEG metadata, and shares only attached photos", async () => {
  expect((await db.query("select public,file_size_limit::int,allowed_mime_types from storage.buckets where id=$1", [bucket])).rows)
    .toEqual([{ public: false, file_size_limit: 2097152, allowed_mime_types: ["image/jpeg"] }]);
  const path = pathFor(teacher), anotherLesson = pathFor(teacher, 2), hidden = pathFor(admin);
  for (const attempt of [() => upload(peer, pathFor(peer)), () => upload(teacher, path, peer), () => upload(teacher, hidden),
    () => upload(teacher, pathFor(teacher, 3)), () => upload(teacher, path + "/x"), () => upload(teacher, "invalid")])
    await expect(attempt()).rejects.toMatchObject(denied);
  await upload(teacher, path);
  await upload(teacher, anotherLesson);
  await upload(admin, hidden);
  expect(await readable(teacher, path)).toBe(false);
  expect(await readable(teacher, path, "get_authenticated_info")).toBe(false);
  const tooLarge = pathFor(teacher), wrongMime = pathFor(teacher);
  await upload(teacher, tooLarge, teacher, 2097153);
  await upload(teacher, wrongMime, teacher, 128, "text/html");
  for (const photo of [tooLarge, wrongMime, pathFor(teacher), anotherLesson, hidden]) {
    await expect(command(teacher, save(0, { photos: [photo, null] }))).rejects.toMatchObject(invalid);
  }
  const photos = [path, null];
  await command(teacher, save(0, { photos }));
  expect(lesson(await snapshot(teacher))?.photos).toEqual(photos);
  expect(await readable(teacher, path)).toBe(true);
  expect(await readable(admin, path)).toBe(true);
  for (const actor of [teacher, admin]) expect(await readable(actor, path, "get_authenticated_info")).toBe(true);
  for (const actor of [outsider, peer]) expect(await readable(actor, path, "get_authenticated_info")).toBe(false);
  for (const actor of [outsider, peer]) expect(await readable(actor, path)).toBe(false);
  for (const op of ["list", "sign", "copy"]) expect(await readable(teacher, path, op)).toBe(false);
  await command(worker, save(1, { photos }));
  await command(teacher, save(2));
  expect(await readable(teacher, path)).toBe(false);
  expect(await readable(teacher, path, "get_authenticated_info")).toBe(false);
  await command(teacher, step("submit", 3));
  await expect(upload(teacher, pathFor(teacher))).rejects.toMatchObject(denied);
});

it("keeps original dates and attendance after schedule changes; only historical review can proceed", async () => {
  await command(teacher, save());
  await command(teacher, step("submit", 1));
  await command(teacher, save(0, { session: 2 }));
  const original = (await db.query<{ data: object }>(
    "select data from public.portal_operations_records where project_id=$1 and id=$2", [project, program])).rows[0].data;
  const schedule = (data: object, revision: number) => db.query(
    "update public.portal_operations_records set data=$3,revision=$4 where project_id=$1 and id=$2", [project, program, data, revision]);
  await schedule({ ...original, sessionDates: ["2001-02-01", "2001-02-08"] }, 4);
  try {
    const view = await snapshot(teacher);
    expect(view.programs[0].attendanceByDate).toEqual({ "2001-01-01": 2 });
    expect(view.journals).toMatchObject([{ sessionDate: "2001-01-01" }, { sessionDate: "2001-01-08" }]);
    const current = { session: 2, programRevision: 4 };
    await expect(command(teacher, save(1, current))).rejects.toMatchObject(conflict);
    await expect(command(teacher, step("submit", 1, current))).rejects.toMatchObject(conflict);
    await expect(upload(teacher, pathFor(teacher, 2))).rejects.toMatchObject(denied);
    await schedule({ ...original, sessionDates: ["2001-02-01"], notes: "학기 계획 강의 수: 1강" }, 5);
    expect((await snapshot(teacher)).journals).toHaveLength(2);
    await expect(command(teacher, save(1, { ...current, programRevision: 5 }))).rejects.toMatchObject(conflict);
    await command(lead, step("review", 2, { programRevision: 5 }));
    expect(lesson(await command(admin, step("approve", 3, { programRevision: 5 }))))
      .toMatchObject({ sessionDate: "2001-01-01", status: "approved" });
  } finally { await schedule(original, 3); }
});

it("uses the weekly plan count without inventing dates, falling back to a single sheet if ambiguous", async () => {
  const programId = randomUUID();
  const data = { ...(await snapshot(teacher)).programs[0].data, scheduleMode: "weekly", sessionDates: [], notes: "학기 계획 강의 수: 3강" };
  await db.query("insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by) values ($1,'program',$2,$3,3,$4)",
    [project, programId, data, admin]);
  try {
    await db.query(`insert into public.portal_people_assignments(project_id,program_id,instructor_id,revision,notes,updated_by)
      values($1,$2,$3,2,'',$4)`, [project, programId, instructor, admin]);
    const result = await command(teacher, save(0, { programId, session: 3 }));
    expect(result.journals).toMatchObject([{ programId, session: 3, sessionDate: null, status: "draft" }]);
    await expect(command(teacher, save(0, { programId, session: 4 }))).rejects.toMatchObject(invalid);
    await db.query("update public.portal_operations_records set data=$3,revision=4 where project_id=$1 and id=$2",
      [project, programId, { ...data, notes: data.notes + "\n" + data.notes }]);
    expect((await snapshot(teacher)).programs.find(p => p.id === programId)?.data.notes).toBe("");
    await expect(command(teacher, save(1, { programId, session: 3, programRevision: 4 }))).rejects.toMatchObject(conflict);
    expect((await command(teacher, save(0, { programId, session: 2, programRevision: 4 }))).journals).toHaveLength(2);
  } finally {
    await db.query("delete from public.portal_people_assignments where project_id=$1 and program_id=$2", [project, programId]);
    await db.query("delete from public.portal_operations_records where project_id=$1 and id=$2", [project, programId]);
  }
});

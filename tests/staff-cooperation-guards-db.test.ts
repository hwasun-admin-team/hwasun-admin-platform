import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";
import { changeDotPlan, createDotCase, dotHelperC, saveDotPlan, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const migrate = (name: string) => db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8"));
beforeAll(async () => {
  await setupCooperationDatabase();
  await migrate("20261222030139_staff_calendar_read_efficiency");
  await migrate("20261222064108_staff_dot_requester_detail");
  await migrate("20261223010815_staff_cooperation_guards");
}, 120_000);
afterAll(() => db.close());

type Row = {
  id: string; revision: number; done: boolean; completedAt: string | null; response: string;
  assigneeId: string | null; canWork: boolean; canManage: boolean; files: { id: string }[];
};
async function read(id: string, actor = owner) {
  return (await asActor<{ rows: Row[] }>(actor,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result", [project, actor, id])).rows[0];
}
const assign = async (caseId = "", occurrenceOn: string | null = null) => {
  const duty = caseId || await createDotCase();
  const input = saveDotPlan(duty, { assigneeId: colleague, note: "점검 요청", occurrenceOn });
  const { id } = await changeDotPlan(owner, input);
  return { id, duty, input };
};
const done = (id: string, expectedRevision: number, done: boolean) => ({ op: "setDone", id, expectedRevision, done });
const cancel = (id: string, expectedRevision: number) => ({ op: "cancel", id, expectedRevision });
const reply = (id: string, expectedRevision: number) => ({ op: "respond", id, expectedRevision, response: "제출 완료" });
const remove = (actor: string, id: string, expectedRevision = 1) =>
  asActor(actor, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project, actor, randomUUID(), {
    op: "editTimeline", action: "update", id, stepKey: sourceStep, expectedRevision, title: "준비", estimatedMinutes: null, subtasks: [],
  }]);
const protectedPlan = { code: "22023", message: "staff_dot_plan_has_result" };
const activePlan = { code: "22023", message: "staff_dot_plan_assigned" };
const denied = { code: "42501" };
const stale = { code: "40001" };

const roles = [
  { label: "대표 요청자", actor: owner, work: true, manage: true, respond: false },
  { label: "수신자", actor: colleague, work: true, manage: false, respond: true },
  { label: "제3자", actor: dotHelperC, work: false, manage: false, respond: false },
  { label: "관리자", actor: manager, work: true, manage: true, respond: false },
];

it.each(roles)("$label · 완료와 완료 해제, 응답, 취소, 재배정, 원본 삭제", async ({ actor, work, manage, respond }) => {
  const { id, duty, input } = await assign();
  if (!work) {
    await expect(read(id, actor)).rejects.toMatchObject(denied);
    await expect(changeDotPlan(actor, done(id, 1, true))).rejects.toMatchObject(denied);
    await expect(changeDotPlan(actor, done(id, 1, false))).rejects.toMatchObject(denied);
    await expect(changeDotPlan(actor, cancel(id, 1))).rejects.toMatchObject(denied);
  } else {
    expect(await read(id, actor)).toMatchObject({ canWork: true, canManage: manage });
    const key = randomUUID();
    await changeDotPlan(actor, done(id, 1, true), key);
    await changeDotPlan(actor, done(id, 1, true), key);
    expect(await read(id)).toMatchObject({ revision: 2, done: true, completedAt: expect.any(String) });
    await changeDotPlan(actor, done(id, 2, false));
    expect(await read(id)).toMatchObject({ revision: 3, done: false, completedAt: null });
  }
  const revision = work ? 3 : 1;
  if (respond) {
    const other = await assign();
    await changeDotPlan(actor, reply(other.id, 1));
    expect((await read(other.id)).response).toBe("제출 완료");
  } else await expect(changeDotPlan(actor, reply(id, revision))).rejects.toMatchObject(denied);
  const replace = { ...input, expectedRevision: revision, assigneeId: dotHelperC };
  if (!manage) {
    await expect(changeDotPlan(actor, replace)).rejects.toMatchObject(denied);
    await expect(remove(actor, duty, 3)).rejects.toMatchObject(denied);
  } else {
    const replacement = await assign();
    await changeDotPlan(actor, { ...replacement.input, assigneeId: dotHelperC, expectedRevision: 1 });
    await expect(read(replacement.id, colleague)).rejects.toMatchObject(denied);
    await expect(changeDotPlan(colleague, cancel(replacement.id, 2))).rejects.toMatchObject(denied);
    expect(await read(replacement.id, dotHelperC)).toMatchObject({ assigneeId: dotHelperC, done: false });
    await expect(remove(actor, duty, 3)).rejects.toMatchObject(activePlan);
  }
  if (!work) return;
  const token = randomUUID();
  await changeDotPlan(actor, cancel(id, revision), token);
  await changeDotPlan(actor, cancel(id, revision), token);
  expect(await read(id)).toMatchObject({ assigneeId: null, revision: 4, done: false });
  await expect(read(id, colleague)).rejects.toMatchObject(denied);
  if (manage) await remove(actor, duty, 3);
}, 60_000);

it.each(["reply", "done", "file"] as const)("%s · 결과가 남은 배정은 취소·교체·원본 삭제를 막고 회수 후 해제한다", async mode => {
  const { id, duty, input } = await assign();
  const files: string[] = [];
  if (mode === "reply") await changeDotPlan(colleague, reply(id, 1));
  else if (mode === "done") await changeDotPlan(colleague, done(id, 1, true));
  else {
    const file = randomUUID();
    const { path } = await asActor<{path:string}>(colleague,
      "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'inspect','sample.txt','text/plain',3,$7) result",
      [project, colleague, duty, id, file, sourceStep, "a".repeat(64)]);
    await asActor(colleague, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
      [path, colleague, { size: 3, mimetype: "text/plain" }]);
    await asActor(colleague, "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result", [project, colleague, duty, file]);
    files.push(file);
  }
  const before = await read(id);
  expect(before.files.map(x => x.id)).toEqual(files);
  for (const actor of [owner, manager, colleague]) {
    await expect(changeDotPlan(actor, cancel(id, before.revision))).rejects.toMatchObject(protectedPlan);
    if (actor !== colleague) for (const assigneeId of [null, dotHelperC]) {
      await expect(changeDotPlan(actor, { ...input, assigneeId, expectedRevision: before.revision })).rejects.toMatchObject(protectedPlan);
    }
  }
  await expect(remove(owner, duty, mode === "done" ? 2 : 1)).rejects.toMatchObject({ code: "22023" });
  expect(await read(id)).toEqual(before);
  if (mode === "done") await changeDotPlan(colleague, done(id, before.revision, false));
  else await asActor(colleague, "select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result", [
    project, colleague, randomUUID(), { kind: "dot", targetId: id, fileId: null, expectedRevision: before.revision, expectedFiles: files },
  ]);
  await changeDotPlan(owner, cancel(id, (await read(id)).revision));
  expect(await read(id)).toMatchObject({ assigneeId: null, response: "", done: false });
}, 60_000);

it("날짜별 완료·취소는 서로 독립이고 뒤늦은 갱신이나 취소 재시도는 새 배정을 바꾸지 않는다", async () => {
  const prior = await assign("", "2026-12-23");
  const next = await assign(prior.duty, "2026-12-24");
  await changeDotPlan(colleague, done(prior.id, 1, true));
  await expect(changeDotPlan(owner, cancel(prior.id, 1))).rejects.toMatchObject(stale);
  await expect(changeDotPlan(manager, cancel(prior.id, 2))).rejects.toMatchObject(protectedPlan);
  expect(await read(next.id)).toMatchObject({ revision: 1, done: false });
  const key = randomUUID();
  await changeDotPlan(colleague, cancel(next.id, 1), key);
  await changeDotPlan(owner, { ...next.input, assigneeId: dotHelperC, expectedRevision: 2 });
  const replay = await changeDotPlan(colleague, cancel(next.id, 1), key);
  expect(replay).toEqual({ id: next.id });
  await expect(read(next.id, colleague)).rejects.toMatchObject(denied);
  await expect(changeDotPlan(colleague, reply(next.id, 1))).rejects.toMatchObject(denied);
  await expect(changeDotPlan(colleague, cancel(next.id, 3), key)).rejects.toMatchObject(denied);
  await expect(changeDotPlan(colleague, done(next.id, 3, true), key)).rejects.toMatchObject(denied);
  await expect(changeDotPlan(dotHelperC, cancel(prior.id, 1), key)).rejects.toMatchObject(denied);
  expect(await read(next.id)).toMatchObject({ assigneeId: dotHelperC, revision: 3, done: false });
  expect(await read(prior.id)).toMatchObject({ assigneeId: colleague, revision: 2, done: true });
  await changeDotPlan(dotHelperC, reply(next.id, 3));
  await expect(changeDotPlan(owner, { ...next.input, expectedRevision: 3 })).rejects.toMatchObject(stale);
  await expect(read(next.id, colleague)).rejects.toMatchObject(denied);
  await expect(changeDotPlan(colleague, cancel(next.id, 1), key)).resolves.toEqual({ id: next.id });
  expect((await read(next.id)).response).toBe("제출 완료");
}, 60_000);

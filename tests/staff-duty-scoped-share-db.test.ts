import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, nextStep, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

type Row = { id: string; caseId: string; assigneeId: string | null; stepKey: string; occurrenceOn: string | null; revision: number; done: boolean };
const share = (actor: string, command: Record<string, unknown>, request = randomUUID()) => asActor<{ id: string }>(actor,
  "select public.portal_staff_duty_share_v1($1,$2,$3,$4) result", [project, actor, request, command]);
const base = (id: string, recipientId = colleague) => ({ dutyId: id, expectedRevision: 1, recipientId, note: "합성 전달 내용" });
const cases = (actor: string) => asActor<{ cases: { id: string }[] }>(actor,
  "select public.portal_staff_workflow_list_v1($1,$2) result", [project, actor]);
const caseDetail = (actor: string, id: string) => asActor<{ case: { id: string }; canEdit: boolean }>(actor,
  "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [project, actor, id]);
const inbox = (actor: string) => asActor<{ handoffs: { caseId: string; stepKey: string; note: string }[] }>(actor,
  "select public.portal_staff_workflow_flow_v1($1,$2,null) result", [project, actor]);
const plans = (actor: string) => asActor<{ rows: Row[] }>(actor,
  "select public.portal_staff_workflow_dot_plans_v1($1,$2,'mine',null,null,null) result", [project, actor]);

beforeAll(async () => {
  await setupDotPlanDatabase();
  await db.exec(readFileSync("supabase/migrations/20261210103200_staff_duty_scoped_share.sql", "utf8"));
}, 45_000);
afterAll(async () => { await db?.close(); });

it("lets a current manager share another owner's whole duty without granting management or re-sharing", async () => {
  const dutyId = await createDotCase();
  const command = { ...base(dutyId), scope: "whole" };
  await expect(caseDetail(colleague, dutyId)).rejects.toMatchObject({ code: "42501" });
  await expect(share(colleague, command)).rejects.toMatchObject({ code: "42501" });
  const request = randomUUID();
  await expect(share(manager, command, request)).resolves.toEqual({ id: dutyId });
  await expect(share(manager, command, request)).resolves.toEqual({ id: dutyId });
  expect((await cases(colleague)).cases.map(row => row.id)).toContain(dutyId);
  await expect(caseDetail(colleague, dutyId)).resolves.toMatchObject({ case: { id: dutyId }, canEdit: false });
  await expect(share(colleague, { ...command, recipientId: dotHelperC })).rejects.toMatchObject({ code: "42501" });
  await expect(share(manager, { ...command, recipientId: dotHelperC }, request)).rejects.toMatchObject({ code: "40001" });
});

it("independent recipients retain read access and cannot re-share after a failed participant or duplicate request", async () => {
  const dutyId = await createDotCase();
  const whole = (person:typeof colleague) => ({ ...base(dutyId, person), scope: "whole", note:"" });
  await share(manager, whole(colleague));
  await expect(share(manager, whole(owner))).rejects.toMatchObject({ code:"42501" });
  await expect(share(manager, whole(manager))).rejects.toMatchObject({ code:"42501" });
  await expect(share(manager, whole(randomUUID()))).rejects.toMatchObject({ code:"42501" });
  await share(manager, whole(dotHelperC));
  await share(manager, whole(colleague));
  for (const recipient of [colleague, dotHelperC]) {
    await expect(caseDetail(recipient, dutyId)).resolves.toMatchObject({ case:{id:dutyId}, canEdit:false });
    await expect(share(recipient, whole(manager))).rejects.toMatchObject({code:"42501"});
  }
  const rows = await db.query("select user_id from portal_private.staff_duty_coassignees where project_id=$1 and duty_id=$2", [project, dutyId]);
  expect(rows.rows).toHaveLength(2);
});

it("the same stage can be sent to two recipients without assigning a dot or duplicating a pending handoff", async () => {
  const dutyId = await createDotCase();
  const command = { ...base(dutyId), scope:"stages", workflowRevision:1, stageKeys:[sourceStep], assignUnowned:false, occurrenceOn:null };
  const request = randomUUID();
  await share(manager, command, request);
  await share(manager, { ...command, recipientId:dotHelperC });
  await share(manager, command, request);
  await expect(share(manager, command)).rejects.toMatchObject({code:"40001"});
  for (const recipient of [colleague,dotHelperC]) {
    expect((await inbox(recipient)).handoffs.filter(row => row.caseId === dutyId)).toMatchObject([{stepKey:sourceStep}]);
    expect((await plans(recipient)).rows.filter(row => row.caseId === dutyId)).toEqual([]);
    await expect(caseDetail(recipient,dutyId)).rejects.toMatchObject({code:"42501"});
  }
});

it("delivers only selected stages and optionally assigns their unassigned work to the same recipient", async () => {
  const dutyId = await createDotCase();
  const existing = await changeDotPlan(owner, saveDotPlan(dutyId, { stepKey: nextStep, assigneeId: dotHelperC, note: "합성 기존 담당" }));
  const command = { ...base(dutyId), scope: "stages", workflowRevision: 1, stageKeys: [sourceStep, nextStep],
    assignUnowned: true, occurrenceOn: null };
  const request = randomUUID();
  await expect(share(manager, command, request)).resolves.toEqual({ id: dutyId });
  await expect(share(manager, command, request)).resolves.toEqual({ id: dutyId });
  const received = (await inbox(colleague)).handoffs.filter(row => row.caseId === dutyId);
  expect(received.map(row => row.stepKey).sort()).toEqual([sourceStep, nextStep].sort());
  expect(received.every(row => row.note.includes("점검"))).toBe(true);
  const mine = (await plans(colleague)).rows.filter(row => row.caseId === dutyId);
  expect(mine).toMatchObject([{ stepKey: sourceStep, assigneeId: colleague }]);
  expect((await plans(dotHelperC)).rows.filter(row => row.caseId === dutyId)).toMatchObject([{ id: existing.id, stepKey: nextStep }]);
  await expect(caseDetail(colleague, dutyId)).rejects.toMatchObject({ code: "42501" });
});

it("reassigns only one explicitly selected occurrence and rejects a stale assignment", async () => {
  const dutyId = await createDotCase();
  const a = await changeDotPlan(owner, saveDotPlan(dutyId, { occurrenceOn: "2026-12-11", assigneeId: dotHelperC, note: "합성 첫 회차" }));
  const b = await changeDotPlan(owner, saveDotPlan(dutyId, { occurrenceOn: "2026-12-18", assigneeId: dotHelperC, note: "합성 둘째 회차" }));
  const command = { ...base(dutyId), scope: "dot", workflowRevision: 1, stepKey: sourceStep, dotKey: "inspect",
    planRevision: 1, occurrenceOn: "2026-12-11" };
  await expect(share(manager, { ...command, planRevision: 0 })).rejects.toMatchObject({ code: "40001" });
  await expect(share(manager, command)).resolves.toEqual({ id: dutyId });
  expect((await plans(colleague)).rows.find(row => row.id === a.id)).toMatchObject({ assigneeId: colleague, occurrenceOn: "2026-12-11", revision: 2 });
  expect((await plans(dotHelperC)).rows.filter(row => row.caseId === dutyId)).toMatchObject([{ id: b.id, assigneeId: dotHelperC, occurrenceOn: "2026-12-18" }]);
  const complete = { op: "setDone", id: a.id, expectedRevision: 2, done: true };
  await expect(changeDotPlan(dotHelperC, complete)).rejects.toMatchObject({ code: "42501" });
  await expect(changeDotPlan(colleague, complete)).resolves.toEqual({ id: a.id });
  expect((await plans(colleague)).rows.find(row => row.id === a.id)?.done).toBe(true);
  expect((await plans(dotHelperC)).rows.find(row => row.id === b.id)?.done).toBe(false);
  await expect(caseDetail(colleague, dutyId)).rejects.toMatchObject({ code: "42501" });
});

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, nextStep, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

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
  await db.exec(readFileSync("supabase/migrations/20261215083130_staff_duty_stage_dot_selection.sql", "utf8"));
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

const workflow = (actor: string, command: Record<string, unknown>) =>
  asActor<{id: string; revision: number}>(actor, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project, actor, randomUUID(), command]);
async function createSelectionCase() {
  const command = dotWorkflowCommand();
  const subtasks = [
    {key:"inspect", title:"기능 확인"}, {key:"hidden", title:"제외할 개별 요청"}, {key:"draft", title:"초안 작성"},
    {key:"assigned", title:"기존 협조"}, {key:"done", title:"이미 검토한 항목"},
  ].map(item => ({...item, important:false, done:false, recurrence:"repeat"}));
  const steps = command.steps.map(step => step.key === sourceStep ? {...step, subtasks} : step);
  return (await workflow(owner, {...command, steps})).id;
}
const selection = (id: string) => ({
  ...base(id), scope:"stages", workflowRevision:1, stageKeys:[sourceStep], assignUnowned:false, occurrenceOn:null,
  stageDotKeys:{[sourceStep]:["draft","inspect"]},
});

it("sends only checked DOT titles in timeline order per stage, including a stage with no DOTs", async () => {
  const dutyId = await createSelectionCase();
  const command = {...selection(dutyId), stageKeys:[sourceStep, nextStep, "evidence"],
    stageDotKeys:{[sourceStep]:["draft","inspect"], [nextStep]:["inspect"], evidence:[]}};
  const request = randomUUID();
  await share(owner, command, request);
  await share(owner, command, request);
  await expect(share(owner, {...command, stageDotKeys:{...command.stageDotKeys, [sourceStep]:["hidden"]}}, request))
    .rejects.toMatchObject({code:"40001"});
  const received = (await inbox(colleague)).handoffs.filter(row => row.caseId === dutyId);
  expect(received).toHaveLength(3);
  expect(received).toEqual(expect.arrayContaining([
    expect.objectContaining({stepKey:sourceStep, note:"합성 전달 내용\n\n점 업무 · 기능 확인, 초안 작성", files:[]}),
    expect.objectContaining({stepKey:nextStep, note:"합성 전달 내용\n\n점 업무 · 점검", files:[]}),
    expect.objectContaining({stepKey:"evidence", note:"합성 전달 내용", files:[]}),
  ]));
  expect((await plans(colleague)).rows.filter(row => row.caseId === dutyId)).toEqual([]);
  await expect(caseDetail(colleague,dutyId)).rejects.toMatchObject({code:"42501"});
});

it("optionally assigns only selected, unassigned and unfinished DOTs of the chosen occurrence", async () => {
  const dutyId = await createSelectionCase();
  const occurrenceOn = "2026-12-15";
  const existing = await changeDotPlan(owner, saveDotPlan(dutyId, {dotKey:"assigned", occurrenceOn, assigneeId:dotHelperC, note:"유지"}));
  const completed = await changeDotPlan(owner, saveDotPlan(dutyId, {dotKey:"done", occurrenceOn}));
  await changeDotPlan(owner, {op:"setDone", id:completed.id, expectedRevision:1, done:true});
  const command = {...selection(dutyId), assignUnowned:true, occurrenceOn, stageDotKeys:{[sourceStep]:["draft","done","assigned"]}};
  await share(manager, command);
  expect((await inbox(colleague)).handoffs.filter(row => row.caseId === dutyId))
    .toMatchObject([{note:"합성 전달 내용\n\n점 업무 · 초안 작성, 기존 협조, 이미 검토한 항목"}]);
  const result = await db.query("select dot_key, id, assignee_id, occurrence_done, revision from portal_private.staff_workflow_dot_plans where project_id=$1 and case_id=$2 order by dot_key", [project,dutyId]);
  expect(result.rows).toMatchObject([
    {dot_key:"assigned",id:existing.id,assignee_id:dotHelperC,revision:1},
    {dot_key:"done",id:completed.id,assignee_id:null,occurrence_done:true,revision:2},
    {dot_key:"draft",assignee_id:colleague,revision:1},
  ]);
});

it("rejects stale, skipped, mismatched, empty or malformed selections without sending or assigning anything", async () => {
  const dutyId = await createSelectionCase();
  const command = {...selection(dutyId), assignUnowned:true};
  await expect(share(manager, {...command, workflowRevision:2})).rejects.toMatchObject({code:"40001"});
  await expect(share(manager, {...command, stageKeys:[sourceStep, sourceStep]})).rejects.toMatchObject({code:"22023"});
  for (const stageDotKeys of [null, {}, [], {[sourceStep]:["draft"],[nextStep]:[]},
    ...[null, "draft", [], ["unknown"], ["draft","draft"], [1], [{}], Array(21).fill("draft")]
      .map(keys => ({[sourceStep]:keys}))]) {
    await expect(share(manager, {...command, stageDotKeys})).rejects.toMatchObject({code:"22023"});
  }
  await expect(share(manager, {...command, stageKeys:[sourceStep,nextStep],
    stageDotKeys:{[sourceStep]:["draft"], [nextStep]:["draft"]}})).rejects.toMatchObject({code:"22023"});
  const skipped = await workflow(manager, {op:"approveSkip",id:dutyId,expectedRevision:1,stepKey:sourceStep,note:"준비 생략"});
  await expect(share(manager, {...command, workflowRevision:skipped.revision})).rejects.toMatchObject({message:"staff_workflow_invalid_step"});
  expect((await inbox(colleague)).handoffs.filter(row => row.caseId === dutyId)).toEqual([]);
  expect((await plans(colleague)).rows.filter(row => row.caseId === dutyId)).toEqual([]);
});

it("preserves full checked titles and rejects handoffs that would silently truncate the selection", async () => {
  const command = dotWorkflowCommand();
  const title = "점".repeat(200);
  const subtasks = Array.from({length:10}, (_,i) => ({key:"dot"+i, title, important:false, done:false}));
  const steps = command.steps.map(step => step.key === sourceStep ? {...step, subtasks} : step);
  const {id} = await workflow(owner, {...command,steps});
  const send = (count: number) => share(owner, {...selection(id),note:"",stageDotKeys:{[sourceStep]:subtasks.slice(0,count).map(dot => dot.key)}});
  await expect(send(10)).rejects.toMatchObject({message:"staff_duty_share_note_too_long"});
  await send(1);
  expect((await inbox(colleague)).handoffs.filter(row => row.caseId === id)).toMatchObject([{note:"점 업무 · " + title}]);
});

it("retains an existing note on a blank update to the same helper without sending it to their replacement", async () => {
  const dutyId = await createDotCase();
  const occurrenceOn = "2026-12-11";
  const plan = await changeDotPlan(owner, saveDotPlan(dutyId, { occurrenceOn, assigneeId: dotHelperC, note: "기존 요청 내용" }));
  const command = { ...base(dutyId, dotHelperC), scope: "dot", workflowRevision: 1, stepKey: sourceStep,
    dotKey: "inspect", planRevision: 1, occurrenceOn, note: "" };
  await share(manager, command);
  expect((await plans(dotHelperC)).rows.find(row => row.id === plan.id)).toMatchObject({note:"기존 요청 내용", revision:2});
  await share(manager, { ...command, planRevision: 2, recipientId: colleague });
  expect((await plans(colleague)).rows.find(row => row.id === plan.id)).toMatchObject({note:"이 점 업무를 맡아 주세요.", revision:3});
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

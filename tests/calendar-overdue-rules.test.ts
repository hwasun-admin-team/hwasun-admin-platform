import { expect, test } from "vitest";
import { completedCalendarOccurrences, owesCalendarWork, overdueProgressIndex, overdueWorkFinished } from "../src/calendar-overdue-rules";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";
import type { WorkflowMapCase, WorkflowMapLink, WorkflowMapStage } from "../src/staff-workflow-map";

const task: SharedDuty = {
  id: "a", title: "교육비 정산", assigneeId: "me", assigneeName: "담당", assignedByName: "팀장",
  assignedAt: "", completedAt: null, completedByName: null, dueOn: "2026-12-12", visibility: "team", structure: null,
};
const plan: WorkflowDotPlan = {
  id: "dot", caseId: "a", dutyId: "a", caseTitle: task.title, stepKey: "one", stepTitle: "정산",
  dotKey: "d0", dotTitle: "정산 확인", occurrenceOn: null, startOn: "2026-12-01", dueOn: "2026-12-11",
  requesterId: "peer", requesterName: "동료", assigneeId: "me", assigneeName: "담당",
  note: "", response: "제출했습니다.", done: false, revision: 1, canManage: false, canWork: true,
  color: null, leadTeam: null, budgetBadge: "", metadata: emptyDutyMetadata, files: [], sharedFiles: [],
};
const stage = (status: WorkflowMapStage["status"], flags: boolean[] = [], key = "one"): WorkflowMapStage => ({
  key, title: "정산", position: 1, status, materialCount: 0,
  dots: flags.map((done, index) => ({ key: "d" + index, title: "정산 확인", done, important: false, materialCount: 0 })),
});
const work: WorkflowMapCase = {
  id: task.id, title: task.title, section: "회계", assigneeId: "me", assigneeName: "담당",
  startOn: null, dueOn: task.dueOn, status: "open", revision: 1, completedAt: null,
  expenditure: null, archiveClass: null, recurring: false, purchaseLinked: false, canEdit: true,
  materialCount: 0, rollupMaterialCount: 0, stages: [],
};
const index = (stages: WorkflowMapStage[], links: WorkflowMapLink[] = []) =>
  overdueProgressIndex({ cases: [{ ...work, stages }], links });

test("대표·공동 담당 업무만 남기고 팀 열람과 완료 업무는 제외한다", () => {
  const row = { task, done: false };
  expect(owesCalendarWork(row, "me")).toBe(true);
  expect(owesCalendarWork(row, "peer")).toBe(false);
  const joint = { ...task, coAssignees: [{ id: "peer", name: "동료" }] };
  expect(owesCalendarWork({ ...row, task: joint }, "peer")).toBe(true);
  expect(owesCalendarWork({ ...row, task: { ...joint, assignmentRole: "viewer" } }, "peer")).toBe(false);
  expect(owesCalendarWork({ ...row, plan, task: { ...task, assignmentRole: "viewer" } }, "me")).toBe(true);
  expect(owesCalendarWork({ ...row, done: true }, "me")).toBe(false);
  expect(owesCalendarWork({ ...row, task: { ...joint, completedAt: "2026-12-12" } }, "peer")).toBe(false);
});

test("전체 완료가 비어 있어도 하위업무가 다 끝났으면 제외한다", () => {
  const structure = { section: "회계", workType: null, checklist: [
    { title: "확인", workType: null }, { title: "제출", workType: null },
  ] };
  const complete = [0, 1].map(index => ({ index, completedAt: "2026-12-10", completedByName: "담당" }));
  const due = (completedSubtasks: typeof complete) =>
    owesCalendarWork({ task: { ...task, structure, completedSubtasks }, done: false }, "me");
  expect(due([])).toBe(true);
  expect(due([complete[0], complete[0]])).toBe(true);
  expect(due(complete)).toBe(false);
});

test("받은 협조는 명시한 기한과 직접 완료 권한을 확인한다. 답변만으로는 완료되지 않는다", () => {
  const due = (fields: Partial<WorkflowDotPlan>) => owesCalendarWork({ task, done: false, plan: { ...plan, ...fields } }, "me");
  expect(due({})).toBe(true);
  expect(due({ done: true })).toBe(false);
  expect(due({ canWork: false })).toBe(false);
  expect(due({ startOn: plan.dueOn })).toBe(false);
  expect(due({ dueOn: null, occurrenceOn: task.dueOn })).toBe(false);
  expect(due({ assigneeId: "peer", requesterId: "me", canManage: true })).toBe(false);
  expect(due({ assigneeId: "other", canManage: true })).toBe(false);
  expect(due({ assigneeId: null, requesterId: "me", startOn: plan.dueOn })).toBe(true);
});

test("빈 단계·빈 점 목록과 일부 완료를 전체 완료로 판단하지 않는다", () => {
  const finished = (...steps: WorkflowMapStage[]) => overdueWorkFinished(index(steps), task.id, null, []);
  expect(finished()).toBe(false);
  expect(finished(stage("active"))).toBe(false);
  expect(finished(stage("done"), stage("waiting", [], "two"))).toBe(false);
  expect(finished(stage("active", [true, false]))).toBe(false);
  expect(finished(stage("active", [true]), stage("pending", [false], "two"))).toBe(false);
  expect(finished(stage("done", [false]), stage("done", [], "two"))).toBe(true);
  expect(finished(stage("active", [true]), stage("waiting", [true], "two"))).toBe(true);
  expect(finished(stage("done"), stage("not_applicable", [false], "two"))).toBe(true);
  expect(finished(stage("pending", [true]), stage("skipped", [false], "two"))).toBe(true);
  expect(overdueWorkFinished(index([stage("skipped", [false])]), task.id, null, [], "one")).toBe(true);
});

test("완료 여부는 같은 회차·단계·점에만 적용하고 누락된 상태로 업무를 숨기지 않는다", () => {
  const state = index([stage("pending", [true])]);
  const completed = [{ ...plan, done: true, occurrenceOn: "2026-12-08" }];
  expect(overdueWorkFinished(state, task.id, "2026-12-08", completed)).toBe(true);
  expect(overdueWorkFinished(state, task.id, "2026-12-09", completed)).toBe(false);
  expect(overdueWorkFinished(state, task.id, "2026-12-08", [{ ...completed[0], stepKey: "another" }])).toBe(false);
  expect(overdueWorkFinished(state, task.id, "2026-12-08", [{ ...completed[0], caseId: "another" }])).toBe(false);
  expect(overdueWorkFinished(state, "unknown", "2026-12-08", completed)).toBe(false);
});

test("반복 업무는 그날의 모든 점과 나머지 단계가 끝난 날짜만 회차 완료로 남긴다", () => {
  const done = { ...plan, done: true, occurrenceOn: "2026-12-08" };
  const plans = [done, { ...done, dotKey: "d1" }, { ...done, occurrenceOn: "2026-12-09" }];
  const items = stage("active", [false, false]);
  const snapshot = index([items, stage("done", [], "two")]);
  expect([...completedCalendarOccurrences(snapshot, plans).get(task.id)!]).toEqual(["2026-12-08"]);
  expect(completedCalendarOccurrences(snapshot, plans.slice(1)).size).toBe(0);
  expect(completedCalendarOccurrences(index([items, stage("pending", [], "two")]), plans).size).toBe(0);
  expect(completedCalendarOccurrences(index([items]), [done, { ...plans[1], caseId: "other" }]).size).toBe(0);
  expect(completedCalendarOccurrences(undefined, plans).size).toBe(0);
});

test("연결한 점 업무 하나가 남아도 미완료다", () => {
  const link: WorkflowMapLink = { id: "link", caseId: work.id, stepKey: "one", dutyId: "linked", childIndex: null,
    occurrenceOn: null, title: "추가 확인", hasWorkflow: false, wholeCase: false, sourceRevision: 1, revision: 1,
    recurring: false, canMove: true, completedAt: null, startOn: null, dueOn: task.dueOn, materialCount: 0 };
  const stages = [stage("active", [true])];
  const completed = [{ ...plan, done: true, occurrenceOn: "2026-12-08" }];
  expect(completedCalendarOccurrences(index(stages, [link]), completed).size).toBe(0);
  const later = { ...link, occurrenceOn: "2026-12-09" };
  expect(completedCalendarOccurrences(index(stages, [later]), completed).get(task.id)?.has("2026-12-08")).toBe(true);
  expect(overdueWorkFinished(index(stages, [link]), task.id, null, [])).toBe(false);
  expect(overdueWorkFinished(index(stages, [{ ...link, completedAt: "2026-12-09" }]), task.id, null, [])).toBe(true);
});

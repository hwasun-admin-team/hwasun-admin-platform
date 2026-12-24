import { expect, test } from "vitest";
import { overdueProgressIndex } from "../src/calendar-overdue-rules";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";
import type { WorkflowMapCase, WorkflowMapStage } from "../src/staff-workflow-map";
import { todayOverdueCandidates, todayOverdueResult } from "../src/today-overdue";

const today = "2027-01-05";
const task: SharedDuty = {
  id: "a", title: "교육비 정산", assigneeId: "me", assigneeName: "담당", assignedByName: "팀장",
  assignedAt: "", completedAt: null, completedByName: null, dueOn: "2027-01-02", visibility: "team", structure: null,
};
const plan: WorkflowDotPlan = {
  id: "dot", caseId: "a", dutyId: "a", caseTitle: task.title, stepKey: "one", stepTitle: "정산",
  dotKey: "d", dotTitle: "정산 확인", occurrenceOn: null, startOn: "2026-12-29", dueOn: "2027-01-04",
  requesterId: "peer", requesterName: "동료", assigneeId: "me", assigneeName: "담당",
  note: "", response: "제출했습니다.", done: false, revision: 1, canManage: false, canWork: true,
  color: null, leadTeam: null, budgetBadge: "", metadata: emptyDutyMetadata, files: [], sharedFiles: [],
};
const stage: WorkflowMapStage = { key: "one", title: "정산", position: 1, status: "active", materialCount: 0,
  dots: [{ key: "d", title: "정산 확인", done: false, important: false, materialCount: 0 }] };
const work: WorkflowMapCase = {
  id: task.id, title: task.title, section: "회계", assigneeId: "me", assigneeName: "담당",
  startOn: null, dueOn: task.dueOn, status: "open", revision: 1, completedAt: null,
  expenditure: null, archiveClass: null, recurring: false, purchaseLinked: false, canEdit: true,
  materialCount: 0, rollupMaterialCount: 0, stages: [stage],
};
function rows(tasks: SharedDuty[], plans: WorkflowDotPlan[] = [], cases: WorkflowMapCase[] = [], hidden: string[] = []) {
  const candidates = todayOverdueCandidates({ tasks, plans, actorId: "me", today }, JSON.stringify(hidden));
  return todayOverdueResult(candidates, plans, overdueProgressIndex({ cases, links: [] })).rows;
}

test("지난 13일의 내 담당과 공동 담당만 기한순으로 한 번씩 표시한다", () => {
  const joint: SharedDuty = { ...task, id: "b", dueOn: "2026-12-23", assigneeId: "other",
    assignmentRole: "coassignee", coAssignees: [{ id: "me", name: "담당" }] };
  const result = rows([task, joint, task,
    { ...task, id: "old", dueOn: "2026-12-22" }, { ...task, id: "now", dueOn: today },
    { ...task, id: "tomorrow", dueOn: "2027-01-06" }, { ...task, id: "unset", dueOn: null },
    { ...task, id: "done", completedAt: today }, { ...task, id: "peer", assigneeId: "other" },
    { ...joint, id: "viewer", assignmentRole: "viewer" },
  ]);
  expect(result.map(row => row.key)).toEqual(["2026-12-23:duty:b", "2027-01-02:duty:a"]);
  expect(result[0].href).toBe("?view=common-staff-duties&resultDuty=b");
  expect(result[0]).toMatchObject({category:"shared", joint:true});
  expect(result[1]).toMatchObject({category:"shared", shape:"bar"});
});

test("기한을 상속한 항목과 별도 마감인 하위업무를 분리하고 완료와 제외를 반영한다", () => {
  const parent: SharedDuty = { ...task, structure: { section: "회계", workType: null, checklist: [
    { title: "지출", workType: null }, { title: "정산", workType: null },
    { title: "알림", workType: null, childKind: "dot" },
    { title: "확인", workType: null, childKind: "dot", schedule: { startOn: "2026-12-28", dueOn: "2027-01-01", recurring: false } },
  ] }, completedSubtasks: [{ index: 0, completedAt: today, completedByName: "담당" }] };
  expect(rows([parent]).map(row => row.title)).toEqual(["확인", "정산"]);
  expect(rows([parent], [], [], ["2027-01-02:duty:a:1"])).toMatchObject([
    { title: "확인", dueOn: "2027-01-01", key: "2027-01-01:duty:a:3", href: "?view=common-staff-duties&resultDuty=a&resultChild=3" },
  ]);
  expect(rows([{ ...parent, completedAt: today }])).toEqual([]);
});

test("반복 일정은 원본과 회차의 제외 키, 직접 숨긴 날짜와 회차별 완료 기록을 구분한다", () => {
  const daily: SharedDuty = { ...task, dueOn: "2026-12-31",
    calendar: { startOn: null, recurring: true, repeat: "daily", importance: "normal", color: null },
    datePresence: [{ childIndex: null, date: "2027-01-03", visible: false }] };
  const checked = { ...plan, occurrenceOn: "2027-01-02", done: true };
  const hidden = ["2027-01-01:duty:a:2027-01-01"];
  const result = rows([daily], [checked], [work], hidden);
  expect(result.map(row => row.key)).toEqual(["2026-12-31:duty:a", "2027-01-04:duty:a:2027-01-04"]);
  expect(result[1].href).toBe("?view=common-staff-duties&resultDuty=a&resultDate=2027-01-04");
  expect(rows([daily], [checked], [work], [...hidden, "2026-12-31:duty:a"])).toEqual(result.slice(1));
});

test("상위 업무를 열 수 없어도 직접 처리할 수 있는 협조 마감은 표시하되 단순 표시일과 보낸 협조는 제외한다", () => {
  const result = rows([], [plan, plan, { ...plan, id: "marker", startOn: plan.dueOn },
    { ...plan, id: "daily", daily:true, occurrenceOn:plan.dueOn },
    { ...plan, id: "closed", canWork: false }, { ...plan, id: "finished", done: true },
    { ...plan, id: "sent", requesterId: "me", assigneeId: "other" },
    { ...plan, id: "own", assigneeId: null, requesterId: "me", dueOn: plan.startOn }]);
  expect(result.map(row => row.key)).toEqual(["2026-12-29:dot:own", "2027-01-04:dot:dot"]);
  expect(result[1].href).toBe("?view=common-staff-duties&dotAssignment=dot");
  expect(result[1]).toMatchObject({category:"cooperation", shape:"dot"});
  expect(rows([{ ...task, calendar:{startOn:null, importance:"normal", recurring:false, color:"#31578f"} }], [plan])
    .map(item=>item.color)).toEqual(["#31578f","#31578f"]);
  expect(rows([], [plan], [], ["2027-01-04:dot:dot"])).toEqual([]);
});

test("종료한 업무, 완료한 단계와 제외된 단계의 점 업무를 구분한다", () => {
  expect(rows([task], [plan], [{ ...work, status: "closed" }])).toEqual([]);
  expect(rows([task], [plan], [{ ...work, stages: [{ ...stage, status: "done" }] }])).toEqual([]);
  expect(rows([task], [plan], [{ ...work, stages: [{ ...stage, dots: [{ ...stage.dots[0], done: true }] }] }])).toEqual([]);
  const partial: WorkflowMapCase = { ...work, stages: [{ ...stage, status: "skipped" }, { ...stage, key: "other" }] };
  expect(rows([task], [plan], [partial]).map(row => row.title)).toEqual([task.title]);
});

test("단계 조회 중에는 기다리고 실패하면 확정된 마감과 조회 오류를 함께 반환한다", () => {
  const input = { actorId: "me", today, tasks: [task], plans: [] };
  const items = todayOverdueCandidates(input, "bad-json");
  expect(todayOverdueResult(items, [], undefined)).toEqual({ loading: true, failed: false, rows: [] });
  expect(todayOverdueResult(items, [], null)).toEqual({ loading: false, failed: true, rows: rows([task]) });
  expect(todayOverdueResult([], [], undefined)).toEqual({ loading: false, failed: false, rows: [] });
  expect(todayOverdueCandidates({ ...input, actorId: "" }, null)).toEqual([]);
  expect(todayOverdueCandidates({ ...input, today: "invalid" }, null)).toEqual([]);
});

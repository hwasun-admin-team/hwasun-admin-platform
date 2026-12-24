import { expect, test } from "vitest";
import { completedQuery, completedResults } from "../src/today-completed-query";
import { todayHistoryItems } from "../src/today-history";
import { todayDutyHref } from "../src/today-overdue";
import { stageHelpHref } from "../src/staff-workflow-help-address";
import { dotAssignmentHref } from "../src/workflow-dot-assignment-events";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";

test.each([
  ["지난달 완료한 업무 찾아줘", "previousMonth", ""],
  ["지난달 완료한 결의서 찾아줘", "previousMonth", "결의서"],
  ["저번 달에 완료한 결의서 업무를 보여 주세요.", "previousMonth", "결의서"],
  ["이번 주 완료한 업무", "week", ""],
  ["이번달 완료 내역", "month", ""],
  ["이번 달에 내가 마친 ㅊㅅㅂ", "month", "ㅊㅅㅂ"],
  ["오늘 완료한 업무", "day", ""],
  ["오늘 완료된 업무 목록", "day", ""],
] as const)("기간별 완료 내역 검색 · %s", (text, range, term) => {
  expect(completedQuery(text)).toEqual({ range, term });
});

test.each([
  "", "완료한 업무", "지난달 완료 보고서 찾아줘", "오늘 미완료한 업무", "지난달 자료 찾아줘",
  "지난달 완료한 업무의 첨부 파일 찾아줘", "이번 달 완료한 업무 증빙 보여줘", "오늘 결의서 완료해줘",
  "지난달 완료한 결의서 찾아서 내일 점 업무로 등록해줘", "오늘 완료한 업무 저장", "이번 주 완료 취소",
  "오늘 완료한 업무를 삭제해줘", "내일 완료한 업무", "지난주 완료 내역",
])("다른 요청을 완료 조회로 바꾸지 않는다 · %s", text => {
  expect(completedQuery(text)).toBeUndefined();
});

const sources = { today: "2027-01-05", actorId: "me" };
function duty(id: string, completedAt: string | null, title = "일반 결의서"): SharedDuty {
  return { id, title, assigneeId: "me", assigneeName: "담당", assignedByName: "배정", assignedAt: "",
    dueOn: "2026-11-27", visibility: "private", structure: null, completedAt, completedByName: null };
}
const tasks = [
  duty("before", "2026-11-30T14:59:59.999Z"),
  duty("start", "2026-11-30T15:00:00Z"),
  duty("end", "2026-12-31T14:59:59.999Z", "출석부 확인"),
  duty("newYear", "2026-12-31T15:00:00Z"),
  duty("monday", "2027-01-03T15:00:00Z"),
  duty("today", "2027-01-04T15:00:00Z"),
  duty("tomorrow", "2027-01-05T15:00:00Z"),
  duty("pending", null),
  duty("malformed", "invalid"),
];
const find = (text: string) => completedResults({ ...sources, tasks }, completedQuery(text)!);

test("연말 경계를 서울 완료 시각으로 자르고 기존 주간·일간 내역과 같은 순서를 유지한다", () => {
  expect(find("지난달 완료한 업무").map(r => [r.key, r.date, r.time])).toEqual([
    ["duty:end", "2026-12-31", "23:59"], ["duty:start", "2026-12-01", "00:00"],
  ]);
  expect(find("이번 달 완료한 업무").map(r => r.key)).toEqual(["duty:today", "duty:monday", "duty:newYear"]);
  expect(find("이번 주 완료한 업무").map(r => r.key)).toEqual(["duty:today", "duty:monday"]);
  expect(find("오늘 완료한 업무").map(r => r.key)).toEqual(["duty:today"]);
  expect(find("이번 주 완료한 업무").map(r => r.href)).toEqual(
    todayHistoryItems({ ...sources, tasks }, "week").map(r => r.href));
});

test("제목·초성 검색은 동일 이름의 원본 주소를 보존하고 취소용 내부 데이터는 노출하지 않는다", () => {
  expect(find("지난달 완료한 결의서 찾아줘").map(r => r.href)).toEqual([todayDutyHref("start")]);
  expect(find("지난달 완료한 ㅊㅅㅂ").map(r => r.href)).toEqual([todayDutyHref("end")]);
  expect(find("이번 달 완료한 결의서")).toHaveLength(3);
  expect(find("지난달 완료한 업무").every(r => !("restore" in r))).toBe(true);
});

test("윤년 2월과 3월 말, 잘못된 기준일과 빈 계정을 구분한다", () => {
  const query = completedQuery("지난달 완료한 업무")!;
  const leap = { ...sources, today:"2024-03-31", tasks:[
    duty("leap", "2024-02-29T14:59:59Z"), duty("march", "2024-02-29T15:00:00Z"),
  ] };
  expect(completedResults(leap, query).map(r => r.key)).toEqual(["duty:leap"]);
  expect(completedResults({ ...leap, today:"2024-02-31" }, query)).toEqual([]);
  expect(completedResults({ ...leap, actorId:"" }, query)).toEqual([]);
});

test("열람 전용 및 타인의 업무를 제외하고 받은 점 업무와 종결한 협조의 원본을 유지한다", () => {
  const completedAt = "2026-12-15T03:30:00Z";
  const plan: WorkflowDotPlan = {
    id: "dot", caseId: "case", dutyId: "case", caseTitle: "정산", stepKey: "run", stepTitle: "진행",
    dotKey: "check", dotTitle: "검토", occurrenceOn: null, startOn: null, dueOn: null,
    requesterId: "other", requesterName: "요청자", assigneeId: "me", assigneeName: "담당",
    note: "내부 메모", response: "", done: true, completedAt, revision: 1, canManage: false, canWork: true,
    color: null, leadTeam: null, budgetBadge: "", metadata: emptyDutyMetadata, files: [], sharedFiles: [],
  };
  const request: StageHelpRequest = {
    id: "request", caseId: "case", caseTitle: "점검", stepKey: "run", stepTitle: "진행",
    senderId: "other", recipientId: "me", senderName: "요청자", recipientName: "담당", state: "resolved",
    note: "", response: "", requestedAt: completedAt, answeredAt: completedAt,
    resolvedAt: "2026-12-16T00:00:00Z", resolverName: null, files: [], canAnswer: false, canResolve: false, canOpenCase: false,
  };
  const rows = completedResults({ ...sources,
    tasks: [{ ...duty("viewer", completedAt), assignmentRole: "viewer" }, { ...duty("other", completedAt), assigneeId:"other" }],
    plans: [plan, { ...plan, id:"another", assigneeId:"third" }],
    requests: [request, { ...request, id:"hidden", recipientId:"third" }],
  }, completedQuery("지난달 완료한 업무")!);
  expect(rows.map(r => r.href)).toEqual([stageHelpHref("request"), dotAssignmentHref("dot")]);
  expect(JSON.stringify(rows)).not.toContain("내부 메모");
});

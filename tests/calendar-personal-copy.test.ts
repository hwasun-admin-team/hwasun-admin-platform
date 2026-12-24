import { expect, test } from "vitest";
import { favoriteCopyTitle, favoriteTitleIndex } from "../src/calendar-favorite-title";
import type { WorkflowCaseSummary } from "../src/staff-workflow-model";
import { calendarCopyIndex, favoriteChecklist, favoriteMetadata, personalCopy, previousRequests } from "../src/calendar-personal-copy";
import type { CalendarQuickTask } from "../src/shared-duty-calendar-suggestions";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";

const timestamp = "2026-12-02T10:00:00+09:00";
const source: SharedDuty = {
  id: "original", title: "월말 정산", assigneeId: "peer", assigneeName: "동료", assignedByName: "팀장",
  assignedAt: timestamp, dueOn: "2026-12-02", visibility: "team", coAssignees: [{ id: "other", name: "공동 담당" }],
  revision: 3, completedAt: timestamp, completedByName: "동료", sharedByStageHelp: true, purchaseLinked: true,
  boardSource: { taskId: "board", itemId: "item", quickPlacement: true },
  datePresence: [{ date: "2026-12-01", childIndex: null, visible: false }],
  metadata: { leadTeam: "행정팀", expenditure: true, budgetSource: "교육청", paymentMethod: "카드", amount: 3000, memo: "이전 메모" },
  structure: { section: "예산·회계", workType: "primary", checklist: [
    { title: "영수증 확인", workType: "secondary", childKind: "dot" },
    { title: "증빙 취합", workType: "secondary", childKind: "band",
      schedule: { startOn: "2026-11-30", dueOn: "2026-12-01", recurring: true } },
  ] },
  calendar: { startOn: "2026-11-28", importance: "high", color: "#078659", bandScope: "administration",
    startTime: "10:00", endTime: "11:00", recurring: true, repeat: "weekly", repeatRule: { days: [2] } },
};
const quick: CalendarQuickTask = {
  id: "task:original", parentId: source.id, title: source.title, category: "예산·회계", workType: "primary",
  kind: "existing", shape: "bar", favoriteSource: "shared", recurring: true, recentCount: 2, lastUsedOn: source.dueOn,
};

test("자주 쓰는 업무의 완료 기록과 체크 항목도 중복 확인에 포함한다", () => {
  const names = favoriteTitleIndex([source, { ...source, title: "월말 정산 (1)" }]);
  expect(favoriteCopyTitle(names, source.title)).toBe("월말 정산 (2)");
  expect(favoriteCopyTitle(names, "월말 정산 (1)")).toBe("월말 정산 (2)");
  expect(favoriteCopyTitle(names, source.title, "영수증 확인")).toBe("영수증 확인 (1)");
  expect(favoriteCopyTitle(names, source.title, "  다음 달 정산  ")).toBe("다음 달 정산");
  expect(favoriteCopyTitle(names, source.title, "  ")).toBe("");
});

test("직접 쓴 이름은 정규화해서 비교하고 연도와 월 표기는 유지한다", () => {
  const names = favoriteTitleIndex([{ ...source, title: "ABC 정산" }]);
  expect(favoriteCopyTitle(names, source.title, "ＡＢＣ  정산")).toBe("ＡＢＣ  정산 (1)");
  expect(favoriteCopyTitle(names, "계획 (2026)")).toBe("계획 (2026) (1)");
  expect(favoriteCopyTitle(names, "계획(12월)")).toBe("계획(12월) (1)");
  expect(favoriteCopyTitle(names, "계획 (9)")).toBe("계획 (10)");
  expect(favoriteCopyTitle(names, source.title, "월말 정산 (7)")).toBe("월말 정산 (7)");
});

test("한도에 닿는 제목은 이모지를 자르지 않고 번호가 들어갈 만큼만 줄인다", () => {
  const base = "가".repeat(995);
  const title = base + "🗓업무명";
  const first = favoriteCopyTitle(new Set(), title);
  expect(first).toBe(base + " (1)");
  expect(favoriteCopyTitle(new Set([first]), title)).toBe(base + " (2)");
  expect(title.length).toBe(1000);
});

test("빈 사본에 같은 개인 업무의 원본만 제안하고 다른 분류·직원·체크 항목은 제외한다", () => {
  const current = {...quick,favoriteSource:"mine" as const,own:true,parentId:"new"};
  const row = {...current,parentId:"prior"};
  const tasks = [current,row,{...row,boardKey:"other"},{...row,category:"다른 분야"},{...row,repeat:"daily" as const},
    {...row,shape:"dot" as const},{...row,childIndex:1},{...row,favoriteSource:"shared" as const},
    {...row,parentId:"peer"},{...row,parentId:"assigned"},{...row,parentId:"missing"}];
  const groups = [{key:"all",category:current.category,lastUsedOn:null,recentCount:0,tasks}];
  const workflows = new Map(["prior","peer","assigned","missing"].map(id=>[id,{id} as WorkflowCaseSummary]));
  const byId = new Map(["new","prior","peer","assigned"].map(id=>[id,{...source,id,assigneeId:id==="peer"?"them":"me",assignedByMe:id!=="assigned"}]));
  const sourceFor=calendarCopyIndex(groups,workflows,byId);
  expect(sourceFor(current)).toEqual([row]);
  expect(calendarCopyIndex(groups,workflows,byId,new Set([row.id]))(current)).toEqual([]);
  expect(sourceFor({...current,childIndex:0})).toEqual([]);
  workflows.set("new",{id:"new"} as WorkflowCaseSummary);
  expect(calendarCopyIndex(groups,workflows,byId)(current)).toEqual([current,row]);
});

test("업무 전체를 복사하면 세부 일정과 유형을 유지하고 다른 사람의 메모와 반복 설정은 제외한다", () => {
  expect(favoriteChecklist(source,"2027-01-02")).toStrictEqual([
    { title:"영수증 확인",workType:"secondary",childKind:"dot" },
    { title:"증빙 취합",workType:"secondary",childKind:"band",schedule:{startOn:"2026-12-31",dueOn:"2027-01-01",recurring:false} },
  ]);
  expect(favoriteMetadata(source,"me")).toMatchObject({leadTeam:null,memo:"",amount:3000});
  expect(favoriteMetadata({...source,assignedByMe:true},"peer")?.memo).toBe("이전 메모");
  expect(source.structure?.checklist[1].schedule?.recurring).toBe(true);
});

test("공유 띠를 연도 경계에 복사해도 기간과 표시 정보만 유지하고 내 비공개 업무로 새로 만든다", () => {
  const original = structuredClone(source);
  const command = personalCopy(quick, source, "me", "2027-01-02");
  expect(command).toStrictEqual({
    op: "create", title: "월말 정산", assigneeId: "me", dueOn: "2027-01-02", visibility: "private",
    structure: { section: "예산·회계", workType: "primary", checklist: [] },
    calendar: { importance: "high", priority:"normal", recurring: false, bandScope: "personal", color: "#078659",
      startOn: "2026-12-29", startTime: "10:00", endTime: "11:00" },
  });
  expect(source).toStrictEqual(original);
});

test("하위 점과 띠는 상위 업무의 기간·시간·연결을 가져오지 않고 자기 일정만 사용한다", () => {
  const child = { ...quick, childIndex: 0, title: "영수증 확인", workType: "secondary" } as const;
  const dot = personalCopy({ ...child, shape: "dot" }, source, "me", "2026-12-25");
  expect(dot).toStrictEqual({
    op: "create", title: "영수증 확인", assigneeId: "me", dueOn: "2026-12-25", visibility: "private",
    structure: { section: "예산·회계", workType: "secondary", checklist: [] },
    calendar: { importance: "low", priority:"normal", recurring: false, bandScope: "personal", color: "#078659", startOn: null },
  });
  const bar = personalCopy({ ...child, childIndex: 1, title: "증빙 취합" }, source, "me", "2026-12-25");
  expect(bar.calendar).toStrictEqual({ ...dot.calendar, importance: "high", startOn: "2026-12-24" });
});

test("분장표 기본 업무는 분류를 유지하고 원본 연결 없이 생성한다", () => {
  const template: CalendarQuickTask = { kind: "template", id: "board:1", boardKey: "board:1", title: "교실 점검",
    category: "교육운영", shape: "dot", recentCount: 0, lastUsedOn: null };
  expect(personalCopy(template, undefined, "me", "2026-12-15")).toStrictEqual({
    op: "create", title: "교실 점검", assigneeId: "me", dueOn: "2026-12-15", visibility: "private",
    structure: { section: "교육운영", workType: null, checklist: [] },
    calendar: { importance: "low", priority:"normal", recurring: false, bandScope: "personal", color: null, startOn: null },
  });
});

const file: StaffWorkflowFile = {
  id: "file", caseId: source.id, kind: "material", stepKey: "review", name: "이전 영수증.pdf",
  mime: "application/pdf", size: 1024, sha256: "a".repeat(64), uploadedAt: timestamp, uploaderName: "동료",
};
const common = {
  id: "one", caseId: source.id, caseTitle: source.title, stepKey: "review", stepTitle: "검토",
  dotKey: "dot", dotTitle: "영수증 확인", note: "증빙 부탁합니다.", response: "제출했습니다.",
  files: [file], sharedFiles: [{ ...file, id: "shared-file" }],
};
const request: StageHelpRequest = {
  ...common, senderId: "me", senderName: "나", recipientId: "peer", recipientName: "동료", material: "영수증",
  state: "answered", requestedAt: timestamp, answeredAt: timestamp, resolvedAt: null, resolverName: null,
  unread: true, alertAt: timestamp, canAnswer: false, canResolve: true, canOpenCase: true,
};
const plan: WorkflowDotPlan = {
  ...common, dutyId: source.id, requesterId: "me", requesterName: "나", assigneeId: "other", assigneeName: "공동 담당",
  occurrenceOn: null, startOn: null, dueOn: source.dueOn, done: true, revision: 3, canManage: true, canWork: false,
  color: null, leadTeam: "행정팀", budgetBadge: "카드", metadata: source.metadata!,
};

test("같은 원본에서 내가 다른 사람에게 보낸 협조와 점 업무 배정만 제안한다", () => {
  const rows = previousRequests(source.id, "me", [
    request, { ...request, caseId: "same-title" }, { ...request, senderId: "other" },
    { ...request, senderId: "peer", recipientId: "me" }, { ...request, recipientId: "me" },
  ], [
    plan, { ...plan, caseId: "same-title" }, { ...plan, requesterId: "peer" },
    { ...plan, assigneeId: "me" }, { ...plan, assigneeId: null },
  ]);
  expect(rows.map(row => row.key)).toEqual(["request:one", "plan:one"]);
  expect(previousRequests(source.id, "other", [request], [plan])).toEqual([]);
});

test("요청 문구와 자료명만 제안하고 제출 파일·공유 파일·답변·알림·기존 처리 상태는 제외한다", () => {
  const instructions = { stepKey: "review", stepTitle: "검토", dotTitle: "영수증 확인", note: "증빙 부탁합니다." };
  expect(previousRequests(source.id, "me", [request], [plan])).toStrictEqual([
    { ...instructions, key: "request:one", recipientId: "peer", name: "동료", material: "영수증" },
    { ...instructions, key: "plan:one", recipientId: "other", name: "공동 담당", assignment: true },
  ]);
});

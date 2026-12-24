import { expect, test } from "vitest";
import { receivedHelpRows, type ReceivedHelpRow } from "../src/received-help";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";
import { stageHelpHref } from "../src/staff-workflow-help-address";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";
import { agendaLookup, remainingAgenda, timelineEntry } from "../src/today-agenda";
import { analysisIntent } from "../src/today-analysis-intent";
import { interpretToday } from "../src/today-assistant-intent";
import { completedQuery } from "../src/today-completed-query";
import { todayDutyHref } from "../src/today-overdue";
import { todayTimelineRows } from "../src/today-timeline-model";
import { dotAssignmentHref } from "../src/workflow-dot-assignment-events";

const today = "2026-12-24";
const me = "me";
const task: SharedDuty = {
  id:"work", title:"결의서 확인", assigneeId:me, assigneeName:"담당", assignedByName:"배정",
  assignedAt:"", dueOn:today, visibility:"private", structure:null, completedAt:null, completedByName:null,
};
const plan: WorkflowDotPlan = {
  id:"dot", caseId:"case", dutyId:"case", caseTitle:"점검", stepKey:"s", stepTitle:"진행",
  dotKey:"d", dotTitle:"출석부 대조", startOn:"2026-12-23", dueOn:today, occurrenceOn:null,
  assigneeId:me, assigneeName:"담당", requesterId:"peer", requesterName:"요청자", revision:1,
  canWork:true, canManage:false, note:"원본 요청 내용", response:"자료 제출함", done:false,
  color:null, leadTeam:null, budgetBadge:"", metadata:emptyDutyMetadata, files:[], sharedFiles:[],
};
const request: StageHelpRequest = {
  id:"in", caseId:"case", caseTitle:"교육 결과", stepKey:"s", stepTitle:"정산",
  senderId:"other", senderName:"동료", recipientId:me, recipientName:"담당",
  note:"원본 요청 내용", response:"", state:"requested", requestedAt:"2026-12-23T15:00:00Z",
  answeredAt:null, resolvedAt:null, resolverName:null, files:[], canAnswer:true, canResolve:false, canOpenCase:false,
};

test.each([
  ["오늘 마감인 협조만 보여줘", "cooperationDue"],
  ["내가 오늘까지 답해야 하는 요청이 있어?", "cooperationDue"],
  ["오늘 마감인 협조", "cooperationDue"],
  ["오늘 마감 업무 알려줘", "due"],
  ["마감이 오늘인 업무만 보여 주세요.", "due"],
  ["기한 지난 업무", "overdue"],
  ["기한이 지난 업무만 찾아줘", "overdue"],
  ["내가 처리할 협조 요청", "cooperation"],
  ["남은 협조 업무", "cooperation"],
])("제목 검색과 구분하는 업무 조건 · %s", (text, filter) => {
  expect(agendaLookup(text)).toEqual({kind:"lookup",filter});
});

test.each([
  "남은 업무", "지금 뭘 먼저 해야 해?", "왜 확인 대기 중이야?", "단계별로 빠진 증빙은?",
  "지난달 완료한 업무 찾아줘", "오늘 완료한 업무", "지난달 자료 찾아줘", "내일 마감 업무",
  "오늘 마감인 협조 자료 찾아줘", "오늘 마감인 협조로 등록해줘", "오늘 마감 업무 저장해줘",
  "오늘 마감 업무 완료해줘", "기한 지난 업무를 삭제해줘", "내일 오후 2시 서류 확인 점 업무 등록",
])("다른 요청의 의미를 가로채지 않는다 · %s", text => {
  expect(agendaLookup(text)).toBeUndefined();
});

test("남은 업무·우선순위·대기·완료 이력은 각 전용 해석기로 분기한다", () => {
  expect(interpretToday("남은 업무", today)).toEqual({kind:"today",filter:"pending"});
  expect(analysisIntent("지금 뭘 먼저 해야 해?")?.focus).toBe("priority");
  expect(analysisIntent("왜 확인 대기 중이야?")?.focus).toBe("blockers");
  expect(completedQuery("지난달 완료한 업무 찾아줘")).toEqual({range:"previousMonth",term:""});
});

test("내 업무 하나와 답변해야 하는 자료 요청 하나가 모두 남은 업무에 들어간다", () => {
  const rows = todayTimelineRows([task], [], me, today);
  const help = receivedHelpRows([request,request], me, today);
  const entries = remainingAgenda(rows, help, [], me, today);
  expect(entries).toHaveLength(2);
  expect(entries[0]).toMatchObject({label:"내 업무",due:today,href:todayDutyHref(task.id)});
  expect(entries[1]).toMatchObject({label:"답변 필요",cooperation:true,href:stageHelpHref(request.id)});
  expect(entries[1].due).toBeUndefined();
  expect(JSON.stringify(entries)).not.toContain(request.note);
  expect(remainingAgenda(rows, [], [], me, today)).toEqual(entries.slice(0,1));
  expect(remainingAgenda([], help, [], me, today)).toEqual(entries.slice(1));
});

test("공유 업무는 대표 담당, 협조 점 업무는 미완료 상태의 처리 권한이 있는 수신자만 남는다", () => {
  const rows = todayTimelineRows([
    {...task,visibility:"team"},
    {...task,id:"viewer",assignmentRole:"viewer"},
    {...task,id:"joint",assigneeId:"other",coAssignees:[{id:me,name:"담당"}],assignmentRole:"coassignee"},
    {...task,id:"closed",completedAt:today+"T10:00:00+09:00"},
    {...task,id:"other",assigneeId:"other"},
  ], [plan, {...plan,id:"locked",canWork:false}, {...plan,id:"sent",requesterId:me,assigneeId:"other"},
    {...plan,id:"done",done:true,completedAt:today+"T11:00:00+09:00"}], me, today);
  const entries = remainingAgenda(rows, [], [], me, today);
  expect(entries).toHaveLength(2);
  expect(entries.find(e => !e.cooperation)).toMatchObject({href:todayDutyHref(task.id),label:"공유 업무"});
  expect(entries.find(e => e.cooperation)).toMatchObject({href:dotAssignmentHref(plan.id),label:"협조 업무",due:today});
});

test("오늘에 표시된 하루짜리 협조를 오늘 마감으로 단정하지 않는다", () => {
  const rows = todayTimelineRows([], [{...plan,startOn:today}], me, today);
  expect(remainingAgenda(rows, [], [], me, today)).toEqual([
    expect.objectContaining({due:null,cooperation:true,href:dotAssignmentHref(plan.id)}),
  ]);
});

test("응답 대기·완료·읽기 전용·다른 계정의 요청을 빼고 보낸 요청은 내 답변 검토 차례만 센다", () => {
  const help = receivedHelpRows([request,{...request,id:"view",canAnswer:false},
    {...request,id:"waiting",state:"answered"},{...request,id:"done",state:"resolved"}],me,today);
  const review: ReceivedHelpRow = {...help[0],key:"stage:review",request:{
    ...request,id:"review",state:"answered",senderId:me,recipientId:"other",canResolve:true,canAnswer:false,
  }};
  const reviews = [review,
    {...review,key:"stage:locked",request:{...review.request,id:"locked",canResolve:false}},
    {...review,key:"stage:away",request:{...review.request,id:"away",senderId:"someone"}},
    {...review,key:"stage:self",request:{...review.request,id:"self",recipientId:me}},
  ];
  const entries = remainingAgenda([], help, reviews, me, today);
  expect(entries.map(e => [e.label,e.href])).toEqual([
    ["답변 필요",stageHelpHref(request.id)],["답변 검토",stageHelpHref("review")],
  ]);
});

test("반복 업무는 해당 회차와 하위 항목의 주소를 보존한다", () => {
  const row = todayTimelineRows([task], [], me, today)[0];
  if (row.kind !== "duty") throw Error("업무 행 누락");
  const item = timelineEntry({...row,childIndex:1,recurring:true,occurrenceOn:"2026-12-22",
    startTime:null,endTime:"17:00",parentTitle:"상위 업무"},today);
  expect(item.href).toBe(todayDutyHref(task.id,1,"2026-12-22"));
  expect(item.detail).toBe("17:00까지 · 오늘 마감 · 상위 업무");
});

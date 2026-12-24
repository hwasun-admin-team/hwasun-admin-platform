import { expect, test } from "vitest";
import { todayTimelineRows } from "../src/today-timeline-model";
import { todayOverdueCandidates } from "../src/today-overdue";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";
import type { SharedDuty, SharedDutyCalendarSettings } from "../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";

const today = "2026-12-16";
const yesterday = "2026-12-15";
const tomorrow = "2026-12-17";
const completedAt = "2026-12-15T15:04:00Z";
const task: SharedDuty = {
  id: "one", title: "교육 진행", assigneeId: "me", assigneeName: "담당", assignedByName: "팀장",
  assignedAt: "", completedAt: null, completedByName: null, dueOn: today, visibility: "private", structure: null,
};
const plan: WorkflowDotPlan = {
  id: "dot", caseId: task.id, dutyId: task.id, caseTitle: task.title, stepKey: "s", stepTitle: "출결",
  dotKey: "d0", dotTitle: "자료 제출", occurrenceOn: null, startOn: today, dueOn: today,
  requesterId: "peer", requesterName: "동료", assigneeId: "me", assigneeName: "담당",
  note: "", response: "제출했습니다.", done: false, revision: 1, canManage: false, canWork: true,
  color: null, leadTeam: null, budgetBadge: "", metadata: emptyDutyMetadata, files: [], sharedFiles: [],
};
const hours: SharedDutyCalendarSettings = {
  importance: "normal", color: null, recurring: false, startOn: today, startTime: "09:00", endTime: "17:00",
};
const row = (overrides: Partial<SharedDuty>) => todayTimelineRows([{ ...task, ...overrides }], [], "me", today);
const child = { title: "점검", workType: null };
const structure = { section: "운영", workType: null, checklist: [child] };
const checked = [{ index: 0, completedAt, completedByName: "담당" }];

test("오늘의 업무는 띠의 팀 색과 개별 지정색, 점의 원본 색을 유지한다", () => {
  const color = "#9d22ae";
  const band: SharedDuty = { ...task, visibility: "team", calendar: { ...hours, color } };
  const rows = todayTimelineRows([band], [plan], "me", today, { actorTeam: "교육팀", assignees: [] });
  expect(rows.find(item => item.kind === "duty")).toMatchObject({ markerColor: "#fff8aa", markerAccent: color });
  expect(rows.find(item => item.kind === "plan")?.markerColor).toBe(color);
  expect(todayTimelineRows([], [{ ...plan, color }], "me", today)[0].markerColor).toBe(color);
  expect(row({ calendar: { ...hours, importance: "low", color } })[0].markerColor).toBe(color);
});

test("어제 배정된 매일 협조는 미처리이거나 오늘 늦게 끝내도 오늘 회차와 중복되지 않는다",()=>{
  const series=[yesterday,today,tomorrow].map(day=>({...plan,daily:true,id:day,occurrenceOn:day,startOn:day,dueOn:day}));
  for (const done of [false,true]) {
    const rows=todayTimelineRows([], [{...series[0],done,completedAt:done ? completedAt : null},...series.slice(1)], "me", today);
    expect(rows.map(row=>row.occurrenceOn)).toEqual([today]);
    expect(rows[0]).toMatchObject({canComplete:true,done:false});
  }
});

test("반복 점 업무의 체크는 하루만 유효하며 공동 담당자나 이전 전체 체크가 회차를 완료하지 않는다",()=>{
  const daily:SharedDuty={...task,dueOn:yesterday,calendar:{startOn:null,repeat:"daily",repeatRule:{until:tomorrow},
    importance:"low",color:null,recurring:true},completedOccurrences:{[yesterday]:completedAt},
    structure:{...structure,checklist:[{...child,childKind:"dot"}]},completedSubtasks:checked,
    occurrenceChecks:{[yesterday]:{0:completedAt},[today]:{0:completedAt}}};
  const rows=(day:string)=>todayTimelineRows([daily],[],"me",day);
  expect(rows(yesterday)).toMatchObject([{done:true,canComplete:false,dailyCheck:true}]);
  expect(rows(today)).toMatchObject([{done:false,canComplete:true,dailyCheck:true}]);
  expect(rows(tomorrow)).toMatchObject([{done:false,canComplete:false,dailyCheck:true}]);
  expect(row({...daily,assigneeId:"other",coAssignees:[{id:"me",name:"나"}],assignmentRole:"coassignee"}))
    .toMatchObject([{canComplete:false}]);
});

test("독립 점 업무는 선택한 날짜만 완료하고 날짜별 연체와 반복 종료를 구분한다",()=>{
  const daily:SharedDuty={...task,dueOn:yesterday,calendar:{startOn:null,repeat:"daily",repeatRule:{until:tomorrow},
    importance:"low",color:null,recurring:true},completedOccurrences:{[today]:completedAt}};
  const rows=(day:string)=>todayTimelineRows([daily],[],"me",day);
  expect(rows(yesterday)[0]).toMatchObject({done:false,canComplete:true,dailyCheck:true,endsSeries:false});
  expect(rows(today)[0]).toMatchObject({done:true,canComplete:false,dailyCheck:true,endsSeries:false});
  expect(rows(tomorrow)[0]).toMatchObject({done:false,canComplete:true,dailyCheck:true,endsSeries:false});
  expect(rows("2026-12-18")).toEqual([]);
  expect(todayOverdueCandidates({tasks:[daily],plans:[],actorId:"me",today:tomorrow},null).map(item=>item.row.dueOn)).toEqual([yesterday]);
});

test("내 담당과 공동 담당을 구분하고 다른 직원 업무와 열람용 공유는 제외한다", () => {
  const peer: SharedDuty = { ...task, id: "peer", visibility: "team", assigneeId: "other", sharedByStageHelp: true };
  const joint: SharedDuty = { ...peer, id: "joint", coAssignees: [{id:"me",name:"나"}], assignmentRole: "coassignee" };
  const viewer: SharedDuty = { ...joint, id:"viewer", assignmentRole: "viewer" };
  const rows = todayTimelineRows([peer,joint,viewer,task,task], [], "me", today);
  expect(rows).toHaveLength(2);
  expect(rows).toContainEqual(expect.objectContaining({task, canComplete:true, shared:false}));
  expect(rows).toContainEqual(expect.objectContaining({task:joint, canComplete:false, shared:true, blockedReason:expect.any(String)}));
  expect(todayTimelineRows([task], [plan], "", today)).toEqual([]);
  expect(todayTimelineRows([task], [plan], "me", "invalid")).toEqual([]);
});

test("공동 담당자는 한국 시간으로 오늘 끝낸 내 담당만 완료에 남기고 대표 담당자의 마감은 유지한다", () => {
  const joint: SharedDuty = { ...task, assigneeId:"other", coAssignees:[{id:"me",name:"나"}],
    assignmentRole:"coassignee", personalCompletedAt:completedAt };
  expect(row(joint)).toMatchObject([{done:true, shared:true, canComplete:false, task:{completedAt:null}}]);
  expect(row({...joint, personalCompletedAt:"2026-12-15T14:59:59Z"})).toEqual([]);
  expect(row({personalCompletedAt:completedAt})[0]).toMatchObject({done:false, canComplete:true});
});

test("달력의 점·띠 표시와 별도로 오늘의 업무는 저장한 중요도를 읽는다", () => {
  expect(row({calendar:{...hours,importance:"low",priority:"high"}})[0]).toMatchObject({shape:"dot",important:true});
  expect(row({calendar:{...hours,importance:"high",priority:"normal"}})[0]).toMatchObject({shape:"bar",important:false});
});

test("오늘 날짜를 기준으로 시간, 기한, 중요도, 완료 순서를 반영한다", () => {
  const rows = todayTimelineRows([
    { ...task, id:"done", completedAt, calendar: { ...hours, startTime:"08:00" } },
    { ...task, id:"undated", dueOn:null },
    { ...task, id:"future", dueOn:tomorrow },
    { ...task, id:"past", dueOn:yesterday },
    { ...task, id:"onlyStart", dueOn:null, calendar:{ ...hours, startTime:null, endTime:null } },
    { ...task, id:"due", calendar:{ ...hours, startTime:null, endTime:null } },
    { ...task, id:"important", calendar:{ ...hours, startTime:null, endTime:null, importance:"high" } },
    { ...task, id:"morning", calendar:hours },
    { ...task, id:"noon", calendar:{ ...hours, startTime:null, endTime:"12:00" } },
  ], [], "me", today);
  expect(rows.map(r=>r.kind==="duty"&&r.task.id)).toEqual(["morning","noon","important","due","onlyStart","done"]);
  expect(rows[0]).toMatchObject({startTime:"09:00",endTime:"17:00",canComplete:true});
  expect(rows.at(-1)).toMatchObject({done:true,canComplete:false});
});

test("띠 업무는 시작·종료일에만 시간을 쓰며 점 업무는 양 끝 날짜에만 나타난다", () => {
  expect(row({ calendar:hours, dueOn:tomorrow })[0]).toMatchObject({startTime:"09:00", endTime:null});
  expect(row({ calendar:{...hours,startOn:yesterday} })[0]).toMatchObject({startTime:null,endTime:"17:00"});
  expect(row({ calendar:{ ...hours,startOn:yesterday }, dueOn:tomorrow })[0]).toMatchObject({startTime:null,endTime:null});
  expect(row({ calendar:{ ...hours,startOn:yesterday,importance:"low" }, dueOn:tomorrow })).toEqual([]);
  expect(row({ calendar:{ ...hours,importance:"low" }, dueOn:tomorrow })[0]).toMatchObject({shape:"dot",dueOn:tomorrow});
});

test("날짜를 직접 배치하거나 숨긴 업무는 캘린더의 표시 상태를 따른다", () => {
  const change = { date:today, visible:true, childIndex:null };
  expect(row({dueOn:null,datePresence:[change]})).toMatchObject([{dueOn:null,occurrenceOn:today}]);
  expect(row({datePresence:[change]})).toHaveLength(1);
  expect(row({datePresence:[{...change,visible:false}]})).toHaveLength(0);
});

test("상위 일정 공유 하위업무는 한 번만 표시하고 별도 점 일정에는 상위 시간을 붙이지 않는다", () => {
  expect(row({ calendar:hours, structure })).toMatchObject([
    {title:"점검",parentTitle:task.title,childIndex:0,canComplete:true,startTime:"09:00"},
  ]);
  const checklist = [{ ...child, childKind:"dot" as const, schedule:{startOn:today,dueOn:today,recurring:false} }];
  const item = { calendar:hours, structure:{ ...structure,checklist } };
  expect(row(item)).toMatchObject([
    {title:task.title,canComplete:false,blockedReason:expect.stringContaining("체크 항목")},
    {title:child.title,canComplete:true,shape:"dot",startTime:null,endTime:null},
  ]);
  expect(row({ ...item,completedSubtasks:checked })).toMatchObject([
    {title:task.title,canComplete:true}, {title:child.title,done:true,canComplete:false},
  ]);
});

test("반복 업무는 추가 요일·반복 종료·한국시간 완료일을 따르며 최종 완료 경고를 표시한다", () => {
  const calendar: SharedDutyCalendarSettings = {
    ...hours, startOn:yesterday, recurring:true, repeat:"weekly",repeatRule:{days:[3],until:today},
  };
  const recurring = {calendar,dueOn:yesterday};
  expect(row(recurring)).toMatchObject([{occurrenceOn:today,dueOn:today,endsSeries:true,startTime:"09:00",endTime:"17:00"}]);
  expect(row({...recurring,calendar:{...calendar,repeatRule:{days:[4]}}})).toEqual([]);
  expect(row({...recurring,calendar:{...calendar,repeatRule:{days:[3],until:yesterday}}})).toEqual([]);
  expect(row({...recurring,completedAt})).toMatchObject([{done:true,canComplete:false}]);
  expect(row({...recurring,completedAt:"2026-12-15T14:59:59Z"})).toEqual([]);
  expect(row({calendar:{...hours,recurring:true}})).toMatchObject([{recurring:true,endsSeries:false}]);
});

test("협조 요청은 받은 배정만 포함하고 자료 제출과 직접 완료를 구분한다", () => {
  const self = { ...plan,id:"self",assigneeId:null,requesterId:"me",occurrenceOn:yesterday };
  const rows = todayTimelineRows([], [
    plan,plan,self,
    { ...plan, id:"sent", requesterId:"me", assigneeId:"peer", canManage:true },
    { ...plan, id:"other", assigneeId:"third", canManage:true },
    { ...plan, id:"noDate", startOn:null, dueOn:null, occurrenceOn:today },
    { ...plan, id:"middle", startOn:yesterday, dueOn:tomorrow },
    { ...plan, id:"undated", startOn:null, dueOn:null },
    { ...plan, id:"earlier", startOn:yesterday, dueOn:yesterday },
    { ...plan, id:"next", startOn:tomorrow, dueOn:tomorrow },
    { ...plan, id:"overdue", startOn:"2026-12-12", dueOn:yesterday },
  ],"me",today);
  expect(rows.map(row=>row.kind==="plan" && row.plan.id).sort()).toEqual(["dot","earlier","middle","noDate","self","undated"]);
  expect(rows.find(row=>row.kind==="plan" && row.plan.id==="earlier")?.dueOn).toBeNull();
  expect(rows).toContainEqual(expect.objectContaining({plan,done:false,canComplete:true,dueOn:null,shared:true,parentTitle:"교육 진행 · 출결"}));
  expect(rows).toContainEqual(expect.objectContaining({plan:self,canComplete:true,recurring:true,endsSeries:false,shared:false}));
});

test("일정이 오늘에 걸쳐도 실제 완료 시각이 한국 날짜로 오늘인 건만 남긴다", () => {
  const before = "2026-12-15T14:59:59.999Z";
  const start = "2026-12-15T15:00:00.000Z";
  const end = "2026-12-16T15:00:00.000Z";
  expect(row({ calendar:hours, completedAt:before, visibility:"team" })).toEqual([]);
  expect(row({ calendar:hours, completedAt:start, visibility:"team" })).toMatchObject([{done:true,shared:true}]);
  expect(row({ calendar:hours, completedAt:end })).toEqual([]);
  expect(row({ calendar:hours, structure, completedSubtasks:[{ ...checked[0],completedAt:before }] })).toEqual([]);
  const rows = todayTimelineRows([], [
    { ...plan,id:"today",done:true,completedAt:start },
    { ...plan,id:"unknown",done:true },
    { ...plan,id:"old",done:true,completedAt:before },
    { ...plan,id:"reopened",done:false,completedAt:before },
  ], "me", today);
  expect(rows.map(item => item.kind === "plan" && item.plan.id)).toEqual(["reopened","today"]);
  expect(todayTimelineRows([], [{ ...plan, startOn:tomorrow, dueOn:tomorrow, done:true, completedAt:start }], "me", tomorrow)).toEqual([]);
});

test("점 업무는 배정된 본인도 완료 권한이 없으면 체크할 수 없다", () => {
  const rows = todayTimelineRows([], [
    {...plan,id:"readonly",startOn:yesterday,canManage:true,canWork:false},
    {...plan,id:"done",done:true,completedAt,canWork:false,checkedWithStage:true},
  ],"me",today);
  expect(rows).toMatchObject([{done:false,canComplete:false,dueOn:today}, {done:true,canComplete:false}]);
});

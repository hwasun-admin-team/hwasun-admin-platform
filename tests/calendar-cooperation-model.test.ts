import { describe, expect, it } from "vitest";
import { cooperationBuckets, cooperationCompletionLabel, cooperationRows } from "../src/calendar-cooperation-model";
import { dotAssignmentHold, dotCancelQuestion } from "../src/workflow-dot-assignment-guard";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";

const requestedAt = "2026-12-22T07:00:00Z";
const dot: WorkflowDotPlan = {
  id: "A", caseId: "parent", dutyId: "parent", caseTitle: "예시", stepKey: "run", stepTitle: "진행",
  dotKey: "check", dotTitle: "자료 검토", occurrenceOn: null, startOn: "2026-12-22", dueOn: "2026-12-24",
  requesterId: "sender", requesterName: "요청자", assigneeId: "me", assigneeName: "나", done: false,
  revision: 1, canManage: false, canWork: true, color: null, leadTeam: emptyDutyMetadata.leadTeam,
  budgetBadge: "", metadata: emptyDutyMetadata, note: "", response: "자료를 제출했습니다", files: [], sharedFiles: [],
};
const stage: StageHelpRequest = {
  id: "A", caseId: "parent", caseTitle: "예시", stepKey: "run", stepTitle: "진행", senderId: "sender",
  senderName: "요청자", recipientId: "me", recipientName: "나", state: "requested", canAnswer: true,
  canResolve: false, canOpenCase: false, requestedAt, note: "", files: [], response: "", answeredAt: null,
  resolvedAt: null, resolverName: null, replyRevision: 1, unread: true,
};
const answered: StageHelpRequest = {
  ...stage, state: "answered", answeredAt: requestedAt, canAnswer: false, canResolve: true, replyRevision: 2,
};
const resolved: StageHelpRequest = {
  ...answered, state: "resolved", resolvedAt: requestedAt, canResolve: false,
};

describe("협조함 건수와 목록", () => {
  it("검토할 변경안이 있으면 회신과 중복하지 않고 보낸 요청에서 검토하며, 이전 담당자에게 남지 않는다",()=>{
    const adjustment:NonNullable<WorkflowDotPlan["adjustment"]>={
      id:"제안",kind:"transfer",status:"pending",senderId:"me",senderName:"기존 담당",reviewerName:"요청자",
      candidateId:"next",candidateName:"다음 담당",reason:"일정 중복",startOn:null,dueOn:null,message:"",
      canReview:true,createdAt:requestedAt,decidedAt:null,
    };
    const pending={...dot,adjustment,canManage:true,response:"",revision:2};
    const side=(actorId:string,items:WorkflowDotPlan[])=>cooperationBuckets(cooperationRows("sent",actorId,items,[]));
    expect(side("sender",[dot,pending,pending]).attention).toMatchObject([{state:"담당자 변경 검토",action:"변경안 검토"}]);
    expect(side("sender",[{...pending,response:"회신도 있음"}]).attention).toHaveLength(1);
    expect(side("other",[pending]).all).toEqual([]);
    expect(side("delegate",[{...pending,requestedBy:{id:"delegate",name:"제안 검토자"}}]).attention).toHaveLength(1);
    const transferred:WorkflowDotPlan={...pending,assigneeId:"next",revision:3,
      adjustment:{...adjustment,status:"approved",canReview:false,decidedAt:requestedAt}};
    expect(side("sender",[transferred,pending]).attention).toEqual([]);
    expect(cooperationRows("received","me",[pending,transferred],[])).toEqual([]);
    expect(cooperationRows("received","next",[transferred],[])).toHaveLength(1);
  });
  it("미래의 반복 배정은 처리일에 들어오고 검토할 일정 조정안은 오늘도 열린다",()=>{
    const adjustment:NonNullable<WorkflowDotPlan["adjustment"]>={
      id:"제안",kind:"schedule",status:"pending",senderId:"me",senderName:"담당",reviewerName:"요청자",
      candidateId:null,candidateName:null,reason:"",startOn:null,dueOn:"2026-12-25",message:"",
      canReview:true,createdAt:requestedAt,decidedAt:null,
    };
    const pending={...dot,adjustment,daily:true,occurrenceOn:"2026-12-24",canManage:true,response:""};
    expect(cooperationRows("received","me",[pending],[],[],"2026-12-23")).toHaveLength(0);
    expect(cooperationRows("sent","sender",[pending],[],[],"2026-12-23")).toMatchObject([{attention:true,state:"일정 조정 검토"}]);
  });
  it("완료는 답변일·마감·읽음과 무관하게 실제 완료 최신순이며, 한국 자정부터 시각을 표시한다", () => {
    const date = "2026-12-23";
    const complete = { ...dot, done: true, completedAt: "2026-12-22T15:00:00Z" };
    const later = { ...resolved, id: "B", unread: false, resolvedAt: "2026-12-23T08:59:59+09:00" };
    const earlier = { ...resolved, unread: true, resolvedAt: "2026-12-22T14:59:59Z" };
    for (const side of ["sent", "received"] as const) {
      const entries = cooperationRows(side, side === "sent" ? "sender" : "me",
        [complete, { ...complete, id: "C", completedAt: null }, { ...complete, id: "D", completedAt: "invalid" }],
        [earlier, later]);
      const done = cooperationBuckets(entries).done;
      expect(done.map(x => x.key)).toEqual(["stage:B", "dot:A", "stage:A", "dot:C", "dot:D"]);
      expect(done.map(x => x.completedAt && cooperationCompletionLabel(x.completedAt, date)))
        .toEqual(["오늘 08:59", "오늘 00:00", "2026.12.22", undefined, undefined]);
    }
  });
  it("매일 반복은 수신·발신 모두 해당 날짜부터 하루씩 집계하고 일반 예정 업무는 유지한다", () => {
    const yesterday = { ...dot, daily: true, occurrenceOn: "2026-12-22", done: true };
    const today = { ...dot, daily: true, id: "B", occurrenceOn: "2026-12-23", response: "" };
    const tomorrow = { ...today, id: "C", occurrenceOn: "2026-12-24" };
    const future = { ...tomorrow, id: "D", daily: false };
    const plans = [tomorrow, yesterday, today, future];
    for (const direction of ["received", "sent"] as const) {
      const rows = (date: string) => cooperationBuckets(cooperationRows(direction,
        direction === "received" ? "me" : "sender", plans, [], [], date));
      const results = rows("2026-12-23");
      expect(results.done.map(x => x.key)).toEqual(["dot:A"]);
      expect(results.open.map(x => x.key).sort()).toEqual(["dot:B", "dot:D"]);
      expect(results.open.find(x => x.key === "dot:B")?.calendarDate).toBe(today.occurrenceOn);
      expect(rows("2026-12-24").open).toHaveLength(3);
    }
    expect(dotAssignmentHold(yesterday)).toContain("완료");
    expect(dotAssignmentHold(today)).toBe("");
    expect(dotCancelQuestion(today)).toContain("2026-12-23");
    expect(dotCancelQuestion(today)).toContain("다른 날짜");
  });
  it("개별 요청과 수신자를 구별하고 똑같은 요청의 최신 상태만 집계한다", () => {
    const other = { ...stage, id: "B", recipientId: "other" };
    const records = [stage, resolved, stage, other];
    const received = cooperationBuckets(cooperationRows("received", "me", [dot, dot], records));
    expect(received.all).toHaveLength(2);
    expect(received.done.map(x => x.key)).toEqual(["stage:A"]);
    expect(received.attention.map(x => x.key)).toEqual(["dot:A"]);
    expect(cooperationRows("sent", "sender", [], records)).toHaveLength(2);
    expect(cooperationRows("received", "other", [], records).map(x => x.key)).toEqual(["stage:B"]);
  });

  it("읽음은 처리 상태를 바꾸지 않고 답변 후에는 요청자가 확인한다", () => {
    for (const unread of [true, false]) {
      const row = { ...stage, unread, completions: [{ kind: "band" as const, title: "상위", completedAt: requestedAt }] };
      const received = cooperationRows("received", "me", [], [row]);
      expect(received[0]).toMatchObject({ attention: true, done: false, action: "답변하기" });
    }
    const waiting = cooperationRows("received", "me", [], [answered],
      [{ source: "stage", id: "A", direction: "received", canRemind: false, remindedAt: requestedAt, unread: false,
        title: stage.caseTitle, stepTitle: stage.stepTitle, target: "자료", person: stage.senderName }]);
    expect(waiting[0]).toMatchObject({ attention: false, done: false });
    expect(cooperationRows("sent", "sender", [], [answered])[0]).toMatchObject({ attention: true, action: "답변 확인" });
    const recalled = { ...stage, lastRecalledAt: requestedAt, replyRevision: 3 };
    expect(cooperationRows("received", "me", [], [recalled, answered])[0].attention).toBe(true);
  });

  it("자료를 제출한 배정 점은 직접 완료할 때까지 남고 취소·재배정 시 기존 수신자에게 남지 않는다", () => {
    const submitted = cooperationRows("received", "me", [dot], [])[0];
    expect(submitted).toMatchObject({ attention: true, state: "제출됨 · 직접 완료 필요", dueOn: dot.dueOn });
    const completed = { ...dot, done: true, revision: 2 };
    expect(cooperationRows("received", "me", [completed, dot], [])[0]).toMatchObject({ done: true, attention: false });
    for (const assigneeId of [null, "other"]) {
      expect(cooperationRows("received", "me", [{ ...dot, revision: 2, assigneeId }, dot], [])).toEqual([]);
    }
    const placement = { ...dot, dueOn: dot.startOn };
    expect(cooperationRows("received", "me", [placement], [])[0]).toMatchObject({ calendarDate: dot.startOn, dueOn: undefined });
  });
});

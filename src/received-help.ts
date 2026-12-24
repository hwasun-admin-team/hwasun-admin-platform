import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";

export type ReceivedHelpRow = {
  request: StageHelpRequest;
  key: string;
  title: string;
  context: string;
  status: string;
  action: string;
  date: string;
  done: boolean;
  waiting: boolean;
  completedOn: string | null;
};

function seoulDate(value: string | null) {
  const utc = value ? Date.parse(value) : NaN;
  return Number.isFinite(utc) ? new Date(utc + 9 * 3600_000).toISOString().slice(0,10) : null;
}

// Some assigned DOTs intentionally have no deadline. Add a display day
// without rewriting the original schedule or the date of a recurring item.
export function receivedDotPresence(plan: WorkflowDotPlan, actorId:string, today:string) {
  // A daily assignment has its own immutable day. Missed days remain in
  // the inbox, and a late check belongs to its original calendar date.
  if (plan.daily) return [];
  if (!actorId || plan.assigneeId !== actorId || plan.requesterId === actorId) return [];
  if (plan.done) {
    const date = seoulDate(plan.completedAt ?? null);
    return date && date !== plan.startOn && date !== plan.dueOn ? [{date,visible:true,childIndex:null}] : [];
  }
  const start = plan.startOn ?? plan.occurrenceOn;
  if (start && start > today || plan.startOn === today || plan.dueOn === today) return [];
  // One date repeated in both fields denotes a placement, not an overdue task.
  if (plan.dueOn && plan.dueOn !== plan.startOn && (plan.dueOn < today || !start)) return [];
  if (plan.occurrenceOn && !plan.startOn && !plan.dueOn && plan.occurrenceOn !== today) return [];
  return [{date:today,visible:true,childIndex:null}];
}

// A request grants access to its own thread, not ownership of the parent.
// Reading, answering and closing that thread are different transitions.
export function receivedHelpRows(requests: readonly StageHelpRequest[], actorId: string, today: string): ReceivedHelpRow[] {
  const rows = new Map<string, ReceivedHelpRow>();
  if (!actorId) return [];
  for (const request of requests) {
    if (request.recipientId !== actorId || request.senderId === actorId) continue;
    const date = seoulDate(request.requestedAt);
    if (!date || date > today) continue;
    const done = request.state === "resolved";
    const waiting = request.state === "answered";
    const key = "stage:" + request.id;
    const context = [...new Set([request.stepTitle, request.dotTitle, request.material].filter(Boolean))].join(" · ");
    rows.set(key, {
      request, key, date, done, waiting, title: request.caseTitle, context,
      completedOn: done ? seoulDate(request.resolvedAt) : null,
      status: done ? "확인 완료" : waiting ? "답변 보냄 · 요청자 확인 대기" : request.canAnswer ? "답변 필요" : "받은 요청",
      action: done ? "결과 보기" : !waiting && request.canAnswer ? "답변하기" : "요청 보기",
    });
  }
  return [...rows.values()].sort((a,b) => Number(a.done)-Number(b.done) || Number(a.waiting)-Number(b.waiting)
    || Date.parse(b.request.requestedAt)-Date.parse(a.request.requestedAt));
}

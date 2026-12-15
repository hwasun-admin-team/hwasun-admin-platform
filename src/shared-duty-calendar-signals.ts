import type { DutyLeadTeam } from "./shared-duty-metadata";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";

import type { StageHelpRequest } from "./staff-workflow-stage-help-api";

export type StageDirection = Pick<DotSignals, "sent" | "received">;

export function calendarStageDirections(rows: readonly Pick<StageHelpRequest, "caseId" | "stepKey" | "dotKey" | "senderId" | "recipientId">[], actorId: string) {
  const stages = new Map<string, StageDirection>();
  for (const row of rows) {
    if (row.dotKey != null || (row.senderId !== actorId && row.recipientId !== actorId)) continue;
    const key = row.caseId + ":" + row.stepKey;
    const direction = stages.get(key) ?? { sent: false, received: false };
    direction.sent ||= row.senderId === actorId;
    direction.received ||= row.recipientId === actorId;
    stages.set(key, direction);
  }
  return (plan: Pick<WorkflowDotPlan, "caseId" | "stepKey">) => stages.get(plan.caseId + ":" + plan.stepKey);
}

export type DotDeadline = "soon" | "overdue" | null;
export type DotSignals = {
  cooperation: boolean;
  received: boolean;
  sent: boolean;
  deadline: DotDeadline;
  daysLeft: number | null;
};

export function isDotCooperation(plan?: Pick<WorkflowDotPlan, "requesterId" | "assigneeId"> | null) {
  return !!plan?.assigneeId && plan.requesterId !== plan.assigneeId;
}

type CooperationPlan = Pick<WorkflowDotPlan, "requesterId" | "requesterName" | "assigneeId" | "assigneeName" |
  "startOn" | "dueOn" | "occurrenceOn" | "done" | "response" | "files">;

export function calendarCooperation(plan: CooperationPlan | undefined, actorId: string) {
  if (!plan || !isDotCooperation(plan)) return null;
  const received = plan.assigneeId === actorId;
  const sent = plan.requesterId === actorId;
  // A one-day plan stores the same date twice. Only the explicit end of a
  // cooperation period is a due date, independently of the parent duty.
  const dueOn = plan.startOn === plan.dueOn ? null : plan.dueOn;
  return {
    direction: received ? "받은 협조" : sent ? "보낸 협조" : "협조 요청",
    status: plan.done ? "협조 완료" : plan.response.trim() || plan.files.length ? "회신 제출" :
      received ? "협조 처리 필요" : "협조 완료 대기",
    assigneeName: plan.assigneeName,
    requesterName: plan.requesterName,
    dueOn,
    date: dueOn ?? plan.startOn ?? plan.occurrenceOn,
    dateLabel: dueOn ? "협조 마감" : plan.startOn ? "캘린더 표시일" : plan.occurrenceOn ? "요청 회차" : "협조 일정",
  };
}

export function calendarDotSignals(dueOn: string | null, today: string, done: boolean,
  actorId: string, requesterId?: string, assigneeId?: string | null, stage?: StageDirection): DotSignals {
  const direct = !!assigneeId && !!requesterId && requesterId !== assigneeId;
  const cooperation = direct || !!stage;
  const daysLeft = dueOn && !cooperation ? Math.round((Date.parse(dueOn) - Date.parse(today)) / 86_400_000) : null;
  const deadline = done || daysLeft === null || daysLeft > 3 ? null : daysLeft < 0 ? "overdue" : "soon";
  return { cooperation, received: !!stage?.received || (direct && assigneeId === actorId),
    sent: !!stage?.sent || (direct && requesterId === actorId), deadline, daysLeft };
}

export function calendarDotPriority({ cooperation, deadline }: DotSignals, done: boolean) {
  if (done) return 4;
  if (cooperation) return 1;
  return deadline ? 2 : 3;
}

export function dotDeadlineLabel({ deadline, daysLeft }: DotSignals) {
  if (!deadline) return "";
  if (deadline === "overdue") return "기한초과";
  return daysLeft === 0 ? "오늘 마감" : "마감 D-" + daysLeft;
}

export type CalendarSignalFilters = {
  team: DutyLeadTeam | "";
  help: "" | "cooperation" | "received" | "sent";
  deadline: "" | "soon" | "overdue";
};
export const noSignalFilters: CalendarSignalFilters = { team: "", help: "", deadline: "" };
export function validSignalFilters(value: unknown): value is CalendarSignalFilters {
  if (!value || typeof value !== "object") return false;
  const f = value as CalendarSignalFilters;
  return ["", "교육팀", "행정팀"].includes(f.team) && ["", "cooperation", "received", "sent"].includes(f.help)
    && ["", "soon", "overdue"].includes(f.deadline);
}
export function matchesCalendarSignals(filters: CalendarSignalFilters, leadTeam: string | null, signals: DotSignals | null) {
  return (!filters.team || leadTeam === filters.team) && (!filters.help || !!signals?.[filters.help]) &&
    (!filters.deadline || signals?.deadline === filters.deadline);
}

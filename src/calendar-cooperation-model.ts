import { calendarCooperation, isDotCooperation } from "./shared-duty-calendar-signals";
import { seoulToday } from "./directory-presentation";
import { changeLabel } from "./dot-adjustment-notices";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpTargetLabel } from "./staff-workflow-help-address";
import { stageHelpActivity, stageHelpPresentation } from "./staff-workflow-help-presentation";
import type { StaffReminder } from "./staff-request-reminders";

export type Direction = "received" | "sent";
export type Request = ({ kind: "dot"; row: WorkflowDotPlan } | { kind: "stage"; row: StageHelpRequest }) & {
  key: string;
  title: string;
  context: string;
  person: string;
  state: string;
  done: boolean;
  completedAt?: number;
  attention: boolean;
  priorityDate: number;
  reminder?: StaffReminder;
  dueOn?: string;
  calendarDate?: string;
  action: string;
};

// Only an explicit completion event counts. A submitted reply or a recent
// edit is not the time the requester closed a request.
function completionTime(value: string | null | undefined) {
  const time = value && Date.parse(value);
  return typeof time === "number" && Number.isFinite(time) ? time : undefined;
}

const seoulClock = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});

export function cooperationCompletionLabel(time: number, today = seoulToday()) {
  const day = seoulToday(new Date(time));
  return day === today ? "오늘 " + seoulClock.format(time) : day.replaceAll("-", ".");
}

// Keep the latest version before checking direction. An assignment can be
// withdrawn or transferred, so an older row must not survive that change.
function latestById<T extends { id: string }>(rows: readonly T[], compare: (a: T, b: T) => number) {
  const latest = new Map<string, T>();
  for (const row of rows) {
    const previous = latest.get(row.id);
    if (!previous || compare(row, previous) >= 0) latest.set(row.id, row);
  }
  return latest.values();
}

function compareReplies(a: StageHelpRequest, b: StageHelpRequest) {
  return (a.replyRevision ?? 0) - (b.replyRevision ?? 0)
    || Number(a.state === "resolved") - Number(b.state === "resolved")
    || stageHelpActivity(a) - stageHelpActivity(b);
}

export function sentDotStatus(row: WorkflowDotPlan) {
  if (row.done) return row.checkedWithStage ? "단계와 함께 완료" : "협조 완료";
  if (row.adjustment?.status === "pending" || row.adjustment?.status === "offered") return changeLabel(row.adjustment);
  return row.response.trim() || row.files.length ? "제출됨 · 완료 전" : "진행 중";
}

export function needsChangeReview(row:WorkflowDotPlan) {
  return !row.done && row.adjustment?.status === "pending" && row.adjustment.canReview;
}

export function cooperationRows(side: Direction, actorId: string, dots: readonly WorkflowDotPlan[], stages: readonly StageHelpRequest[],
  reminders: readonly StaffReminder[] = [], today = seoulToday()): Request[] {
  const received = side === "received";
  const mine = (from: string, to: string | null) => (received ? to : from) === actorId;
  const entries: Request[] = [];
  if (!actorId) return entries;
  for (const row of latestById(dots, (a, b) => a.revision - b.revision)) {
    const review = !received && needsChangeReview(row) &&
      (row.requesterId === actorId || row.requestedBy?.id === actorId);
    if (!isDotCooperation(row) || !review && !mine(row.requesterId, row.assigneeId)) continue;
    // Scheduled daily assignments enter the mailbox on their own Seoul date.
    // Keep missed dates and history, and leave ordinary future requests alone.
    if (!review && row.daily && (!row.occurrenceOn || row.occurrenceOn > today)) continue;
    const cooperation = calendarCooperation(row, actorId);
    if (!cooperation) continue;
    const replied = !!row.response.trim() || row.files.length > 0;
    const state = !received ? sentDotStatus(row) : row.canWork && !row.done
      ? (replied ? "제출됨 · 직접 완료 필요" : "직접 완료 필요") : row.done ? cooperation.status : "조회만 가능";
    const date = row.daily ? row.occurrenceOn : cooperation.date;
    entries.push({ kind: "dot", row, key: "dot:" + row.id, title: row.dotTitle,
      context: row.caseTitle + " · " + row.stepTitle, person: (received ? row.requesterName : row.assigneeName) ?? "",
      // Replying does not complete an assigned DOT. Keep the remaining action in the inbox.
      state, done: row.done, attention: !row.done && (received ? row.canWork : review || row.canManage && replied),
      completedAt: row.done ? completionTime(row.completedAt) : undefined,
      priorityDate: date ? Date.parse(date) : 0, calendarDate: date ?? undefined,
      dueOn: row.daily ? undefined : cooperation.dueOn ?? undefined, action: review ? "변경안 검토" : "요청 열기" });
  }
  for (const row of latestById(stages, compareReplies)) {
    if (!mine(row.senderId, row.recipientId) || !received && row.senderId === row.recipientId) continue;
    const presentation = stageHelpPresentation(row, actorId);
    entries.push({ kind: "stage", row, key: "stage:" + row.id, title: row.caseTitle + " · " + row.stepTitle,
      context: stageHelpTargetLabel(row), person: received ? row.senderName : row.recipientName,
      state: row.state === "answered" ? (received ? "요청자 확인 대기" : "답변 도착 · 확인 대기")
        : received && row.state === "requested" ? (row.canAnswer ? "답변 필요" : "조회만 가능")
        : presentation.stateLabel,
      done: row.state === "resolved", attention: presentation.needsAction,
      completedAt: row.state === "resolved" ? completionTime(row.resolvedAt) : undefined,
      priorityDate: stageHelpActivity(row), action: presentation.actionLabel });
  }
  // Reminders affect priority, never permission to act or completion.
  const priority = new Map(reminders.filter(row=>row.direction===side).map(row=>[row.source+":"+row.id,row]));
  for (const item of entries) {
    if (item.done) continue;
    const reminder = priority.get(item.key);
    if (!reminder) continue;
    item.reminder = reminder;
  }
  const reminderTime = (item: Request) => item.reminder?.remindedAt ? Date.parse(item.reminder.remindedAt) : 0;
  const unread = (item: Request) => Number(item.kind === "stage" && !!item.row.unread);
  const review = (item:Request) => Number(!received && item.kind === "dot" && needsChangeReview(item.row));
  return entries.sort((left, right) => reminderTime(right) - reminderTime(left) || review(right)-review(left) || unread(right) - unread(left) || Number(right.attention) - Number(left.attention)
    || Number(left.done) - Number(right.done) || right.priorityDate - left.priorityDate || left.key.localeCompare(right.key));
}

// The counter and its list always use the same collection. "Open" includes
// requests where the other person must act next.
export function cooperationBuckets(all: Request[]) {
  const open = all.filter(item => !item.done);
  return {
    all, open,
    attention: open.filter(item => item.attention),
    done: all.filter(item => item.done).sort((a, b) =>
      (b.completedAt ?? -Infinity) - (a.completedAt ?? -Infinity) || a.key.localeCompare(b.key)),
  };
}

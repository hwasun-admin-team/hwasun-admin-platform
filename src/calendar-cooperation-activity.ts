import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StageHelpMessage, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { isMaterialHandoff, materialHandoffMessage } from "./staff-workflow-help-presentation";

type ActivityRow = Pick<WorkflowDotPlan, "response" | "files"> &
  Pick<StageHelpRequest, "sharedFiles" | "lastRecalledAt" | "completions" | "unread"> &
  Partial<Pick<StageHelpRequest, "state">>;

// A requester's shared files and a recipient's submitted files travel in opposite
// directions. Until a stage answer is sent its uploaded originals are drafts.
export function cooperationActivity(row: ActivityRow, received: boolean) {
  const marks: { icon: string; label: string }[] = [];
  const draft = row.state === "requested";
  const shared = row.sharedFiles?.length ?? 0;
  if (row.unread) marks.push({ icon: "🔔", label: "새 알림" });
  if (shared) marks.push({ icon: "📎", label: (received ? "자료 받음 " : "자료 공유 ") + shared });
  if (row.files.length && (!draft || received)) {
    const label = draft ? "제출 준비 " : received ? "자료 제출 " : "자료 받음 ";
    marks.push({ icon: draft ? "📂" : received ? "📤" : "📥", label: label + row.files.length });
  }
  if (row.response.trim() && !draft) marks.push({ icon: "✉️", label: received ? "답변 보냄" : "답변 받음" });
  if (row.lastRecalledAt) marks.push({ icon: "↩️", label: "회수 이력" });
  if (!received && row.completions?.length) marks.push({ icon: "✅", label: "업무 완료 " + row.completions.length });
  return marks;
}

export function conversationActivity(messages: Pick<StageHelpMessage, "fileId">[]) {
  const memoCount = messages.filter(message => message.fileId !== null).length;
  const chatCount = messages.length - memoCount;
  return [
    ...(chatCount ? [{ icon: "💬", label: "대화 " + chatCount }] : []),
    ...(memoCount ? [{ icon: "📝", label: "파일 메모 " + memoCount }] : []),
  ];
}

export function cooperationMessage(row: WorkflowDotPlan | StageHelpRequest, received: boolean, state: string) {
  if (!received) return row.response.trim() || state;
  if ("senderId" in row) {
    const note = isMaterialHandoff(row) ? row.note.slice(materialHandoffMessage.length).trim() : row.note.trim();
    return [row.material?.trim(), note].filter(Boolean).join(" · ") || state;
  }
  return row.note.trim() || (row.canWork && !row.done ? "배정된 점 업무를 마치면 직접 완료해 주세요." : state);
}

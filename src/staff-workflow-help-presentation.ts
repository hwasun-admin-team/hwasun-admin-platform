import { seoulToday } from "./directory-presentation";
import { stageHelpLabel } from "./staff-workflow-help-address";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";

export const stageHelpDirections = {
  received: "받은 요청",
  sent: "보낸 요청",
  related: "자료 요청",
} as const;

export const stageHelpParticipants = { sender: "요청자", recipient: "자료 담당" } as const;

// A readable instruction also works on older clients. Never infer permissions or status from it.
export const materialHandoffMessage = "[자료만 제출] 자료를 첨부해 답변을 보내 주세요. 점 업무 완료는 기존 담당자가 처리합니다.";
export function isMaterialHandoff(row: StageHelpRequest) {
  return !!row.dotKey && !!row.material && row.note.startsWith(materialHandoffMessage);
}

export function stageHelpPresentation(row: StageHelpRequest, actorId?: string) {
  const received = row.recipientId === actorId;
  const sent = row.senderId === actorId;
  const direction = received ? "received" : sent ? "sent" : "related";
  const canAnswer = received && row.state === "requested" && row.canAnswer;
  const canConfirm = sent && row.state === "answered" && row.canResolve;
  return {
    directionLabel: stageHelpDirections[direction],
    stateLabel: row.state === "resolved" && !row.answeredAt ? "답변 없이 종료"
      : row.reviewedAt && row.state === "requested" ? "보완 대기"
      : row.reviewedAt && row.state === "answered" ? "보완 답변 도착" : stageHelpLabel[row.state],
    overdue: !!(sent || received) && row.state === "requested" && !!row.dueOn && row.dueOn < seoulToday(),
    actionLabel: canAnswer ? (isMaterialHandoff(row) ? "자료 보내기" : "답변하기") : canConfirm ? "답변 확인" : "요청 열기",
    originLabel: row.dotKey ? "요청한 점 업무 열기" : "업무 단계 열기",
    needsAction: canAnswer || canConfirm,
    receivedNeedsAnswer: canAnswer,
  };
}

export function stageHelpNeedsAction(row: StageHelpRequest, actorId: string) {
  return stageHelpPresentation(row, actorId).needsAction;
}

export function stageHelpActivity(row: StageHelpRequest) {
  return Math.max(...[row.requestedAt, row.reviewedAt, row.answeredAt, row.resolvedAt, row.lastRecalledAt, row.alertAt].map(value => value ? Date.parse(value) : 0));
}

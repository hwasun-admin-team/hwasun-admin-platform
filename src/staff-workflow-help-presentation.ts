import { stageHelpLabel } from "./staff-workflow-help-address";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";

export const stageHelpDirections = {
  received: "받은 요청",
  sent: "보낸 요청",
  related: "자료 요청",
} as const;

export const stageHelpParticipants = { sender: "요청자", recipient: "자료 담당" } as const;

export function stageHelpPresentation(row: StageHelpRequest, actorId?: string) {
  const received = row.recipientId === actorId;
  const sent = row.senderId === actorId;
  const direction = received ? "received" : sent ? "sent" : "related";
  const canAnswer = received && row.state === "requested" && row.canAnswer;
  const canConfirm = sent && row.state === "answered" && row.canResolve;
  return {
    directionLabel: stageHelpDirections[direction],
    stateLabel: stageHelpLabel[row.state],
    actionLabel: canAnswer ? "답변하기" : canConfirm ? "답변 확인" : "요청 열기",
    originLabel: row.dotKey ? "요청한 점 업무 열기" : "업무 단계 열기",
    needsAction: canAnswer || canConfirm,
    receivedNeedsAnswer: canAnswer,
  };
}

export function stageHelpNeedsAction(row: StageHelpRequest, actorId: string) {
  return stageHelpPresentation(row, actorId).needsAction;
}

export function stageHelpActivity(row: StageHelpRequest) {
  return Math.max(...[row.requestedAt, row.answeredAt, row.resolvedAt, row.lastRecalledAt].map(value => value ? Date.parse(value) : 0));
}

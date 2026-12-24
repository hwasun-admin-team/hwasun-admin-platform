import type { DotAdjustmentNotice, DotAdjustment } from "./staff-workflow-dot-plans-api";

const kinds = {schedule:"일정 조정", transfer:"담당자 변경", help:"처리 어려움"};
const statuses = {pending:"검토 중", offered:"수락 대기", refused:"인계 거절", approved:"승인", declined:"반려", withdrawn:"철회", closed:"종료"};

export const isTransferOffer = (row: DotAdjustmentNotice) =>
  row.kind === "transfer" && row.role === "helper" && row.status === "offered";

export const adjustmentTime = (row: DotAdjustment) => row.decidedAt ?? row.offeredAt ?? row.createdAt;

export function offerSchedule(row: DotAdjustmentNotice) {
  if (row.startOn && row.dueOn && row.startOn !== row.dueOn) return row.startOn + " ~ " + row.dueOn;
  return row.startOn ?? (row.dueOn ? "마감 " + row.dueOn : "일정 미정");
}

export function showTransferOffer(row: DotAdjustmentNotice) {
  window.dispatchEvent(new CustomEvent("workflow-dot-offer-open", {detail:row.id}));
}

export function changeLabel(change: DotAdjustment) {
  if (change.status === "offered") return "동료 수락 대기";
  if (change.status === "refused") return "인계 거절";
  if (change.kind === "transfer" && change.status === "approved" && change.offeredAt) return "인계 수락 완료";
  if (change.kind === "help" && change.status === "approved") return "처리 어려움 답변 완료";
  if (change.status === "pending" && change.canReview) return kinds[change.kind] + " 검토";
  return kinds[change.kind] + " " + statuses[change.status];
}

export function noticeLabel(row: DotAdjustmentNotice) {
  if (isTransferOffer(row)) return row.canRespond ? "인계 요청 도착" : "인계 요청 · 조회만 가능";
  if (row.role === "helper" && !row.canOpen) return row.status === "withdrawn" ? "인계 요청 철회" : "인계 요청 종료";
  if (row.role === "helper" && row.canOpen && row.status === "approved" && row.kind === "transfer") return "점 업무 인계받음";
  return changeLabel(row);
}

export function noticeActor(row: DotAdjustmentNotice) {
  if (isTransferOffer(row)) return "현재 담당 " + row.senderName;
  if (row.status === "offered") return "수락 요청 " + row.candidateName;
  if (row.status === "refused") return "거절한 동료 " + row.candidateName;
  if (row.status === "approved" && row.offeredAt && row.role !== "helper") return "새 담당 " + row.candidateName;
  if (!row.canOpen) return "";
  if (row.initiatedByReviewer && row.role === "reviewer") return "기존 담당 " + row.senderName;
  if (row.role === "sender") return row.reviewerName && "요청자 " + row.reviewerName;
  return (row.role === "helper" && row.kind === "transfer" ? "이전 담당 " : "제안자 ") + row.senderName;
}

export function noticeAction(row: DotAdjustmentNotice) {
  if (isTransferOffer(row)) return row.canRespond ? "인계 응답" : "인계 요청 보기";
  return row.canReview && row.status === "pending" ? "변경안 검토" : "점 업무 열기";
}

// The account bell already subscribes to project/actor-specific revisions.
// Give the calendar the very same unread snapshot without a second request.
const listeners = new Set<() => void>();
const none:readonly DotAdjustmentNotice[] = [];
let latest: { scope:string; rows:readonly DotAdjustmentNotice[] } | undefined;
export const adjustmentFeed = {
  subscribe(listener:()=>void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  read(scope:string) { return latest?.scope === scope ? latest.rows : none; },
  publish(scope:string, rows:readonly DotAdjustmentNotice[]) {
    latest = rows.length ? {scope,rows} : undefined;
    for (const listener of listeners) listener();
  },
};

export function latestNotices(input:readonly DotAdjustmentNotice[]) {
  const rows = new Map<string,DotAdjustmentNotice>();
  for (const row of input) {
    const prior = rows.get(row.id);
    if (!prior || adjustmentTime(prior) < adjustmentTime(row)) rows.set(row.id,row);
  }
  return [...rows.values()];
}

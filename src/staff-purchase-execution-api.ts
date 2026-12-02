import type { SupabaseClient } from "@supabase/supabase-js";
import { opsDate, opsUUID } from "./operations-model";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";

export const purchaseStateLabels = { requested: "결제 대기", paid: "카드결제 확정", submitted: "행정 검토 중",
  returned: "증빙 보완 요청", approved: "지출 증빙 확인 완료", cancelled: "구입신청 연결 취소" } as const;
export const purchaseActionLabels = { link: "구입신청 연결", replace: "구입신청 연결 변경", cancel: "결제 전 연결 취소", pay: "카드결제 확정", preregister: "물품관리 사전등록", inspect: "실물 검수 확인", place: "QR 부착·물품 배치", submit: "증빙 제출", return: "보완 요청", approve: "지출 증빙 확인 완료" } as const;
type PurchaseState = keyof typeof purchaseStateLabels;
type Channel = "online" | "offline";
export type StaffPurchaseFinanceItem = { caseId: string; caseTitle: string; requestId: string; state: PurchaseState; canPay: boolean; canReview: boolean };
export type StaffPurchaseExecution = StaffPurchaseFinanceItem & {
  revision: number; channel: Channel; paidOn: string | null; paidByName: string | null; paymentNote: string;
  handoffId: string | null; reviewNote: string; inventoryVisible: boolean; canEdit: boolean; canSubmit: boolean;
  preregistration: "before_delivery" | "retrospective" | null; preregisteredAt: string | null; inspectedAt: string | null; placedAt: string | null; photoFileId: string | null; location: string;
  preregistrationFileId: string | null; receiptFileId: string | null; statementFileId: string | null;
  eligibleRecipientIds: string[]; eligibleHandoffIds: string[];
  purchaseDocument: { requestedOn: string; lines: { itemName: string; quantity: number; unitPrice: number; vendor: string }[] } | null;
  lines: { orderId: string; itemId: string; itemName: string; quantity: number; received: number; closed: boolean }[];
  history: { action: keyof typeof purchaseActionLabels; at: string; actorName: string; note: string }[];
};
export type StaffPurchaseExecutionSnapshot = { execution: StaffPurchaseExecution | null; canLink: boolean };
export type StaffPurchaseRequestCandidate = { requestId: string; label: string; requestedOn: string; lineCount: number; availableCount: number };
export type StaffPurchaseExecutionCommand =
  | { op: "link"; caseId: string; requestId: string; channel: Channel }
  | { op: "replace"; caseId: string; requestId: string; channel: Channel; expectedRevision: number }
  | { op: "cancel"; caseId: string; expectedRevision: number; note: string }
  | { op: "pay"; caseId: string; expectedRevision: number; paidOn: string; note: string }
  | { op: "preregister"; caseId: string; expectedRevision: number; documentFileId: string }
  | { op: "inspect"; caseId: string; expectedRevision: number; photoFileId: string }
  | { op: "place"; caseId: string; expectedRevision: number; location: string }
  | { op: "submit"; caseId: string; expectedRevision: number; handoffId: string; receiptFileId: string | null; statementFileId: string | null }
  | { op: "return" | "approve"; caseId: string; expectedRevision: number; note: string };

function invalid(): never { throw new SharedDutyError("unavailable", "구매·지출 원장의 응답을 확인하지 못했습니다. 다시 조회해 주세요."); }
function object(value: unknown) { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : invalid(); }
function array(value: unknown) { return Array.isArray(value) ? value : invalid(); }
function uuid(value: unknown) { return opsUUID(value) ? value : invalid(); }
function civilDate(value: unknown) { return opsDate(value) ? value : invalid(); }
function txt(value: unknown) { return typeof value === "string" ? value : invalid(); }
function flag(value: unknown) { return typeof value === "boolean" ? value : invalid(); }
function number(value: unknown, min = 0) { return typeof value === "number" && Number.isSafeInteger(value) && value >= min ? value : invalid(); }
function stamp(value: unknown) { return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : invalid(); }
function enumerated<T extends Record<string, string>>(value: unknown, table: T) {
  return typeof value === "string" && Object.hasOwn(table, value) ? value as keyof T : invalid();
}
function queueItem(v: Record<string, unknown>): StaffPurchaseFinanceItem {
  return { caseId: uuid(v.caseId), caseTitle: txt(v.caseTitle), requestId: uuid(v.requestId), state: enumerated(v.state, purchaseStateLabels),
    canPay: flag(v.canPay), canReview: flag(v.canReview) };
}
function parseSnapshot(value: unknown): StaffPurchaseExecutionSnapshot {
  const snapshot = object(value), canLink = flag(snapshot.canLink);
  if (snapshot.execution === null) return { execution: null, canLink };
  const v = object(snapshot.execution);
  if (v.channel !== "online" && v.channel !== "offline") return invalid();
  if (v.preregistration !== null && v.preregistration !== "before_delivery" && v.preregistration !== "retrospective") return invalid();
  const form = v.purchaseDocument == null ? null : object(v.purchaseDocument);
  const purchaseDocument = form && { requestedOn: civilDate(form.requestedOn), lines: array(form.lines).map(raw => {
    const line = object(raw);
    return { itemName: txt(line.itemName), quantity: number(line.quantity, 1), unitPrice: number(line.unitPrice), vendor: txt(line.vendor) };
  }) };
  return { canLink, execution: { ...queueItem(v), purchaseDocument, channel: v.channel, revision: number(v.revision, 1),
    paidOn: v.paidOn === null ? null : civilDate(v.paidOn), paidByName: v.paidByName === null ? null : txt(v.paidByName), paymentNote: txt(v.paymentNote),
    handoffId: v.handoffId === null ? null : uuid(v.handoffId), reviewNote: txt(v.reviewNote), canEdit: flag(v.canEdit), inventoryVisible: flag(v.inventoryVisible),
    preregistration: v.preregistration, canSubmit: flag(v.canSubmit), preregisteredAt: v.preregisteredAt === null ? null : stamp(v.preregisteredAt),
    inspectedAt: v.inspectedAt === null ? null : stamp(v.inspectedAt), placedAt: v.placedAt === null ? null : stamp(v.placedAt),
    preregistrationFileId: v.preregistrationFileId === null ? null : uuid(v.preregistrationFileId),
    receiptFileId: v.receiptFileId === null ? null : uuid(v.receiptFileId), statementFileId: v.statementFileId === null ? null : uuid(v.statementFileId),
    photoFileId: v.photoFileId === null ? null : uuid(v.photoFileId), location: txt(v.location),
    eligibleRecipientIds: array(v.eligibleRecipientIds).map(uuid), eligibleHandoffIds: array(v.eligibleHandoffIds).map(uuid),
    lines: array(v.lines).map(raw => { const row = object(raw); return { orderId: uuid(row.orderId), itemId: uuid(row.itemId),
      itemName: txt(row.itemName), quantity: number(row.quantity, 1), received: number(row.received), closed: flag(row.closed) }; }),
    history: array(v.history).map(raw => { const row = object(raw); return { action: enumerated(row.action, purchaseActionLabels),
      at: stamp(row.at), actorName: txt(row.actorName), note: txt(row.note) }; }),
  } };
}
const errors: Record<string, string> = {
  staff_purchase_stock_incomplete: "실제 입고가 필요합니다. 각 품목의 입고 수량 또는 잔량 종결 기록을 확인해 주세요.",
  staff_purchase_photo_required: "실물 검수에 연결한 원본 사진 한 장을 증빙 파일철에 포함해 주세요.",
  staff_purchase_documents_required: "영수증 또는 거래명세서 원본을 증빙 파일철에서 지정해 주세요.",
  staff_purchase_placement_required: "물품관리 사전등록, 실물 검수와 QR 부착·보관 위치 확인을 마쳐 주세요.",
  staff_purchase_handoff_invalid: "현재 제출할 수 있는 행정 담당자의 파일철을 선택해 주세요. 보완 요청을 받았다면 수정한 파일철을 다시 인계해 주세요.",
  staff_purchase_preregistration_required: "실물 검수 전에 영수증 또는 거래명세서로 물품관리에 등록해 주세요.",
  staff_purchase_already_linked: "같은 신청서 또는 업무에 이미 연결한 구매 건이 있습니다. 최신 연결 상태를 확인해 주세요.",
  staff_purchase_request_incomplete: "신청서의 일부 품목이 아직 등록되지 않았습니다. 물품관리 원장의 신청 행을 확인해 주세요.",
  staff_purchase_not_paid_or_editable: "카드 결제 확정과 증빙 제출 상태를 확인해 주세요. 제출 후에는 보완 요청을 받은 자료를 수정할 수 있습니다.",
  staff_purchase_payment_locked: "결제 대기 상태에서만 신청서 연결을 변경하거나 취소할 수 있습니다. 최신 구매 원장을 확인해 주세요.",
  staff_purchase_payment_invalid: "미래 날짜이거나 이미 결제 확인된 건입니다. 결제일과 최신 원장을 확인해 주세요.",
  staff_purchase_review_invalid: "지정된 행정 담당자와 현재 파일철을 확인해 주세요. 보완 요청에는 사유가 필요합니다.",
  staff_purchase_revision_conflict: "다른 담당자가 구매 상태를 변경했습니다. 최신 상태에서 확인해 주세요.",
};
export function createStaffPurchaseExecutionApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const check = () => { if (!active()) throw new SharedDutyError("access", "계정이나 기관이 변경되었습니다. 구매 업무를 다시 열어 주세요."); };
  async function call(name: string, args: Record<string, unknown> = {}) {
    check();
    let result;
    try { result = await client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args }); }
    catch { check(); return invalid(); }
    check();
    if (result.error) {
      const { code, message } = result.error;
      if (["28000", "42501", "PGRST301"].includes(code)) throw new SharedDutyError("access", "이 구매 업무를 조회하거나 처리할 권한이 없습니다.");
      if (["22023", "23505", "23514", "40001"].includes(code))
        throw new SharedDutyError("invalid", errors[message] ?? "구매 진행 상태, 선택한 신청서와 증빙자료를 다시 확인해 주세요.", code === "40001" ? "revision" : undefined);
      return invalid();
    }
    return result.data as unknown;
  }
  return {
    async byCase(caseId: string) {
      const result = parseSnapshot(await call("portal_staff_purchase_execution_v1", { p_case_id: uuid(caseId) }));
      if (result.execution && result.execution.caseId !== caseId) return invalid();
      return result;
    },
    async byRequest(requestId: string) {
      const result = parseSnapshot(await call("portal_staff_purchase_execution_v1", { p_purchase_request_id: uuid(requestId) }));
      if (result.execution && result.execution.requestId !== requestId) return invalid();
      return result;
    },
    async findRequests(query: string): Promise<StaffPurchaseRequestCandidate[]> {
      const rows = array(await call("portal_staff_purchase_requests_v1", { p_query: query.trim() }));
      return rows.map(raw => { const row = object(raw); return { requestId: uuid(row.requestId), label: txt(row.label),
        requestedOn: civilDate(row.requestedOn), lineCount: number(row.lineCount, 1), availableCount: number(row.availableCount) }; });
    },
    async queue() {
      const result = object(await call("portal_staff_purchase_queue_v1"));
      return array(result.cases).map(item => queueItem(object(item)));
    },
    async command(command: StaffPurchaseExecutionCommand) {
      check();
      const reserved = await reserveScopedDutyRequest(scope, "hwasun.staff-purchase-execution.v1.", command);
      const result = object(await call("portal_staff_purchase_execution_command_v1", { p_request_id: reserved.id, p_command: command }));
      const receipt = { caseId: uuid(result.caseId), requestId: uuid(result.requestId), revision: number(result.revision, 1) };
      if (receipt.caseId !== command.caseId || ((command.op === "link" || command.op === "replace") && receipt.requestId !== command.requestId)) return invalid();
      reserved.release();
      return receipt;
    },
  };
}
export type StaffPurchaseApi = ReturnType<typeof createStaffPurchaseExecutionApi>;

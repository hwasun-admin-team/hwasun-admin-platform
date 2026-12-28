import { recallSubmission } from "./staff-workflow-recall";
import type { SupabaseClient } from "@supabase/supabase-js";
import { invalidateCalendarReads, sharedCalendarRead } from "./staff-calendar-reads";
import { opsDate, opsUUID } from "./operations-model";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { createStaffWorkflowFilesApi, parseStaffWorkflowFile, type StaffWorkflowFile } from "./staff-workflow-files-api";

export type SharedStageFile = StaffWorkflowFile & { dotTitle?: string };

type HelpCompletion = {
  kind: "dot" | "step" | "band"; title: string; completedAt: string; occurrenceOn?: string | null;
};
export type StageHelpRequest = {
  unread?: boolean; alertAt?: string | null; completions?: HelpCompletion[];
  id: string; caseId: string; caseTitle: string; stepKey: string; stepTitle: string; dotKey?: string | null; dotTitle?: string | null;
  format?: string; dueOn?: string; canRevise?: boolean; reviewNote?: string; reviewedAt?: string;
  requestedStepTitle?: string; requestedDotPosition?: number;
  senderId: string; senderName: string; recipientId: string; recipientName: string;
  material?: string | null; state: "requested" | "answered" | "resolved"; note: string; response: string; requestedAt: string;
  canPostMessage?: boolean; replyRevision?: number; lastRecalledAt?: string | null;
  answeredAt: string | null; resolvedAt: string | null; resolverName: string | null;
  files: StaffWorkflowFile[]; sharedFiles?: SharedStageFile[]; canAnswer: boolean; canResolve: boolean; canOpenCase: boolean;
};
const helpReasons = ["material", "dot", "stage", "case", "partner"] as const;
type HelpReason = (typeof helpReasons)[number];
export type StageHelpAlert = {
  id: string; kind: "request" | "answer" | "completion"; title: string; stepTitle: string; occurredAt: string; target?: string;
};
export type StageHelpAlerts = { count: number; receivedCount?: number; sentCount?: number; alerts: StageHelpAlert[] };
export type StageHelpMessage = {
  id: string; helpId: string; senderId: string; senderName: string;
  body: string; fileId: string | null; createdAt: string;
};
export type StageHelpHistoryItem = { request: StageHelpRequest; reasons: HelpReason[] };

export type StageHelpCommand =
  | { op: "request"; caseId: string; stepKey: string; dotKey?: string; expectedDot?: { title: string; position: number }; recipientId: string; material?: string; note: string; sharedFileIds?: string[]; format?: string; dueOn?: string }
  | { op: "revise"; id: string; note: string; expectedRevision: number }
  | { op: "answer"; id: string; note: string; expectedRevision?: number }
  | { op: "resolve"; id: string; expectedRevision?: number; outcomeFileIds?: string[] };

const denied = () => new SharedDutyError("access", "현재 계정에서 이 자료 요청을 열거나 처리할 권한이 없습니다.");
const invalid = (message: string) => new SharedDutyError("invalid", message);
function malformed(): never { throw new SharedDutyError("unavailable", "자료 요청 기록을 확인하지 못했습니다. 다시 조회해 주세요."); }
function object(value: unknown) { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : malformed(); }
function text(value: unknown) { return typeof value === "string" ? value : malformed(); }
function uuid(value: unknown) { return opsUUID(value) ? value : malformed(); }
function bool(value: unknown) { return typeof value === "boolean" ? value : malformed(); }
function time(value: unknown) { return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : malformed(); }
function notificationFields(r: Record<string, unknown>) {
  if (r.unread === undefined) return {};
  if (!Array.isArray(r.completions) || (r.unread && !r.alertAt)) return malformed();
  const completions = r.completions.map((item): HelpCompletion => {
    const entry = object(item);
    if (entry.kind !== "dot" && entry.kind !== "step" && entry.kind !== "band") return malformed();
    return { kind: entry.kind, title: text(entry.title), completedAt: time(entry.completedAt),
      occurrenceOn: entry.occurrenceOn == null ? null : time(entry.occurrenceOn) };
  });
  return { unread: bool(r.unread), alertAt: r.alertAt == null ? null : time(r.alertAt), completions };
}
function parse(input: unknown): StageHelpRequest {
  const r = object(input);
  const caseId = uuid(r.caseId);
  if (!Array.isArray(r.files) || !["requested","answered","resolved"].includes(text(r.state))) return malformed();
  const stepKey = text(r.stepKey);
  const dotKey = r.dotKey == null ? null : text(r.dotKey);
  const dotTitle = r.dotTitle == null ? null : text(r.dotTitle);
  if ((dotKey === null) !== (dotTitle === null)) return malformed();
  if (r.dueOn != null && !opsDate(r.dueOn) || (r.reviewedAt == null) !== (r.reviewNote == null)) return malformed();
  const version = r.replyRevision;
  if (version !== undefined && (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)) return malformed();
  const position = r.requestedDotPosition;
  if ((position == null) !== (r.requestedStepTitle == null) || (position != null &&
      (!dotKey || typeof position !== "number" || !Number.isInteger(position) || position < 1 || position > 20))) return malformed();
  const files = r.files.map(value => parseStaffWorkflowFile(value, caseId));
  if (files.some(file => file.kind !== "material" || file.stepKey !== stepKey || (file.dotKey ?? null) !== dotKey)) return malformed();
  const shared = r.sharedFiles === undefined ? [] : r.sharedFiles;
  if (!Array.isArray(shared)) return malformed();
  const sharedFiles = shared.map(value => {
    const file = parseStaffWorkflowFile(value, caseId);
    if (file.kind !== "material" || file.stepKey !== stepKey || file.originalFileId || (dotKey && file.dotKey !== dotKey)) return malformed();
    const title = object(value).dotTitle;
    return title == null ? file : { ...file, dotTitle: text(title) };
  });
  return { id: uuid(r.id), caseId, caseTitle: text(r.caseTitle), stepKey, stepTitle: text(r.stepTitle), dotKey, dotTitle,
    ...notificationFields(r),
    ...(opsDate(r.dueOn) ? { dueOn: r.dueOn } : {}),
    ...(r.format == null ? {} : { format: text(r.format) }),
    ...(r.canRevise == null ? {} : { canRevise: bool(r.canRevise) }),
    ...(r.reviewedAt == null ? {} : { reviewedAt: time(r.reviewedAt), reviewNote: text(r.reviewNote) }),
    ...(typeof position === "number" ? { requestedDotPosition: position, requestedStepTitle: text(r.requestedStepTitle) } : {}),
    ...(r.canPostMessage === undefined ? {} : { canPostMessage: bool(r.canPostMessage) }),
    ...(typeof version === "number" ? { replyRevision: version, lastRecalledAt: r.lastRecalledAt == null ? null : time(r.lastRecalledAt) } : {}),
    senderId: uuid(r.senderId), senderName: text(r.senderName), recipientId: uuid(r.recipientId), recipientName: text(r.recipientName),
    ...(r.material == null ? {} : { material: text(r.material) }), state: r.state as StageHelpRequest["state"], note: text(r.note), response: text(r.response), requestedAt: time(r.requestedAt),
    answeredAt: r.answeredAt === null ? null : time(r.answeredAt), resolvedAt: r.resolvedAt === null ? null : time(r.resolvedAt),
    resolverName: r.resolverName == null ? null : text(r.resolverName),
    canAnswer: bool(r.canAnswer), canResolve: bool(r.canResolve), canOpenCase: bool(r.canOpenCase), files, ...(r.sharedFiles === undefined ? {} : { sharedFiles }) };
}

export function createStaffStageHelpApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const files = createStaffWorkflowFilesApi(client, scope, active);
  const check = () => { if (!active()) throw denied(); };
  async function rpc(name: string, args: Record<string, unknown>, optional = false) {
    check();
    let result;
    try {
      const invoke = () => client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args });
      result = name === "portal_staff_workflow_help_v1" && args.p_case_id === null && args.p_help_id === null
        ? await sharedCalendarRead(client, scope, "help-inbox", active, invoke) : await invoke();
    }
    catch { check(); return malformed(); }
    check();
    if (result.error) {
      if (optional && (result.status === 404 || ["PGRST202", "42883"].includes(result.error.code))) return null;
      if (result.error.message === "staff_evidence_share_required") throw invalid("원본 자료의 공개 범위가 바뀌었습니다. 자료함에서 받는 담당자의 열람 권한을 확인해 주세요.");
      if (["42501","28000","PGRST301"].includes(result.error.code)) throw denied();
      if (result.error.message === "staff_help_target_changed" || result.error.message === "staff_help_invalid_step")
        throw invalid("요청 대상의 이름, 순서 또는 단계가 변경되었습니다. 업무를 새로 고친 뒤 요청 대상을 다시 선택해 주세요.");
      if (result.error.code === "40001") throw new SharedDutyError("invalid", "자료 요청의 상태가 변경되었습니다. 최신 기록을 확인해 주세요.", "revision");
      if (result.error.message === "staff_help_pending_match") throw invalid("같은 요청을 이미 보냈습니다. 보낸 요청에서 결과를 확인하세요.");
      if (result.error.message === "staff_help_invalid_terms") throw invalid("제출 형식과 기한을 확인해 주세요.");
      if (result.error.message === "staff_help_invalid_recipient") throw invalid("같은 기관에서 현재 업무를 이용하는 다른 담당자를 선택해 주세요.");
      if (result.error.message === "staff_help_invalid_files") throw invalid("공유할 파일이 변경되었습니다. 창을 닫고 최신 제출 자료를 다시 선택해 주세요.");
      if (result.error.message === "staff_help_answer_required") throw invalid("답변 내용을 입력하거나 요청받은 파일을 첨부해 주세요.");
      if (["22023","23503","23514"].includes(result.error.code)) throw invalid("선택한 단계, 담당자와 입력한 내용을 확인해 주세요.");
      return malformed();
    }
    if ("p_command" in args) invalidateCalendarReads();
    return result.data as unknown;
  }
  async function list(caseId: string | null, id: string | null) {
    const data = await rpc("portal_staff_workflow_help_v1", { p_case_id: caseId, p_help_id: id });
    if (!Array.isArray(data)) return malformed();
    const rows = data.map(parse);
    if (rows.some(r => (caseId && r.caseId !== caseId) || (id && r.id !== id))) return malformed();
    return rows;
  }
  async function get(id: string) {
    const rows = await list(null, uuid(id));
    if (rows.length !== 1) return malformed();
    return rows[0];
  }
  async function download(request: StageHelpRequest, file: StaffWorkflowFile) {
      check();
      const verify = async () => {
        const current = await get(request.id);
        const permitted = [...current.files, ...(current.sharedFiles ?? [])];
        if (!permitted.some(f => f.id === file.id && f.caseId === file.caseId && f.sha256 === file.sha256)) throw denied();
      };
      return files.downloadStageHelp(file, verify);
  }
  return {
    access: files.access,
    recall: (row: StageHelpRequest, fileId: string | null) =>
      recallSubmission(scope, rpc, "stage", row.id, row.replyRevision ?? 0, row.files, fileId),
    byCase: (caseId: string) => list(uuid(caseId), null),
    async count() {
      const n = await rpc("portal_staff_workflow_help_count_v1", {});
      return typeof n === "number" && Number.isSafeInteger(n) && n>=0 ? n : malformed();
    },
    async alerts(): Promise<StageHelpAlerts | null> {
      const data = await rpc("portal_staff_workflow_help_alerts_v1", {}, true);
      if (data === null) return null;
      const payload = object(data);
      if (typeof payload.count !== "number" || !Number.isSafeInteger(payload.count) || payload.count < 0 ||
          !Array.isArray(payload.alerts) || payload.alerts.length > Math.min(payload.count, 12)) return malformed();
      const alerts: StageHelpAlert[] = payload.alerts.map(value => {
        const row = object(value);
        if (row.kind !== "request" && row.kind !== "answer" && row.kind !== "completion") return malformed();
        return { id: uuid(row.id), kind: row.kind, title: text(row.title), stepTitle: text(row.stepTitle), occurredAt: time(row.occurredAt),
          ...(row.target == null ? {} : { target: text(row.target) }) };
      });
      const { receivedCount, sentCount } = payload;
      if (receivedCount === undefined && sentCount === undefined) return { count: payload.count, alerts };
      if (typeof receivedCount !== "number" || !Number.isSafeInteger(receivedCount) || receivedCount < 0 ||
        typeof sentCount !== "number" || !Number.isSafeInteger(sentCount) || sentCount < 0 ||
        receivedCount + sentCount !== payload.count) return malformed();
      return { count: payload.count, receivedCount, sentCount, alerts };
    },
    async acknowledge(row: StageHelpRequest) {
      if (!row.unread || !row.alertAt || (row.senderId !== scope.userId && row.recipientId !== scope.userId)) throw denied();
      // Preserve the database's microseconds so a delayed click cannot clear a later check.
      return bool(await rpc("portal_staff_workflow_help_ack_v1", { p_help_id: uuid(row.id), p_alert_at: time(row.alertAt) }));
    },
    async inbox() {
      const rows = await list(null, null);
      if (rows.some(row => row.recipientId !== scope.userId && row.senderId !== scope.userId)) return malformed();
      return rows;
    },
    get,
    isRequester: (request: StageHelpRequest) => request.senderId === scope.userId,
    isSupplier: (request: StageHelpRequest) => request.recipientId === scope.userId,
    async messages(row: StageHelpRequest): Promise<StageHelpMessage[]> {
      const data = await rpc("portal_staff_workflow_help_messages_v1", { p_help_id: uuid(row.id) });
      if (!Array.isArray(data)) return malformed();
      const visible = new Set([...row.files, ...(row.sharedFiles ?? [])].map(file => file.id));
      const seen = new Set<string>();
      const messages = data.map(item => {
        const m = object(item);
        const id = uuid(m.id), helpId = uuid(m.helpId), senderId = uuid(m.senderId);
        if (helpId !== row.id || seen.has(id) || ![row.senderId, row.recipientId].includes(senderId)) return malformed();
        seen.add(id);
        return { id, helpId, senderId, senderName: text(m.senderName), body: text(m.body),
          fileId: m.fileId === null ? null : uuid(m.fileId), createdAt: time(m.createdAt) };
      });
      return messages.filter(m => m.fileId === null || visible.has(m.fileId));
    },
    async postMessage(row: StageHelpRequest, body: string, fileId: string | null = null, clientId?: string) {
      check();
      if (scope.userId !== row.senderId && scope.userId !== row.recipientId) throw denied();
      const cleanBody = body.trim();
      if (!cleanBody || Array.from(cleanBody).length > 2000) throw invalid("대화 내용은 1자 이상 2,000자 이하로 입력해 주세요.");
      const args = { p_help_id: uuid(row.id), p_file_id: fileId === null ? null : uuid(fileId), p_body: cleanBody };
      const reservation = clientId === undefined
        ? await reserveScopedDutyRequest(scope, "hwasun.staff-stage-help-message.v1.", args)
        : { id: uuid(clientId), release() {} };
      const result = object(await rpc("portal_staff_workflow_help_message_send_v1", { ...args, p_request_id: reservation.id }));
      const id = uuid(result.id);
      reservation.release();
      return { id };
    },
    async history(target: StageHelpRequest): Promise<StageHelpHistoryItem[]> {
      if (target.recipientId !== scope.userId) throw denied();
      const data = await rpc("portal_staff_workflow_help_history_v1", { p_help_id: uuid(target.id) });
      if (!Array.isArray(data) || data.length > 30) return malformed();
      const seen = new Set<string>();
      return data.map(item => {
        const entry = object(item), request = parse(entry.request);
        if (seen.has(request.id) || request.id === target.id || !request.answeredAt ||
            Date.parse(request.answeredAt) > Date.parse(target.requestedAt) ||
            (request.senderId !== scope.userId && request.recipientId !== scope.userId) ||
            !Array.isArray(entry.reasons) || !entry.reasons.every(r => helpReasons.includes(r))) return malformed();
        seen.add(request.id);
        return { request, reasons: entry.reasons as HelpReason[] };
      });
    },
    async command(command: StageHelpCommand, clientId?: string) {
      check();
      const reservation = await reserveScopedDutyRequest(scope, "hwasun.staff-stage-help.v1.", command,
        clientId === undefined ? undefined : uuid(clientId));
      const result = object(await rpc("portal_staff_workflow_help_command_v1", { p_command: command, p_request_id: reservation.id }));
      const id = uuid(result.id);
      if (command.op !== "request" && command.id !== id) return malformed();
      reservation.release();
      return { id };
    },
    async upload(request: StageHelpRequest, file: File, clientId?: string) {
      check();
      if (!request.canAnswer || request.recipientId !== scope.userId) throw denied();
      return files.upload(request.caseId, "material", file, clientId === undefined ? crypto.randomUUID() : uuid(clientId), request.stepKey, request.dotKey ?? null, request.id);
    },
    download,
    async reuseFile(targetId: string, sourceId: string, fileId: string) {
      if (sourceId === targetId) throw invalid("이전 요청의 파일을 선택해 주세요.");
      const [target, source] = await Promise.all([get(uuid(targetId)), get(uuid(sourceId))]);
      const file = source.files.find(f => f.id === uuid(fileId));
      if (!file || !source.answeredAt || Date.parse(source.answeredAt) > Date.parse(target.requestedAt) ||
          !target.canAnswer || target.recipientId !== scope.userId || source.recipientId !== scope.userId) throw denied();
      const existing = target.files.find(f => f.sha256 === file.sha256 && f.name === file.name);
      if (existing) return existing;
      const data = await download(source, file);
      check();
      // One destination id per source revision and recipient request, including
      // concurrent tabs and a retry after the original acknowledgement was lost.
      const parts = [scope.projectId, scope.userId, targetId, sourceId, fileId];
      if (target.lastRecalledAt) parts.push(target.lastRecalledAt);
      const fingerprint = new TextEncoder().encode(parts.join("/"));
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", fingerprint));
      hash[6] = (hash[6] & 0x0f) | 0x80;
      hash[8] = (hash[8] & 0x3f) | 0x80;
      const key = Array.from(hash.subarray(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
      const id = [key.slice(0,8), key.slice(8,12), key.slice(12,16), key.slice(16,20), key.slice(20)].join("-");
      return files.upload(target.caseId, "material", new File([data], file.name, { type: file.mime }), id,
        target.stepKey, target.dotKey ?? null, target.id);
    },
  };
}

export type StaffStageHelpApi = ReturnType<typeof createStaffStageHelpApi>;

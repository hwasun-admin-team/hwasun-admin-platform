import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { createStaffWorkflowFilesApi, parseStaffWorkflowFile, type StaffWorkflowFile } from "./staff-workflow-files-api";

export type StageHelpRequest = {
  id: string; caseId: string; caseTitle: string; stepKey: string; stepTitle: string; dotKey?: string | null; dotTitle?: string | null;
  senderId: string; senderName: string; recipientId: string; recipientName: string;
  state: "requested" | "answered" | "resolved"; note: string; response: string; requestedAt: string;
  answeredAt: string | null; resolvedAt: string | null; resolverName: string | null;
  files: StaffWorkflowFile[]; canAnswer: boolean; canResolve: boolean; canOpenCase: boolean;
};
export type StageHelpCommand =
  | { op: "request"; caseId: string; stepKey: string; dotKey?: string; recipientId: string; note: string }
  | { op: "answer"; id: string; note: string }
  | { op: "resolve"; id: string };

const denied = () => new SharedDutyError("access", "현재 계정에서 이 자료 요청을 열거나 처리할 권한이 없습니다.");
const invalid = (message: string) => new SharedDutyError("invalid", message);
function malformed(): never { throw new SharedDutyError("unavailable", "자료 요청 기록을 확인하지 못했습니다. 다시 조회해 주세요."); }
function object(value: unknown) { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : malformed(); }
function text(value: unknown) { return typeof value === "string" ? value : malformed(); }
function uuid(value: unknown) { return opsUUID(value) ? value : malformed(); }
function bool(value: unknown) { return typeof value === "boolean" ? value : malformed(); }
function time(value: unknown) { return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : malformed(); }
function parse(input: unknown): StageHelpRequest {
  const r = object(input);
  const caseId = uuid(r.caseId);
  if (!Array.isArray(r.files) || !["requested","answered","resolved"].includes(text(r.state))) return malformed();
  const stepKey = text(r.stepKey);
  const dotKey = r.dotKey == null ? null : text(r.dotKey);
  const dotTitle = r.dotTitle == null ? null : text(r.dotTitle);
  if ((dotKey === null) !== (dotTitle === null)) return malformed();
  const files = r.files.map(value => parseStaffWorkflowFile(value, caseId));
  if (files.some(file => file.kind !== "material" || file.stepKey !== stepKey || (file.dotKey ?? null) !== dotKey)) return malformed();
  return { id: uuid(r.id), caseId, caseTitle: text(r.caseTitle), stepKey, stepTitle: text(r.stepTitle), dotKey, dotTitle,
    senderId: uuid(r.senderId), senderName: text(r.senderName), recipientId: uuid(r.recipientId), recipientName: text(r.recipientName),
    state: r.state as StageHelpRequest["state"], note: text(r.note), response: text(r.response), requestedAt: time(r.requestedAt),
    answeredAt: r.answeredAt === null ? null : time(r.answeredAt), resolvedAt: r.resolvedAt === null ? null : time(r.resolvedAt),
    resolverName: r.resolverName == null ? null : text(r.resolverName),
    canAnswer: bool(r.canAnswer), canResolve: bool(r.canResolve), canOpenCase: bool(r.canOpenCase), files };
}

export function createStaffStageHelpApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const files = createStaffWorkflowFilesApi(client, scope, active);
  const check = () => { if (!active()) throw denied(); };
  async function rpc(name: string, args: Record<string, unknown>) {
    check();
    let result;
    try { result = await client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args }); }
    catch { check(); return malformed(); }
    check();
    if (result.error) {
      if (["42501","28000","PGRST301"].includes(result.error.code)) throw denied();
      if (result.error.code === "40001") throw new SharedDutyError("invalid", "자료 요청의 상태가 변경되었습니다. 최신 기록을 확인해 주세요.", "revision");
      if (result.error.message === "staff_help_invalid_recipient") throw invalid("같은 기관에서 현재 업무를 이용하는 다른 담당자를 선택해 주세요.");
      if (result.error.message === "staff_help_answer_required") throw invalid("답변 내용을 입력하거나 요청받은 파일을 첨부해 주세요.");
      if (["22023","23503","23514"].includes(result.error.code)) throw invalid("선택한 단계, 담당자와 입력한 내용을 확인해 주세요.");
      return malformed();
    }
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
  return {
    byCase: (caseId: string) => list(uuid(caseId), null),
    async count() {
      const n = await rpc("portal_staff_workflow_help_count_v1", {});
      return typeof n === "number" && Number.isSafeInteger(n) && n>=0 ? n : malformed();
    },
    async inbox() {
      const rows = await list(null, null);
      if (rows.some(row => row.recipientId !== scope.userId && row.senderId !== scope.userId)) return malformed();
      return rows;
    },
    get,
    async command(command: StageHelpCommand) {
      check();
      const reservation = await reserveScopedDutyRequest(scope, "hwasun.staff-stage-help.v1.", command);
      const result = object(await rpc("portal_staff_workflow_help_command_v1", { p_command: command, p_request_id: reservation.id }));
      const id = uuid(result.id);
      if (command.op !== "request" && command.id !== id) return malformed();
      reservation.release();
      return { id };
    },
    async upload(request: StageHelpRequest, file: File) {
      check();
      if (!request.canAnswer || request.recipientId !== scope.userId) throw denied();
      return files.upload(request.caseId, "material", file, crypto.randomUUID(), request.stepKey, request.dotKey ?? null, request.id);
    },
    async download(request: StageHelpRequest, file: StaffWorkflowFile) {
      check();
      const verify = async () => {
        const current = await get(request.id);
        if (!current.files.some(f => f.id === file.id && f.caseId === file.caseId && f.sha256 === file.sha256)) throw denied();
      };
      return files.downloadStageHelp(file, verify);
    },
  };
}

export type StaffStageHelpApi = ReturnType<typeof createStaffStageHelpApi>;

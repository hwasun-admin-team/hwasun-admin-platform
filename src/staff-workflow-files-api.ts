import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeFoundationText } from "./foundation-csv-preview";
import { foundationFileAccept, foundationFileLimit, inspectFoundationFile } from "./foundation-file-import";
import { opsUUID } from "./operations-model";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";

export const staffWorkflowFileAccept = foundationFileAccept + ",.txt";
export const staffWorkflowFileMaxBytes = foundationFileLimit;
export type StaffWorkflowFileKind = "material" | "final";
export type StaffWorkflowFile = {
  id: string; caseId: string; kind: StaffWorkflowFileKind; stepKey: string | null; dotKey?: string | null;
  name: string; mime: string; size: number; sha256: string; uploadedAt: string; uploaderName: string;
};
const bucket = "hwasun-staff-workflow";
const extensions = new Set(staffWorkflowFileAccept.split(","));
const allowedName = (name: string) => extensions.has(name.slice(name.lastIndexOf(".")).toLowerCase());
const badName = /[/\\\u0000-\u001f\u007f]/;
const retry = () => new SharedDutyError("unavailable", "자료 처리 결과를 확인하지 못했습니다. 같은 파일로 다시 시도해 주세요.");
const invalid = (message: string) => new SharedDutyError("invalid", message);

export function parseStaffWorkflowFile(input: unknown, caseId: string): StaffWorkflowFile {
  const r = input as Partial<StaffWorkflowFile> | null;
  if (!r || !opsUUID(caseId) || !opsUUID(r.id) || r.caseId !== caseId || (r.kind !== "material" && r.kind !== "final") ||
      !(r.stepKey === null || typeof r.stepKey === "string") ||
      (r.dotKey != null && (r.kind !== "material" || !r.stepKey || typeof r.dotKey !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(r.dotKey))) ||
      typeof r.name !== "string" || !allowedName(r.name) || badName.test(r.name) ||
      typeof r.mime !== "string" || typeof r.size !== "number" || !Number.isInteger(r.size) || r.size < 1 || r.size > staffWorkflowFileMaxBytes ||
      typeof r.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(r.sha256) ||
      typeof r.uploaderName !== "string" || !r.uploaderName || typeof r.uploadedAt !== "string" || !Number.isFinite(Date.parse(r.uploadedAt))) throw retry();
  return r as StaffWorkflowFile;
}

async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

function contentType(name: string, bytes: Uint8Array) {
  if (badName.test(name) || name.length > 200) throw invalid("200자 이내의 원본 파일 이름을 사용해 주세요.");
  if (!allowedName(name)) throw invalid("한글(HWP·HWPX), PDF, Excel, CSV, TXT 또는 사진 파일을 선택해 주세요.");
  try {
    if (/\.txt$/i.test(name)) {
      decodeFoundationText(bytes, staffWorkflowFileMaxBytes);
      return "text/plain";
    }
    return inspectFoundationFile(name, bytes).mime;
  } catch (error) {
    throw invalid(error instanceof Error ? error.message : "파일 형식을 확인해 주세요.");
  }
}

export function createStaffWorkflowFilesApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const current = () => {
    if (!active()) throw new SharedDutyError("access", "계정이나 기관이 바뀌었습니다. 업무를 다시 열어 주세요.");
  };
  async function rpc(name: string, caseId: string | null, args: Record<string, unknown> = {}) {
    current();
    if (!(caseId === null && name === "portal_staff_workflow_flow_v1") && !opsUUID(caseId)) throw invalid("업무 건을 다시 선택해 주세요.");
    let result;
    try { result = await client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_case_id: caseId, ...args }); }
    catch { current(); throw retry(); }
    current();
    if (result.error) {
      if (["42501","28000","PGRST301"].includes(result.error.code)) throw new SharedDutyError("access", "이 업무 자료에 접근할 권한이 없습니다.");
      if (["22023","23514","23505","40001"].includes(result.error.code)) throw invalid("업무 상태, 선택한 단계와 원본 파일을 다시 확인해 주세요.");
      throw retry();
    }
    return result.data;
  }
  async function list(caseId: string) {
    const items = await rpc("portal_staff_workflow_file_list_v1", caseId);
    if (!Array.isArray(items)) throw retry();
    return items.map(item => parseStaffWorkflowFile(item, caseId));
  }
  async function readBytes(path: string, size: number, hash: string) {
    current();
    let response;
    try { response = await client.storage.from(bucket).download(path); }
    catch { current(); throw retry(); }
    current();
    if (response.error || !response.data) throw retry();
    if (response.data.size !== size || await digest(await response.data.arrayBuffer()) !== hash)
      throw invalid("저장된 원본의 크기나 검증값이 일치하지 않습니다.");
    current();
    return response.data;
  }
  async function verifyHandoffFile(handoffId: string, file: StaffWorkflowFile, parentCaseId: string | null) {
    const result = await rpc("portal_staff_workflow_flow_v1", parentCaseId);
    if (!Array.isArray(result?.handoffs)) throw retry();
    const delivery = result.handoffs.find((row: { id?: string }) => row?.id === handoffId);
    const match = Array.isArray(delivery?.files) && delivery.files.find((row: { id?: string; caseId?: string }) =>
      row?.id === file.id && row.caseId === file.caseId);
    if (!match) throw new SharedDutyError("access", "이 전달 자료를 열람할 수 없습니다.");
    const stored = parseStaffWorkflowFile(match, file.caseId);
    if (stored.sha256 !== file.sha256 || stored.size !== file.size) throw retry();
  }
  return {
    list,
    async downloadHandoff(handoffId: string, record: StaffWorkflowFile, parentCaseId: string | null = null) {
      current();
      if (!opsUUID(handoffId)) throw invalid("인계 기록을 다시 선택해 주세요.");
      const file = parseStaffWorkflowFile(record, record.caseId);
      // A recipient can verify the inbox delivery without access to the full sending case.
      await verifyHandoffFile(handoffId, file, parentCaseId);
      const blob = await readBytes([scope.projectId, file.caseId, file.id].join("/"), file.size, file.sha256);
      await verifyHandoffFile(handoffId, file, parentCaseId);
      return blob;
    },
    async downloadStageHelp(record: StaffWorkflowFile, verify: () => Promise<void>) {
      const stored = parseStaffWorkflowFile(record, record.caseId);
      await verify();
      const bytes = await readBytes([scope.projectId, stored.caseId, stored.id].join("/"), stored.size, stored.sha256);
      await verify();
      return bytes;
    },
    async upload(caseId: string, kind: StaffWorkflowFileKind, file: File, requestId: string, stepKey: string | null = null,
      dotKey: string | null = null, helpRequestId: string | null = null) {
      current();
      if (helpRequestId !== null && (!opsUUID(helpRequestId) || !stepKey || kind !== "material"))
        throw invalid("자료 요청과 단계를 다시 선택해 주세요.");
      if (!opsUUID(requestId) || !opsUUID(caseId) || (kind !== "material" && kind !== "final")) throw invalid("업무와 자료 구분을 다시 선택해 주세요.");
      if (file.size < 1 || file.size > staffWorkflowFileMaxBytes) throw invalid("1바이트 이상, 20 MB 이하의 파일을 선택해 주세요.");
      const bytes = await file.arrayBuffer();
      const mime = contentType(file.name, new Uint8Array(bytes));
      const sha256 = await digest(bytes);
      current();
      const reservation = await reserveScopedDutyRequest(scope, "hwasun.staff-workflow-file.v1.",
        [caseId, kind, stepKey, ...(dotKey ? [dotKey] : []), ...(helpRequestId ? [{ helpRequestId }] : []), file.name, mime, file.size, sha256], requestId);
      const fileId = reservation.id;
      function verified(input: unknown) {
        const saved = parseStaffWorkflowFile(input, caseId);
        if (saved.id !== fileId || saved.kind !== kind || saved.stepKey !== stepKey || (saved.dotKey ?? null) !== dotKey ||
            saved.name !== file.name || saved.size !== file.size || saved.mime !== mime || saved.sha256 !== sha256) throw retry();
        reservation.release();
        return saved;
      }
      const prepare = helpRequestId ? "portal_staff_workflow_help_file_prepare_v1"
        : dotKey ? "portal_staff_workflow_dot_file_prepare_v1" : "portal_staff_workflow_file_prepare_v1";
      const record = await rpc(prepare, caseId, {
        ...(helpRequestId ? { p_help_id: helpRequestId } : {}),
        ...(dotKey && !helpRequestId ? { p_dot_key: dotKey } : {}),
        p_file_id: fileId, p_kind: kind, p_step_key: stepKey, p_name: file.name, p_mime: mime, p_size: file.size, p_sha256: sha256,
      });
      const path = [scope.projectId, caseId, fileId].join("/");
      if (record?.path !== path) throw retry();
      if (record.file !== null) return verified(record.file);
      current();
      let result;
      try { result = await client.storage.from(bucket).upload(path, new Blob([bytes], { type: mime }), { upsert: false, contentType: mime, cacheControl: "0" }); }
      catch { current(); throw retry(); }
      current();
      if (result.error) {
        const failure = result.error;
        const status = Number(failure.statusCode) || failure.status;
        if (status === 401 || status === 403)
          throw new SharedDutyError("access", "파일을 제출할 권한을 다시 확인해 주세요.");
        if (status === 413 || status === 415) throw invalid(status === 413
          ? "20 MB 이하의 원본을 선택해 주세요." : "저장소에서 지원하는 파일 형식을 확인해 주세요.");
        // A lost acknowledgement can leave this request's bytes in the bucket.
        // Never overwrite them. Only resume if the authenticated copy is identical.
        await readBytes(path, file.size, sha256);
      }
      return verified(await rpc("portal_staff_workflow_file_commit_v1", caseId, { p_file_id: fileId }));
    },
    async download(caseId: string, record: StaffWorkflowFile) {
      const stored = parseStaffWorkflowFile(record, caseId);
      const blob = await readBytes([scope.projectId, caseId, stored.id].join("/"), stored.size, stored.sha256);
      // Access and metadata may have changed while a large download was in flight.
      if (!(await list(caseId)).some(row => row.id === stored.id && row.sha256 === stored.sha256))
        throw new SharedDutyError("access", "업무 자료를 다시 조회해 주세요.");
      return blob;
    },
  };
}

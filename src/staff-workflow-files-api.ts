import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeFoundationText } from "./foundation-csv-preview";
import { foundationFileLimit, inspectFoundationFile } from "./foundation-file-import";
import { opsUUID } from "./operations-model";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";

export const staffWorkflowFileAccept = ".pdf,.jpg,.jpeg,.png,.webp,.csv,.xlsx,.txt";
export const staffWorkflowFileMaxBytes = foundationFileLimit;
export type StaffWorkflowFileKind = "material" | "final";
export type StaffWorkflowFile = {
  id: string; caseId: string; kind: StaffWorkflowFileKind; stepKey: string | null;
  name: string; mime: string; size: number; sha256: string; uploadedAt: string; uploaderName: string;
};
const bucket = "hwasun-staff-workflow";
const allowedName = /\.(pdf|jpe?g|png|webp|csv|xlsx|txt)$/i;
const badName = /[/\\\u0000-\u001f\u007f]/;
const retry = () => new SharedDutyError("unavailable", "자료 처리 결과를 확인하지 못했습니다. 같은 파일로 다시 시도해 주세요.");
const invalid = (message: string) => new SharedDutyError("invalid", message);

function parseFile(input: unknown, caseId: string): StaffWorkflowFile {
  const r = input as Partial<StaffWorkflowFile> | null;
  if (!r || !opsUUID(r.id) || r.caseId !== caseId || (r.kind !== "material" && r.kind !== "final") ||
      !(r.stepKey === null || typeof r.stepKey === "string") ||
      typeof r.name !== "string" || !allowedName.test(r.name) || badName.test(r.name) ||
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
  if (!allowedName.test(name) || badName.test(name) || name.length > 200) throw invalid("지원하는 형식과 파일 이름을 확인해 주세요.");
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
  async function rpc(name: string, caseId: string, args: Record<string, unknown> = {}) {
    current();
    if (!opsUUID(caseId)) throw invalid("업무 건을 다시 선택해 주세요.");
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
    return items.map(item => parseFile(item, caseId));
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
  return {
    list,
    async upload(caseId: string, kind: StaffWorkflowFileKind, file: File, requestId: string, stepKey: string | null = null) {
      current();
      if (!opsUUID(requestId) || !opsUUID(caseId) || (kind !== "material" && kind !== "final")) throw invalid("업무와 자료 구분을 다시 선택해 주세요.");
      if (file.size < 1 || file.size > staffWorkflowFileMaxBytes) throw invalid("1바이트 이상, 20 MB 이하의 파일을 선택해 주세요.");
      const bytes = await file.arrayBuffer();
      const mime = contentType(file.name, new Uint8Array(bytes));
      const sha256 = await digest(bytes);
      current();
      const reservation = await reserveScopedDutyRequest(scope, "hwasun.staff-workflow-file.v1.",
        [caseId, kind, stepKey, file.name, mime, file.size, sha256], requestId);
      const fileId = reservation.id;
      function verified(input: unknown) {
        const saved = parseFile(input, caseId);
        if (saved.id !== fileId || saved.kind !== kind || saved.stepKey !== stepKey ||
            saved.name !== file.name || saved.size !== file.size || saved.mime !== mime || saved.sha256 !== sha256) throw retry();
        reservation.release();
        return saved;
      }
      const record = await rpc("portal_staff_workflow_file_prepare_v1", caseId, {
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
        // A lost acknowledgement can leave this request's bytes in the bucket.
        // Never overwrite them. Only resume if the authenticated copy is identical.
        await readBytes(path, file.size, sha256);
      }
      return verified(await rpc("portal_staff_workflow_file_commit_v1", caseId, { p_file_id: fileId }));
    },
    async download(caseId: string, record: StaffWorkflowFile) {
      const stored = parseFile(record, caseId);
      const blob = await readBytes([scope.projectId, caseId, stored.id].join("/"), stored.size, stored.sha256);
      // Access and metadata may have changed while a large download was in flight.
      if (!(await list(caseId)).some(row => row.id === stored.id && row.sha256 === stored.sha256))
        throw new SharedDutyError("access", "업무 자료를 다시 조회해 주세요.");
      return blob;
    },
  };
}

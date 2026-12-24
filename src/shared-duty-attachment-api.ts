import { createEvidenceAccessApi, isEvidenceVisibility, type EvidencePermissions } from "./staff-evidence-access";
import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { staffWorkflowFileMaxBytes, workflowFileContentType, workflowFileDigest } from "./staff-workflow-files-api";

export type DutyOriginal = EvidencePermissions & { id: string; name: string; mime: string; size: number; sha256: string; uploadedAt: string };
const retry = () => new SharedDutyError("unavailable", "원본 첨부를 확인하지 못했습니다. 같은 파일로 다시 시도해 주세요.");
const denied = () => new SharedDutyError("access", "이 업무 자료에 접근할 권한을 확인해 주세요.");
function parseOriginal(row: Partial<DutyOriginal> | null): DutyOriginal {
  if (!row || !opsUUID(row.id) || typeof row.name !== "string" || !row.name || typeof row.mime !== "string" ||
      typeof row.size !== "number" || !Number.isInteger(row.size) || row.size < 1 || row.size > staffWorkflowFileMaxBytes ||
      typeof row.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(row.sha256) || typeof row.uploadedAt !== "string" ||
      !Number.isFinite(Date.parse(row.uploadedAt))) throw retry();
  if (row.visibilityMode !== undefined && !isEvidenceVisibility(row.visibilityMode) ||
      row.canManageAccess !== undefined && typeof row.canManageAccess !== "boolean") throw retry();
  return row as DutyOriginal;
}

export function createDutyAttachmentApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const bucket = client.storage.from("hwasun-staff-duty");
  function current() { if (!active()) throw denied(); }
  async function request(dutyId: string, op: string, file: object = {}) {
    current();
    if (!opsUUID(dutyId)) throw denied();
    const {data, error} = await client.rpc("portal_staff_duty_originals_v1", {
      p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_duty_id: dutyId, p_op: op, p_file: file,
    });
    current();
    if (error?.code === "42501" || error?.code === "28000") throw denied();
    if (error) throw retry();
    return data;
  }
  async function list(dutyId: string): Promise<DutyOriginal[]> {
    const rows = await request(dutyId, "list");
    if (!Array.isArray(rows)) throw retry();
    return rows.map(parseOriginal);
  }
  async function bytes(dutyId: string, id: string, size: number, sha256: string) {
    current();
    const {data, error} = await bucket.download([scope.projectId,dutyId,id].join("/"));
    if (error || !data || data.size !== size || await workflowFileDigest(await data.arrayBuffer()) !== sha256) throw retry();
    current();
    return data;
  }
  return {
    access: createEvidenceAccessApi(client,scope,active),
    list,
    async download(dutyId: string, file: DutyOriginal, allow?: (current: DutyOriginal) => boolean) {
      const data = await bytes(dutyId,file.id,file.size,file.sha256);
      if (!(await list(dutyId)).some(row => row.id === file.id && row.sha256 === file.sha256 && (!allow || allow(row)))) throw denied();
      return data;
    },
    async upload(dutyId: string, file: File, requestId: string) {
      if (!opsUUID(requestId) || file.size < 1 || file.size > staffWorkflowFileMaxBytes)
        throw new SharedDutyError("invalid","1바이트 이상 20 MB 이하인 파일을 선택해 주세요.");
      const contents = await file.arrayBuffer();
      const mime = workflowFileContentType(file.name,new Uint8Array(contents));
      const sha256 = await workflowFileDigest(contents);
      // A replay after reload must address the same immutable original, including when
      // Storage already accepted the bytes. Distinct contents or filenames retain separate identities.
      const key = new TextEncoder().encode(JSON.stringify([requestId,dutyId,file.name,sha256]));
      const hex = await workflowFileDigest(key.buffer);
      const variant = ((parseInt(hex[16],16) & 3) | 8).toString(16);
      const id = [hex.slice(0,8),hex.slice(8,12),"8"+hex.slice(13,16),variant+hex.slice(17,20),hex.slice(20,32)].join("-");
      const meta = {id, name:file.name, mime, size:file.size, sha256};
      const prepare = await request(dutyId,"prepare",meta);
      const path = [scope.projectId,dutyId,id].join("/");
      if (prepare?.path !== path) throw retry();
      let confirmed = prepare.file;
      if (!confirmed) {
        current();
        const {error} = await bucket.upload(path,new Blob([contents],{type:mime}),{upsert:false,contentType:mime,cacheControl:"0"});
        if (error) await bytes(dutyId,id,file.size,sha256);
        confirmed = await request(dutyId,"commit",{id});
      }
      const saved = parseOriginal(confirmed);
      if (saved.id !== id || saved.name !== file.name || saved.sha256 !== sha256 || saved.size !== file.size || saved.mime !== mime) throw retry();
      return saved;
    },
  };
}
export type DutyAttachmentApi = ReturnType<typeof createDutyAttachmentApi>;

import { createEvidenceAccessApi, isEvidenceVisibility, type EvidencePermissions } from "./staff-evidence-access";
import { workflowMapFileMethods, type WorkflowFileReference } from "./staff-workflow-map-files";
export type { MapFileContext, MapFileItem, WorkflowFileReference } from "./staff-workflow-map-files";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeFoundationText } from "./foundation-csv-preview";
import { foundationFileAccept, foundationFileLimit, inspectFoundationFile } from "./foundation-file-import";
import { opsUUID } from "./operations-model";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";

export const staffWorkflowFileAccept = foundationFileAccept + ",.txt";
export const staffWorkflowFileMaxBytes = foundationFileLimit;
export type StaffWorkflowFileKind = "material" | "final";
export type MaterialParent = { parentCaseId: string; parentFileId: string; reason: string };
export type MaterialRevision = MaterialParent & { parentHash: string };
export type StaffWorkflowFile = EvidencePermissions & {
  ancestry?: MaterialParent & { edition: number; parentName: string };
  id: string; caseId: string; kind: StaffWorkflowFileKind; stepKey: string | null; dotKey?: string | null;
  name: string; mime: string; size: number; sha256: string; uploadedAt: string; uploaderName: string;
  acceptedForOutcome?: boolean;
  canRecallSubmission?: boolean;
  canRename?: boolean;
  stageHelpShareable?: boolean;
  originalCaseId?: string; originalFileId?: string; originalCaseTitle?: string; canShareOriginal?: boolean; relatedBandId?: string;
};
export const workflowMaterialPageSize = 30;
export type WorkflowMaterialQuery = { query?: string; section?: string; dotTitle?: string; dotKey?: string; offset?: number };
export type WorkflowMaterialItem = {
  contextCaseId?: string; locationCount?: number; canRevise?: boolean; hasNewer?: boolean;
  file: StaffWorkflowFile; caseTitle: string; originalCaseTitle: string; section: string; stepTitle: string | null; dotTitle: string | null; sameDot: boolean;
};
export type WorkflowMaterialPage = { sections: string[]; items: WorkflowMaterialItem[]; hasMore: boolean };
export type StageReference = { stepKey: string; sourceTitle: string; file: StaffWorkflowFile };
export type StageReferenceTarget = WorkflowFileReference & { stepKey: string };
type ReferenceCommand = {op:"list"} | {op:"link"|"unlink"; files:StageReferenceTarget[]};

export function staffWorkflowOriginalKey(file: StaffWorkflowFile) {
  return [file.originalCaseId ?? file.caseId, file.originalFileId ?? file.id].join("/");
}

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
  if (r.ancestry !== undefined) {
    const a = r.ancestry;
    if (!a || !opsUUID(a.parentCaseId) || !opsUUID(a.parentFileId) || a.parentFileId === (r.originalFileId ?? r.id) ||
      !Number.isSafeInteger(a.edition) || a.edition < 2 || typeof a.parentName !== "string" || !a.parentName ||
      typeof a.reason !== "string" || !a.reason.trim() || a.reason.length > 300) throw retry();
  }
  if (r.isResponseOriginal !== undefined && typeof r.isResponseOriginal !== "boolean" ||
      r.visibilityMode !== undefined && !isEvidenceVisibility(r.visibilityMode) ||
      r.canManageAccess !== undefined && typeof r.canManageAccess !== "boolean") throw retry();
  if (r.acceptedForOutcome !== undefined && typeof r.acceptedForOutcome !== "boolean") throw retry();
  if (r.canRecallSubmission !== undefined && typeof r.canRecallSubmission !== "boolean") throw retry();
  if (r.canRename !== undefined && typeof r.canRename !== "boolean") throw retry();
  if (r.stageHelpShareable !== undefined && typeof r.stageHelpShareable !== "boolean") throw retry();
  if (r.relatedBandId !== undefined && (!opsUUID(r.relatedBandId) || r.kind !== "material" || r.stepKey !== null ||
      r.dotKey != null || r.canShareOriginal !== false)) throw retry();
  if (r.originalFileId !== undefined || r.originalCaseId !== undefined || r.originalCaseTitle !== undefined || r.relatedBandId !== undefined) {
    if (!opsUUID(r.originalFileId) || !opsUUID(r.originalCaseId) || r.id === r.originalFileId || !(r.dotKey || r.relatedBandId) ||
        (r.originalCaseTitle !== undefined && typeof r.originalCaseTitle !== "string") ||
        (r.canShareOriginal !== undefined && typeof r.canShareOriginal !== "boolean")) throw retry();
  }
  return r as StaffWorkflowFile;
}

function parseLibraryPage(data: unknown): WorkflowMaterialPage {
  const page = data as Partial<WorkflowMaterialPage> | null;
  if (!page || !Array.isArray(page.sections) || !page.sections.every(section => typeof section === "string" && section.trim()) ||
      !Array.isArray(page.items) || page.items.length > workflowMaterialPageSize || typeof page.hasMore !== "boolean") throw retry();
  const items = page.items.map(row => {
    if (!row || !row.file || typeof row.caseTitle !== "string" || typeof row.originalCaseTitle !== "string" || typeof row.section !== "string" ||
        !(row.stepTitle === null || typeof row.stepTitle === "string") || !(row.dotTitle === null || typeof row.dotTitle === "string") ||
        typeof row.sameDot !== "boolean" || row.contextCaseId !== undefined && !opsUUID(row.contextCaseId) ||
        row.locationCount !== undefined && (!Number.isSafeInteger(row.locationCount) || row.locationCount < 1) ||
        row.canRevise !== undefined && typeof row.canRevise !== "boolean" ||
        row.hasNewer !== undefined && typeof row.hasNewer !== "boolean") throw retry();
    const file = parseStaffWorkflowFile(row.file, row.file.caseId);
    if (file.kind !== "material" || file.originalFileId) throw retry();
    return { ...row, file };
  });
  return { sections: page.sections, items, hasMore: page.hasMore };
}

export async function workflowFileDigest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

export function workflowFileContentType(name: string, bytes: Uint8Array) {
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
  async function request(name: string, args: Record<string, unknown>) {
    current();
    let result;
    try { result = await client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args }); }
    catch { current(); throw retry(); }
    current();
    if (result.error) {
      if (name === "portal_staff_material_revision_v1" && (result.status === 404 || ["PGRST202","42883"].includes(result.error.code)))
        throw invalid("수정본을 등록할 수 없는 서버입니다. 원본을 그대로 유지했습니다.");
      if (name === "portal_staff_workflow_stage_references_v1" &&
          (result.status === 404 || ["PGRST202","42883"].includes(result.error.code))) {
        throw new SharedDutyError("unavailable", "단계별 자료 연결 기능을 사용할 수 없습니다. 서버 적용 상태를 확인해 주세요.");
      }
      if (["42501","28000","PGRST301"].includes(result.error.code)) throw new SharedDutyError("access", "이 업무 자료에 접근할 권한이 없습니다.");
      if (result.error.message === "staff_duty_reference_selection_changed")
        throw new SharedDutyError("invalid", "선택한 원본의 열람 권한이 바뀌었습니다. 자료를 다시 선택해 주세요.", "referenceFiles");
      if (name === "portal_staff_duty_add_reference_files_v1" && result.error.message === "staff_workflow_case_closed")
        throw invalid("완료된 업무에는 참고 자료를 추가할 수 없습니다.");
      if (name === "portal_staff_workflow_dot_file_rename_v1" && result.error.code === "40001")
        throw invalid("이미 파일명이 변경되었습니다. 업무를 다시 열어 확인해 주세요.");
      if (["22023","23514","23505","40001"].includes(result.error.code)) throw invalid("업무 상태, 선택한 단계와 원본 파일을 다시 확인해 주세요.");
      throw retry();
    }
    return result.data;
  }
  function rpc(name: string, caseId: string | null, args: Record<string, unknown> = {}) {
    if (!(caseId === null && name === "portal_staff_workflow_flow_v1") && !opsUUID(caseId)) throw invalid("업무 건을 다시 선택해 주세요.");
    return request(name, { p_case_id: caseId, ...args });
  }
  async function list(caseId: string) {
    const items = await rpc("portal_staff_workflow_file_list_v1", caseId);
    if (!Array.isArray(items)) throw retry();
    return items.map(item => parseStaffWorkflowFile(item, caseId));
  }
  async function verifyListed(file: StaffWorkflowFile) {
    const original = staffWorkflowOriginalKey(file);
    const rows = await list(file.caseId);
    if (!rows.some(row => row.id === file.id && staffWorkflowOriginalKey(row) === original && row.sha256 === file.sha256))
      throw new SharedDutyError("access", "업무 자료를 다시 조회해 주세요.");
    // The link does not grant access to its source. Recheck the source case separately.
    if (file.originalCaseId && file.originalFileId) {
      const source = file.originalCaseId === file.caseId ? rows : await list(file.originalCaseId);
      if (!source.some(row => !row.originalFileId && row.id === file.originalFileId && row.sha256 === file.sha256))
        throw new SharedDutyError("access", "연결한 원본 자료의 열람 권한을 확인해 주세요.");
    }
  }
  async function readBytes(path: string, size: number, hash: string) {
    current();
    let response;
    try { response = await client.storage.from(bucket).download(path); }
    catch { current(); throw retry(); }
    current();
    if (response.error || !response.data) throw retry();
    if (response.data.size !== size || await workflowFileDigest(await response.data.arrayBuffer()) !== hash)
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
  async function download(caseId: string, record: StaffWorkflowFile) {
    const stored = parseStaffWorkflowFile(record, caseId);
    if (stored.originalFileId) await verifyListed(stored);
    const blob = await readBytes(scope.projectId + "/" + staffWorkflowOriginalKey(stored), stored.size, stored.sha256);
    // Access and metadata may have changed while a large download was in flight.
    await verifyListed(stored);
    return blob;
  }
  return {
    access: createEvidenceAccessApi(client,scope,active),
    async renameDotFile(file: StaffWorkflowFile, newName: string): Promise<void> {
      if (!opsUUID(file.id) || !file.canRename || file.kind !== "material" || !file.stepKey || !file.dotKey || file.originalFileId)
        throw invalid("이름을 변경할 수 있는 점 업무 원본 파일을 선택해 주세요.");
      const name = newName.trim();
      const dot = name.lastIndexOf(".");
      if (name.length > 200 || badName.test(name) || dot < 1 || !/[^.\s]/.test(name.slice(0,dot)) ||
          !allowedName(name) || name.slice(dot).toLowerCase() !== file.name.slice(file.name.lastIndexOf(".")).toLowerCase())
        throw invalid("파일명은 확장자를 유지하고 200자 이내로 입력해 주세요.");
      const result = await rpc("portal_staff_workflow_dot_file_rename_v1", file.caseId, {
        p_file_id: file.id, p_step_key: file.stepKey, p_dot_key: file.dotKey, p_expected_name: file.name, p_name: name,
      });
      if (result !== true) throw retry();
    },
    async stageProvider(file:StaffWorkflowFile):Promise<{id:string;name:string}|null> {
      if (!opsUUID(file.id) || file.originalFileId) throw invalid("원본 자료를 확인해 주세요.");
      const result = await rpc("portal_staff_workflow_stage_references_v1",file.caseId,{
        p_request_id:null,p_command:{op:"provider",fileId:file.id},
      });
      if (result?.provider===null) return null;
      const person=result?.provider;
      if (!opsUUID(person?.id) || person.id===scope.userId || typeof person.name!=="string" || !person.name.trim()) throw retry();
      return {id:person.id,name:person.name};
    },
    async stageReferences(caseId: string, command:ReferenceCommand = {op:"list"}, requestId?:string) {
      if (command.op !== "list" && (!command.files.length || command.files.length > 100 ||
          command.files.some(ref => !ref.stepKey || !opsUUID(ref.sourceCaseId) || !opsUUID(ref.fileId))))
        throw invalid("연결할 단계와 원본 자료를 확인해 주세요.");
      const result = await rpc("portal_staff_workflow_stage_references_v1", caseId, {
        p_command: command, p_request_id: command.op === "list" ? null : requestId ?? crypto.randomUUID(),
      });
      if (!Array.isArray(result?.items) || typeof result.canEdit !== "boolean") throw retry();
      const items = result.items.map((row:StageReference) => {
        if (!row?.file || typeof row.sourceTitle !== "string" || typeof row.stepKey !== "string" || !row.stepKey) throw retry();
        const file = parseStaffWorkflowFile(row.file,row.file.caseId);
        if (file.originalFileId) throw retry();
        return {stepKey:row.stepKey, sourceTitle:row.sourceTitle, file};
      }) as StageReference[];
      if (command.op !== "list" && command.files.some(ref =>
        items.some(row => row.stepKey === ref.stepKey && row.file.caseId === ref.sourceCaseId && row.file.id === ref.fileId)
          !== (command.op === "link"))) throw retry();
      return {items,canEdit:result.canEdit as boolean};
    },
    ...workflowMapFileMethods(request, download, parseStaffWorkflowFile, workflowMaterialPageSize),
    download,
    list,
    async addReferenceFiles(dutyId: string, files: readonly WorkflowFileReference[]): Promise<void> {
      current();
      if (!opsUUID(dutyId) || !Array.isArray(files) || files.length > 100) throw invalid("업무와 참고 자료를 다시 선택해 주세요.");
      const target = dutyId.toLowerCase();
      const originals = new Map<string, WorkflowFileReference>();
      for (const file of files) {
        if (!opsUUID(file?.sourceCaseId) || !opsUUID(file.fileId) || file.sourceCaseId.toLowerCase() === target)
          throw invalid("다른 업무의 원본 자료를 선택해 주세요.");
        const sourceCaseId = file.sourceCaseId.toLowerCase(), fileId = file.fileId.toLowerCase();
        originals.set(sourceCaseId + "/" + fileId, { sourceCaseId, fileId });
      }
      const references = [...originals.keys()].sort().map(key => originals.get(key)!);
      const pending = await reserveScopedDutyRequest(scope, "hwasun.duty-reference-files.v1.", [target, references]);
      const result = await request("portal_staff_duty_add_reference_files_v1", {
        p_duty_id: target, p_request_id: pending.id, p_files: references,
      });
      if (result?.id !== target) throw retry();
      pending.release();
    },
    async searchMaterials({ query = "", section = "", dotTitle = "", dotKey = "", offset = 0 }: WorkflowMaterialQuery = {}) {
      if (!Number.isSafeInteger(offset) || offset < 0) throw invalid("자료 목록을 다시 조회해 주세요.");
      return parseLibraryPage(await request("portal_staff_workflow_material_library_v1", {
        p_query: query.trim(), p_section: section.trim(), p_dot_title: dotTitle.trim(), p_offset: offset,
        ...(dotKey ? { p_dot_key: dotKey } : {}),
      }));
    },
    async linkMaterial(caseId: string, stepKey: string, dotKey: string, sourceCaseId: string, sourceFileId: string) {
      if (!opsUUID(sourceCaseId) || !opsUUID(sourceFileId) || !stepKey || !dotKey) throw invalid("연결할 점 업무와 자료를 선택해 주세요.");
      const saved = parseStaffWorkflowFile(await rpc("portal_staff_workflow_link_material_v1", caseId, {
        p_step_key: stepKey, p_dot_key: dotKey, p_source_case_id: sourceCaseId, p_file_id: sourceFileId,
      }), caseId);
      if (saved.stepKey !== stepKey || saved.dotKey !== dotKey || staffWorkflowOriginalKey(saved) !== sourceCaseId + "/" + sourceFileId) throw retry();
      return saved;
    },
    async unlinkMaterial(caseId: string, linkId: string) {
      if (!opsUUID(linkId)) throw invalid("연결을 해제할 자료를 다시 선택해 주세요.");
      if (await rpc("portal_staff_workflow_unlink_material_v1", caseId, { p_link_id: linkId }) !== true) throw retry();
    },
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
      dotKey: string | null = null, helpRequestId: string | null = null, dotPlanId: string | null = null, revision?: MaterialRevision) {
      current();
      if (dotPlanId !== null && (!opsUUID(dotPlanId) || helpRequestId || !stepKey || !dotKey || kind !== "material"))
        throw invalid("점 업무와 제출할 단계를 다시 선택해 주세요.");
      if (helpRequestId !== null && (!opsUUID(helpRequestId) || !stepKey || kind !== "material"))
        throw invalid("자료 요청과 단계를 다시 선택해 주세요.");
      if (!opsUUID(requestId) || !opsUUID(caseId) || (kind !== "material" && kind !== "final")) throw invalid("업무와 자료 구분을 다시 선택해 주세요.");
      if (file.size < 1 || file.size > staffWorkflowFileMaxBytes) throw invalid("1바이트 이상, 20 MB 이하의 파일을 선택해 주세요.");
      const bytes = await file.arrayBuffer();
      const mime = workflowFileContentType(file.name, new Uint8Array(bytes));
      const sha256 = await workflowFileDigest(bytes);
      current();
      if (revision && (!opsUUID(revision.parentCaseId) || !opsUUID(revision.parentFileId) || !stepKey || !dotKey ||
        kind !== "material" || helpRequestId || dotPlanId || !revision.reason.trim() || revision.reason.length > 300 ||
        !/^[a-f0-9]{64}$/.test(revision.parentHash))) throw invalid("수정할 원본·점 업무와 수정 이유를 확인해 주세요.");
      if (revision?.parentHash === sha256) throw invalid("원본과 내용이 같습니다. 원본 참조를 선택하거나 수정한 파일을 골라 주세요.");
      const reservation = await reserveScopedDutyRequest(scope, "hwasun.staff-workflow-file.v1.",
        [caseId, kind, stepKey, ...(dotKey ? [dotKey] : []), ...(helpRequestId ? [{ helpRequestId }] : []), ...(dotPlanId ? [{dotPlanId}] : []), file.name, mime, file.size, sha256, ...(revision ? [revision] : [])], requestId);
      const fileId = reservation.id;
      const commitRevision = (checkOnly: boolean) => rpc("portal_staff_material_revision_v1", caseId, {
        p_file_id: fileId, p_source_case_id: revision!.parentCaseId, p_parent_file_id: revision!.parentFileId,
        p_parent_hash: revision!.parentHash, p_reason: revision!.reason.trim(), p_check_only: checkOnly,
      });
      if (revision && (await commitRevision(true))?.ready !== true) throw retry();
      function verified(input: unknown) {
        const saved = parseStaffWorkflowFile(input, caseId);
        if (revision && (saved.originalFileId || saved.ancestry?.parentCaseId !== revision.parentCaseId ||
          saved.ancestry.parentFileId !== revision.parentFileId || saved.ancestry.reason !== revision.reason.trim())) throw retry();
        if (saved.id !== fileId || dotPlanId && saved.originalFileId || saved.kind !== kind || saved.stepKey !== stepKey || (saved.dotKey ?? null) !== dotKey ||
            saved.name !== file.name || saved.size !== file.size || saved.mime !== mime || saved.sha256 !== sha256) throw retry();
        reservation.release();
        return saved;
      }
      const prepare = dotPlanId ? "portal_staff_workflow_dot_plan_file_prepare_v1"
        : helpRequestId ? "portal_staff_workflow_help_file_prepare_v1"
        : dotKey ? "portal_staff_workflow_dot_file_prepare_v1" : "portal_staff_workflow_file_prepare_v1";
      const record = await rpc(prepare, caseId, {
        ...(dotPlanId ? { p_plan_id: dotPlanId } : {}),
        ...(helpRequestId ? { p_help_id: helpRequestId } : {}),
        ...(dotKey && !helpRequestId ? { p_dot_key: dotKey } : {}),
        p_file_id: fileId, p_kind: kind, p_step_key: stepKey, p_name: file.name, p_mime: mime, p_size: file.size, p_sha256: sha256,
      });
      const path = [scope.projectId, caseId, fileId].join("/");
      if (record?.path !== path) throw retry();
      if (record.file !== null) return verified(revision ? await commitRevision(false) : record.file);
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
      return verified(revision ? await commitRevision(false) : await rpc("portal_staff_workflow_file_commit_v1", caseId, { p_file_id: fileId }));
    },

  };
}

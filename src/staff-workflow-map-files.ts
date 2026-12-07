import { opsUUID } from "./operations-model";
import { SharedDutyError } from "./shared-staff-duty-api";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";

export type MapFileContext =
  | { caseId: string; stepKey?: string; dotKey?: string; originalsOnly?: true }
  | { section: string; middleTitle: string; boardTaskId?: string | null };
export type WorkflowFileReference = { sourceCaseId: string; fileId: string };
export type MapFileItem = {
  file: StaffWorkflowFile;
  caseTitle: string;
  sourceTitle: string;
  stepTitle: string | null;
  dotTitle: string | null;
  usedAt: string;
  isDefault: boolean;
  canSetDefault: boolean;
};
type QueryContext = MapFileContext | { caseId: string; referencesOnly: true };
type Page = { items: MapFileItem[]; hasMore: boolean };
const malformed = () => new SharedDutyError("unavailable", "자료 보관함의 원본 정보를 확인할 수 없습니다.");
const denied = () => new SharedDutyError("access", "이 업무에서 원본을 열람할 수 없습니다.");

export function workflowMapFileMethods(request: (name: string, args: Record<string, unknown>) => Promise<unknown>,
  download: (caseId: string, record: StaffWorkflowFile) => Promise<Blob>,
  parseFile: (input: unknown, caseId: string) => StaffWorkflowFile, pageSize: number) {
  async function page(context: QueryContext, offset: number, file?: StaffWorkflowFile): Promise<Page> {
    if (!Number.isSafeInteger(offset) || offset < 0 || "caseId" in context && !opsUUID(context.caseId)) throw malformed();
    const data = await request("portal_staff_workflow_map_files_v1", {
      p_context: context, p_offset: offset, ...(file && { p_source_case_id: file.caseId, p_file_id: file.id }),
    }) as Partial<Page> | null;
    if (!data || !Array.isArray(data.items) || data.items.length > pageSize || typeof data.hasMore !== "boolean") throw malformed();
    if (data.hasMore && data.items.length !== pageSize) throw malformed();
    const items = data.items.map(row => {
      if (!row || typeof row.sourceTitle !== "string" || typeof row.caseTitle !== "string" ||
          (row.stepTitle !== null && typeof row.stepTitle !== "string") || (row.dotTitle !== null && typeof row.dotTitle !== "string") ||
          typeof row.usedAt !== "string" || !Number.isFinite(Date.parse(row.usedAt)) || typeof row.isDefault !== "boolean" ||
          typeof row.canSetDefault !== "boolean" || !row.file) throw malformed();
      const original = parseFile(row.file, row.file.caseId);
      if (original.originalFileId) throw malformed();
      return { ...row, file: original };
    });
    return { items, hasMore: data.hasMore };
  }

  async function downloadInContext(context: QueryContext, file: StaffWorkflowFile) {
    async function verify() {
      const { items } = await page(context, 0, file);
      if (items.length !== 1 || items[0].file.caseId !== file.caseId || items[0].file.id !== file.id ||
          items[0].file.sha256 !== file.sha256 || items[0].file.size !== file.size) throw denied();
    }
    await verify();
    const bytes = await download(file.caseId, file);
    await verify();
    return bytes;
  }

  return {
    listMapFiles: (context: MapFileContext, offset = 0) => page(context, offset),
    async setMapFileDefault(context: MapFileContext, file: StaffWorkflowFile, enabled: boolean) {
      const result = await request("portal_staff_workflow_map_mark_file_v1", {
        p_context: context, p_source_case_id: file.caseId, p_file_id: file.id, p_enabled: enabled,
      });
      if (result !== enabled) throw malformed();
    },
    async listReferenceFiles(caseId: string) {
      const rows: MapFileItem[] = [];
      for (let offset = 0; ; offset += pageSize) {
        const result = await page({ caseId, referencesOnly: true }, offset);
        rows.push(...result.items);
        if (!result.hasMore) return rows;
      }
    },
    downloadMapFile: (context: MapFileContext, file: StaffWorkflowFile) => downloadInContext(context, file),
    downloadReference: (caseId: string, file: StaffWorkflowFile) => downloadInContext({ caseId, referencesOnly: true }, file),
  };
}

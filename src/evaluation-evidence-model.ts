import type { StaffWorkflowFile, WorkflowMaterialItem } from "./staff-workflow-files-api";
import { opsUUID } from "./operations-model";

/** A temporary review index. No draft data is sent to the archive or persisted.
 * A source has an immutable file id and digest, not an invented approval version. */
export type EvidenceReference = {
  caseId: string; fileId: string; digest: string; name: string; uploadedAt: string;
  caseTitle: string; step: string | null; dot: string | null;
};
export type EvidenceRow = {
  indicator: string;
  sources: EvidenceReference[];
  recheck?: boolean;
};

export const indicatorName = (value: string) => value.trim().replace(/\s+/g, " ").normalize("NFC");
export const referenceKey = (file: EvidenceReference) => file.caseId + "/" + file.fileId;

export function referenceOf(item: WorkflowMaterialItem): EvidenceReference {
  const { file } = item;
  if (file.kind !== "material" || file.originalCaseId || file.originalFileId ||
      !opsUUID(file.id) || !opsUUID(file.caseId) || !/^[a-f0-9]{64}$/.test(file.sha256) ||
      !Number.isFinite(Date.parse(file.uploadedAt))) throw Error("제출된 원본을 다시 확인하세요.");
  return {
    caseId: file.caseId, fileId: file.id, digest: file.sha256, name: file.name, uploadedAt: file.uploadedAt,
    caseTitle: item.originalCaseTitle || item.caseTitle,
    step: item.originalCaseTitle === item.caseTitle ? item.stepTitle : null,
    dot: item.originalCaseTitle === item.caseTitle ? item.dotTitle : null,
  };
}

export function originalPresent(
  reference: Pick<EvidenceReference, "caseId" | "fileId" | "digest" | "name" | "uploadedAt">,
  files: StaffWorkflowFile[],
): boolean {
  return files.some(file => file.kind === "material" && !file.originalCaseId && !file.originalFileId &&
    file.id === reference.fileId && file.caseId === reference.caseId && file.sha256 === reference.digest &&
    file.name === reference.name && file.uploadedAt === reference.uploadedAt);
}

export function addEvidence(rows: EvidenceRow[], name: string, reference?: EvidenceReference): EvidenceRow[] {
  const indicator = indicatorName(name);
  if (!indicator && !reference) return rows;
  const current = rows.find(row => row.indicator === indicator);
  if (!current) return [...rows, { indicator, sources: reference ? [reference] : [] }];
  if (!reference) return rows;
  const known = current.sources.find(item => referenceKey(item) === referenceKey(reference));
  if (known) {
    if (known.digest !== reference.digest) throw Error("원본이 바뀌었습니다. 검토표를 다시 확인하세요.");
    return rows;
  }
  return rows.map(row => row !== current ? row : { ...row, sources: [...row.sources, reference] });
}

export function removeEvidence(rows: EvidenceRow[], indicator: string, key?: string): EvidenceRow[] {
  if (!key) return rows.filter(row => row.indicator !== indicator);
  return rows.map(row => row.indicator === indicator
    ? { ...row, sources: row.sources.filter(item => referenceKey(item) !== key) } : row)
    .filter(row => row.indicator || row.sources.length);
}

/** Resolve each case at most once even when a file backs several indicators.
 * A denied, changed or unreadable source must not keep its title, link or count. */
export async function recheckEvidence(rows: EvidenceRow[], list: (id: string) => Promise<StaffWorkflowFile[]>,
  current: () => boolean, confirmIndicator?: string): Promise<EvidenceRow[]> {
  const sources = new Map<string, StaffWorkflowFile[]>();
  for (const row of rows) {
    for (const file of row.sources) {
      if (!current()) return [];
      if (sources.has(file.caseId)) continue;
      try { sources.set(file.caseId, await list(file.caseId)); }
      catch { sources.set(file.caseId, []); }
    }
  }
  if (!current()) return [];
  return rows.map(row => {
    const visible = row.sources.filter(item => originalPresent(item, sources.get(item.caseId) ?? []));
    // A refresh cannot acknowledge missing evidence. Only the chosen row can be
    // cleared, and only after every currently selected original is still readable.
    const changed = row.sources.length !== visible.length;
    const confirmed = row.indicator === confirmIndicator && visible.length > 0 && !changed;
    return { indicator: row.indicator, sources: visible, recheck: changed || (!!row.recheck && !confirmed) };
  }).filter(row => row.indicator || row.sources.length);
}

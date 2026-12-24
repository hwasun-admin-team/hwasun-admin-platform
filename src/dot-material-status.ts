import { useSyncExternalStore } from "react";
import { hasDotMaterial, materialPerDay, needsNewMaterial } from "./duty-material-reminder";
import { materialSnapshot, watchMaterials, type MaterialGap } from "./pending-materials";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";

export type PendingRows = readonly MaterialGap[] | undefined;
export function usePendingRows(): PendingRows {
  const state = useSyncExternalStore(watchMaterials, materialSnapshot);
  return state.scope && !state.failed ? state.rows : undefined;
}

export function atDot(rows: PendingRows, caseId: string, stepKey: string, dotKey: string, date?: string | null) {
  return rows?.filter(gap => gap.caseId === caseId && gap.stepKey === stepKey && gap.dotKey === dotKey &&
    (!gap.occurrenceOn || !date || gap.occurrenceOn === date));
}

// A shared direct file can close a single requirement. Only the server knows
// which date a file satisfies and who is responsible after a handoff.
export function missingDotMaterial(dot: {key: string; evidenceHint?: string}, files: readonly StaffWorkflowFile[], gaps: PendingRows) {
  if (needsNewMaterial(dot.evidenceHint) && gaps?.length) return true;
  if (materialPerDay(dot.evidenceHint) && gaps) return false;
  return !hasDotMaterial(dot, files);
}

export function pendingCaption(gaps: PendingRows) {
  if (!gaps?.length) return "";
  const first = gaps[0];
  const date = first.occurrenceOn ?? (first.perDay ? "날짜별" : "한 번");
  return [date, first.canUpload ? "내가 등록" : first.assigneeName + " 등록 대기",
    gaps.length > 1 ? "외 " + (gaps.length - 1) + "건" : ""].filter(Boolean).join(" · ");
}

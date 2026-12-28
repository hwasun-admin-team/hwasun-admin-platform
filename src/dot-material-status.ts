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
  // Submitted evidence is never an empty slot, even while waiting for a correction.
  if (needsNewMaterial(dot.evidenceHint) && gaps?.length) return gaps.some(item=>!item.status);
  if (materialPerDay(dot.evidenceHint) && gaps) return false;
  return !hasDotMaterial(dot, files);
}

export function pendingCaption(gaps: PendingRows) {
  if (!gaps?.length) return "";
  const open = gaps.filter(row=>row.status!=="approved");
  const rows = open.length ? open : gaps;
  const first = rows.find(row=>!row.status) ?? rows.find(row=>row.status==="correction") ?? rows[0];
  const date = first.occurrenceOn ?? (first.perDay ? "날짜별" : "한 번");
  const label = first.status==="approved" ? "자료 검토 완료"
    : first.status==="review" ? (first.reason ? "자료 재검토 대기" : "자료 검토 대기")
    : first.status==="correction" ? (first.canUpload ? "자료 보완 필요" : first.assigneeName+" 재등록 대기")
    : first.canUpload ? "내가 등록" : first.assigneeName + " 등록 대기";
  const deadline=first.deadlineOn && (first.followUp==="overdue" || first.followUp==="late" ? "기한 지남 " : "기한 ")+first.deadlineOn+" 17:00";
  return [date,label,deadline,rows.length>1 ? "외 " + (rows.length-1) + "건" : ""].filter(Boolean).join(" · ");
}

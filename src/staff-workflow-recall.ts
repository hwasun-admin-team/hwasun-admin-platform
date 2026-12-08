import { opsUUID } from "./operations-model";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";

export async function recallSubmission(scope: SharedDutyScope,
  call: (name: string, args: Record<string, unknown>) => Promise<unknown>,
  kind: "stage" | "dot", targetId: string, revision: number, files: StaffWorkflowFile[], fileId: string | null) {
  const owned = files.filter(f => f.canRecallSubmission).map(f => f.id).sort();
  if (fileId && !owned.includes(fileId)) throw new SharedDutyError("access", "본인이 제출한 파일만 회수할 수 있습니다.");
  const command = { kind, targetId, expectedRevision: revision, expectedFiles: fileId ? [] : owned, fileId };
  const reservation = await reserveScopedDutyRequest(scope, "hwasun.staff-submission-recall.v1.", command);
  const value = await call("portal_staff_recall_submission_v1", { p_request_id: reservation.id, p_command: command });
  if (!value || typeof value !== "object" || !("id" in value) || !opsUUID(value.id) || value.id !== targetId)
    throw new SharedDutyError("unavailable", "회수 결과를 확인하지 못했습니다. 같은 자료로 다시 시도해 주세요.");
  reservation.release();
}

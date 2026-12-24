import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { array, bool, integer, malformed, record, string, timestamp, uuid } from "./staff-workflow-response";

export type WorkflowStageMemo = {
  id: string; text: string; shared: boolean; mine: boolean; authorName: string;
  createdAt: string; updatedAt: string; revision: number;
};

type Call = (rpc: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
export const stageMemoLimit = 2000;
export type StageMemoPreview = {
  caseId: string; stepKey: string; title: string; count: number; shared: boolean; excerpt: string;
};

export function createStaffStageMemoApi(scope: SharedDutyScope, call: Call) {
  const subscribers = new Set<(id: string) => void>();
  const refreshPreviews = (caseId: string) => subscribers.forEach(notify => notify(caseId));
  return {
    refreshPreviews,
    subscribe(notify: (caseId: string) => void) {
      subscribers.add(notify);
      return () => { subscribers.delete(notify); };
    },
    async previews(caseIds: readonly string[]) {
      const ids = [...new Set(caseIds)];
      const result = new Map<string, StageMemoPreview[]>();
      for (let i = 0; i < ids.length; i += 200) {
        const batch = ids.slice(i, i + 200);
        const data = await call("portal_staff_stage_memo_previews_v1", { p_case_ids: batch });
        for (const value of array(data.previews)) {
          const row = record(value);
          const caseId = uuid(row.caseId), stepKey = string(row.stepKey), excerpt = string(row.excerpt);
          const stages = result.get(caseId) ?? [];
          if (!batch.includes(caseId) || !stepKey || stages.some(stage => stage.stepKey === stepKey)
            || [...excerpt].length > 96) return malformed();
          stages.push({ caseId, stepKey, title: string(row.title), shared: bool(row.shared),
            count: integer(row.count, 1, Number.MAX_SAFE_INTEGER), excerpt });
          result.set(caseId, stages);
        }
      }
      return result;
    },
    async list(caseId: string, stepKey: string): Promise<WorkflowStageMemo[]> {
      const data = await call("portal_staff_workflow_stage_memos_v1", { p_case_id: caseId, p_step_key: stepKey });
      const rows = array(data.memos).map(value => {
        const row = record(value);
        const mine = bool(row.mine), shared = bool(row.shared);
        if (!mine && !shared) return malformed();
        return { id: uuid(row.id), text: string(row.text), shared, mine, authorName: string(row.authorName),
          createdAt: timestamp(row.createdAt), updatedAt: timestamp(row.updatedAt),
          revision: integer(row.revision, 1, Number.MAX_SAFE_INTEGER) };
      });
      if (new Set(rows.map(row => row.id)).size !== rows.length) return malformed();
      return rows;
    },
    async save(caseId: string, stepKey: string, original: WorkflowStageMemo | null, draft: string, shared: boolean) {
      if (original && !original.mine) throw new SharedDutyError("access", "작성한 메모만 수정할 수 있습니다.");
      const text = draft.trim();
      if (!text || [...text].length > stageMemoLimit) throw new SharedDutyError("invalid", "메모를 1자에서 2,000자까지 입력해 주세요.");
      const revision = original?.revision ?? 0;
      const request = await reserveScopedDutyRequest(scope, "hwasun.stage-memo.v1.", [caseId, stepKey, original?.id, revision, text, shared]);
      const id = original?.id ?? request.id;
      // Only a fingerprint and request UUID are persisted by the reservation. Text stays in the scoped RPC.
      const result = await call("portal_staff_workflow_stage_memo_save_v1", { p_case_id: caseId, p_step_key: stepKey,
        p_request_id: request.id, p_id: id, p_expected_revision: revision, p_text: text, p_shared: shared });
      if (result.id !== id || result.revision !== revision + 1) return malformed();
      request.release();
      refreshPreviews(caseId);
    },
  };
}

export type StaffStageMemoApi = ReturnType<typeof createStaffStageMemoApi>;

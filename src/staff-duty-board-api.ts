import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { validateDutyPlan, type DutyPlan } from "./staff-duty-model";
import type { DutyStorageScope } from "./staff-duty-storage";

export type DutyBoardSnapshot = { revision: string; plan: DutyPlan; updatedAt: string };
export type DutyBoardApi = {
  read(): Promise<DutyBoardSnapshot | null>;
  save(plan: DutyPlan, expectedRevision: string | null, requestRevision: string): Promise<DutyBoardSnapshot>;
};

export class DutyBoardError extends Error {
  constructor(readonly code: "access" | "conflict" | "invalid" | "unavailable", message: string) {
    super(message);
    this.name = "DutyBoardError";
  }
}

export function dutyBoardPlan(plan: DutyPlan): DutyPlan {
  const { year, roles, domains, tasks } = validateDutyPlan(plan);
  return { version: 6, year, roles, domains, tasks, progress: [], instructions: [], handoffs: [], tips: [] };
}

function unreadable() {
  return new DutyBoardError("unavailable", "기관 업무분장표의 조회 또는 저장 결과를 확인하지 못했습니다.");
}

function parseBoard(response: unknown): DutyBoardSnapshot | null {
  if (!response || typeof response !== "object" || !("board" in response)) throw unreadable();
  const input = response.board;
  if (input === null) return null;
  if (!input || typeof input !== "object") throw unreadable();
  const { revision, plan, updatedAt } = input as Record<string, unknown>;
  if (!opsUUID(revision) || typeof updatedAt !== "string" || !Number.isFinite(Date.parse(updatedAt))) throw unreadable();
  try {
    const checked = validateDutyPlan(plan);
    if (checked.progress.length || checked.instructions.length || checked.handoffs?.length || checked.tips?.length) throw unreadable();
    return { revision, plan: checked, updatedAt };
  } catch { throw unreadable(); }
}

export function createDutyBoardApi(client: SupabaseClient, scope: DutyStorageScope, active: () => boolean): DutyBoardApi {
  const requireActive = () => {
    if (!active()) throw new DutyBoardError("access", "계정 또는 기관이 바뀌었습니다. 업무분장표를 다시 열어 주세요.");
  };
  async function call(name: string, args: Record<string, unknown> = {}) {
    requireActive();
    const { data, error } = await client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args });
    requireActive();
    if (error) {
      if (error.code === "42501" || error.code === "28000" || error.code === "PGRST301") {
        throw new DutyBoardError("access", "기관 업무분장표를 열거나 저장할 권한을 확인해 주세요.");
      }
      if (error.code === "40001" || error.code === "23505") {
        throw new DutyBoardError("conflict", "다른 컴퓨터에서 먼저 저장했습니다. 최신 기관 업무분장표를 확인해 주세요.");
      }
      if (error.code === "22023" || error.code === "23514") {
        throw new DutyBoardError("invalid", "업무분장표의 분류, 직책 또는 업무 내용을 확인해 주세요.");
      }
      throw unreadable();
    }
    return parseBoard(data);
  }
  return {
    read: () => call("portal_staff_duty_board_get_v1"),
    async save(plan, expectedRevision, requestRevision) {
      const saved = await call("portal_staff_duty_board_save_v1", {
        p_expected_revision: expectedRevision,
        p_revision: requestRevision,
        p_plan: dutyBoardPlan(plan),
      });
      if (saved?.revision !== requestRevision) throw unreadable();
      return saved;
    },
  };
}

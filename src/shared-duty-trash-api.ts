import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";

export const dutyTrashRetention = "휴지통으로 이동한 업무는 3일 뒤 자동으로 삭제됩니다.";

const trashKinds = ["duty", "stage", "dot"] as const;
export type DutyTrashKind = typeof trashKinds[number];
export type DutyTrashItem = {
  id: string;
  kind: DutyTrashKind;
  title: string;
  context: string | null;
  deletedAt: string;
  expiresAt: string;
};

function trashResponseError() {
  return new SharedDutyError("unavailable", "휴지통의 응답을 확인하지 못했습니다.");
}

function timestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function parseItem(value: unknown): DutyTrashItem {
  if (!value || typeof value !== "object") throw trashResponseError();
  const fields = value as Record<string, unknown>;
  const { id, kind, title, context, deletedAt, expiresAt } = fields;
  if (typeof id !== "string" || !opsUUID(id) || typeof kind !== "string" || !trashKinds.includes(kind as DutyTrashKind)
    || typeof title !== "string" || (context != null && typeof context !== "string")
    || !timestamp(deletedAt) || !timestamp(expiresAt) || Date.parse(expiresAt) <= Date.parse(deletedAt)) throw trashResponseError();
  return { id, kind: kind as DutyTrashKind, title, context: context ?? null, deletedAt, expiresAt };
}

export function createDutyTrashApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const requireScope = () => {
    if (!active()) throw new SharedDutyError("access", "현재 계정에서 이 휴지통을 열 수 없습니다.");
  };
  async function call(rpc: string, extra: Record<string, unknown> = {}) {
    requireScope();
    const { data, error } = await client.rpc(rpc, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...extra });
    requireScope();
    if (error) {
      if (error.message === "staff_duty_trash_parent_missing") {
        throw new SharedDutyError("invalid", "상위 업무가 휴지통에 있습니다. 상위 업무를 먼저 복원해 주세요.");
      }
      if (error.message === "staff_trash_conflict") {
        throw new SharedDutyError("invalid", "원래 업무 구성이 바뀌어 복원할 수 없습니다. 상위 업무와 휴지통을 확인해 주세요.");
      }
      if (error.message === "staff_trash_unavailable") {
        throw new SharedDutyError("access", "복원할 수 있는 항목을 찾지 못했습니다. 보관 기한과 현재 계정의 권한을 확인해 주세요.");
      }
      if (error.code === "42501" || error.code === "28000" || error.code === "PGRST301") {
        throw new SharedDutyError("access", "현재 계정에서 이 항목을 조회하거나 복원할 수 없습니다.");
      }
      if (error.code === "22023" || error.code === "40001" || error.code === "23505" || error.code === "23514") {
        throw new SharedDutyError("invalid", "휴지통이나 원래 업무의 상태가 바뀌었습니다. 최신 내용을 확인해 주세요.");
      }
      throw trashResponseError();
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw trashResponseError();
    return data as Record<string, unknown>;
  }
  return {
    async list() {
      const result = await call("portal_staff_duty_trash_v1");
      if (!Array.isArray(result.items)) throw trashResponseError();
      return result.items.map(parseItem);
    },
    async restore(id: string) {
      if (!opsUUID(id)) throw trashResponseError();
      const result = await call("portal_staff_duty_restore_v1", { p_trash_id: id });
      if (result.id !== id) throw trashResponseError();
    },
  };
}

export type DutyTrashApi = ReturnType<typeof createDutyTrashApi>;

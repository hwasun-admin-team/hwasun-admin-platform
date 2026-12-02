import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { staffAssignablePageRoles, type StaffPageRole } from "./role-page-access-types";
import type { DutyStorageScope } from "./staff-duty-storage";

export type StaffDutyDefaultValues = {
  title?: string;
  domainId?: string | null;
  domainLabel?: string;
  workType?: "primary" | "secondary" | null;
  recurring?: boolean;
};
export type StaffDutyDefaultOverride = StaffDutyDefaultValues & {
  taskId: string;
  itemId: string | null;
  actorId: string;
  own: boolean;
};
export type StaffDutyDefaultSnapshot = {
  role: StaffPageRole;
  boardRoleId: string | null;
  overrides: StaffDutyDefaultOverride[];
};

export class StaffDutyDefaultError extends Error {
  constructor(readonly code: "access" | "conflict" | "invalid" | "unavailable", message: string) {
    super(message);
    this.name = "StaffDutyDefaultError";
  }
}

const unavailable = () => new StaffDutyDefaultError("unavailable", "업무 기본값을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
const boardId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/.test(value);

export function staffDutyDefaultValues(source?: StaffDutyDefaultValues): StaffDutyDefaultValues {
  return {
    ...(source?.title === undefined ? {} : { title: source.title }),
    ...(source?.domainId === undefined ? {} : { domainId: source.domainId }),
    ...(source?.domainLabel === undefined ? {} : { domainLabel: source.domainLabel }),
    ...(source?.workType === undefined ? {} : { workType: source.workType }),
    ...(source?.recurring === undefined ? {} : { recurring: source.recurring }),
  };
}

function readOverride(value: unknown, actorId: string): StaffDutyDefaultOverride {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw unavailable();
  const { taskId, itemId, actorId: rowActorId, own, title, domainId, domainLabel, workType, recurring } = value as Record<string, unknown>;
  if (!boardId(taskId) || itemId !== null && !boardId(itemId) || !opsUUID(rowActorId) || own !== (rowActorId === actorId) ||
    title !== undefined && typeof title !== "string" ||
    domainId !== undefined && domainId !== null && !boardId(domainId) ||
    domainLabel !== undefined && typeof domainLabel !== "string" ||
    workType !== undefined && workType !== null && workType !== "primary" && workType !== "secondary" ||
    recurring !== undefined && typeof recurring !== "boolean") throw unavailable();
  return { taskId, itemId, actorId: rowActorId, own, ...staffDutyDefaultValues({ title, domainId, domainLabel, workType, recurring }) };
}

function readSnapshot(value: unknown, actorId: string): StaffDutyDefaultSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw unavailable();
  const { role, boardRoleId, overrides } = value as Record<string, unknown>;
  const matchedRole = staffAssignablePageRoles.find(candidate => candidate === role);
  if (!matchedRole || boardRoleId !== null && !boardId(boardRoleId) || !Array.isArray(overrides)) throw unavailable();
  return { role: matchedRole, boardRoleId, overrides: overrides.map(row => readOverride(row, actorId)) };
}

export function createStaffDutyDefaultsApi(client: SupabaseClient, scope: DutyStorageScope, active: () => boolean) {
  const requireActive = () => {
    if (!active()) throw new StaffDutyDefaultError("access", "계정이나 기관이 변경되었습니다. 업무를 다시 열어 주세요.");
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    requireActive();
    const { data, error } = await client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args });
    requireActive();
    if (error?.code === "40001") {
      throw new StaffDutyDefaultError("conflict", "다른 기기에서 업무 기본값을 변경했습니다. 최신 값을 확인한 뒤 다시 수정해 주세요.");
    }
    if (error?.code === "22023") {
      throw new StaffDutyDefaultError("invalid", "업무 이름, 분류와 반복 설정을 확인해 주세요.");
    }
    if (error?.code === "42501" || error?.code === "PGRST301" || error?.code === "28000") {
      throw new StaffDutyDefaultError("access", "이 업무의 배정과 접근 권한을 확인해 주세요.");
    }
    if (error) throw unavailable();
    return readSnapshot(data, scope.userId);
  };
  return {
    read: () => call("portal_staff_duty_defaults_get_v1"),
    save: (taskId: string, itemId: string | null, values: StaffDutyDefaultValues, expected: StaffDutyDefaultValues) =>
      call("portal_staff_duty_defaults_set_v1", {
        p_task_id: taskId, p_item_id: itemId, p_values: staffDutyDefaultValues(values),
        p_expected_values: staffDutyDefaultValues(expected),
      }),
  };
}

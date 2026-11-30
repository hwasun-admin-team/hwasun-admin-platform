import type { SupabaseClient } from "@supabase/supabase-js";
import { opsDate, opsUUID } from "./operations-model";

export type SharedDutyScope = { userId: string; projectId: string };
export type SharedDutyView = "mine" | "institution";
export type SharedDutyVisibility = "private" | "team";
type Assignee = { id: string; name: string; team: string | null };

export type SharedDuty = {
  id: string;
  title: string;
  assigneeId: string;
  assigneeName: string;
  assignedByName: string;
  assignedAt: string;
  dueOn: string | null;
  visibility: SharedDutyVisibility;
  completedByName: string | null;
  completedAt: string | null;
};

export type SharedDutyList = {
  canManage: boolean;
  actorName: string;
  actorTeam: string | null;
  assignees: Assignee[];
  tasks: SharedDuty[];
};

export type SharedDutyCommand =
  | { op: "create"; title: string; assigneeId: string; dueOn: string | null; visibility: SharedDutyVisibility }
  | { op: "complete"; id: string };

export class SharedDutyError extends Error {
  constructor(readonly code: "access" | "invalid" | "unavailable", message: string) { super(message); }
}

function malformed(): never {
  throw new SharedDutyError("unavailable", "업무 원장 응답을 확인하지 못했습니다. 다시 조회해 주세요.");
}

function row(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return malformed();
  return input as Record<string, unknown>;
}

function string(input: unknown): string { return typeof input === "string" ? input : malformed(); }
function nullableString(input: unknown): string | null { return input === null ? null : string(input); }
function uuid(input: unknown): string { return opsUUID(input) ? input : malformed(); }
function timestamp(input: unknown): string {
  const value = string(input);
  if (!Number.isFinite(Date.parse(value))) return malformed();
  return value;
}

function civilDate(input: unknown): string { return opsDate(input) ? input : malformed(); }

function parseAssignee(input: unknown): Assignee {
  const a = row(input);
  return { id: uuid(a.id), name: string(a.name), team: nullableString(a.team) };
}

function parseTask(input: unknown): SharedDuty {
  const task = row(input);
  const visibility = task.visibility;
  if (visibility !== "private" && visibility !== "team") return malformed();
  if ((task.completedAt === null) !== (task.completedByName === null)) return malformed();
  return {
    id: uuid(task.id), title: string(task.title), assigneeId: uuid(task.assigneeId), assigneeName: string(task.assigneeName),
    assignedByName: string(task.assignedByName), assignedAt: timestamp(task.assignedAt),
    dueOn: task.dueOn === null ? null : civilDate(task.dueOn), visibility,
    completedByName: nullableString(task.completedByName), completedAt: task.completedAt === null ? null : timestamp(task.completedAt),
  };
}

export function createSharedDutyApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const requireActiveScope = () => {
    if (!active()) throw new SharedDutyError("access", "계정이나 기관이 바뀌었습니다. 현재 업무를 다시 열어 주세요.");
  };
  async function call(rpc: string, args: Record<string, unknown>) {
    requireActiveScope();
    const { data, error } = await client.rpc(rpc, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args });
    requireActiveScope();
    if (error) {
      if (error.message === "staff_duty_assignee_unavailable") {
        throw new SharedDutyError("invalid", "현재 기관에서 업무를 받을 수 있는 직원을 다시 선택해 주세요.");
      }
      if (error.message === "staff_duty_team_unavailable") {
        throw new SharedDutyError("invalid", "현재 담당자의 팀을 확인하지 못했습니다. 담당자를 다시 선택해 주세요.");
      }
      if (error.code === "42501" || error.code === "28000" || error.code === "PGRST301") {
        throw new SharedDutyError("access", "현재 기관에서 이 업무를 처리할 권한이 없습니다.");
      }
      if (error.code === "22023" || error.code === "23514" || error.code === "40001" || error.code === "23505") {
        throw new SharedDutyError("invalid", "현재 업무나 담당자 정보를 다시 확인해 주세요.");
      }
      throw new SharedDutyError("unavailable", "서버의 업무 응답을 확인하지 못했습니다.");
    }
    return row(data);
  }
  return {
    async list(view: SharedDutyView): Promise<SharedDutyList> {
      const data = await call("portal_staff_duty_list_v1", { p_view: view });
      if (typeof data.canManage !== "boolean" || !Array.isArray(data.assignees) || !Array.isArray(data.tasks)) return malformed();
      return { canManage: data.canManage, actorName: string(data.actorName), actorTeam: nullableString(data.actorTeam),
        assignees: data.assignees.map(parseAssignee), tasks: data.tasks.map(parseTask) };
    },
    async command(command: SharedDutyCommand, requestId: string): Promise<void> {
      const data = await call("portal_staff_duty_command_v1", { p_request_id: requestId, p_command: command });
      const resultId = uuid(data.id);
      if (command.op === "complete" && command.id !== resultId) return malformed();
    },
  };
}

import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import {
  parseWorkflowStepPlan, workflowCategoryLabels, workflowHintLimit, workflowRequirementLabels, workflowStepLimit,
  type WorkflowProcedureTemplate,
} from "./staff-workflow-model";

export type ProcedureInput = Pick<WorkflowProcedureTemplate, "domainKey" | "section" | "category" | "steps"> & {
  expectedRevision: number;
};

function malformed(): never {
  throw new SharedDutyError("unavailable", "공유 절차의 조회 또는 저장 결과를 확인하지 못했습니다.");
}

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return malformed();
  return input as Record<string, unknown>;
}

function member<T extends object>(value: unknown, options: T): Extract<keyof T, string> {
  if (typeof value !== "string" || !Object.hasOwn(options, value)) return malformed();
  return value as Extract<keyof T, string>;
}

function procedure(input: unknown): WorkflowProcedureTemplate {
  const { id, domainKey, section, category, revision, steps } = record(input);
  if (!opsUUID(id) || typeof domainKey !== "string" || typeof section !== "string" ||
      typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 ||
      !Array.isArray(steps) || steps.length < 1 || steps.length > workflowStepLimit) return malformed();
  return {
    id, domainKey, section, category: member(category, workflowCategoryLabels), revision,
    steps: steps.map(value => {
      const row = record(value);
      const { key, title, requirement, hint } = row;
      if (typeof key !== "string" || typeof title !== "string" ||
          hint != null && (typeof hint !== "string" || hint.length > workflowHintLimit)) return malformed();
      return { key, title, requirement: member(requirement, workflowRequirementLabels),
        ...(typeof hint === "string" && hint.trim() ? { hint } : {}), ...parseWorkflowStepPlan(row, malformed) };
    }),
  };
}

export function createStaffWorkflowProceduresApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const requireActive = () => {
    if (!active()) throw new SharedDutyError("access", "계정이나 기관이 바뀌었습니다. 업무분장표를 다시 열어 주세요.");
  };
  async function call(name: string, args: Record<string, unknown> = {}) {
    requireActive();
    const { data, error } = await client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args });
    requireActive();
    if (!error) return record(data);
    if (error.code === "42501" || error.code === "28000" || error.code === "PGRST301") {
      throw new SharedDutyError("access", "현재 권한으로 이 절차를 조회하거나 저장할 수 없습니다.");
    }
    if (error.code === "40001" || error.code === "23505") {
      throw new SharedDutyError("invalid", "다른 창에서 절차를 저장했습니다. 최신 절차를 불러온 뒤 다시 편집해 주세요.");
    }
    if (error.code === "22023" || error.code === "23514") {
      throw new SharedDutyError("invalid", "업무 구분, 단계 제목, 진행 기준과 담당자 안내를 확인해 주세요.");
    }
    return malformed();
  }
  return {
    async list() {
      const { procedures } = await call("portal_staff_workflow_procedure_list_v1");
      if (!Array.isArray(procedures)) return malformed();
      return procedures.map(procedure);
    },
    async save(input: ProcedureInput) {
      const data = await call("portal_staff_workflow_procedure_save_v1", { p_procedure: input });
      return procedure(data);
    },
  };
}

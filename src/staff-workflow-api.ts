import type { SupabaseClient } from "@supabase/supabase-js";
import { opsDate, opsUUID } from "./operations-model";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import {
  parseWorkflowStepPlan, workflowCategoryLabels, workflowModeLabels, workflowRequirementLabels, workflowStatusLabels,
  type WorkflowCaseSummary, type WorkflowCommand, type WorkflowDetails, type WorkflowStep,
} from "./staff-workflow-model";

export type { WorkflowCaseSummary, WorkflowCommand, WorkflowDetails, WorkflowStep };

const errors: Record<string, string> = {
  staff_workflow_revision_conflict: "다른 직원 또는 창에서 먼저 저장했습니다. 최신 기록을 불러온 뒤 다시 확인해 주세요.",
  staff_workflow_case_closed: "이미 증빙 정리가 끝난 업무입니다.",
  staff_workflow_evidence_required: "최종 증빙을 먼저 저장해 주세요.",
  staff_workflow_unresolved: "필수 단계와 자료 대기 상태를 확인해 주세요.",
  staff_workflow_work_incomplete: "담당 업무를 먼저 완료해 주세요.",
  staff_workflow_source_unavailable: "사용할 수 없는 완료 사례입니다. 사례를 다시 선택해 주세요.",
  staff_workflow_basis_unavailable: "현재 기본 절차를 확인한 뒤 업무를 다시 열어 주세요.",
  staff_workflow_baseline_required: "현재 절차의 필수 단계가 빠졌습니다. 진행 순서를 다시 확인해 주세요.",
  staff_workflow_procedure_unavailable: "업무분장표 절차가 변경되었거나 더 이상 사용할 수 없습니다. 최신 절차를 선택해 주세요.",
  staff_workflow_procedure_conflict: "다른 창에서 절차를 저장했습니다. 최신 절차를 불러온 뒤 다시 편집해 주세요.",
  staff_workflow_timeline_protected: "필수 단계, 마지막 단계 또는 진행 기록이나 자료가 연결된 단계는 제거할 수 없습니다.",
  staff_workflow_approved_step_locked: "이번 회차의 생략이 승인된 필수 단계는 편집할 수 없습니다.",
  staff_workflow_invalid_steps: "단계 제목, 예상 시간과 하위업무를 다시 확인해 주세요.",
};

function malformed(): never {
  throw new SharedDutyError("unavailable", "보관함의 저장 또는 조회 결과를 확인하지 못했습니다.");
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return malformed();
  return value as Record<string, unknown>;
}
function string(value: unknown) { return typeof value === "string" ? value : malformed(); }
function uuid(value: unknown) { return opsUUID(value) ? value : malformed(); }
function nullableUuid(value: unknown) { return value === null ? null : uuid(value); }
function date(value: unknown) { return value === null ? null : opsDate(value) ? value : malformed(); }
function bool(value: unknown) { return typeof value === "boolean" ? value : malformed(); }
function array(value: unknown) { return Array.isArray(value) ? value : malformed(); }
function integer(value: unknown, min: number, max: number) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max ? value : malformed();
}
function timestamp(value: unknown) {
  const text = string(value);
  return Number.isFinite(Date.parse(text)) ? text : malformed();
}
function member<T extends object>(value: unknown, labels: T): Extract<keyof T, string> {
  return typeof value === "string" && Object.hasOwn(labels, value) ? value as Extract<keyof T, string> : malformed();
}
function summary(input: unknown): WorkflowCaseSummary {
  const v = record(input);
  const status = v.status;
  if (status !== "open" && status !== "closed") return malformed();
  return {
    id: uuid(v.id), dutyId: uuid(v.dutyId), title: string(v.title), assigneeId: uuid(v.assigneeId),
    assigneeName: string(v.assigneeName), dueOn: date(v.dueOn), year: integer(v.year, 1900, 2200),
    category: member(v.category, workflowCategoryLabels), mode: member(v.mode, workflowModeLabels),
    basisVersion: string(v.basisVersion), sourceCaseId: nullableUuid(v.sourceCaseId), status,
    revision: integer(v.revision, 1, Number.MAX_SAFE_INTEGER),
    ...(v.templateId == null ? {} : { templateId: uuid(v.templateId) }),
    ...(v.templateRevision == null ? {} : { templateRevision: integer(v.templateRevision, 1, Number.MAX_SAFE_INTEGER) }),
    ...(v.templateSection == null ? {} : { templateSection: string(v.templateSection) }),
    ...(v.section == null ? {} : { section: string(v.section) }),
    ...(v.completedAt == null ? {} : { completedAt: timestamp(v.completedAt) }),
  };
}
function step(input: unknown): WorkflowStep {
  const v = record(input);
  return {
    key: string(v.key), title: string(v.title), requirement: member(v.requirement, workflowRequirementLabels),
    status: member(v.status, workflowStatusLabels), note: string(v.note), followUpOn: date(v.followUpOn),
    ...(v.hint == null ? {} : { hint: string(v.hint) }),
    ...parseWorkflowStepPlan(v, malformed),
  };
}
function history(input: unknown): WorkflowDetails["history"][number] {
  const v = record(input);
  return { action: string(v.action), actorName: string(v.actorName), recordedAt: timestamp(v.recordedAt),
    stepKey: v.stepKey === null ? null : string(v.stepKey), note: string(v.note),
    previousStatus: v.previousStatus == null ? null : member(v.previousStatus, workflowStatusLabels),
    resultingStatus: v.resultingStatus == null ? null : member(v.resultingStatus, workflowStatusLabels),
  };
}

export function reserveStaffWorkflowRequest(scope: SharedDutyScope, command: WorkflowCommand) {
  return reserveScopedDutyRequest(scope, "hwasun.staff-workflow-request.v1.", command);
}

export function createStaffWorkflowApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const check = () => {
    if (!active()) throw new SharedDutyError("access", "계정이나 기관이 바뀌었습니다. 현재 보관함을 다시 열어 주세요.");
  };
  async function call(rpc: string, args: Record<string, unknown> = {}) {
    check();
    const { data, error } = await client.rpc(rpc, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args });
    check();
    if (error) {
      if (error.code === "42501" || error.code === "28000" || error.code === "PGRST301") {
        throw new SharedDutyError("access", "현재 권한으로 이 업무 보관함을 이용할 수 없습니다.");
      }
      if (["22023", "23503", "23514", "40001", "23505"].includes(error.code)) {
        throw new SharedDutyError("invalid", errors[error.message] ?? "업무 정보와 저장할 내용을 다시 확인해 주세요.");
      }
      if (error.code === "PGRST202") throw new SharedDutyError("unavailable", "공유 업무 보관함의 서버 연결을 확인해 주세요.");
      return malformed();
    }
    return record(data);
  }
  return {
    async list() {
      const result = await call("portal_staff_workflow_list_v1");
      return array(result.cases).map(summary);
    },
    async get(id: string): Promise<WorkflowDetails> {
      const result = await call("portal_staff_workflow_get_v1", { p_case_id: id });
      const row = record(result.case);
      const base = summary(row);
      if (base.id !== id) return malformed();
      return {
        case: { ...base, steps: array(row.steps).map(step), outcome: string(row.outcome) },
        history: array(result.history).map(history), canEdit: bool(result.canEdit), canManage: bool(result.canManage),
        workCompletedAt: result.workCompletedAt === null ? null : timestamp(result.workCompletedAt),
      };
    },
    async command(command: WorkflowCommand, requestId: string) {
      const result = await call("portal_staff_workflow_command_v1", { p_request_id: requestId, p_command: command });
      const id = uuid(result.id);
      if (command.op !== "create" && id !== (command.op === "attach" ? command.dutyId : command.id)) return malformed();
      return { id, revision: integer(result.revision, 1, Number.MAX_SAFE_INTEGER) };
    },
  };
}

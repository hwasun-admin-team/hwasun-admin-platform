import { createWorkflowDotPlansApi } from "./staff-workflow-dot-plans-api";
import { createDutyRelationHistoryApi } from "./duty-relation-history-api";
import { dutyAssignmentErrors, normalizeDutyAssignment, parseDutyAssignment } from "./shared-duty-assignees";
import { parseRegistrationSource } from "./staff-workflow-whiteboard";
import { createStaffWorkflowMapApi } from "./staff-workflow-map-api";
import { workflowArchiveClassLabels } from "./staff-workflow-map";
import { array, bool, date, integer, malformed, member, nullableUuid, record, string, timestamp, uuid } from "./staff-workflow-response";
import { createStaffStageHelpApi } from "./staff-workflow-stage-help-api";
import { createStaffStageMemoApi } from "./staff-workflow-stage-memos-api";
import type { SupabaseClient } from "@supabase/supabase-js";
import { invalidateCalendarReads, sharedCalendarRead } from "./staff-calendar-reads";
import type { DutyShareCommand } from "./shared-duty-share";
import type { WorkflowFlow, WorkflowFlowCommand, WorkflowFlowLink, WorkflowHandoff } from "./staff-workflow-flow";
import { parseStaffWorkflowFile } from "./staff-workflow-files-api";
import { createStaffPurchaseExecutionApi } from "./staff-purchase-execution-api";
import { opsUUID } from "./operations-model";
import { SharedDutyError, stageLinkChangedError, type SharedDutyScope } from "./shared-staff-duty-api";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import {
  parseWorkflowStepPlan, workflowCategoryLabels, workflowModeLabels, workflowRequirementLabels, workflowStatusLabels,
  type WorkflowCaseSummary, type WorkflowCommand, type WorkflowDetails, type WorkflowStep,
} from "./staff-workflow-model";

export type { WorkflowCaseSummary, WorkflowCommand, WorkflowDetails, WorkflowStep };

const errors: Record<string, string> = {
  staff_dot_transfer_consent: "새 담당자가 수락해야 변경됩니다. 최신 화면에서 인계 제안을 보내세요.",
  staff_dot_adjust_pending: "이미 검토 중인 조정 요청이 있습니다. 요청을 검토하거나 철회한 뒤 변경하세요.",
  staff_dot_adjust_propose: "받은 협조의 일정이나 담당자는 요청자에게 조정을 요청해 주세요.",
  staff_dot_adjust_invalid: "조정할 내용과 사유를 확인해 주세요. 사유와 답변은 각각 500자까지 입력할 수 있습니다.",
  staff_dot_adjust_dates: "띠 업무 기간 안에서 기존 일정과 다른 날짜를 선택하세요. 매일 반복하는 점 업무는 날짜가 고정됩니다.",
  staff_dot_adjust_expired: "이미 처리됐거나 배정이 바뀌었습니다. 최신 요청을 확인하세요.",
  staff_dot_adjust_recipient: "현재 이 업무를 맡을 수 있는 다른 직원을 선택하세요.",
  staff_submission_changed: "제출 내용이 변경되었습니다. 최신 자료를 다시 확인한 뒤 회수해 주세요.",
  staff_dot_plan_invalid: "점 업무, 회차와 입력한 내용을 다시 확인해 주세요.",
  staff_dot_plan_response: "수행 내용을 입력해 주세요.",
  staff_dot_plan_dates: "시작일과 종료일을 함께 선택하고 순서를 확인해 주세요.",
  staff_dot_daily_range: "띠 기간 안에서 최대 366일까지 매일 반복할 수 있어요. 이전에 등록한 회차도 기간 안에 남겨 주세요.",
  staff_dot_daily_existing: "기존 회차나 배정, 자료가 있습니다. 원래 기록을 유지하고 새 점 업무에 매일 반복을 설정하세요.",
  staff_dot_daily_fixed: "매일 반복 중인 회차의 날짜는 옮길 수 없습니다. 해당 날짜의 점 업무를 열어 주세요.",
  staff_dot_daily_future: "아직 시작하지 않은 회차입니다. 해당 날짜부터 완료할 수 있어요.",
  staff_dot_daily_progress: "날짜별 완료 기록이 있습니다. 매일 반복 중인 점 업무에서 해당 날짜의 완료 상태를 확인하세요.",
  staff_dot_plan_locked: "이 업무 또는 단계의 일정과 협조를 변경할 수 없습니다.",
  staff_dot_plan_has_result: "완료 또는 제출 기록이 있어 배정을 바꿀 수 없습니다. 완료를 취소하고 제출자가 답변과 파일을 회수한 뒤 다시 시도해 주세요.",
  staff_dot_plan_assigned: "협조 배정 중인 점 업무가 있습니다. 해당 점 업무의 배정을 먼저 취소한 뒤 삭제해 주세요.",
  staff_dot_plan_occurrence: "반복 업무의 회차를 선택해 주세요.",
  staff_help_pending_dot: "자료 요청에 연결된 점 업무입니다. 해당 요청을 확인 완료한 뒤 변경해 주세요.",
  staff_workflow_undo_protected: "이미 수정했거나 연결된 기록이 있어 단계를 유지했습니다.",
  staff_workflow_request_conflict: "이전에 처리한 요청과 현재 업무가 다릅니다. 최신 내용을 확인해 주세요.",
  staff_workflow_revision_conflict: "다른 직원 또는 창에서 먼저 저장했습니다. 최신 기록을 불러온 뒤 다시 확인해 주세요.",
  staff_workflow_case_closed: "이미 증빙 정리가 끝난 업무입니다.",
  staff_workflow_invalid_step_status: "현재 단계 상태에서는 이 변경을 저장할 수 없습니다. 타임라인에서 단계 상태를 확인해 주세요.",
  staff_purchase_review_required: "행정팀의 지출 증빙 확인이 끝나면 보관을 마칠 수 있습니다.",
  staff_workflow_purchase_expenditure: "연결된 구매 집행이 있어 지출 업무로 표시합니다.",
  staff_workflow_evidence_required: "최종 증빙을 먼저 저장해 주세요.",
  staff_workflow_unresolved: "필수 단계와 자료 대기 상태를 확인해 주세요.",
  staff_workflow_work_incomplete: "담당 업무를 먼저 완료해 주세요.",
  staff_workflow_source_unavailable: "사용할 수 없는 완료 사례입니다. 사례를 다시 선택해 주세요.",
  staff_workflow_basis_unavailable: "현재 기본 절차를 확인한 뒤 업무를 다시 열어 주세요.",
  staff_workflow_baseline_required: "현재 절차의 필수 단계가 빠졌습니다. 진행 순서를 다시 확인해 주세요.",
  staff_workflow_procedure_unavailable: "저장된 기본 절차가 변경되었거나 사용할 수 없습니다. 최신 절차를 다시 불러와 주세요.",
  staff_workflow_procedure_conflict: "다른 창에서 절차를 저장했습니다. 최신 절차를 불러온 뒤 다시 편집해 주세요.",
  staff_workflow_dot_has_evidence: "제출 자료가 있는 점 업무입니다. 자료와 실행 기록을 보존하려면 이름을 수정해 주세요.",
  staff_workflow_timeline_protected: "필수 단계, 마지막 단계 또는 진행 기록이나 자료가 있는 단계는 삭제할 수 없습니다. 연결 업무와 인계 기록을 확인해 주세요.",
  staff_workflow_approved_step_locked: "이번 회차의 생략이 승인된 필수 단계는 편집할 수 없습니다.",
  staff_workflow_dot_already_linked: "이 날짜의 DOT가 같은 업무의 다른 단계에 연결되어 있습니다. 기존 연결을 확인해 주세요.",
  staff_workflow_link_cycle: "자기 자신이나 이미 연결된 최종업무를 하위 DOT로 선택할 수 없습니다.",
  staff_workflow_link_missing: "연결이 이미 변경되었습니다. 최신 연결 목록을 확인해 주세요.",
  staff_duty_revision_conflict: "다른 창에서 원본 업무가 변경되었습니다. 최신 DOT 기록을 불러온 뒤 다시 연결해 주세요.",
  staff_workflow_invalid_step: "현재 회차에서 진행할 수 있는 단계를 선택해 주세요.",
  staff_workflow_invalid_dot: "연결할 하위 업무가 변경되었습니다. 현재 목록에서 다시 선택해 주세요.",
  staff_workflow_invalid_files: "자료가 변경되었거나 공유할 권한이 없습니다. 원본 자료를 다시 선택해 주세요.",
  staff_workflow_invalid_recipient: "현재 기관에서 인계를 받을 수 있는 다른 담당자를 선택해 주세요.",
  staff_workflow_handoff_pending: "이 담당자에게 이미 인계를 보냈습니다. 최신 접수 상태를 확인해 주세요.",
  staff_duty_share_dot_done: "이미 완료된 점 업무입니다. 다른 업무를 선택해 주세요.",
  staff_duty_share_note_too_long: "한 단계의 점 업무 이름과 전달 메모가 2,000자를 넘습니다. 메모를 줄이거나 선택을 조정해 주세요.",
  staff_workflow_handoff_answered: "이 인계는 이미 처리되었습니다. 최신 접수 상태를 확인해 주세요.",
  staff_workflow_invalid_steps: "단계 제목, 예상 시간과 하위업무를 다시 확인해 주세요.",
};

function summary(input: unknown): WorkflowCaseSummary {
  const v = record(input);
  const status = v.status;
  if (status !== "open" && status !== "closed") return malformed();
  return {
    id: uuid(v.id), dutyId: uuid(v.dutyId), title: string(v.title), assigneeId: uuid(v.assigneeId),
    ...parseDutyAssignment(v, malformed),
    ...(v.registrationSource == null ? {} : { registrationSource: parseRegistrationSource(v.registrationSource, malformed) }),
    assigneeName: string(v.assigneeName), dueOn: date(v.dueOn), year: integer(v.year, 1900, 2200),
    category: member(v.category, workflowCategoryLabels), mode: member(v.mode, workflowModeLabels),
    basisVersion: string(v.basisVersion), sourceCaseId: nullableUuid(v.sourceCaseId), status,
    revision: integer(v.revision, 1, Number.MAX_SAFE_INTEGER),
    ...(v.templateId == null ? {} : { templateId: uuid(v.templateId) }),
    ...(v.mapProcedureId == null ? {} : { mapProcedureId: uuid(v.mapProcedureId) }),
    ...(v.archiveClass === undefined ? {} : { archiveClass: v.archiveClass === null ? null : member(v.archiveClass, workflowArchiveClassLabels) }),
    ...(v.expenditure === undefined ? {} : { expenditure: v.expenditure === null ? null : bool(v.expenditure) }),
    ...(v.purchaseLinked === undefined ? {} : { purchaseLinked: bool(v.purchaseLinked) }),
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
    ...(v.dotAutoCompleted == null ? {} : { dotAutoCompleted: bool(v.dotAutoCompleted) }),
    ...(v.hint == null ? {} : { hint: string(v.hint) }),
    ...parseWorkflowStepPlan(v, malformed),
  };
}
function history(input: unknown): WorkflowDetails["history"][number] {
  const v = record(input);
  const move = v.dotMove == null ? null : record(v.dotMove);
  return { action: string(v.action), actorName: string(v.actorName), recordedAt: timestamp(v.recordedAt),
    stepKey: v.stepKey === null ? null : string(v.stepKey), note: string(v.note),
    ...(move ? { dotMove: { stepKey: string(move.stepKey), dotKey: string(move.dotKey),
      toStepKey: string(move.toStepKey), toDotKey: string(move.toDotKey) } } : {}),
    ...(v.completedDots == null ? {} : { completedDots: array(v.completedDots).map(string) }),
    previousStatus: v.previousStatus == null ? null : member(v.previousStatus, workflowStatusLabels),
    resultingStatus: v.resultingStatus == null ? null : member(v.resultingStatus, workflowStatusLabels),
  };
}

function flowLink(input: unknown): WorkflowFlowLink {
  const v = record(input);
  const sourceCaseId = nullableUuid(v.sourceCaseId);
  const files = array(v.files).map(file => sourceCaseId === null ? malformed() : parseStaffWorkflowFile(file, sourceCaseId));
  return {
    id: uuid(v.id), caseId: uuid(v.caseId), caseTitle: string(v.caseTitle), stepKey: string(v.stepKey), stepTitle: string(v.stepTitle),
    dutyId: uuid(v.dutyId), ...(v.sourceRevision === undefined ? {} : { sourceRevision: integer(v.sourceRevision, 1, Number.MAX_SAFE_INTEGER) }),
    ...(v.revision === undefined ? {} : { revision: integer(v.revision, 1, Number.MAX_SAFE_INTEGER) }),
    ...(v.wholeCase === undefined ? {} : { wholeCase: bool(v.wholeCase) }),
    childIndex: v.childIndex === null ? null : integer(v.childIndex, 0, 99),
    occurrenceOn: date(v.occurrenceOn), title: string(v.title), completedAt: v.completedAt === null ? null : timestamp(v.completedAt),
    ...(v.assigneeName == null ? {} : { assigneeName: string(v.assigneeName) }),
    ...(v.completedByName == null ? {} : { completedByName: string(v.completedByName) }),
    linkedAt: timestamp(v.linkedAt), hasWorkflow: bool(v.hasWorkflow), canShareFiles: bool(v.canShareFiles), sourceCaseId, files,
  };
}

function handoff(input: unknown): WorkflowHandoff {
  const v = record(input);
  const caseId = uuid(v.caseId);
  if (v.state !== "sent" && v.state !== "accepted" && v.state !== "returned") return malformed();
  if (v.fileScope !== undefined && v.fileScope !== "stage" && v.fileScope !== "case") return malformed();
  return {
    id: uuid(v.id), caseId, caseTitle: string(v.caseTitle), stepKey: string(v.stepKey), stepTitle: string(v.stepTitle),
    senderId: uuid(v.senderId), senderName: string(v.senderName), recipientId: uuid(v.recipientId), recipientName: string(v.recipientName),
    note: string(v.note), state: v.state, sentAt: timestamp(v.sentAt),
    respondedAt: v.respondedAt === null ? null : timestamp(v.respondedAt), responseNote: string(v.responseNote),
    ...(v.fileScope === undefined ? {} : { fileScope: v.fileScope }),
    ...(v.replacesId == null ? {} : { replacesId: uuid(v.replacesId) }),
    files: array(v.files).map(file => parseStaffWorkflowFile(file, uuid(record(file).caseId))),
  };
}

function normalizeWorkflowCommand(command: WorkflowCommand): WorkflowCommand {
  if (command.op !== "create") return command;
  const normalized = { ...command, task: normalizeDutyAssignment(command.task) };
  if (!normalized.dotPlans?.length) delete normalized.dotPlans;
  return normalized;
}

export function reserveStaffWorkflowRequest(scope: SharedDutyScope, command: WorkflowCommand) {
  return reserveScopedDutyRequest(scope, "hwasun.staff-workflow-request.v1.", normalizeWorkflowCommand(command));
}

export function createStaffWorkflowApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const check = () => {
    if (!active()) throw new SharedDutyError("access", "계정이나 기관이 바뀌었습니다. 현재 보관함을 다시 열어 주세요.");
  };
  async function call(rpc: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    check();
    let response;
    try {
      const invoke = () => client.rpc(rpc, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args });
      response = rpc === "portal_staff_workflow_dot_plans_v1" && !args.p_after &&
        (args.p_mode === "mine" || args.p_mode === "calendar")
        ? await sharedCalendarRead(client, scope, args.p_mode === "mine" ? "my-plans" : "calendar-plans", active, invoke)
        : await invoke();
    } catch {
      check();
      return malformed();
    }
    check();
    const { data, error } = response;
    if (error) {
      // Only a missing projection on an older deployment may use the full
      // map. A revoked permission or transport failure is never retried here.
      if (rpc === "portal_staff_calendar_progress_v1" && error.code === "PGRST202")
        return call("portal_staff_workflow_map_v2");
      if (error.message === "staff_duty_share_recipient")
        throw new SharedDutyError("access", "현재 공유할 수 없는 직원입니다. 소속과 재직 상태를 확인해 주세요.");
      if (error.message === "staff_duty_share_unavailable")
        throw new SharedDutyError("access", "업무가 삭제되었거나 공유 권한이 변경되었습니다. 업무를 다시 열어 주세요.");
      if (error.message === "staff_evidence_share_required") throw new SharedDutyError("invalid", "원본 자료의 공개 범위가 바뀌었습니다. 받는 담당자의 열람 권한을 확인해 주세요.");
      if (error.message === "staff_dot_adjust_propose")
        throw new SharedDutyError("access", errors.staff_dot_adjust_propose);
      if (error.message === "staff_dot_plan_unavailable")
        throw new SharedDutyError("access", "협조 배정 또는 업무 권한이 변경되어 이 점 업무를 열 수 없습니다.");
      if (error.message === "staff_duty_stage_link_changed") throw stageLinkChangedError();
      if (error.message === "staff_duty_reference_selection_changed")
        throw new SharedDutyError("invalid", "선택한 참고 자료를 열람할 수 없습니다. 자료를 다시 선택해 주세요.", "referenceFiles");
      if (Object.hasOwn(dutyAssignmentErrors, error.message)) throw new SharedDutyError("invalid", dutyAssignmentErrors[error.message]);
      if (error.code === "42501" || error.code === "28000" || error.code === "PGRST301") {
        throw new SharedDutyError("access", "현재 권한으로 이 업무 보관함을 이용할 수 없습니다.");
      }
      if (error.code === "23503" && rpc === "portal_staff_workflow_command_v1") {
        const command = args.p_command as WorkflowCommand;
        if (command.op === "editTimeline" && command.action === "remove")
          throw new SharedDutyError("invalid", "연결된 업무나 자료 요청 기록이 있어 삭제할 수 없습니다. 연결 내역을 확인하거나 단계 이름을 변경하세요.");
      }
      if (["22023", "23503", "23514", "40001", "23505"].includes(error.code)) {
        throw new SharedDutyError("invalid", errors[error.message] ?? "업무 정보와 저장할 내용을 다시 확인해 주세요.");
      }
      if (error.code === "PGRST202") throw new SharedDutyError("unavailable", "공유 업무 보관함의 서버 연결을 확인해 주세요.");
      return malformed();
    }
    if ("p_command" in args) invalidateCalendarReads();
    return record(data);
  }
  return {
    map: createStaffWorkflowMapApi(scope, call),
    relationHistory: createDutyRelationHistoryApi(call),
    dotPlans: createWorkflowDotPlansApi(client, scope, active, call),
    stageMemos: createStaffStageMemoApi(scope, call),
    help: createStaffStageHelpApi(client, scope, active),
    purchase: createStaffPurchaseExecutionApi(client, scope, active),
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
        ...(result.trashAvailable === true && { trashAvailable: true }),
        case: { ...base, steps: array(row.steps).map(step), outcome: string(row.outcome) },
        history: array(result.history).map(history), canEdit: bool(result.canEdit), canManage: bool(result.canManage),
        workCompletedAt: result.workCompletedAt === null ? null : timestamp(result.workCompletedAt),
      };
    },
    async flow(caseId: string | null, dutyId?: string): Promise<WorkflowFlow> {
      if ((caseId !== null && !opsUUID(caseId)) || (dutyId !== undefined && (caseId !== null || !opsUUID(dutyId)))) return malformed();
      const result = await call("portal_staff_workflow_flow_v1", {
        p_case_id: caseId, ...(dutyId === undefined ? {} : { p_duty_id: dutyId }),
      });
      const links = array(result.links).map(flowLink);
      const handoffs = array(result.handoffs).map(handoff);
      if (links.some(link => caseId !== null ? link.caseId !== caseId : link.dutyId !== dutyId) ||
          handoffs.some(item => caseId !== null ? item.caseId !== caseId : item.recipientId !== scope.userId)) return malformed();
      return {
        links, handoffs,
        recipients: array(result.recipients).map(input => {
          const recipient = record(input);
          return { id: uuid(recipient.id), name: string(recipient.name), team: recipient.team === null ? null : string(recipient.team) };
        }),
      };
    },
    async flowCommand(command: WorkflowFlowCommand) {
      check();
      const request = await reserveScopedDutyRequest(scope, "hwasun.staff-workflow-flow.v1.", command);
      const result = await call("portal_staff_workflow_flow_command_v1", { p_request_id: request.id, p_command: command });
      const id = uuid(result.id);
      if (((command.op === "unlink" || command.op === "link" && command.linkId !== undefined) && command.linkId !== id) ||
          ((command.op === "return" || command.op === "accept") && command.handoffId !== id)) return malformed();
      request.release();
      return { id };
    },
    async shareDuty(command: DutyShareCommand, requestId?: string) {
      check();
      const request = await reserveScopedDutyRequest(scope, "hwasun.staff-duty-share.v1.", command, requestId);
      const receipt = await call("portal_staff_duty_share_v1", { p_request_id: request.id, p_command: command });
      if (uuid(receipt.id) !== command.dutyId) return malformed();
      request.release();
    },
    async calendarOrigin(id: string) {
      if (!opsUUID(id)) return malformed();
      const result = await call("portal_staff_calendar_origin_v1", { p_case_id: id });
      const source = nullableUuid(result.sourceId);
      if (source === id) return malformed();
      return source;
    },
    async undoAttach({ id, requestId, revision }: { id: string; requestId: string; revision: number }) {
      const result = await call("portal_staff_workflow_undo_attach_v1", {
        p_duty_id: uuid(id), p_attach_request_id: uuid(requestId), p_expected_revision: integer(revision, 1, Number.MAX_SAFE_INTEGER),
      });
      if (uuid(result.id) !== id || result.revision !== revision || result.detached !== true) return malformed();
      invalidateCalendarReads();
    },
    async command(command: WorkflowCommand, requestId: string) {
      if (command.op === "attach" && command.calendarReuse) {
        const {sourceId,revision,dutyRevision,plan} = command.calendarReuse;
        const result = await call("portal_staff_calendar_reuse_v1", {
          p_request_id:requestId, p_source_id:sourceId, p_source_revision:revision,
          p_duty_id:command.dutyId, p_duty_revision:dutyRevision, p_plan:plan,
        });
        if (uuid(result.id) !== command.dutyId || sourceId === command.dutyId) return malformed();
        return {id:command.dutyId,revision:integer(result.revision,1,Number.MAX_SAFE_INTEGER)};
      }
      if (command.op === "create" && command.calendarCopy) {
        const { calendarCopy, ...payload } = command;
        const result = await call("portal_staff_calendar_copy_v1", {
          p_request_id: requestId, p_source_id: calendarCopy.sourceId, p_source_revision: calendarCopy.revision,
          p_command: normalizeWorkflowCommand(payload),
        });
        const id = uuid(result.id);
        if (id === calendarCopy.sourceId) return malformed();
        return { id, revision: integer(result.revision, 1, Number.MAX_SAFE_INTEGER) };
      }
      const args = { p_request_id: requestId, p_command: normalizeWorkflowCommand(command) };
      const result = command.op === "create" && command.dotPlans?.length
        ? await call("portal_staff_workflow_create_with_dot_plans_v1", args)
        : command.op === "create" && command.task.linkToStage
        ? await call("portal_staff_duty_create_link_v1", { ...args, p_workflow: true })
        : command.op === "editTimeline" && command.action === "update" && command.reuseMaterials
        ? await call("portal_staff_workflow_reuse_dot_v1", args)
        : await call("portal_staff_workflow_command_v1", args);
      const id = uuid(result.id);
      if (command.op !== "create" && id !== (command.op === "attach" ? command.dutyId : command.id)) return malformed();
      return { id, revision: integer(result.revision, 1, Number.MAX_SAFE_INTEGER),
        ...(command.op === "attach" && result.canUndoAttach === true && { canUndoAttach: true as const }) };
    },
  };
}

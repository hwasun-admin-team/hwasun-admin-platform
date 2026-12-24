import type { SupabaseClient } from "@supabase/supabase-js";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { defaultSharedDutyCalendar } from "../../src/shared-staff-duty-api";
import type { WorkflowDetails, WorkflowStep } from "../../src/staff-workflow-model";
import type { Receipt } from "../../src/work-receipts";

// Deliberately unrelated to any institution, session, or test account.
const id = (n: number) => "aab00000-1234-4000-8080-" + String(n).padStart(12, "0");
export const scope = { userId: id(1), projectId: id(2) };
const me = { id: scope.userId, name: "예시 담당자" };
const peer = { id: id(3), name: "예시 동료" };
export const primaryTitle = "공개 수업 운영 준비";

function sample() {
  const today = seoulToday();
  const day = (n: number) => dutyDateAdd(today, n);
  const assignedAt = day(-4) + "T00:00:00Z";
  function task(n: number, title: string, start: number, end: number, color: string, shared = false, owner = me) {
    return {
      id: id(n), title, assignedAt, assignedByName: owner.name, assignedByMe: owner === me,
      visibility: shared ? "team" : "private", assigneeId: owner.id, assigneeName: owner.name,
      assignmentRole: owner === me ? "primary" : "viewer", revision: 1,
      dueOn: day(end), completedAt: null, completedByName: null, structure: null,
      calendar: { ...defaultSharedDutyCalendar, startOn: day(start), color },
    };
  }
  const primary = task(10, primaryTitle, -1, 3, "#98d9bd");
  const other = task(11, "강의실 환경 점검", -2, 1, "#c4ddfa", true, peer);
  const tasks = [
    primary, other, task(12, "교육팀 주간 회의", 0, 0, "#97bbf4", true),
    task(13, "출석부 대조", -3, -2, "#e6b3ab"), task(14, "교구 수량 확인", 3, 3, "#f0c884"),
  ];
  const workflow: Omit<WorkflowDetails["case"], "steps" | "outcome"> = {
    id: primary.id, dutyId: primary.id, title: primary.title, dueOn: primary.dueOn,
    assigneeId: me.id, assigneeName: me.name, category: "event", mode: "new",
    year: Number(today.slice(0, 4)), basisVersion: "event-v1", sourceCaseId: null, status: "open", revision: 1,
  };
  const steps: WorkflowStep[] = [
    ["prepare", "준비", "참여 인원과 이동 동선 확인", "참여자 명단과 강의실 배치도"],
    ["run", "진행", "교구 배부와 수업 진행 확인", "수업 운영 일지"],
    ["result", "결과", "수업 결과 정리", "결과 보고서"],
  ].map(([key, title, action, evidenceHint]) => ({
    key, title, requirement: "required", status: "pending", note: "", followUpOn: null,
    subtasks: [{ key: key + "-dot", title: action, evidenceHint, important: key === "prepare", done: false }],
  }));
  const mapCase = {
    ...workflow, section: "교육운영", startOn: primary.calendar.startOn, completedAt: null,
    archiveClass: null, expenditure: false, purchaseLinked: false, recurring: false,
    canEdit: true, materialCount: 0, rollupMaterialCount: 0,
    stages: steps.map((step, index) => ({
      key: step.key, title: step.title, status: step.status, position: index + 1, materialCount: 0,
      dots: step.subtasks!.map(dot => ({ ...dot, materialCount: 0 })),
    })),
  };
  const dot = {
    id: id(20), dutyId: other.id, caseId: other.id, caseTitle: other.title,
    stepKey: "seats", stepTitle: "사전 점검", dotKey: "room", dotTitle: "교육실 좌석 수 확인",
    startOn: day(-1), dueOn: today, occurrenceOn: null, requesterId: peer.id, requesterName: peer.name,
    assigneeId: me.id, assigneeName: me.name, canWork: true, canManage: false, done: false, revision: 1,
    metadata: emptyDutyMetadata, note: "좌석 수와 휠체어 이동 공간을 확인해 주세요.", response: "", files: [], sharedFiles: [],
  };
  const receipt: Receipt = {
    kind: "dot", id: dot.id, title: dot.dotTitle, stageName: dot.stepTitle, parentTitle: dot.caseTitle,
    date: null, startDate: dot.startOn, dueDate: dot.dueOn, recipientId: me.id, recipientName: me.name,
    requesterId: peer.id, requesterName: peer.name, seenAt: null, turnAt: assignedAt,
    decision: null, decidedAt: null, remindAt: null, revision: 1, canRespond: true, canNudge: false,
    canDefer: true, done: false, alert: null, alertAt: null,
  };
  return { today, tasks, workflow, steps, mapCase, dot, receipt };
}

type Params = { p_case_id?: string; p_mode?: string; p_plan_id?: string; p_op?: string; p_command?: { op?: string } };
function read(name: string, args: Params) {
  const { today, tasks, workflow, steps, mapCase, dot, receipt } = sample();
  switch (name) {
    case "portal_staff_pending_materials_v1": {
      const step = steps[0], item = step.subtasks![0];
      return { items: [{ caseId: workflow.id, caseTitle: workflow.title, stepKey: step.key, stepTitle: step.title,
        dotKey: item.key, dotTitle: item.title, hint: item.evidenceHint, done: false, dueOn: today, role: "owner", ownerName: me.name, assigneeName: me.name,
        canUpload: true, planId: null, occurrenceOn: null, perDay: false }] };
    }
    case "portal_staff_duty_list_v1":
      return { canManage: false, actorName: me.name, actorTeam: "교육팀", assignees: [], tasks };
    case "portal_staff_workflow_list_v1": return { cases: [workflow] };
    case "portal_staff_workflow_get_v1":
      if (args.p_case_id !== workflow.id) return;
      return { case: { ...workflow, steps, outcome: "" }, history: [], canEdit: true, canManage: false, workCompletedAt: null };
    case "portal_staff_calendar_progress_v1":
    case "portal_staff_workflow_map_v1":
    case "portal_staff_workflow_map_v2": return { cases: [mapCase], links: [] };
    case "portal_staff_workflow_dot_plans_v1":
      return { rows: (args.p_case_id && args.p_case_id !== dot.caseId) ||
        (args.p_plan_id && args.p_plan_id !== dot.id) ? [] : [dot] };
    case "portal_staff_work_receipts_v1":
      if (args.p_command?.op === "list") return { rows: [receipt] };
      if (args.p_command?.op === "inbox") return { rows: [receipt], fromDate: today, toDate: today, nextDate: null };
      return;
    case "portal_institution_calendar_read_v1":
      return { projectId: scope.projectId, actorId: scope.userId, canManage: false, events: [] };
    case "portal_staff_workflow_flow_v1": return { links: [], handoffs: [], recipients: [] };
    case "portal_staff_workflow_procedure_list_v1": return { procedures: [] };
    case "portal_staff_stage_memo_previews_v1": return { previews: [] };
    case "portal_staff_workflow_stage_memos_v1": return { memos: [] };
    case "portal_staff_workflow_stage_references_v1": return { items: [], canEdit: false };
    case "portal_staff_request_reminders_v1": return { rows: [] };
    case "portal_staff_dot_adjustments_v1": return args.p_command?.op === "notices" ? { rows: [] } : undefined;
    case "portal_staff_workflow_dot_references_v1":
    case "portal_staff_duty_trash_v1": return { items: [] };
    case "portal_staff_workflow_material_library_v1": return { items: [], sections: [], hasMore: false };
    case "portal_staff_workflow_map_files_v1": return { items: [], hasMore: false };
    case "portal_staff_duty_details_history_v1": return { entries: [] };
    case "portal_staff_workflow_help_count_v1": return 0;
    case "portal_staff_duty_originals_v1": return args.p_op === "list" ? [] : undefined;
    case "portal_staff_workflow_help_history_v1":
    case "portal_staff_workflow_file_list_v1":
    case "portal_staff_workflow_help_v1": return [];
  }
}

// No network client is ever created. Only the explicitly listed reads resolve.
const unavailable = () => ({ data: null, error: { code: "PREVIEW", message: "합성 업무는 저장할 수 없습니다." } });
export const client = {
  auth: { getUser: async () => ({ data: { user: { id: me.id } }, error: null }) },
  storage: { from: () => ({ upload: async () => unavailable(), download: async () => unavailable() }) },
  async rpc(name: string, args: Params) {
    const data = read(name, args);
    return data === undefined ? unavailable() : { data, error: null };
  },
} as unknown as SupabaseClient;

import type { DutyAssignment } from "./shared-duty-assignees";
import type { WorkflowRegistrationSource } from "./staff-workflow-whiteboard";
import type { WorkflowArchiveClass } from "./staff-workflow-map";
import { validSharedDutyColor, type SharedDutyCommand } from "./shared-staff-duty-api";
import { parseWorkflowDotExpense, type WorkflowDotExpense } from "./staff-workflow-dot-expense";

export const workflowCategoryLabels = {
  inspection: "납품 물품검수",
  event: "행사 운영",
  general: "일반 업무",
} as const;

export const workflowModeLabels = {
  repeat: "같은 업무 반복",
  adapt: "비슷한 업무에서 시작",
  new: "새 업무로 시작",
  template: "업무분장표 절차 사용",
} as const;

export const workflowRequirementLabels = { required: "필수", conditional: "조건부", optional: "선택" } as const;
export const workflowStatusLabels = {
  pending: "진행 전", active: "진행 중", waiting: "자료 대기", done: "완료",
  not_applicable: "해당 없음", skipped: "이번 회차만 생략",
} as const;
export const workflowStepLimit = 30;
export const workflowStepTitleLimit = 200;
export const workflowHintLimit = 500;
export const workflowStepEstimateLimit = 10080;
export const workflowStageSubtaskLimit = 20;

export type WorkflowCategory = keyof typeof workflowCategoryLabels;
export type WorkflowMode = keyof typeof workflowModeLabels;
export type WorkflowRequirement = keyof typeof workflowRequirementLabels;
export type WorkflowStepStatus = keyof typeof workflowStatusLabels;
export const workflowDotRecurrenceLabels = { once: "일회성", repeat: "반복" } as const;
export const workflowDotDefaultColor = "#000000";
export type WorkflowDotSettings = { color?: string; recurrence?: keyof typeof workflowDotRecurrenceLabels };
export type WorkflowStageSubtask = WorkflowDotSettings & {
  key: string; title: string; important: boolean; done: boolean; evidenceHint?: string; expense?: WorkflowDotExpense | null;
};
export type WorkflowStepPlan = { estimatedMinutes?: number | null; subtasks?: WorkflowStageSubtask[] };
export type WorkflowStepDefinition = WorkflowStepPlan & { key: string; title: string; requirement: WorkflowRequirement; hint?: string };
export type WorkflowStep = WorkflowStepDefinition & {
  status: WorkflowStepStatus; note: string; followUpOn: string | null; dotAutoCompleted?: boolean;
};

export function workflowCurrentStep<T extends { status: WorkflowStepStatus }>(steps: readonly T[]): T | undefined {
  return steps.find(step => step.status === "active" || step.status === "waiting") ?? steps.find(step => step.status === "pending");
}

export type WorkflowProcedureTemplate = {
  id: string; domainKey: string; section: string; category: WorkflowCategory;
  revision: number; steps: WorkflowStepDefinition[];
  middleTitle?: string; boardTaskId?: string | null;
};

type WorkflowProcedure = { version: string; section: string; steps: readonly WorkflowStepDefinition[] };
export const workflowProcedures: Record<WorkflowCategory, WorkflowProcedure> = {
  inspection: {
    version: "inspection-v1", section: "구매·검수",
    steps: [
      { key: "prepare", title: "발주·납품자료 준비", requirement: "required" },
      { key: "inspect", title: "수량·규격·상태 확인", requirement: "required" },
      { key: "exceptions", title: "미납·파손 등 차이와 조치 기록", requirement: "conditional" },
      { key: "evidence", title: "검수 결과와 최종 증빙 정리", requirement: "required" },
    ],
  },
  event: {
    version: "event-v1", section: "행사·홍보",
    steps: [
      { key: "plan", title: "행사 계획과 역할 확인", requirement: "required" },
      { key: "notify", title: "안내·신청 또는 참가자 확인", requirement: "conditional" },
      { key: "prepare", title: "장소·자료·운영 준비", requirement: "required" },
      { key: "run", title: "행사 운영과 현장 기록", requirement: "required" },
      { key: "publicity", title: "추가 홍보 자료 정리", requirement: "optional" },
      { key: "evidence", title: "결과와 필요한 증빙 정리", requirement: "required" },
    ],
  },
  general: {
    version: "general-v1", section: "공통 업무",
    steps: [
      { key: "prepare", title: "준비", requirement: "required" },
      { key: "run", title: "진행", requirement: "required" },
      { key: "evidence", title: "결과", requirement: "required" },
    ],
  },
};

export type WorkflowCaseSummary = DutyAssignment & {
  registrationSource?: WorkflowRegistrationSource;
  id: string; dutyId: string; title: string; assigneeId: string; assigneeName: string; dueOn: string | null;
  category: WorkflowCategory; mode: WorkflowMode; year: number; basisVersion: string; sourceCaseId: string | null;
  status: "open" | "closed"; revision: number;
  templateId?: string; templateRevision?: number; templateSection?: string; mapProcedureId?: string;
  section?: string; completedAt?: string; archiveClass?: WorkflowArchiveClass | null; expenditure?: boolean | null; purchaseLinked?: boolean;
};
export type WorkflowDetails = {
  trashAvailable?: boolean;
  case: WorkflowCaseSummary & { steps: WorkflowStep[]; outcome: string };
  history: {
    action: string; actorName: string; recordedAt: string; stepKey: string | null; note: string;
    previousStatus: WorkflowStepStatus | null; resultingStatus: WorkflowStepStatus | null; completedDots?: string[];
    dotMove?: { stepKey: string; dotKey: string; toStepKey: string; toDotKey: string };
  }[];
  canEdit: boolean; canManage: boolean; workCompletedAt: string | null;
};

export type WorkflowStart = {
  dotPlans?: import("./staff-workflow-dot-plans-api").WorkflowDotPlanDraft[];
  category: WorkflowCategory; mode: WorkflowMode; year: number; basisVersion: string;
  sourceCaseId: string | null; steps: WorkflowStepDefinition[];
  templateId?: string; templateRevision?: number;
};
export type WorkflowCreate = WorkflowStart & { copySelection?: { materials?: import("./calendar-reuse-plan").ReuseSelection["materials"]; dutyRevision?: number; dates?: WorkflowStart["dotPlans"] }; calendarCopy?: { sourceId: string; revision: number }; op: "create"; task: Extract<SharedDutyCommand, { op: "create" }> };
export type WorkflowAttach = { op: "attach"; dutyId: string; category: WorkflowCategory; year: number;
  calendarReuse?: {sourceId:string; revision:number; dutyRevision:number;
    plan:WorkflowStart & {selection?: import("./calendar-reuse-plan").ReuseSelection}} };
type WorkflowUpdate = { id: string; expectedRevision: number };
export const workflowReuseMaterialLimit = 50;
export type WorkflowReuseMaterials = { dotKey: string; files: import("./staff-workflow-map-files").WorkflowFileReference[] };
export type WorkflowTimelineChange = { stepKey: string } & (
  | { action: "add" | "update"; title: string; estimatedMinutes: number | null; subtasks: WorkflowStageSubtask[]; requirement?: WorkflowRequirement; reuseMaterials?: WorkflowReuseMaterials }
  | { action: "move"; position: number }
  | { action: "moveDot"; dotKey: string; toStepKey: string; position: number }
  | { action: "remove" }
);
export type WorkflowCommand = WorkflowCreate | WorkflowAttach
  | (WorkflowUpdate & { op: "setDotDone"; stepKey: string; dotKey: string; done: boolean })
  | (WorkflowUpdate & { op: "setExpenditure"; expenditure: boolean | null })
  | (WorkflowUpdate & { op: "step"; stepKey: string; status: WorkflowStepStatus; note: string; followUpOn: string | null })
  | (WorkflowUpdate & { op: "approveSkip"; stepKey: string; note: string })
  | (WorkflowUpdate & { op: "finish"; outcome: string })
  | (WorkflowUpdate & { op: "editTimeline" } & WorkflowTimelineChange);

export function validWorkflowStepPlan({ estimatedMinutes, subtasks }: { estimatedMinutes?: unknown; subtasks?: unknown },
  allowCompleted = true) {
  if (estimatedMinutes != null && (typeof estimatedMinutes !== "number" || !Number.isSafeInteger(estimatedMinutes) ||
      estimatedMinutes < 1 || estimatedMinutes > workflowStepEstimateLimit)) return false;
  if (subtasks === undefined) return true;
  if (!Array.isArray(subtasks) || subtasks.length > workflowStageSubtaskLimit) return false;
  const keys = new Set<string>();
  for (const item of subtasks) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const { key, title, important, done, evidenceHint, color, recurrence, expense } = item;
    if (typeof key !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(key) || keys.has(key) ||
        typeof title !== "string" || !title.trim() || [...title].length > workflowStepTitleLimit ||
        color !== undefined && !validSharedDutyColor(color) ||
        recurrence !== undefined && recurrence !== "once" && recurrence !== "repeat" ||
        expense != null && !parseWorkflowDotExpense(expense) ||
        typeof important !== "boolean" || typeof done !== "boolean" || !allowCompleted && done ||
        evidenceHint !== undefined && (typeof evidenceHint !== "string" || [...evidenceHint].length > workflowStepTitleLimit ||
          /[\u0000-\u001f\u007f]/u.test(evidenceHint))) return false;
    keys.add(key);
  }
  return true;
}

export function parseWorkflowStepPlan({ estimatedMinutes, subtasks }: Record<string, unknown>, invalid: () => never): WorkflowStepPlan {
  if (!validWorkflowStepPlan({ estimatedMinutes, subtasks })) return invalid();
  return {
    ...(typeof estimatedMinutes === "number" || estimatedMinutes === null ? { estimatedMinutes } : {}),
    ...(Array.isArray(subtasks) ? { subtasks: subtasks.map(({ key, title, important, done, evidenceHint, color, recurrence, expense }) =>
      ({ key, title, important, done, ...(color && { color }), ...(recurrence && { recurrence }), ...(evidenceHint ? { evidenceHint } : {}),
        ...(expense !== undefined && { expense: expense === null ? null : parseWorkflowDotExpense(expense) }) })) } : {}),
  };
}

export function workflowStoragePath(category: WorkflowCategory, title: string, year: number, section?: string) {
  return ["공유 업무 보관함", section || workflowProcedures[category].section, year + "년", title.trim() || workflowCategoryLabels[category]];
}

export function workflowCategoryForTitle(title: string): WorkflowCategory {
  if (/납품|물품\s*검수|교구\s*검수/u.test(title)) return "inspection";
  if (/행사|발표회|전시회|공개수업/u.test(title)) return "event";
  return "general";
}

export function workflowCaseSection(entry: Pick<WorkflowCaseSummary, "section" | "templateSection" | "category">) {
  return entry.section || entry.templateSection || workflowProcedures[entry.category].section;
}

export function workflowSectionKey(section: string) {
  return section.trim().normalize("NFKC").toLocaleLowerCase("ko-KR");
}

export function startFromWorkflowProcedure(procedure: WorkflowProcedureTemplate, date: string): WorkflowStart {
  return {
    category: procedure.category, mode: "template", year: Number(date.slice(0, 4)), basisVersion: procedure.middleTitle ? "map-v1" : "board-v1",
    sourceCaseId: null, templateId: procedure.id, templateRevision: procedure.revision,
    steps: procedure.steps.map(step => ({ ...step, ...(step.subtasks && { subtasks: step.subtasks.map(dot => ({ ...dot, done: false })) }) })),
  };
}

export function workflowVersionLabel(version: string) {
  const builtIn = /^(inspection|event|general)-v(\d+)$/.exec(version);
  return builtIn ? builtIn[2] + "판" : version;
}

export function workflowCaseProcedureLabel(entry: Pick<WorkflowCaseSummary, "mode" | "basisVersion" | "templateRevision">) {
  return entry.mode === "template" && entry.templateRevision
    ? `${entry.basisVersion === "map-v1" ? "공유 업무 지도" : "업무분장표"} ${entry.templateRevision}판` : workflowVersionLabel(entry.basisVersion);
}

/** Retain the authored order and titles. Only restore missing mandatory baseline stages. */
export function stepsFromWorkflowCase(category: WorkflowCategory, source?: WorkflowDetails["case"]): WorkflowStepDefinition[] {
  const defaults = workflowProcedures[category].steps;
  if (!source) return defaults.map(step => ({ ...step }));
  const steps = source.steps.map(({ key, title, requirement, estimatedMinutes, subtasks }) => {
    return {
      key, title, requirement,
      ...(estimatedMinutes === undefined ? {} : { estimatedMinutes }),
      ...(subtasks?.length ? { subtasks: subtasks.map(subtask => ({ ...subtask, done: false })) } : {}),
    };
  });
  const included = new Set(steps.map(step => step.key));
  return [...steps, ...defaults.filter(step => step.requirement === "required" && !included.has(step.key))];
}

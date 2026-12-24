import { repeatRuleError, type DutyRepeatRule } from "./shared-duty-repeat-rule";
import { parseRegistrationSource, type WorkflowRegistrationSource } from "./staff-workflow-whiteboard";
import { dutyAssignmentErrors, normalizeDutyAssignment, parseDutyAssignment, type DutyAssignment } from "./shared-duty-assignees";
import type { SupabaseClient } from "@supabase/supabase-js";
import { opsDate, opsUUID } from "./operations-model";
import type { DutyWorkType } from "./staff-duty-progress-types";

import type { WorkflowFileReference } from "./staff-workflow-map-files";
import { validDutyMetadata, type DutyMetadata } from "./shared-duty-metadata";
import { parseWorkflowDotExpense, type WorkflowDotExpense } from "./staff-workflow-dot-expense";

export type SharedDutyScope = { userId: string; projectId: string };
export type SharedDutyView = "mine" | "institution";
export type SharedDutyVisibility = "private" | "team";
type Assignee = { id: string; name: string; team: string | null };

export type SharedDutyRepeat = "daily" | "weekly" | "monthly";
export type SharedDutyDatePlan = { startOn: string | null; dueOn: string | null; recurring: boolean; repeat?: SharedDutyRepeat; repeatRule?: DutyRepeatRule };
export type SharedDutyBoardSource = {
  taskId: string;
  itemId: string | null;
  quickPlacement?: true;
  childItemIds?: (string | null)[];
  retrospective?: { title: string; domainId: string | null };
};
export type SharedDutyDatePresence = { date: string; visible: boolean; childIndex: number | null };

export const structureLimits = { section: 100, title: 1000, checklist: 100 } as const;
export type SharedDutyChildKind = "band" | "dot";

export type SharedDutyStructure = {
  section: string;
  workType: DutyWorkType;
  checklist: { title: string; workType: DutyWorkType; childKind?: SharedDutyChildKind; section?: string; schedule?: SharedDutyDatePlan }[];
};

export type DutyDetailsChanges = {
  title: string; dueOn: string | null; workType: DutyWorkType; section: string | null; visibility: SharedDutyVisibility;
  assigneeId?: string; coAssigneeIds?: string[]; expectedCoAssigneeIds?: string[]; expectedShareTeam?: string;
  metadata?: DutyMetadata; calendar?: SharedDutyCalendarSettings; schedule?: SharedDutyDatePlan;
};

export type DutyDetailsHistoryValues = {
  childIndex: number | null; title?: string; section?: string | null; workType?: DutyWorkType;
  assigneeId?: string; assigneeName?: string; coAssignees?: DutyAssignment["coAssignees"];
  dueOn?: string | null; sharedTeam?: string | null; completedAt?: string | null;
  metadata?: DutyMetadata;
  calendar?: SharedDutyCalendarSettings | null;
  schedule?: SharedDutyDatePlan;
};

export type DutyDetailsHistoryEntry = {
  actorName: string; recordedAt: string; revision: number; before: DutyDetailsHistoryValues; after: DutyDetailsHistoryValues;
};

export const dutyBandScopes = ["institution", "administration", "education", "personal"] as const;
export type DutyBandScope = typeof dutyBandScopes[number];
export const isDutyBandScope = (value: unknown): value is DutyBandScope => dutyBandScopes.some(scope => scope === value);

export type SharedDutyCalendarSettings = {
  startOn: string | null;
  /** Legacy display discriminator. Existing rows also used this for priority. */
  importance: "normal" | "high" | "low";
  priority?: "normal" | "high" | "low";
  color: string | null;
  defaultColor?: string;
  bandScope?: DutyBandScope | null;
  startTime?: string | null;
  endTime?: string | null;
  recurring: boolean;
  repeat?: SharedDutyRepeat;
  repeatRule?: DutyRepeatRule;
};

export const defaultSharedDutyCalendar: SharedDutyCalendarSettings = {
  startOn: null, importance: "normal", color: null, recurring: false,
};

// Apply only when creating a dated draft. Missing times on saved duties are intentional.
export const defaultDutyTimes = { startTime: "09:00", endTime: "17:00" } as const;

export function validSharedDutyColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

export type DutyLinkedDotColor = { childIndex: number | null; occurrenceOn: string | null; parentId: string; color: string | null };

export type SharedDuty = DutyAssignment & {
  linkedDotColors?: DutyLinkedDotColor[];
  dotExpenses?: WorkflowDotExpense[];
  id: string;
  title: string;
  assigneeId: string;
  assigneeName: string;
  assignedByName: string;
  assignedByMe?: boolean;
  assignedAt: string;
  dueOn: string | null;
  visibility: SharedDutyVisibility;
  completedByName: string | null;
  completedAt: string | null;
  /** Current co-assignee's part only. Never authorizes closing or reopening the duty. */
  personalCompletedAt?: string | null;
  structure: SharedDutyStructure | null;
  calendar?: SharedDutyCalendarSettings;
  metadata?: DutyMetadata;
  boardSource?: SharedDutyBoardSource;
  purchaseLinked?: boolean;
  sharedByStageHelp?: boolean;
  registrationSource?: WorkflowRegistrationSource;
  boardAssociationRevision?: number;
  datePresence?: SharedDutyDatePresence[];
  /** Present only on independent repeating DOTs with server-side daily checks. */
  completedOccurrences?: Record<string, string>;
  /** Original timestamps for live checklist and daily checks verified against my writes. */
  ownCheckTimes?: string[];
  /** Per-date checklist timestamps. Legacy completedSubtasks remain series-level history. */
  occurrenceChecks?: Record<string, Record<number, string>>;
  revision?: number;
  completedSubtasks?: { index: number; completedAt: string; completedByName: string }[];
};

export type SharedDutyList = {
  trashAvailable?: boolean;
  canManage: boolean;
  actorName: string;
  actorTeam: string | null;
  assignees: Assignee[];
  tasks: SharedDuty[];
};

export type DutyStageLink = { caseId: string; stepKey: string; expectedRevision: number; kind: "band" | "dot" };

export type SharedDutyCommand =
  | { op: "create"; title: string; assigneeId: string; coAssigneeIds?: string[]; dueOn: string | null;
      visibility: SharedDutyVisibility; structure?: SharedDutyStructure; calendar?: SharedDutyCalendarSettings; metadata?: DutyMetadata; boardSource?: SharedDutyBoardSource; referenceFiles?: WorkflowFileReference[]; linkToStage?: DutyStageLink }
  | { op: "complete"; id: string }
  | { op: "setOccurrenceDone"; id: string; expectedRevision: number; date: string; done: boolean; checkIndex?: number }
  | { op: "reopen"; id: string; childIndex: number | null; expectedRevision: number; expectedCompletedAt: string }
  | { op: "edit"; id: string; title: string; dueOn: string | null; expectedRevision: number }
  | ({ op: "editDetails"; id: string; childIndex: number | null; expectedRevision: number } & Partial<DutyDetailsChanges>)
  | { op: "addSubtask"; id: string; title: string; workType: DutyWorkType; childKind?: SharedDutyChildKind; expectedRevision: number }
  | { op: "renameSubtask"; id: string; childIndex: number; title: string; expectedRevision: number }
  | { op: "delete"; id: string; childIndex: number | null; expectedRevision: number; unlinkCollaboration?: true }
  | { op: "completeSubtask"; id: string; childIndex: number; expectedRevision: number }
  | ({ op: "setDatePresence"; id: string; expectedRevision: number } & SharedDutyDatePresence)
  | { op: "setSchedule"; id: string; childIndex: number | null; schedule: SharedDutyDatePlan; expectedRevision: number }
  | { op: "setCalendar"; id: string; calendar: SharedDutyCalendarSettings; expectedRevision: number };

export class SharedDutyError extends Error {
  constructor(readonly code: "access" | "invalid" | "unavailable", message: string,
    readonly reason?: "revision" | "referenceFiles" | "stageLink" | "linkedRecords" | "collaborationConfirmation") { super(message); }
}

export const dutyCollaborationDeleteWarning = "이 업무에 협조 이력이 있습니다. 협조 연결을 해제하고 업무를 삭제하시겠습니까?";

export function stageLinkChangedError() {
  return new SharedDutyError("invalid", "연결할 업무 또는 단계가 변경되었습니다. 대상 단계를 다시 선택해 주세요.", "stageLink");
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

function revision(input: unknown): number {
  return typeof input === "number" && Number.isSafeInteger(input) && input > 0 ? input : malformed();
}

function parseAssignee(input: unknown): Assignee {
  const a = row(input);
  return { id: uuid(a.id), name: string(a.name), team: nullableString(a.team) };
}

function parseWorkType(input: unknown): DutyWorkType {
  if (input === null || input === "primary" || input === "secondary") return input;
  return malformed();
}

function parseRepeat(input: unknown, allowed: boolean): SharedDutyRepeat | undefined {
  if (input === undefined) return undefined;
  if (allowed && (input === "daily" || input === "weekly" || input === "monthly")) return input;
  return malformed();
}

function parseRepeatRule(raw: unknown, repeat: SharedDutyRepeat | undefined, anchor: string | null) {
  if (raw && typeof raw === "object" && !Array.isArray(raw) && !Object.keys(raw).length) return {};
  if (repeatRuleError(repeat, raw, anchor)) return malformed();
  return raw === undefined ? {} : {repeatRule: raw as DutyRepeatRule};
}

function parseDatePlan(input: unknown): SharedDutyDatePlan {
  const value = row(input);
  const startOn = value.startOn === null ? null : civilDate(value.startOn);
  const dueOn = value.dueOn === null ? null : civilDate(value.dueOn);
  if (typeof value.recurring !== "boolean" || startOn && dueOn && startOn > dueOn) return malformed();
  const repeat = parseRepeat(value.repeat, value.recurring && !!(startOn || dueOn));
  return { startOn, dueOn, recurring: value.recurring, ...(repeat ? { repeat } : {}),
    ...parseRepeatRule(value.repeatRule, repeat, dueOn ?? startOn) };
}

function parseStructure(input: unknown): SharedDutyStructure | null {
  if (input === undefined || input === null) return null;
  const snapshot = row(input);
  if (!Array.isArray(snapshot.checklist) || snapshot.checklist.length > structureLimits.checklist) return malformed();
  return {
    section: string(snapshot.section), workType: parseWorkType(snapshot.workType),
    checklist: snapshot.checklist.map(input => {
      const item = row(input);
      const kind = item.childKind;
      if (kind !== undefined && kind !== "band" && kind !== "dot") return malformed();
      return { title: string(item.title), workType: parseWorkType(item.workType),
        ...(kind && { childKind: kind }),
        ...(item.section == null ? {} : { section: string(item.section) }),
        ...(item.schedule === undefined ? {} : { schedule: parseDatePlan(item.schedule) }) };
    }),
  };
}

function parseHistoryValues(input: unknown): DutyDetailsHistoryValues {
  const value = row(input);
  const { childIndex } = value;
  if (childIndex !== null && (typeof childIndex !== "number" || !Number.isInteger(childIndex) || childIndex < 0 || childIndex >= 100)) return malformed();
  return {
    childIndex,
    ...(value.title === undefined ? {} : { title: string(value.title) }),
    ...(value.section === undefined ? {} : { section: nullableString(value.section) }),
    ...(value.workType === undefined ? {} : { workType: parseWorkType(value.workType) }),
    ...(value.dueOn === undefined ? {} : { dueOn: value.dueOn === null ? null : civilDate(value.dueOn) }),
    ...(value.sharedTeam === undefined ? {} : { sharedTeam: nullableString(value.sharedTeam) }),
    ...(value.assigneeId === undefined ? {} : { assigneeId: uuid(value.assigneeId), assigneeName: string(value.assigneeName),
      coAssignees: parseDutyAssignment(value, malformed).coAssignees }),
    ...(value.completedAt === undefined ? {} : { completedAt: value.completedAt === null ? null : timestamp(value.completedAt) }),
    ...(value.metadata === undefined ? {} : { metadata: validDutyMetadata(value.metadata) ? value.metadata : malformed() }),
    ...(value.calendar === undefined ? {} : { calendar: value.calendar === null ? null : parseCalendar(value.calendar,
      value.dueOn == null ? null : civilDate(value.dueOn)) }),
    ...(value.schedule === undefined ? {} : { schedule: parseDatePlan(value.schedule) }),
  };
}

function parseCalendar(input: unknown, dueOn: string | null): SharedDutyCalendarSettings {
  const value = row(input);
  const { startOn, importance, priority, color, recurring, defaultColor, bandScope } = value;
  if ((startOn !== null && !opsDate(startOn)) || (startOn && dueOn && startOn > dueOn) ||
      (importance !== "normal" && importance !== "high" && importance !== "low") ||
      (priority !== undefined && priority !== "normal" && priority !== "high" && priority !== "low") ||
      (color !== null && !validSharedDutyColor(color)) || (defaultColor !== undefined && !validSharedDutyColor(defaultColor)) ||
      (bandScope != null && !isDutyBandScope(bandScope)) || typeof recurring !== "boolean") return malformed();
  const repeat = parseRepeat(value.repeat, recurring && !!(startOn || dueOn));
  const times: Pick<SharedDutyCalendarSettings, "startTime" | "endTime"> = {};
  for (const key of ["startTime","endTime"] as const) {
    const time = value[key];
    if (time === undefined) continue;
    if (time !== null && (typeof time !== "string" || !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time))) return malformed();
    times[key] = time;
  }
  return { startOn, importance, ...(priority === undefined ? {} : {priority}), color, recurring, ...times,
    ...parseRepeatRule(value.repeatRule, repeat, dueOn ?? startOn),
    ...(defaultColor === undefined ? {} : { defaultColor }), ...(bandScope === undefined ? {} : { bandScope }),
    ...(repeat ? { repeat } : {}) };
}

function parseBoardSource(input: unknown, childCount: number): SharedDutyBoardSource {
  const value = row(input);
  const { quickPlacement, childItemIds } = value;
  if (quickPlacement !== undefined && quickPlacement !== true) return malformed();
  if (childItemIds !== undefined && (!Array.isArray(childItemIds) || childItemIds.length !== childCount)) return malformed();
  const linked = value.retrospective === undefined ? undefined : row(value.retrospective);
  return { taskId: string(value.taskId), itemId: nullableString(value.itemId),
    ...(linked ? { retrospective: { title: string(linked.title), domainId: nullableString(linked.domainId) } } : {}),
    ...(quickPlacement ? { quickPlacement } : {}),
    ...(childItemIds ? { childItemIds: childItemIds.map(nullableString) } : {}) };
}

function parseDatePresence(input: unknown, childCount: number): SharedDutyDatePresence[] {
  if (!Array.isArray(input)) return malformed();
  return input.map(item => {
    const { childIndex, date, visible } = row(item);
    if (typeof visible !== "boolean" || childIndex !== null &&
      (typeof childIndex !== "number" || !Number.isInteger(childIndex) || childIndex < 0 || childIndex >= childCount)) {
      return malformed();
    }
    return { childIndex, date: civilDate(date), visible };
  });
}

function parseLinkedDotColors(value: unknown): DutyLinkedDotColor[] {
  if (!Array.isArray(value)) return malformed();
  return value.map(row => {
    if (!row || typeof row !== "object" || !(row.childIndex === null || Number.isInteger(row.childIndex) && row.childIndex >= 0 && row.childIndex < 100)
        || !(row.occurrenceOn === null || opsDate(row.occurrenceOn)) || !(row.color === null || validSharedDutyColor(row.color))) return malformed();
    return { childIndex: row.childIndex, occurrenceOn: row.occurrenceOn, parentId: uuid(row.parentId), color: row.color };
  });
}

function parseDotExpenses(value: unknown): WorkflowDotExpense[] {
  if (!Array.isArray(value)) return malformed();
  return value.map(item => {
    const expense = parseWorkflowDotExpense(item);
    if (!expense) return malformed();
    return { budgetSource: expense.budgetSource, paymentMethod: expense.paymentMethod };
  });
}

function parseTask(input: unknown): SharedDuty {
  const task = row(input);
  const visibility = task.visibility;
  if (visibility !== "private" && visibility !== "team") return malformed();
  if ((task.completedAt === null) !== (task.completedByName === null)) return malformed();
  const structure = parseStructure(task.structure);
  const dueOn = task.dueOn === null ? null : civilDate(task.dueOn);
  let completedSubtasks: SharedDuty["completedSubtasks"];
  if (task.completedSubtasks != null) {
    if (!Array.isArray(task.completedSubtasks) || task.completedSubtasks.length > (structure?.checklist.length ?? 0)) return malformed();
    completedSubtasks = task.completedSubtasks.map(value => {
      const child = row(value);
      const index = child.index;
      if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 || index >= (structure?.checklist.length ?? 0)) return malformed();
      return { index, completedAt: timestamp(child.completedAt), completedByName: string(child.completedByName) };
    });
    if (new Set(completedSubtasks.map(child => child.index)).size !== completedSubtasks.length) return malformed();
  }
  return {
    id: uuid(task.id), title: string(task.title), assigneeId: uuid(task.assigneeId), assigneeName: string(task.assigneeName),
    ...parseDutyAssignment(task, malformed),
    ...(task.personalCompletedAt == null ? {} : { personalCompletedAt: timestamp(task.personalCompletedAt) }),
    ...(task.registrationSource == null ? {} : { registrationSource: parseRegistrationSource(task.registrationSource, malformed) }),
    assignedByName: string(task.assignedByName), assignedAt: timestamp(task.assignedAt),
    ...(typeof task.assignedByMe === "boolean" ? { assignedByMe: task.assignedByMe } : {}),
    dueOn, visibility,
    completedByName: nullableString(task.completedByName), completedAt: task.completedAt === null ? null : timestamp(task.completedAt),
    structure,
    ...(task.boardSource == null ? {} : { boardSource: parseBoardSource(task.boardSource, structure?.checklist.length ?? 0) }),
    ...(task.boardAssociationRevision === undefined ? {} : { boardAssociationRevision: revision(task.boardAssociationRevision) }),
    ...(task.datePresence == null ? {} : { datePresence: parseDatePresence(task.datePresence, structure?.checklist.length ?? 0) }),
    ...(task.ownCheckTimes == null ? {} : { ownCheckTimes: Array.isArray(task.ownCheckTimes)
      ? task.ownCheckTimes.map(timestamp) : malformed() }),
    ...(task.completedOccurrences == null ? {} : { completedOccurrences: Object.fromEntries(
      Object.entries(row(task.completedOccurrences)).map(([date,at]) => [civilDate(date), timestamp(at)])) }),
    ...(task.occurrenceChecks == null ? {} : { occurrenceChecks: Object.fromEntries(
      Object.entries(row(task.occurrenceChecks)).map(([date,items]) => [civilDate(date), Object.fromEntries(
        Object.entries(row(items)).map(([key,at]) => {
          if (!/^(0|[1-9]\d?)$/.test(key) || !structure?.checklist[Number(key)]) return malformed();
          return [Number(key), timestamp(at)];
        }))])) }),
    ...(task.calendar == null ? {} : { calendar: parseCalendar(task.calendar, dueOn) }),
    ...(task.metadata === undefined ? {} : { metadata: validDutyMetadata(task.metadata) ? task.metadata : malformed() }),
    ...(task.dotExpenses === undefined ? {} : { dotExpenses: parseDotExpenses(task.dotExpenses) }),
    ...(task.linkedDotColors === undefined ? {} : { linkedDotColors: parseLinkedDotColors(task.linkedDotColors) }),
    ...(task.purchaseLinked === undefined ? {} : { purchaseLinked: typeof task.purchaseLinked === "boolean" ? task.purchaseLinked : malformed() }),
    ...(task.sharedByStageHelp === undefined ? {} : { sharedByStageHelp: typeof task.sharedByStageHelp === "boolean" ? task.sharedByStageHelp : malformed() }),
    ...(completedSubtasks ? { completedSubtasks } : {}),
    ...(task.revision === undefined ? {} : { revision: revision(task.revision) }),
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
      if (error.message === "staff_duty_stage_link_changed") throw stageLinkChangedError();
      if (error.message === "staff_duty_reference_selection_changed")
        throw new SharedDutyError("invalid", "선택한 참고 자료를 열람할 수 없습니다. 자료를 다시 선택해 주세요.", "referenceFiles");
      if (error.message === "staff_duty_invalid_metadata")
        throw new SharedDutyError("invalid", "주관 팀, 예산과 결제 방식, 금액 또는 메모를 확인해 주세요.");
      if (error.message === "staff_workflow_purchase_expenditure")
        throw new SharedDutyError("invalid", "구매·지출 원장에 연결된 업무는 지출 여부를 변경할 수 없습니다.");
      if (error.code === "23514" && error.message.includes("staff_duty_calendar_time_range"))
        throw new SharedDutyError("invalid", "하루 일정의 종료 시각은 시작 시각보다 이르게 지정할 수 없습니다.");
      if (Object.hasOwn(dutyAssignmentErrors, error.message)) throw new SharedDutyError("invalid", dutyAssignmentErrors[error.message]);
      if (error.message === "staff_duty_assignee_unavailable") {
        throw new SharedDutyError("invalid", "현재 기관에서 업무를 받을 수 있는 직원을 다시 선택해 주세요.");
      }
      if (error.message === "staff_duty_team_unavailable") {
        throw new SharedDutyError("invalid", "현재 담당자의 팀을 확인하지 못했습니다. 담당자를 다시 선택해 주세요.");
      }
      if (error.message === "staff_duty_invalid_structure") {
        throw new SharedDutyError("invalid", "업무분장표의 구분과 세부업무를 확인해 주세요.");
      }
      if (error.message === "staff_duty_section_unavailable") {
        throw new SharedDutyError("invalid", "현재 기관에서 사용할 수 있는 업무 카테고리를 다시 선택해 주세요.");
      }
      if (error.code === "22023" && (error.message === "staff_duty_collaboration_confirmation_required" ||
          error.hint === "staff_duty_collaboration_confirmation_required")) {
        throw new SharedDutyError("invalid", dutyCollaborationDeleteWarning, "collaborationConfirmation");
      }
      if (error.message === "staff_duty_flow_record_in_use") {
        throw new SharedDutyError("invalid", "협조 요청, 인계, 자료 또는 지출 등 연결 기록이 남아 있어 업무 전체를 삭제할 수 없습니다.", "linkedRecords");
      }
      if (error.message === "staff_duty_revision_conflict") {
        throw new SharedDutyError("invalid", "다른 창이나 직원이 먼저 저장했습니다. 최신 업무를 확인한 뒤 다시 수정해 주세요.", "revision");
      }
      if (error.message === "staff_duty_occurrence_unavailable")
        throw new SharedDutyError("invalid", "이 날짜의 반복 일정이 변경되었습니다. 새로고침 후 일정을 다시 확인해 주세요.", "revision");
      if (error.message === "staff_duty_already_completed") {
        throw new SharedDutyError("invalid", "완료된 업무는 내용을 수정하거나 체크 항목을 추가할 수 없습니다.");
      }
      if (error.message === "staff_duty_completion_changed")
        throw new SharedDutyError("invalid", "완료 상태가 바뀌었습니다. 최신 업무를 다시 확인해 주세요.", "revision");
      if (error.message === "staff_duty_reopen_quick_conflict")
        throw new SharedDutyError("invalid", "같은 분장 업무에 진행 중인 빠른 배치가 있습니다. 해당 회차를 완료한 뒤 다시 시도해 주세요.");
      if (error.message === "staff_duty_checklist_full") {
        throw new SharedDutyError("invalid", "체크 항목은 한 업무에 최대 100개까지 추가할 수 있습니다.");
      }
      if (error.message === "staff_duty_subtasks_required") {
        throw new SharedDutyError("invalid", "캘린더에서 남은 체크 항목을 먼저 완료해 주세요.");
      }
      if (error.message === "staff_duty_subtask_completed") {
        throw new SharedDutyError("invalid", "완료한 체크 항목은 수정하거나 삭제할 수 없습니다.");
      }
      if (error.message === "staff_duty_calendar_range_invalid") {
        throw new SharedDutyError("invalid", "시작일은 마감일과 같거나 그보다 앞서야 합니다.");
      }
      if (error.message === "staff_duty_invalid_schedule") {
        throw new SharedDutyError("invalid", "시작일과 마감일을 확인해 주세요.");
      }
      if (error.message === "staff_duty_invalid_calendar") {
        throw new SharedDutyError("invalid", "시작일·중요도·표시 색을 확인해 주세요.");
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
      return { ...(data.trashAvailable === true && { trashAvailable: true }),
        canManage: data.canManage, actorName: string(data.actorName), actorTeam: nullableString(data.actorTeam),
        assignees: data.assignees.map(parseAssignee), tasks: data.tasks.map(parseTask) };
    },
    async checkDeleteCollaboration(id: string, expectedRevision: number): Promise<boolean> {
      const data = await call("portal_staff_duty_delete_check_v1", { p_duty_id: id, p_expected_revision: expectedRevision });
      return typeof data.hasCollaboration === "boolean" ? data.hasCollaboration : malformed();
    },
    async command(command: SharedDutyCommand, requestId: string): Promise<{ id: string }> {
      const normalized = command.op === "create" ? normalizeDutyAssignment(command) : command;
      const args = { p_request_id: requestId, p_command: normalized };
      const data = command.op === "create" && command.linkToStage
        ? await call("portal_staff_duty_create_link_v1", { ...args, p_workflow: false })
        : await call("portal_staff_duty_command_v1", args);
      const resultId = uuid(data.id);
      if (command.op !== "create" && command.id !== resultId) return malformed();
      if ("expectedRevision" in command) revision(data.revision);
      return { id: resultId };
    },
    async detailsHistory(id: string): Promise<DutyDetailsHistoryEntry[]> {
      const data = await call("portal_staff_duty_details_history_v1", { p_duty_id: id });
      if (!Array.isArray(data.entries) || data.entries.length > 20) return malformed();
      return data.entries.map(input => {
        const entry = row(input);
        return { actorName: string(entry.actorName), recordedAt: timestamp(entry.recordedAt), revision: revision(entry.revision),
          before: parseHistoryValues(entry.before), after: parseHistoryValues(entry.after) };
      });
    },
  };
}

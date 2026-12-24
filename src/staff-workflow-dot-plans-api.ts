import { recallSubmission } from "./staff-workflow-recall";
import { createDotAdjustmentCommands, createDotAdjustmentNoticeApi, parseAdjustment, type DotAdjustment } from "./staff-dot-adjustments";
export { createDotAdjustmentNoticeApi, type DotAdjustment, type DotProposal, type DotAdjustmentNotice } from "./staff-dot-adjustments";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dutyDefaultColor } from "./shared-duty-calendar-colors";
import { dutyBudgetBadge, validDutyMetadata, type DutyMetadata } from "./shared-duty-metadata";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { parseWorkflowDotExpense, type WorkflowDotExpense } from "./staff-workflow-dot-expense";
import { createStaffWorkflowFilesApi, parseStaffWorkflowFile, type StaffWorkflowFile } from "./staff-workflow-files-api";
import { array, bool, date, integer, malformed, nullableUuid, record, string, timestamp, uuid } from "./staff-workflow-response";

export type WorkflowDotOccurrenceExpense = WorkflowDotExpense | false | null;

export type WorkflowDotPlan = {
  id: string; caseId: string; dutyId: string; caseTitle: string; stepKey: string; stepTitle: string; dotKey: string; dotTitle: string;
  materialRule?: {perDay:boolean; byOwner:boolean};
  daily?: boolean; occurrenceOn: string | null; startOn: string | null; dueOn: string | null;
  // requesterId is the parent lead used by the existing assignment controls.
  requesterId: string; requesterName: string; assigneeId: string | null; assigneeName: string | null;
  requestedBy?: {id:string; name:string} | null;
  adjustment?: DotAdjustment;
  adjustmentHistory?: DotAdjustment[];
  note: string; response: string; done: boolean; revision: number; canManage: boolean; canWork: boolean;
  checkedWithStage?: boolean;
  ownCompletion?: boolean;
  completedAt?: string | null;
  color: string | null; leadTeam: DutyMetadata["leadTeam"]; budgetBadge: string; metadata: DutyMetadata;
  expense?: WorkflowDotExpense;
  expenseSuppressed?: boolean;
  expenseOverride?: WorkflowDotOccurrenceExpense;
  files: StaffWorkflowFile[]; sharedFiles: StaffWorkflowFile[];
};
export type WorkflowDotPlanInput = Pick<WorkflowDotPlan,
  "caseId" | "stepKey" | "dotKey" | "occurrenceOn" | "startOn" | "dueOn" | "assigneeId" | "note"> & {
  expectedRevision: number; sharedFileIds: string[];
  expenseOverride?: WorkflowDotOccurrenceExpense;
};
export type WorkflowDotPlanDraft = Omit<WorkflowDotPlanInput, "caseId" | "expectedRevision" | "sharedFileIds" | "expenseOverride"> & { daily?: boolean };
export type WorkflowDailyInput = Pick<WorkflowDotPlanInput, "caseId" | "stepKey" | "dotKey" | "assigneeId" | "note" | "expectedRevision"> & { startOn: string; dueOn: string };

function parse(value: unknown): WorkflowDotPlan {
  const v = record(value), caseId = uuid(v.caseId), dutyId = uuid(v.dutyId);
  const metadata = { ...record(v.metadata), amount: null, memo: "" };
  if (!validDutyMetadata(metadata) || caseId !== dutyId) return malformed();
  const expense = v.expense == null ? undefined : parseWorkflowDotExpense(v.expense) ?? malformed();
  const expenseSuppressed = v.expenseSuppressed === undefined ? undefined : bool(v.expenseSuppressed);
  if (expense && expenseSuppressed) return malformed();
  const budgetBadge = expenseSuppressed ? "지출 없음"
    : dutyBudgetBadge(expense ? { ...expense, expenditure: true } : metadata);
  const stepKey = string(v.stepKey), dotKey = string(v.dotKey);
  const rule = v.materialRule == null ? null : record(v.materialRule);
  const sender = v.requestedBy == null ? v.requestedBy : record(v.requestedBy);
  const parseFile = (entry: unknown) => {
    const file = parseStaffWorkflowFile(entry, caseId);
    if (file.stepKey !== stepKey || file.dotKey !== dotKey || file.kind !== "material" || file.originalFileId) return malformed();
    return file;
  };
  return {
    id: uuid(v.id), caseId, dutyId, caseTitle: string(v.caseTitle), stepKey, stepTitle: string(v.stepTitle), dotKey, dotTitle: string(v.dotTitle),
    ...(rule && {materialRule:{perDay:bool(rule.perDay),byOwner:bool(rule.byOwner)}}),
    ...(v.daily === true && {daily:true}), occurrenceOn: date(v.occurrenceOn), startOn: date(v.startOn), dueOn: date(v.dueOn),
    ...(v.adjustment == null ? {} : { adjustment: parseAdjustment(v.adjustment) }),
    ...(v.adjustmentHistory == null ? {} : { adjustmentHistory: array(v.adjustmentHistory).map(parseAdjustment) }),
    requesterId: uuid(v.requesterId), requesterName: string(v.requesterName), assigneeId: nullableUuid(v.assigneeId),
    ...(sender !== undefined && {requestedBy:sender === null ? null : {id:uuid(sender.id),name:string(sender.name)}}),
    assigneeName: v.assigneeName === null ? null : string(v.assigneeName), note: string(v.note), response: string(v.response),
    done: bool(v.done), revision: integer(v.revision, 1, Number.MAX_SAFE_INTEGER), canManage: bool(v.canManage), canWork: bool(v.canWork),
    ...(v.completedAt == null ? {} : { completedAt: timestamp(v.completedAt) }),
    ...(v.checkedWithStage === undefined ? {} : { checkedWithStage: bool(v.checkedWithStage) }),
    ...(v.ownCompletion === undefined ? {} : { ownCompletion: bool(v.ownCompletion) }),
    color: v.color == null ? dutyDefaultColor(dutyId) : string(v.color), leadTeam: metadata.leadTeam, budgetBadge,
    ...(expense ? { expense } : {}),
    ...(expenseSuppressed === undefined ? {} : { expenseSuppressed }),
    ...(v.expenseOverride === undefined ? {} : { expenseOverride: v.expenseOverride === false || v.expenseOverride === null
      ? v.expenseOverride : parseWorkflowDotExpense(v.expenseOverride) ?? malformed() }),
    metadata, files: array(v.files).map(parseFile), sharedFiles: array(v.sharedFiles).map(parseFile),
  };
}

export function createWorkflowDotPlansApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean,
  call: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>) {
  const files = createStaffWorkflowFilesApi(client, scope, active);
  async function list(mode: "mine" | "calendar" | "case" | "one", caseId: string | null = null, id: string | null = null) {
    const rows: WorkflowDotPlan[] = [];
    let after: string | null = null;
    for (;;) {
      const result = await call("portal_staff_workflow_dot_plans_v1", { p_mode: mode, p_case_id: caseId, p_plan_id: id, p_after: after });
      const page = array(result.rows).map(parse);
      if (page.length > 100 || page.some((r, i) => (caseId && r.caseId !== caseId) || (id && r.id !== id)
        || r.id <= (i ? page[i - 1].id : after ?? ""))) return malformed();
      rows.push(...page);
      if (page.length < 100) return rows;
      after = page[page.length - 1].id;
    }
  }
  async function get(id: string) {
    const rows = await list("one", null, uuid(id));
    if (!rows.length) throw new SharedDutyError("access", "협조 배정 또는 업무 권한이 변경되어 이 점 업무를 열 수 없습니다.");
    return rows.length === 1 ? rows[0] : malformed();
  }
  async function command(cmd: Record<string, unknown>) {
    const request = await reserveScopedDutyRequest(scope, "hwasun.staff-dot-plan.v1.", cmd);
    const response = await call("portal_staff_workflow_dot_plan_command_v1", { p_request_id: request.id, p_command: cmd });
    const id = uuid(response.id);
    if (cmd.id && cmd.id !== id) return malformed();
    request.release();
    return { id };
  }
  const identity = (p: WorkflowDotPlan) => ({ id: p.id, expectedRevision: p.revision });
  return {
    access: files.access,
    ...createDotAdjustmentCommands(scope,call),
    ...createDotAdjustmentNoticeApi(client,scope,active),
    byCase: (id: string) => list("case", uuid(id)), calendar: () => list("calendar"), mine: () => list("mine"), get,
    saveDaily: (input: WorkflowDailyInput) => command({ ...input, op: "saveDaily" }),
    save: (input: WorkflowDotPlanInput) => command({ ...input, op: "save" }),
    setDone: (plan: WorkflowDotPlan, done: boolean) => command({ op: "setDone", ...identity(plan), done }),
    setStageDone: (caseId: string, stepKey: string, occurrenceOn: string, expectedRevision: number,
      plans: readonly WorkflowDotPlan[], done: boolean) => command({
      op: "setStageDone", caseId, stepKey, occurrenceOn, expectedRevision, done,
      revisions: Object.fromEntries(plans.map(plan => [plan.id, plan.revision])),
    }),
    cancel: (plan: WorkflowDotPlan) => command({ op: "cancel", ...identity(plan) }),
    recall: (plan: WorkflowDotPlan, fileId: string | null) =>
      recallSubmission(scope, call, "dot", plan.id, plan.revision, plan.files, fileId),
    respond: (plan: WorkflowDotPlan, response: string) => command({ op: "respond", ...identity(plan), response }),
    reschedule: (plan: WorkflowDotPlan, startOn: string | null, dueOn: string | null) => command({ op: "reschedule", ...identity(plan), startOn, dueOn }),
    upload: (plan: WorkflowDotPlan, file: File) => files.upload(plan.caseId, "material", file, crypto.randomUUID(), plan.stepKey, plan.dotKey, null, plan.id),
    download: (plan: WorkflowDotPlan, file: StaffWorkflowFile) => files.downloadStageHelp(file, async () => {
      const fresh = await get(plan.id);
      if (![...fresh.files, ...fresh.sharedFiles].some(f => f.id === file.id && f.caseId === file.caseId && f.sha256 === file.sha256 && f.size === file.size))
        throw new SharedDutyError("access", "이 점 업무 자료의 열람 권한이 변경되었습니다.");
    }),
  };
}

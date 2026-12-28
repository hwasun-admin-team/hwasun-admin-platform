import { dutyBandPalette, dutyBandScopeForTeam, dutyLeadTeamForBandScope } from "./shared-duty-calendar-colors";
import type { DutyBandScope } from "./shared-staff-duty-api";
import { emptyDutyMetadata } from "./shared-duty-metadata";
import { opsDate } from "./operations-model";
import { dutyDateAdd } from "./staff-duty-progress";
import { dutyDatePlan } from "./shared-duty-calendar-layout";
import { workflowSectionKey, type WorkflowCaseSummary } from "./staff-workflow-model";
import type { CalendarQuickCategory, CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import { defaultSharedDutyCalendar, type SharedDuty, type SharedDutyCommand } from "./shared-staff-duty-api";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";

type Create = Extract<SharedDutyCommand, { op: "create" }>;

// A band is a display choice, never a visibility grant. Recheck the actor
// when submitting, even if the review has been open through a roster refresh.
export function copyOwner(source: SharedDuty | undefined, actorTeam?:string | null, manager=false) {
  const original = source?.calendar?.bandScope ?? dutyBandScopeForTeam(source?.metadata?.leadTeam) ?? "personal";
  const allowed:DutyBandScope[] = ["personal"];
  const own = dutyBandScopeForTeam(actorTeam);
  if (manager) allowed.push("administration","education","institution");
  else if (own) allowed.push(own);
  const fallback = !allowed.includes(original);
  return { allowed, fallback, scope: fallback ? "personal" as const : original };
}

// Copy only the schedule's presentation. Never spread a duty or a stored calendar into a new command.
export function personalCopy(task: CalendarQuickTask, source: SharedDuty | undefined, actorId: string, date: string, scope: DutyBandScope = "personal") {
  const calendar = source?.calendar;
  const original = calendar?.bandScope ?? dutyBandScopeForTeam(source?.metadata?.leadTeam);
  const teamColor = original && original !== "personal" && calendar?.color === dutyBandPalette[original].color;
  const bandScope = task.childIndex === undefined ? scope : "personal";
  const time = task.childIndex === undefined ? calendar : undefined;
  const plan = source && dutyDatePlan(source, task.childIndex);
  const days = task.shape === "bar" && plan?.startOn && plan.dueOn
    ? (Date.parse(plan.dueOn) - Date.parse(plan.startOn)) / 86_400_000 : 0;
  const start = days > 0 ? dutyDateAdd(date, -days) : null;
  return {
    op: "create", title: task.title, assigneeId: actorId, dueOn: date, visibility: "private",
    structure: { section: task.category, workType: task.workType ?? null, checklist: [] },
    calendar: {
      ...defaultSharedDutyCalendar, importance: task.shape === "bar" ? "high" : "low", priority: calendar?.priority ?? "normal",
      bandScope, startOn: start && opsDate(start) ? start : null,
      color: bandScope !== "personal" ? dutyBandPalette[bandScope].color : teamColor ? null : calendar?.color ?? null,
      ...(time?.startTime || time?.endTime ? { startTime: time.startTime, endTime: time.endTime } : {}),
    },
  } satisfies Create;
}

// A whole favorite retains checklist definitions, never the old completion
// ledger, recurrence, board identities, people or date exceptions.
export function favoriteChecklist(source: SharedDuty | undefined, date: string) {
  const offset = date && source?.dueOn && opsDate(date) && opsDate(source.dueOn)
    ? (Date.parse(date) - Date.parse(source.dueOn)) / 86_400_000 : null;
  const shift = (day: string | null) => {
    if (!day || offset === null) return null;
    const value = dutyDateAdd(day, offset);
    return opsDate(value) ? value : null;
  };
  return (source?.structure?.checklist ?? []).map(({title, workType, childKind, section, schedule}) => {
    const dueOn = shift(schedule?.dueOn ?? null);
    return {title, workType, ...(section && {section}), ...(childKind && {childKind}),
      ...(dueOn && {schedule:{dueOn, startOn:shift(schedule?.startOn ?? null), recurring:false}})};
  });
}

export function favoriteMetadata(source: SharedDuty | undefined, actor: string, scope: DutyBandScope = "personal", withMemo = true) {
  const leadTeam = dutyLeadTeamForBandScope(scope);
  if (!source?.metadata) return leadTeam ? {...emptyDutyMetadata,leadTeam} : undefined;
  const own = source.assigneeId === actor && source.assignedByMe !== false;
  const {expenditure,budgetSource,paymentMethod,amount,memo} = source.metadata;
  return {expenditure,budgetSource,paymentMethod,amount,leadTeam,memo:own && withMemo ? memo : ""};
}

// Group once for the rail. Keep board identities, repeats and owners separate
// even if a title happens to match. A hidden source is never suggested.
export function calendarCopyIndex(groups: readonly CalendarQuickCategory[],
  workflows: ReadonlyMap<string, WorkflowCaseSummary>, byId: ReadonlyMap<string, SharedDuty>, hidden?:ReadonlySet<string>) {
  function key(item:CalendarQuickTask) {
    if (item.kind!=="existing" || item.childIndex!==undefined || !item.parentId ||
        item.favoriteSource!=="mine" || !item.own || hidden?.has(item.id)) return;
    const source=byId.get(item.parentId);
    if (!source || source.assignedByMe===false) return;
    return JSON.stringify([source.assigneeId, item.boardKey, item.shape, item.repeat,
      workflowSectionKey(item.category),workflowSectionKey(item.title)]);
  }
  const grouped = new Map<string, CalendarQuickTask[]>();
  for (const group of groups) for (const item of group.tasks) {
    if (!item.parentId || !workflows.has(item.parentId)) continue;
    const id = key(item);
    if (!id) continue;
    const rows = grouped.get(id) ?? [];
    rows.push(item);
    grouped.set(id,rows);
  }
  for (const rows of grouped.values()) rows.sort((a,b)=>(b.activityAt ?? "").localeCompare(a.activityAt ?? ""));
  return (item:CalendarQuickTask) => grouped.get(key(item) ?? "") ?? [];
}

export type CopiedDuty = { sourceId: string; id: string; title: string; date: string; actorId: string; projectId: string; hasTimeline?: boolean };
export type PreviousRequest = {
  key: string; stepKey: string; stepTitle: string; dotTitle?: string;
  recipientId: string; name: string; note: string; material?: string; assignment?: boolean;
};

// Only the original sender can start a new request from their own instructions.
// Do not retain incoming answers, attachments, alert ids, message threads or origin links.
export function previousRequests(sourceId: string, actorId: string, requests: readonly StageHelpRequest[], plans: readonly WorkflowDotPlan[]) {
  const items: PreviousRequest[] = [];
  for (const row of requests) {
    if (row.caseId !== sourceId || row.senderId !== actorId || row.recipientId === actorId) continue;
    items.push({ key: "request:" + row.id, stepKey: row.stepKey, stepTitle: row.stepTitle, dotTitle: row.dotTitle ?? undefined,
      recipientId: row.recipientId, name: row.recipientName, note: row.note, material: row.material ?? undefined });
  }
  for (const plan of plans) {
    if (plan.caseId !== sourceId || plan.requesterId !== actorId || !plan.assigneeId || plan.assigneeId === actorId) continue;
    items.push({ key: "plan:" + plan.id, stepKey: plan.stepKey, stepTitle: plan.stepTitle, dotTitle: plan.dotTitle,
      recipientId: plan.assigneeId, name: plan.assigneeName || "이전 담당자", note: plan.note, assignment: true });
  }
  return items;
}

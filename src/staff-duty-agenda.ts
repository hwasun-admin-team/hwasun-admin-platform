import { validateDutyPlan, type DutyPlan, type DutyWorkType } from "./staff-duty-model";
import { dutyDateAdd, dutyWorkDatesLabel, listDutyOccurrences } from "./staff-duty-progress";

export type DutyAgendaDays = 7 | 14 | 30;
export type DutyAgendaState = "overdue" | "scheduled" | "in-progress" | "upcoming" | "unscheduled";
export type DutyAgendaEntry = {
  /** Stable execution identity: current occurrence key plus immutable child ID. */
  key: string;
  occurrenceKey: string;
  taskId: string;
  taskTitle: string;
  itemId: string | null;
  title: string;
  roleId: string;
  roleTitle: string;
  domainId: string | null;
  workType: DutyWorkType;
  workDates: string[];
  /** Actual dates in the next 7/14/30 days; never another execution count. */
  upcomingDates: string[];
  windowDates: string[];
  nextWorkDate: string | null;
  dueDate: string | null;
  cycleDueDate: string | null;
  visibleFrom: string;
  canComplete: boolean;
  done: boolean;
  changedAt: string | null;
  inheritsSchedule: boolean;
  scheduleLabel: string;
  scheduledOnReferenceDate: boolean;
  state: DutyAgendaState;
};
export type DutyAgenda = {
  planYear: number;
  referenceDate: string;
  horizonDays: DutyAgendaDays;
  from: string;
  to: string;
  overdue: DutyAgendaEntry[];
  selected: DutyAgendaEntry[];
  upcoming: DutyAgendaEntry[];
  unscheduled: DutyAgendaEntry[];
};
export type DutyAgendaOptions = {
  roleId: string;
  referenceDate: string;
  horizonDays?: DutyAgendaDays;
  /** Show checked selected-date/undated units for reopening, never as alerts. */
  includeCompleted?: boolean;
};

const rank = (type: DutyWorkType) => type === "primary" ? 0 : type === "secondary" ? 2 : 1;
function compareEntries(a: DutyAgendaEntry, b: DutyAgendaEntry): number {
  const aDate = a.state === "overdue" ? a.dueDate : a.nextWorkDate ?? a.dueDate;
  const bDate = b.state === "overdue" ? b.dueDate : b.nextWorkDate ?? b.dueDate;
  return (aDate ?? "9999-12-31").localeCompare(bDate ?? "9999-12-31") || rank(a.workType) - rank(b.workType)
    || a.title.localeCompare(b.title, "ko-KR") || a.key.localeCompare(b.key);
}

/**
 * Pure view of the plan's real execution units. It does not read the clock or
 * assign dates, alter cycle/history identity, or authenticate the selected role.
 * The future window excludes the selected day and includes exactly N days.
 */
export function buildDutyAgenda(input: DutyPlan, options: DutyAgendaOptions): DutyAgenda {
  const plan = validateDutyPlan(input), { referenceDate, roleId } = options;
  dutyDateAdd(referenceDate, 0);
  if (referenceDate < "2000-01-01" || referenceDate > "2200-12-31") throw new Error("업무 기준일은 2000~2200년의 날짜로 선택해 주세요.");
  const horizonDays = options.horizonDays ?? 7;
  if (horizonDays !== 7 && horizonDays !== 14 && horizonDays !== 30) throw new Error("예정 업무 기간은 7일·14일·30일 중 선택해 주세요.");
  if (!plan.roles.some(role => role.id === roleId)) throw new Error("현재 업무분장표의 직책을 선택해 주세요.");
  const from = dutyDateAdd(referenceDate, 1), to = dutyDateAdd(referenceDate, horizonDays);
  const agenda: DutyAgenda = { planYear: plan.year, referenceDate, horizonDays, from, to, overdue: [], selected: [], upcoming: [], unscheduled: [] };
  const tasks = new Map(plan.tasks.map(task => [task.id, task]));
  const occurrences = listDutyOccurrences(plan, `${plan.year}-01-01`, `${plan.year}-12-31`);
  for (const occurrence of occurrences) {
    if (occurrence.roleId !== roleId) continue;
    const task = tasks.get(occurrence.taskId)!;
    // Children replace their parent's execution unit, including inherited dates.
    const units = occurrence.checklist.length ? occurrence.checklist.map(item => ({
      itemId: item.id, title: item.title, dueDate: item.dueDate, visibleFrom: item.visibleFrom,
      workDates: item.workDates, workType: item.workType, done: item.done, changedAt: item.changedAt,
    })) : [{ itemId: null, title: occurrence.taskTitle, dueDate: occurrence.dueDate, visibleFrom: occurrence.visibleFrom,
      workDates: occurrence.workDates, workType: occurrence.workType, done: occurrence.done, changedAt: occurrence.changedAt }];
    for (const unit of units) {
      const workDates = [...unit.workDates].sort(), upcomingDates = workDates.filter(date => date >= from && date <= to);
      const scheduledOnReferenceDate = workDates.includes(referenceDate);
      let group: "overdue" | "selected" | "upcoming" | "unscheduled", state: DutyAgendaState;
      if (!workDates.length && unit.dueDate === null) {
        if (unit.done && !options.includeCompleted) continue;
        group = "unscheduled"; state = "unscheduled";
      } else if (unit.dueDate !== null && unit.dueDate < referenceDate) {
        if (unit.done) continue;
        group = "overdue"; state = "overdue";
      } else if (scheduledOnReferenceDate) {
        if (unit.done && !options.includeCompleted) continue;
        group = "selected"; state = "scheduled";
      } else if (!unit.done && workDates.length && workDates[0] < referenceDate && unit.dueDate !== null && unit.dueDate >= referenceDate) {
        group = "selected"; state = "in-progress";
      } else if (!unit.done && upcomingDates.length) {
        group = "upcoming"; state = "upcoming";
      } else continue;
      const child = unit.itemId === null ? null : task.checklist.find(item => item.id === unit.itemId)!;
      const schedule = child?.schedule ?? task.schedule;
      const extraDates = child?.schedule ? child.extraDates : [...(task.extraDates ?? []), ...(child?.extraDates ?? [])];
      agenda[group].push({ key: JSON.stringify([occurrence.key, unit.itemId]), occurrenceKey: occurrence.key,
        taskId: task.id, taskTitle: task.title, itemId: unit.itemId, title: unit.title,
        roleId: occurrence.roleId, roleTitle: occurrence.roleTitle, domainId: occurrence.domainId, workType: unit.workType,
        workDates, upcomingDates, windowDates: workDates.filter(date => date >= referenceDate && date <= to),
        nextWorkDate: workDates.find(date => date >= referenceDate) ?? null,
        dueDate: unit.dueDate, cycleDueDate: occurrence.dueDate, visibleFrom: unit.visibleFrom,
        canComplete: unit.visibleFrom <= referenceDate, done: unit.done, changedAt: unit.changedAt,
        inheritsSchedule: child !== null && child.schedule === null, scheduleLabel: dutyWorkDatesLabel(schedule, workDates, extraDates),
        scheduledOnReferenceDate, state });
    }
  }
  for (const group of [agenda.overdue, agenda.selected, agenda.upcoming, agenda.unscheduled]) group.sort(compareEntries);
  return agenda;
}

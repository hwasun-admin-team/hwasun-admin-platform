import { seoulToday } from "./directory-presentation";
import { validateDutyPlan, validateDutySchedule, type DutyPlan, type DutyProgressEvent, type DutySchedule, type DutyTask, type DutyWorkType } from "./staff-duty-model";

export type DutyChecklistOccurrence = {
  id: string; title: string; workType: DutyWorkType; dueDate: string | null;
  visibleFrom: string; workDates: string[]; done: boolean; changedAt: string | null;
};
export type DutyOccurrence = {
  key: string; taskId: string; roleId: string; scheduleVersion: number; periodKey: string;
  dueDate: string | null; visibleFrom: string; done: boolean; changedAt: string | null;
  taskTitle: string; roleTitle: string; workType: DutyWorkType; domainId: string | null;
  scheduleLabel: string; workDates: string[]; checklist: DutyChecklistOccurrence[];
  completedCount: number; totalCount: number;
};
const dayMs = 86_400_000;
function dateValue(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("업무 날짜를 확인해 주세요.");
  const time = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) throw new Error("업무 날짜를 확인해 주세요.");
  return time;
}
export function dutyDateAdd(date: string, days: number): string {
  if (!Number.isSafeInteger(days)) throw new Error("업무 날짜 간격을 확인해 주세요.");
  return new Date(dateValue(date) + days * dayMs).toISOString().slice(0, 10);
}
export function dutyWeekRange(date: string): { from: string; to: string } {
  const from = dutyDateAdd(date, -((new Date(dateValue(date)).getUTCDay() || 7) - 1));
  return { from, to: dutyDateAdd(from, 6) };
}
export function dutyScheduleLabel(value: DutySchedule): string {
  const schedule = validateDutySchedule(value);
  if (schedule.kind === "none") return schedule.dueDate ? `한 번 · ${schedule.dueDate} 마감` : "상시 업무";
  if (schedule.kind === "dates") return `이번만 · ${schedule.dates.join(" · ")}`;
  if (schedule.kind === "daily") return schedule.weekdaysOnly ? "평일마다" : "매일";
  if (schedule.kind === "weekly") return `매주 ${schedule.weekdays.map(day => ["", "월", "화", "수", "목", "금", "토", "일"][day]).join("·")}요일`;
  return `매월 ${schedule.days.join("·")}일 · 없는 날짜는 월말`;
}
export function dutyOccurrenceKey(taskId: string, roleId: string, scheduleVersion: number, periodKey: string): string {
  return JSON.stringify([taskId, roleId, scheduleVersion, periodKey]);
}

type Period = { dates: string[]; standing: boolean };
/** Reconstructed v3 grouping: one weekly/monthly/explicit-dates instance. */
function periods(schedule: DutySchedule, year: number): Map<string, Period> {
  const result = new Map<string, Period>(), start = `${year}-01-01`, end = `${year}-12-31`;
  const add = (key: string, date: string | null) => {
    const value = result.get(key) ?? { dates: [], standing: date === null };
    if (date !== null && date >= start && date <= end && !value.dates.includes(date)) value.dates.push(date);
    if (date === null || value.dates.length) result.set(key, value);
  };
  if (schedule.kind === "none") {
    if (schedule.dueDate === null) add(`${year}:standing`, null);
    else add(schedule.dueDate, schedule.dueDate);
    return result;
  }
  if (schedule.kind === "dates") {
    for (const date of schedule.dates) add(`${year}:dates`, date);
    return result;
  }
  for (let time = dateValue(start); time <= dateValue(end); time += dayMs) {
    const date = new Date(time), label = date.toISOString().slice(0, 10), weekday = date.getUTCDay() || 7;
    if (label < schedule.startDate || schedule.endDate !== null && label > schedule.endDate) continue;
    if (schedule.kind === "daily") {
      if (!schedule.weekdaysOnly || weekday <= 5) add(label, label);
    } else if (schedule.kind === "weekly") {
      if (schedule.weekdays.includes(weekday)) add(dutyWeekRange(label).from, label);
    } else {
      const monthDays = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      if (schedule.days.some(day => Math.min(day, monthDays) === date.getUTCDate())) add(label.slice(0, 7), label);
    }
  }
  return result;
}
function visibility(schedule: DutySchedule, dates: string[], year: number): string {
  const first = dates[0] ?? `${year}-01-01`;
  return schedule.kind === "weekly" || schedule.kind === "monthly" ? dutyDateAdd(first, -1) : first;
}
function latestEvent(plan: DutyPlan, task: DutyTask, periodKey: string, dueDate: string | null, itemId: string | null): DutyProgressEvent | undefined {
  const matches = plan.progress.filter(event => event.taskId === task.id && event.roleId === task.roleId
    && event.scheduleVersion === task.scheduleVersion && (event.checklistItemId ?? null) === itemId
    && (event.periodKey === periodKey || itemId === null && (task.schedule.kind === "weekly" || task.schedule.kind === "monthly") && dueDate !== null && event.periodKey === dueDate));
  // Append order is the local operation order; wall-clock labels can be equal.
  return matches.at(-1);
}

export function listDutyOccurrences(input: DutyPlan, from: string, to: string): DutyOccurrence[] {
  dateValue(from); dateValue(to);
  if (from > to || dateValue(to) - dateValue(from) > 366 * dayMs) throw new Error("업무 조회 기간은 1년 안으로 선택해 주세요.");
  const plan = validateDutyPlan(input), yearStart = `${plan.year}-01-01`, yearEnd = `${plan.year}-12-31`;
  if (to < yearStart || from > yearEnd) return [];
  const result: DutyOccurrence[] = [];
  for (const task of plan.tasks) {
    if (!task.roleId) continue;
    const parent = periods(task.schedule, plan.year);
    const children = task.checklist.map(item => ({ item, schedule: item.schedule ?? task.schedule, periods: periods(item.schedule ?? task.schedule, plan.year) }));
    const keys = new Set([...parent.keys(), ...children.flatMap(child => [...child.periods.keys()])]);
    for (const periodKey of keys) {
      const workDates = [...new Set([...(parent.get(periodKey)?.dates ?? []), ...children.flatMap(child => child.periods.get(periodKey)?.dates ?? [])])].sort();
      const dueDate = workDates.at(-1) ?? null;
      if (workDates.length && !workDates.some(date => date >= from && date <= to) && !(dueDate! >= from && dueDate! <= to)) continue;
      const checklist: DutyChecklistOccurrence[] = children.filter(child => child.periods.has(periodKey)).map(child => {
        const dates = [...child.periods.get(periodKey)!.dates].sort(), itemDue = dates.at(-1) ?? null;
        const event = latestEvent(plan, task, periodKey, dueDate, child.item.id);
        return { id: child.item.id, title: child.item.title, workType: child.item.workType ?? task.workType, workDates: dates,
          dueDate: itemDue, visibleFrom: visibility(child.schedule, dates, plan.year), done: event?.done ?? false, changedAt: event?.at ?? null };
      });
      // A parent with detail items is a grouping, never a replacement execution
      // unit when every explicitly bounded child is inactive in this cycle.
      if (task.checklist.length && !checklist.length) continue;
      const event = latestEvent(plan, task, periodKey, dueDate, null);
      const completedCount = checklist.length ? checklist.filter(item => item.done).length : event?.done ? 1 : 0;
      const totalCount = checklist.length || 1;
      result.push({ key: dutyOccurrenceKey(task.id, task.roleId, task.scheduleVersion, periodKey), taskId: task.id, roleId: task.roleId,
        scheduleVersion: task.scheduleVersion, periodKey, dueDate, workDates, visibleFrom: visibility(task.schedule, workDates, plan.year),
        done: completedCount === totalCount, changedAt: checklist.length ? checklist.map(item => item.changedAt).filter((value): value is string => value !== null).sort().at(-1) ?? null : event?.at ?? null,
        taskTitle: task.title, roleTitle: plan.roles.find(role => role.id === task.roleId)!.title, workType: task.workType, domainId: task.domainId,
        scheduleLabel: dutyScheduleLabel(!parent.has(periodKey) && children.some(child => child.periods.has(periodKey) && child.schedule.kind === "dates") ? { kind: "dates", dates: workDates } : task.schedule), checklist, completedCount, totalCount });
    }
  }
  return result.sort((a, b) => (a.dueDate ?? yearStart).localeCompare(b.dueDate ?? yearStart) || a.roleId.localeCompare(b.roleId) || a.taskId.localeCompare(b.taskId));
}

function commandContext(input: DutyPlan, key: string, done: boolean, byRoleId: string, atISO: string, referenceDate?: string) {
  const plan = validateDutyPlan(input);
  if (typeof done !== "boolean") throw new Error("완료 상태를 확인해 주세요.");
  let identity: unknown;
  try { identity = JSON.parse(key); } catch { throw new Error("처리할 업무 회차를 찾지 못했습니다."); }
  if (!Array.isArray(identity) || identity.length !== 4) throw new Error("처리할 업무 회차를 확인해 주세요.");
  const [taskId, roleId, scheduleVersion] = identity;
  const task = plan.tasks.find(task => task.id === taskId);
  if (!task || !task.roleId || task.roleId !== roleId || task.scheduleVersion !== scheduleVersion) throw new Error("업무 배정이나 반복 설정이 변경됐습니다. 최신 업무 현황을 확인해 주세요.");
  if (roleId !== byRoleId) throw new Error("선택한 직책에 배정된 업무만 완료 처리할 수 있습니다.");
  const occurrence = listDutyOccurrences(plan, `${plan.year}-01-01`, `${plan.year}-12-31`).find(item => item.key === key);
  if (!occurrence) throw new Error("현재 반복 설정에 없는 업무 회차입니다.");
  const reference = referenceDate ?? seoulToday(new Date(atISO)); dateValue(reference);
  if (reference < occurrence.visibleFrom) throw new Error("아직 표시일이 되지 않은 예정 업무입니다. 업무 표시일부터 체크할 수 있습니다.");
  return { plan, task, occurrence, reference, atISO };
}
function record(context: ReturnType<typeof commandContext>, done: boolean, byRoleId: string, item?: DutyChecklistOccurrence): DutyPlan {
  const { plan, task, occurrence, reference, atISO } = context;
  const event: DutyProgressEvent = { id: crypto.randomUUID(), taskId: task.id, roleId: occurrence.roleId, scheduleVersion: task.scheduleVersion,
    periodKey: occurrence.periodKey, dueDate: occurrence.dueDate, referenceDate: reference, done, at: atISO, byRoleId,
    taskTitle: task.title, roleTitle: occurrence.roleTitle, checklistItemId: item?.id ?? null, ...(item ? { checklistItemTitle: item.title } : {}) };
  // The model validates timestamp syntax and calendar dates before any return.
  return validateDutyPlan({ ...plan, progress: [...plan.progress, event] });
}
export function toggleDutyOccurrence(input: DutyPlan, key: string, done: boolean, byRoleId: string, atISO: string, referenceDate?: string): DutyPlan {
  const context = commandContext(input, key, done, byRoleId, atISO, referenceDate);
  if (context.occurrence.done === done) return context.plan;
  if (context.occurrence.checklist.length) throw new Error("세부 업무의 완료 체크를 각각 처리해 주세요.");
  return record(context, done, byRoleId);
}
export function toggleDutyChecklistItem(input: DutyPlan, key: string, itemId: string, done: boolean, byRoleId: string, atISO: string, referenceDate?: string): DutyPlan {
  const context = commandContext(input, key, done, byRoleId, atISO, referenceDate), item = context.occurrence.checklist.find(item => item.id === itemId);
  if (!item) throw new Error("처리할 세부 업무를 찾지 못했습니다.");
  if (context.reference < item.visibleFrom) throw new Error("세부 업무 표시일부터 체크할 수 있습니다.");
  if (item.done === done) return context.plan;
  return record(context, done, byRoleId, item);
}

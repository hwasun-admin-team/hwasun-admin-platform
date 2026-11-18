import { dutyCycleTiming } from "./staff-duty-card-timing";
import { seoulToday } from "./directory-presentation";
import { effectiveDutyDateOverrides, effectiveDutyWorkType, validateDutyPlan, validateDutySchedule, type DutyChecklistItem, type DutyPlan, type DutyHandoff, type DutyProgressEvent, type DutySchedule, type DutyTask, type DutyWorkType } from "./staff-duty-model";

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
/** Describe the current cycle, including workdays that only apply this time. */
export function dutyWorkDatesLabel(schedule: DutySchedule, workDates: string[], extraDates?: string[]): string {
  const extras = extraDates ? workDates.filter(date => extraDates.includes(date)) : [];
  if (!extras.length) return dutyScheduleLabel(schedule);
  const once = dutyScheduleLabel({ kind: "dates", dates: extras });
  return extras.length === workDates.length ? once : `${dutyScheduleLabel(schedule)} · ${once}`;
}
export function dutyOccurrenceKey(taskId: string, roleId: string, scheduleVersion: number, periodKey: string): string {
  return JSON.stringify([taskId, roleId, scheduleVersion, periodKey]);
}

export function periodKeyForDate(schedule: DutySchedule, date: string): string {
  if (schedule.kind === "weekly") return dutyWeekRange(date).from;
  if (schedule.kind === "monthly") return date.slice(0, 7);
  if (schedule.kind === "dates") return `${date.slice(0, 4)}:dates`;
  return date;
}

/** The recurring rule alone, before individually added workdays. */
export function isDutyScheduledDate(schedule: DutySchedule, date: string): boolean {
  if (schedule.kind === "none") return schedule.dueDate === date;
  if (schedule.kind === "dates") return schedule.dates.includes(date);
  if (date < schedule.startDate || schedule.endDate !== null && date > schedule.endDate) return false;
  const workday = new Date(`${date}T00:00:00Z`);
  const weekday = workday.getUTCDay() || 7;
  if (schedule.kind === "daily") return !schedule.weekdaysOnly || weekday <= 5;
  if (schedule.kind === "weekly") return schedule.weekdays.includes(weekday);
  const monthEnd = new Date(Date.UTC(workday.getUTCFullYear(), workday.getUTCMonth() + 1, 0)).getUTCDate();
  return schedule.days.some(day => Math.min(day, monthEnd) === workday.getUTCDate());
}

/** Each extra date belongs to its actual cycle without recurring in later cycles. */
export function isDutyWorkDate(task: DutyTask, date: string, item?: DutyChecklistItem | null): boolean {
  const { extra, excluded } = effectiveDutyDateOverrides(task, item);
  return !excluded.has(date) && (extra.includes(date) || isDutyScheduledDate(item?.schedule ?? task.schedule, date));
}

function periods(schedule: DutySchedule, year: number, overrides: ReturnType<typeof effectiveDutyDateOverrides>): Map<string, string[]> {
  const result = new Map<string, string[]>(), start = `${year}-01-01`, end = `${year}-12-31`;
  const add = (date: string) => {
    if (date < start || date > end || overrides.excluded.has(date)) return;
    const key = periodKeyForDate(schedule, date), dates = result.get(key) ?? [];
    if (!dates.includes(date)) dates.push(date);
    result.set(key, dates);
  };
  if (schedule.kind === "none") {
    if (schedule.dueDate === null) result.set(`${year}:standing`, []);
    else add(schedule.dueDate);
  } else if (schedule.kind === "dates") {
    schedule.dates.forEach(add);
  } else {
    for (let time = dateValue(start); time <= dateValue(end); time += dayMs) {
      const date = new Date(time).toISOString().slice(0, 10);
      if (isDutyScheduledDate(schedule, date)) add(date);
    }
  }
  overrides.extra.forEach(add);
  return result;
}
function visibility(schedule: DutySchedule, dates: string[], year: number): string {
  const first = dates[0] ?? `${year}-01-01`;
  return schedule.kind === "weekly" || schedule.kind === "monthly" ? dutyDateAdd(first, -1) : first;
}
function latestEvent(plan: DutyPlan, task: DutyTask, periodKey: string, workDates: string[], itemId: string | null): DutyProgressEvent | undefined {
  const matches = plan.progress.filter(event => event.taskId === task.id && event.roleId === task.roleId
    && event.scheduleVersion === task.scheduleVersion && (event.checklistItemId ?? null) === itemId
    && (event.periodKey === periodKey || itemId === null && (task.schedule.kind === "weekly" || task.schedule.kind === "monthly") && event.periodKey === event.dueDate && workDates.includes(event.periodKey)));
  // Append order is the local operation order; wall-clock labels can be equal.
  return matches.at(-1);
}

export function listDutyOccurrences(input: DutyPlan, from: string, to: string, options: { includePlacedGroups?: boolean } = {}): DutyOccurrence[] {
  dateValue(from); dateValue(to);
  if (from > to || dateValue(to) - dateValue(from) > 366 * dayMs) throw new Error("업무 조회 기간은 1년 안으로 선택해 주세요.");
  const plan = validateDutyPlan(input), yearStart = `${plan.year}-01-01`, yearEnd = `${plan.year}-12-31`;
  if (to < yearStart || from > yearEnd) return [];
  const result: DutyOccurrence[] = [];
  for (const task of plan.tasks) {
    if (!task.roleId) continue;
    const parent = periods(task.schedule, plan.year, effectiveDutyDateOverrides(task));
    const children = task.checklist.map(item => {
      const schedule = item.schedule ?? task.schedule;
      const childPeriods = item.schedule === null && !item.extraDates?.length && !item.excludedDates?.length ? parent : periods(schedule, plan.year, effectiveDutyDateOverrides(task, item));
      return { item, schedule, periods: childPeriods };
    });
    const keys = new Set([...parent.keys(), ...children.flatMap(child => [...child.periods.keys()])]);
    for (const periodKey of keys) {
      const activeChildren = children.filter(child => child.periods.has(periodKey));
      const groupOnly = task.checklist.length > 0 && !activeChildren.length;
      if (groupOnly && !options.includePlacedGroups) continue;
      const parentDates = parent.get(periodKey) ?? [];
      // A directly placed category remains visible without manufacturing a
      // checklist entry when all its children have their own workdays.
      const workDates = groupOnly
        ? parentDates.filter(date => task.schedule.kind === "dates" || task.extraDates?.includes(date)).sort()
        : [...new Set([...parentDates, ...activeChildren.flatMap(child => child.periods.get(periodKey)!)])].sort();
      if (groupOnly && !workDates.length) continue;
      const dueDate = workDates.at(-1) ?? null;
      if (workDates.length && !workDates.some(date => date >= from && date <= to) && !(dueDate! >= from && dueDate! <= to)) continue;
      const checklist: DutyChecklistOccurrence[] = activeChildren.map(child => {
        const dates = [...child.periods.get(periodKey)!].sort(), itemDue = dates.at(-1) ?? null;
        const event = latestEvent(plan, task, periodKey, workDates, child.item.id);
        return { id: child.item.id, title: child.item.title, workType: effectiveDutyWorkType(task, child.item), workDates: dates,
          dueDate: itemDue, visibleFrom: visibility(child.schedule, dates, plan.year), done: event?.done ?? false, changedAt: event?.at ?? null };
      });
      const event = groupOnly ? undefined : latestEvent(plan, task, periodKey, workDates, null);
      const completedCount = checklist.length ? checklist.filter(item => item.done).length : event?.done ? 1 : 0;
      const totalCount = groupOnly ? 0 : checklist.length || 1;
      const childOnlyDates = !parent.has(periodKey) && activeChildren.some(child => child.schedule.kind === "dates");
      const scheduleLabel = childOnlyDates ? dutyScheduleLabel({ kind: "dates", dates: workDates })
        : dutyWorkDatesLabel(task.schedule, workDates, [...(task.extraDates ?? []), ...activeChildren.flatMap(child => child.item.extraDates ?? [])]);
      result.push({ key: dutyOccurrenceKey(task.id, task.roleId, task.scheduleVersion, periodKey), taskId: task.id, roleId: task.roleId,
        scheduleVersion: task.scheduleVersion, periodKey, dueDate, workDates, visibleFrom: visibility(task.schedule, workDates, plan.year),
        done: totalCount > 0 && completedCount === totalCount, changedAt: checklist.length ? checklist.map(item => item.changedAt).filter((value): value is string => value !== null).sort().at(-1) ?? null : event?.at ?? null,
        taskTitle: task.title, roleTitle: plan.roles.find(role => role.id === task.roleId)!.title, workType: task.workType, domainId: task.domainId,
        scheduleLabel, checklist, completedCount, totalCount });
    }
  }
  return result.sort((a, b) => (a.dueDate ?? yearStart).localeCompare(b.dueDate ?? yearStart) || a.roleId.localeCompare(b.roleId) || a.taskId.localeCompare(b.taskId));
}

/** Only actual executable leaves can be covered. Explicit standing work has its own period key. */
export function dutyHandoffLeaf(occurrence: DutyOccurrence, itemId: string | null, start: string, end: string) {
  const unit = itemId === null ? occurrence.checklist.length || !occurrence.totalCount ? undefined : occurrence
    : occurrence.checklist.find(item => item.id === itemId);
  if (!unit) return;
  if (unit.workDates.length ? unit.workDates.some(date => date >= start && date <= end) : occurrence.periodKey.endsWith(":standing")) return unit;
}

export function matchesDutyHandoffDates(row: DutyHandoff, workDates: readonly string[], dueDate: string | null) {
  return row.dueDate === dueDate && row.workDates.length === workDates.length &&
    workDates.every((date, index) => date === row.workDates[index]);
}

export function currentHandoffLeaf(plan: DutyPlan, row: DutyHandoff, occurrence: DutyOccurrence | undefined) {
  const task = plan.tasks.find(task => task.id === row.taskId);
  const unit = !row.assignmentEnded && occurrence?.key === row.occurrenceKey && task?.roleId === row.ownerRoleId
    ? dutyHandoffLeaf(occurrence, row.itemId, row.startDate, row.endDate) : undefined;
  const due = task && unit ? dutyCycleTiming(task, row.itemId, unit.workDates, unit.dueDate)?.dueDate ?? null : null;
  if (!unit || !matchesDutyHandoffDates(row, unit.workDates, due)) throw new Error("담당이나 회차의 작업일이 변경됐습니다. 현재 업무에서 다시 인계를 제안해 주세요.");
  return unit;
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
function record(context: ReturnType<typeof commandContext>, done: boolean, byRoleId: string, item?: DutyChecklistOccurrence, handoffId?: string): DutyPlan {
  const { plan, task, occurrence, reference, atISO } = context;
  const event: DutyProgressEvent = { id: crypto.randomUUID(), taskId: task.id, roleId: occurrence.roleId, scheduleVersion: task.scheduleVersion,
    periodKey: occurrence.periodKey, dueDate: occurrence.dueDate, referenceDate: reference, done, at: atISO, byRoleId,
    taskTitle: task.title, roleTitle: occurrence.roleTitle, checklistItemId: item?.id ?? null, ...(item ? { checklistItemTitle: item.title } : {}), ...(handoffId ? { handoffId } : {}) };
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


/** Append a delegate's action to the owner's existing leaf and cycle. */
export function toggleDutyHandoffCompletion(input: DutyPlan, handoffId: string, done: boolean, deputyRoleId: string, at: string, referenceDate?: string): DutyPlan {
  const plan = validateDutyPlan(input), row = plan.handoffs?.find(entry => entry.id === handoffId);
  if (!row || row.status !== "approved" || row.deputyRoleId !== deputyRoleId || !plan.roles.some(role => role.id === deputyRoleId)) {
    throw new Error("승인된 인계의 대체 직책만 완료를 처리할 수 있습니다.");
  }
  const reference = referenceDate ?? seoulToday(new Date(at));
  if (reference < row.startDate || reference > row.endDate) throw new Error("휴가 기간 안에서 대체 업무를 처리할 수 있습니다.");
  const context = commandContext(plan, row.occurrenceKey, done, row.ownerRoleId, at, reference);
  const leaf = currentHandoffLeaf(context.plan, row, context.occurrence);
  if (reference < leaf.visibleFrom) throw new Error("아직 해당 업무의 완료 표시일이 되지 않았습니다.");
  if (leaf.done === done) return context.plan;
  const recent = latestEvent(context.plan, context.task, context.occurrence.periodKey, context.occurrence.workDates, row.itemId);
  if (!done && (recent?.handoffId !== row.id || !recent.done || recent.byRoleId !== deputyRoleId)) throw new Error("이 인계에서 직접 완료한 기록만 되돌릴 수 있습니다.");
  if (recent && Date.parse(at) < Date.parse(recent.at)) throw new Error("최근 처리 기록 이후 시각으로 다시 확인해 주세요.");
  const confirmed = context.plan.handoffs!.find(entry => entry.id === handoffId)!;
  confirmed.acknowledgedAt ??= at;
  const item = row.itemId === null ? undefined : context.occurrence.checklist.find(item => item.id === row.itemId);
  return record(context, done, deputyRoleId, item, row.id);
}

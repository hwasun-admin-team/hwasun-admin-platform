import { dutyOccurrenceKey, isDutyScheduledDate, isDutyWorkDate, listDutyOccurrences, periodKeyForDate, type DutyOccurrence } from "./staff-duty-progress";
import { dutyCycleTiming } from "./staff-duty-card-timing";
import { dutyChecklistScheduleAllowed, effectiveDutyDateOverrides, validateDutyPlan, validateDutySchedule, type DutyChecklistItem, type DutyPlan, type DutySchedule, type DutyTask } from "./staff-duty-model";

export type CalendarKind = "weekly" | "monthly" | "dates";
function supportedKind(schedule: DutySchedule): CalendarKind | null {
  return schedule.kind === "weekly" || schedule.kind === "monthly" || schedule.kind === "dates" ? schedule.kind : null;
}
/** Existing repeat pattern available when the user explicitly chooses to extend it. */
export function resolveDutyPlacementKind(input: DutyPlan, taskId: string, checklistItemId?: string): CalendarKind {
  const plan = validateDutyPlan(input), task = selectedTask(plan, taskId);
  const item = checklistItemId === undefined ? null : task.checklist.find(item => item.id === checklistItemId);
  if (checklistItemId !== undefined && !item) throw new Error("배치할 세부 업무를 찾지 못했습니다.");
  return item?.schedule && supportedKind(item.schedule) || supportedKind(task.schedule) || "dates";
}
function selectedTask(plan: DutyPlan, taskId: string): DutyTask {
  const task = plan.tasks.find(task => task.id === taskId);
  if (!task) throw new Error("수정할 업무를 찾지 못했습니다.");
  return task;
}
function calendarDate(plan: DutyPlan, value: string): string {
  const date = validateDutySchedule({ kind: "dates", dates: [value] });
  if (date.kind !== "dates" || Number(value.slice(0, 4)) !== plan.year) throw new Error("계획 연도 안의 날짜를 선택해 주세요.");
  return date.dates[0];
}
function nextVersion(plan: DutyPlan, task: DutyTask) {
  task.scheduleVersion = 1 + Math.max(task.scheduleVersion, ...plan.progress.filter(event => event.taskId === task.id).map(event => event.scheduleVersion));
  if (!Number.isSafeInteger(task.scheduleVersion)) throw new Error("반복 설정 버전을 확인해 주세요.");
}
// Adding workdays keeps a cycle's identity; changing its recurrence definition
// creates a version so old completion cannot certify a new definition.
function shapeChanged(a: DutySchedule, b: DutySchedule): boolean {
  if (a.kind !== b.kind) return true;
  if (a.kind === "none" && b.kind === "none") return a.dueDate !== b.dueDate;
  if (a.kind === "dates" && b.kind === "dates") return false;
  if ("startDate" in a && "startDate" in b) return a.startDate !== b.startDate || a.endDate !== b.endDate || a.kind === "daily" && b.kind === "daily" && a.weekdaysOnly !== b.weekdaysOnly;
  return false;
}
// Once the new repeat rule supplies a date, it needs no separate override.
function removeNewlyRepeatedDates(target: DutyTask | DutyChecklistItem, before: DutySchedule, next: DutySchedule) {
  if (!target.extraDates) return;
  target.extraDates = target.extraDates.filter(date => isDutyScheduledDate(before, date) || !isDutyScheduledDate(next, date));
}
export function setDutySchedule(input: DutyPlan, taskId: string, schedule: DutySchedule): DutyPlan {
  const plan = validateDutyPlan(input), task = selectedTask(plan, taskId), checked = validateDutySchedule(schedule);
  if (JSON.stringify(task.schedule) === JSON.stringify(checked)) return plan;
  if (shapeChanged(task.schedule, checked)) nextVersion(plan, task);
  removeNewlyRepeatedDates(task, task.schedule, checked);
  for (const item of task.checklist) {
    const before = item.schedule ?? task.schedule;
    if (!dutyChecklistScheduleAllowed(checked, item.schedule)) item.schedule = null;
    if (item.schedule === null) removeNewlyRepeatedDates(item, before, checked);
  }
  task.schedule = checked;
  return validateDutyPlan(plan);
}
function firstSchedule(plan: DutyPlan, date: string, kind: CalendarKind): DutySchedule {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  const startDate = `${plan.year}-01-01`, endDate = null;
  if (kind === "weekly") return { kind, startDate, endDate, weekdays: [weekday] };
  if (kind === "monthly") return { kind, startDate, endDate, days: [Number(date.slice(8))] };
  return { kind, dates: [date] };
}
function addDate(plan: DutyPlan, schedule: DutySchedule, date: string, kind: CalendarKind): DutySchedule {
  if (schedule.kind === "none" && schedule.dueDate !== null && kind === "dates") return { kind: "dates", dates: [...new Set([schedule.dueDate, date])].sort() };
  if (schedule.kind !== kind) return firstSchedule(plan, date, kind);
  if (schedule.kind === "weekly" || schedule.kind === "monthly") {
    if (date < schedule.startDate || schedule.endDate !== null && date > schedule.endDate) throw new Error("선택 날짜가 반복 시작일·종료일 밖입니다. 고급 설정에서 반복 기간을 먼저 변경해 주세요.");
  }
  if (schedule.kind === "weekly") return { ...schedule, weekdays: [...new Set([...schedule.weekdays, new Date(`${date}T00:00:00Z`).getUTCDay() || 7])].sort((a, b) => a - b) };
  if (schedule.kind === "monthly") return { ...schedule, days: [...new Set([...schedule.days, Number(date.slice(8))])].sort((a, b) => a - b) };
  if (schedule.kind === "dates") return { ...schedule, dates: [...new Set([...schedule.dates, date])].sort() };
  throw new Error("지원하는 달력 반복 방식을 선택해 주세요.");
}
export function placeDutyOnDate(input: DutyPlan, taskId: string, value: string, repeatKind: CalendarKind, checklistItemId?: string): DutyPlan {
  const plan = validateDutyPlan(input), date = calendarDate(plan, value), task = selectedTask(plan, taskId);
  if (!["weekly", "monthly", "dates"].includes(repeatKind)) throw new Error("반복 방식을 먼저 선택해 주세요.");
  const item = checklistItemId === undefined ? null : task.checklist.find(item => item.id === checklistItemId);
  if (checklistItemId !== undefined && !item) throw new Error("배치할 세부 업무를 찾지 못했습니다.");
  const effective = item?.schedule ?? task.schedule;
  const target = item ?? task;
  if (repeatKind === "dates") {
    const excluded = target.excludedDates?.includes(date);
    if (excluded) target.excludedDates = target.excludedDates!.filter(value => value !== date);
    if (effectiveDutyDateOverrides(task, item).extra.includes(date)) return validateDutyPlan(plan);
    if (isDutyWorkDate(task, date, item)) {
      // A parent rule can match a day on which all independent children are
      // inactive. Keep an explicitly placed marker when there is no bar yet.
      if (item || !task.checklist.length || task.checklist.some(child => child.schedule === null)) return excluded ? validateDutyPlan(plan) : plan;
      const shown = listDutyOccurrences(plan, date, date, { includePlacedGroups: true });
      if (shown.some(occurrence => occurrence.taskId === taskId && occurrence.workDates.includes(date))) return plan;
      target.extraDates = [...(target.extraDates ?? []), date].sort();
      return validateDutyPlan(plan);
    }
    const inheritsDatedSchedule = item?.schedule === null && (effective.kind === "dates" || effective.kind === "none" && effective.dueDate !== null);
    if (effective.kind === "weekly" || effective.kind === "monthly" || effective.kind === "daily" || inheritsDatedSchedule) {
      target.extraDates = [...(target.extraDates ?? []), date].sort();
      return validateDutyPlan(plan);
    }
  } else if (item && task.schedule.kind !== repeatKind) {
    throw new Error("세부 업무는 상위 업무와 같은 반복 방식을 선택해 주세요.");
  }
  const extendsInheritedRule = item?.schedule === null && (repeatKind === "weekly" || repeatKind === "monthly");
  if (extendsInheritedRule && isDutyScheduledDate(effective, date)) return plan;
  const previous = extendsInheritedRule ? task.schedule : target.schedule;
  const next = previous === null ? firstSchedule(plan, date, repeatKind) : addDate(plan, previous, date, repeatKind);
  if (extendsInheritedRule) {
    const overrides = effectiveDutyDateOverrides(task, item);
    item.extraDates = overrides.extra.sort();
    item.excludedDates = [...overrides.excluded].sort();
  }
  if (repeatKind !== "dates") {
    removeNewlyRepeatedDates(target, effective, next);
    if (!item) for (const child of task.checklist) {
      if (child.schedule === null) removeNewlyRepeatedDates(child, effective, next);
    }
  }
  if (item) item.schedule = next;
  else {
    // Standing/single-date -> explicit-dates has a different period identity.
    // Keeping this task version preserves independently dated child completion.
    if (shapeChanged(task.schedule, next) && !(task.schedule.kind === "none" && next.kind === "dates")) nextVersion(plan, task);
    if (task.schedule.kind !== next.kind) for (const child of task.checklist) {
      if (!dutyChecklistScheduleAllowed(next, child.schedule)) child.schedule = null;
    }
    task.schedule = next;
  }
  return validateDutyPlan(plan);
}
/** Parents and children remove only their own supplemental dates. */
export function canRemoveDutyDate(task: DutyTask, date: string, itemId?: string): boolean {
  const item = task.checklist.find(child => child.id === itemId);
  if (itemId !== undefined && !item || !isDutyWorkDate(task, date, item)) return false;
  const target = item ?? task;
  if (target.extraDates?.includes(date)) return true;
  const schedule = item?.schedule ?? task.schedule;
  return (schedule.kind === "weekly" || schedule.kind === "monthly" || schedule.kind === "dates") && isDutyScheduledDate(schedule, date);
}
export function removeDutyFromDate(input: DutyPlan, taskId: string, value: string, checklistItemId?: string): DutyPlan {
  const plan = validateDutyPlan(input), date = calendarDate(plan, value), task = selectedTask(plan, taskId);
  const item = checklistItemId === undefined ? null : task.checklist.find(item => item.id === checklistItemId);
  if (checklistItemId !== undefined && !item) throw new Error("날짜를 해제할 세부 업무를 찾지 못했습니다.");
  const target = item ?? task;
  if (target.extraDates?.includes(date)) {
    target.extraDates = target.extraDates.filter(day => day !== date);
    return validateDutyPlan(plan);
  }
  if (!canRemoveDutyDate(task, date, checklistItemId)) throw new Error("선택한 업무의 일정에서 직접 지정한 작업일을 확인해 주세요.");
  const schedule = item?.schedule ?? task.schedule;
  let next: DutySchedule;
  if (schedule.kind === "weekly") {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
    next = { ...schedule, weekdays: schedule.weekdays.filter(day => day !== weekday) };
  } else if (schedule.kind === "monthly") {
    const actual = new Date(`${date}T00:00:00Z`), monthDays = new Date(Date.UTC(actual.getUTCFullYear(), actual.getUTCMonth() + 1, 0)).getUTCDate();
    next = { ...schedule, days: schedule.days.filter(day => Math.min(day, monthDays) !== actual.getUTCDate()) };
  } else if (schedule.kind === "dates") next = { ...schedule, dates: schedule.dates.filter(day => day !== date) };
  else throw new Error("이 업무의 날짜는 고급 반복 설정에서 변경해 주세요.");
  if (next.kind === "weekly" && !next.weekdays.length || next.kind === "monthly" && !next.days.length || next.kind === "dates" && !next.dates.length) throw new Error("마지막 날짜는 여기서 해제할 수 없습니다. 고급 설정에서 반복 없음으로 전환해 주세요.");
  if (item) item.schedule = next; else task.schedule = next;
  return validateDutyPlan(plan);
}

function taskOccurrences(plan: DutyPlan, task: DutyTask) {
  const records = { ...plan, tasks: [task], instructions: [], tips: [], progress: plan.progress.filter(event => event.taskId === task.id),
    handoffs: plan.handoffs?.filter(row => row.taskId === task.id) };
  return listDutyOccurrences(records, `${plan.year}-01-01`, `${plan.year}-12-31`, { includePlacedGroups: true });
}

/** Protect the actual leaf whose workdays/deadline were completed or handed off. */
function protectedDates(plan: DutyPlan, task: DutyTask, occurrences: DutyOccurrence[]) {
  const active = new Set((plan.handoffs ?? []).filter(row => row.taskId === task.id && !row.assignmentEnded && row.status !== "rejected")
    .map(row => JSON.stringify([row.occurrenceKey, row.itemId])));
  const saved = new Map<string, string>();
  for (const cycle of occurrences) {
    const remember = (itemId: string | null, unit: Pick<DutyOccurrence, "done" | "workDates" | "dueDate">) => {
      const key = JSON.stringify([cycle.key, itemId]);
      if (unit.done || active.has(key)) saved.set(key, JSON.stringify([unit.workDates, dutyCycleTiming(task, itemId, unit.workDates, unit.dueDate)]));
    };
    if (!task.checklist.length) remember(null, cycle);
    for (const item of cycle.checklist) remember(item.id, item);
  }
  return saved;
}

function moveOneWorkday(task: DutyTask, item: DutyChecklistItem | undefined, from: string, to: string) {
  const target = item ?? task, effective = item?.schedule ?? task.schedule;
  if (effective.kind === "none" && effective.dueDate === from) {
    // An inherited single deadline needs its own date, while sibling deadlines stay put.
    const { extra, excluded } = effectiveDutyDateOverrides(task, item);
    target.schedule = { kind: "none", dueDate: to };
    target.extraDates = extra.filter(date => date !== from && date !== to);
    target.excludedDates = [...excluded].filter(date => date !== from && date !== to);
    return;
  }
  target.extraDates = target.extraDates?.filter(date => date !== from);
  target.excludedDates = target.excludedDates?.filter(date => date !== to);
  if (target.schedule?.kind === "dates" && target.schedule.dates.includes(from)) {
    target.schedule = { kind: "dates", dates: [...new Set(target.schedule.dates.map(date => date === from ? to : date))].sort() };
    return;
  }
  if (isDutyWorkDate(task, from, item)) target.excludedDates = [...(target.excludedDates ?? []), from].sort();
  if (!isDutyWorkDate(task, to, item)) target.extraDates = [...(target.extraDates ?? []), to].sort();
}

/** Move one visible date; repeat patterns and event identities stay intact. */
export function moveDutyWorkDate(input: DutyPlan, taskId: string, fromDate: string, toDate: string, checklistItemId?: string, expectedOccurrenceKey?: string): DutyPlan {
  const plan = validateDutyPlan(input), task = selectedTask(plan, taskId);
  const from = calendarDate(plan, fromDate), to = calendarDate(plan, toDate);
  const item = checklistItemId === undefined ? undefined : task.checklist.find(child => child.id === checklistItemId);
  if (checklistItemId !== undefined && !item || !task.roleId || !isDutyWorkDate(task, from, item)) throw new Error("원래 날짜에 이 업무가 없습니다. 캘린더에서 최신 일정을 확인해 주세요.");
  const period = periodKeyForDate(item?.schedule ?? task.schedule, from);
  const key = dutyOccurrenceKey(task.id, task.roleId, task.scheduleVersion, period);
  if (expectedOccurrenceKey !== undefined && key !== expectedOccurrenceKey) throw new Error("업무 배정이나 회차가 변경됐습니다. 캘린더에서 최신 일정을 확인해 주세요.");
  const original = taskOccurrences(plan, task);
  const matches = original.some(cycle => cycle.key === key &&
    (item ? cycle.checklist.find(child => child.id === item.id)?.workDates : cycle.workDates)?.includes(from));
  if (!matches) throw new Error("업무 배정이나 회차가 변경됐습니다. 캘린더에서 최신 일정을 확인해 주세요.");
  if (from === to) return plan;
  if (isDutyWorkDate(task, to, item)) throw new Error("선택한 날짜에 이미 같은 업무가 있습니다. 다른 날짜를 선택해 주세요.");
  const before = protectedDates(plan, task, original);
  moveOneWorkday(task, item, from, to);
  const after = protectedDates(plan, task, taskOccurrences(plan, task));
  if (before.size !== after.size || [...before].some(([key, value]) => after.get(key) !== value)) {
    throw new Error("완료 기록 또는 진행 중인 인계의 작업일·마감일이 달라져 이 날짜를 이동할 수 없습니다.");
  }
  return validateDutyPlan(plan);
}

export function addDutyChecklistItem(input: DutyPlan, taskId: string, title: string): DutyPlan {
  const plan = validateDutyPlan(input), task = selectedTask(plan, taskId);
  if (typeof title !== "string" || !title.trim()) throw new Error("세부 업무 이름을 입력해 주세요.");
  task.checklist.push({ id: `item-${crypto.randomUUID()}`, title: title.trim(), workType: null, schedule: null });
  return validateDutyPlan(plan);
}
export function setDutyChecklistSchedule(input: DutyPlan, taskId: string, itemId: string, schedule: DutySchedule | null): DutyPlan {
  const plan = validateDutyPlan(input), task = selectedTask(plan, taskId), item = task.checklist.find(item => item.id === itemId);
  if (!item) throw new Error("수정할 세부 업무를 찾지 못했습니다.");
  const checked = schedule === null ? null : validateDutySchedule(schedule);
  if (!dutyChecklistScheduleAllowed(task.schedule, checked)) throw new Error("세부 업무는 상위 반복 방식을 따릅니다. 상시·일 단위 업무 아래에서는 이번만 날짜를 따로 지정할 수 있습니다.");
  if (checked === null) { delete item.extraDates; delete item.excludedDates; }
  else removeNewlyRepeatedDates(item, item.schedule ?? task.schedule, checked);
  if (JSON.stringify(item.schedule) === JSON.stringify(checked)) return validateDutyPlan(plan);
  const startsOwnDates = checked?.kind === "dates" && (task.schedule.kind === "none" || task.schedule.kind === "daily");
  if (shapeChanged(item.schedule ?? task.schedule, checked ?? task.schedule) && !startsOwnDates) nextVersion(plan, task);
  item.schedule = checked;
  return validateDutyPlan(plan);
}
export function issueDutyInstruction(input: DutyPlan, taskId: string, toRoleId: string, byRoleId: string, message: string, at: string): DutyPlan {
  const plan = validateDutyPlan(input), task = selectedTask(plan, taskId);
  const from = plan.roles.find(role => role.id === byRoleId), to = plan.roles.find(role => role.id === toRoleId);
  if (!from || !to) throw new Error("현재 업무분장표의 지시·수신 직책을 선택해 주세요.");
  if (typeof message !== "string" || !message.trim()) throw new Error("업무 지시 내용을 입력해 주세요.");
  task.roleId = toRoleId;
  plan.instructions.push({ id: `instruction-${crypto.randomUUID()}`, taskId, byRoleId, byRoleTitle: from.title, toRoleId, at, message: message.trim(), scheduleVersion: task.scheduleVersion });
  return validateDutyPlan(plan);
}

export function acknowledgeDutyInstruction(input: DutyPlan, id: string, recipientRoleId: string, at: string): DutyPlan {
  const plan = validateDutyPlan(input);
  const instruction = plan.instructions.find(entry => entry.id === id && entry.toRoleId === recipientRoleId);
  if (!instruction) throw new Error("이 직책에 전달된 업무 지시를 선택해 주세요.");
  if (!instruction.acknowledgedAt) instruction.acknowledgedAt = at;
  return validateDutyPlan(plan);
}

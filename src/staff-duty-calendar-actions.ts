import { dutyChecklistScheduleAllowed, validateDutyPlan, validateDutySchedule, type DutyPlan, type DutySchedule, type DutyTask } from "./staff-duty-model";

export type CalendarKind = "weekly" | "monthly" | "dates";
function supportedKind(schedule: DutySchedule): CalendarKind | null {
  return schedule.kind === "weekly" || schedule.kind === "monthly" || schedule.kind === "dates" ? schedule.kind : null;
}
/** Same automatic choice for native drag and the keyboard date action. */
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
export function setDutySchedule(input: DutyPlan, taskId: string, schedule: DutySchedule): DutyPlan {
  const plan = validateDutyPlan(input), task = selectedTask(plan, taskId), checked = validateDutySchedule(schedule);
  if (JSON.stringify(task.schedule) === JSON.stringify(checked)) return plan;
  if (shapeChanged(task.schedule, checked)) nextVersion(plan, task);
  if (task.schedule.kind !== checked.kind) for (const item of task.checklist) {
    if (!dutyChecklistScheduleAllowed(checked, item.schedule)) item.schedule = null;
  }
  task.schedule = checked;
  return validateDutyPlan(plan);
}
function firstSchedule(plan: DutyPlan, date: string, kind: CalendarKind, template?: DutySchedule): DutySchedule {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  const startDate = template && (template.kind === "weekly" || template.kind === "monthly") ? template.startDate : `${plan.year}-01-01`;
  const endDate = template && (template.kind === "weekly" || template.kind === "monthly") ? template.endDate : null;
  if ((kind === "weekly" || kind === "monthly") && (date < startDate || endDate !== null && date > endDate)) throw new Error("선택 날짜가 반복 시작일·종료일 밖입니다. 고급 설정에서 반복 기간을 먼저 변경해 주세요.");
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
  if (item && task.schedule.kind !== repeatKind && !(repeatKind === "dates" && (task.schedule.kind === "none" || task.schedule.kind === "daily"))) throw new Error("세부 업무는 상위 업무와 같은 반복 방식을 선택해 주세요.");
  if (!item && task.schedule.kind === "none" && task.schedule.dueDate === date && repeatKind === "dates") return plan;
  if (!item && task.schedule.kind === "daily" && repeatKind === "dates") {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
    if (date >= task.schedule.startDate && (task.schedule.endDate === null || date <= task.schedule.endDate) && (!task.schedule.weekdaysOnly || weekday <= 5)) return plan;
    throw new Error("매일·평일 반복은 그대로 유지됩니다. 다른 날짜는 업무 설정에서 반복 일정을 직접 변경해 주세요.");
  }
  const previous = item ? item.schedule : task.schedule;
  // A child's first placement sets its own dates; further placements append.
  const next = previous === null ? firstSchedule(plan, date, repeatKind, task.schedule) : addDate(plan, previous, date, repeatKind);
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
export function removeDutyFromDate(input: DutyPlan, taskId: string, value: string, checklistItemId?: string): DutyPlan {
  const plan = validateDutyPlan(input), date = calendarDate(plan, value), task = selectedTask(plan, taskId);
  const item = checklistItemId === undefined ? null : task.checklist.find(item => item.id === checklistItemId);
  if (checklistItemId !== undefined && !item) throw new Error("날짜를 해제할 세부 업무를 찾지 못했습니다.");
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
  if (JSON.stringify(item.schedule) === JSON.stringify(checked)) return plan;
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
  plan.instructions.push({ id: `instruction-${crypto.randomUUID()}`, taskId, byRoleId, byRoleTitle: from.title, toRoleId, at, message: message.trim() });
  return validateDutyPlan(plan);
}

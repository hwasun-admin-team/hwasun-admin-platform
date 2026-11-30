import { groups } from "./administration-catalog";
import { seoulToday } from "./directory-presentation";
import type { DutyProgressEvent, DutySchedule, DutyWorkType } from "./staff-duty-progress-types";
export type { DutyProgressEvent, DutySchedule, DutyWorkType } from "./staff-duty-progress-types";

/** An editable planning document. These labels never grant account permissions. */
export type DutyRole = { id: string; title: string; subtitle: string };
export type DutyDomain = { id: string; title: string; menuKey: string | null };
export type DutyOrigin = {
  kind: "hwp" | "site" | "manual";
  title: string;
  role: string;
  detail?: string;
};
export type DutyTask = {
  id: string;
  title: string;
  domainId: string | null;
  roleId: string | null;
  origin: DutyOrigin;
  workType: DutyWorkType;
  schedule: DutySchedule;
  scheduleVersion: number;
  extraDates?: string[];
  excludedDates?: string[];
  checklist: DutyChecklistItem[];
};
export type DutyChecklistItem = { id: string; title: string; workType: DutyWorkType; schedule: DutySchedule | null; extraDates?: string[]; excludedDates?: string[] };
/** A child's explicit addition may restore a day excluded on its parent. */
export function effectiveDutyDateOverrides(task: DutyTask, item?: DutyChecklistItem | null) {
  const own = item ?? task, inherits = item?.schedule === null;
  const excluded = new Set([...(own.excludedDates ?? []), ...(inherits ? (task.excludedDates ?? []).filter(date => !own.extraDates?.includes(date)) : [])]);
  const extra = [...new Set([...(own.extraDates ?? []), ...(inherits ? task.extraDates ?? [] : [])])].filter(date => !excluded.has(date));
  return { extra, excluded };
}
export function effectiveDutyWorkType(task: Pick<DutyTask, "workType">, item?: Pick<DutyChecklistItem, "workType"> | null): DutyWorkType {
  return item?.workType ?? task.workType;
}

export type DutyInstruction = { id: string; taskId: string; byRoleId: string; byRoleTitle: string; toRoleId: string; at: string; message: string; acknowledgedAt?: string; scheduleVersion?: number };
export type DutyHandoff = {
  id: string; occurrenceKey: string; taskId: string; itemId: string | null;
  taskTitle: string; itemTitle: string | null;
  ownerRoleId: string; ownerRoleTitle: string; deputyRoleId: string; deputyRoleTitle: string;
  startDate: string; endDate: string; workDates: string[]; dueDate: string | null;
  instructions: string; proposedAt: string; status: "pending" | "approved" | "rejected";
  reviewedByRoleId: string | null; reviewedAt: string | null; acknowledgedAt: string | null;
  assignmentEnded?: true;
};
export function isDutyHandoffManager(roleId: string): boolean {
  return roleId === "director" || roleId === "administration-lead" || roleId === "administration";
}
export const DUTY_TIP_MAX_LENGTH = 500;
export type DutyTip = {
  taskId: string; itemId: string | null; authorRoleId: string; authorRoleTitle: string;
  text: string; createdAt: string; updatedAt: string;
};
export type DutyPlan = {
  version: 3 | 4 | 5 | 6;
  year: number;
  roles: DutyRole[];
  domains: DutyDomain[];
  tasks: DutyTask[];
  progress: DutyProgressEvent[];
  instructions: DutyInstruction[];
  handoffs?: DutyHandoff[];
  tips?: DutyTip[];
};

const limits = { roles: 5, domains: 40, tasks: 2000 } as const;
const workGroups = groups.filter(group => group.section === "work" && group.key !== "dashboard");
const menuKeys = new Set(workGroups.map(group => group.key));

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} 형식을 확인해 주세요.`);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, max: number, empty = false): string {
  if (typeof value !== "string") throw new Error(`${label}은 글자로 입력해 주세요.`);
  const result = value.trim();
  if ((!empty && !result) || result.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result)) {
    throw new Error(`${label}은 ${empty ? "0" : "1"}~${max}자로 입력해 주세요.`);
  }
  return result;
}
function id(value: unknown, label: string): string {
  const result = text(value, label, 100);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(result)) throw new Error(`${label} 형식을 확인해 주세요.`);
  return result;
}
function array(value: unknown, label: string, max: number, exact = false): unknown[] {
  if (!Array.isArray(value) || value.length > max || (exact && value.length !== max)) {
    throw new Error(exact ? `${label}은 ${max}개여야 합니다.` : `${label}은 ${max}개까지 사용할 수 있습니다.`);
  }
  return value;
}
function unique(values: { id: string }[], label: string): void {
  if (new Set(values.map(value => value.id)).size !== values.length) throw new Error(`${label}에 같은 식별자가 있습니다.`);
}
function reference(value: unknown, values: Set<string>, label: string): string | null {
  if (value === null) return null;
  const result = id(value, label);
  if (!values.has(result)) throw new Error(`${label}이 현재 업무분장표에 없습니다.`);
  return result;
}

function requiredReference(value: unknown, values: Set<string>, label: string): string {
  const result = reference(value, values, label);
  if (result === null) throw new Error(`${label}을 확인해 주세요.`);
  return result;
}
function integer(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label}은 ${min}~${max} 사이의 정수여야 합니다.`);
  }
  return value;
}
function calendarDate(value: unknown, label: string): string {
  const result = text(value, label, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) throw new Error(`${label}은 YYYY-MM-DD 형식으로 입력해 주세요.`);
  const year = Number(result.slice(0, 4)), month = Number(result.slice(5, 7)), day = Number(result.slice(8, 10));
  if (year < 2000 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) throw new Error(`${label}의 날짜를 확인해 주세요.`);
  const actual = new Date(Date.UTC(year, month - 1, day));
  if (actual.getUTCFullYear() !== year || actual.getUTCMonth() !== month - 1 || actual.getUTCDate() !== day) throw new Error(`${label}의 날짜를 확인해 주세요.`);
  return result;
}
/** Supplemental workdays leave the recurring rule and progress version intact. */
function dateOverrideField(value: unknown, field: "extraDates" | "excludedDates" = "extraDates"): { extraDates?: string[]; excludedDates?: string[] } {
  if (value === undefined) return {};
  const label = field === "extraDates" ? "추가 작업일" : "제외 작업일";
  const dates = array(value, label, 366).map(date => calendarDate(date, label));
  if (new Set(dates).size !== dates.length) throw new Error(`${label}은 중복 없이 선택해 주세요.`);
  return dates.length ? { [field]: dates.sort() } : {};
}
function nullableDate(value: unknown, label: string): string | null {
  return value === null ? null : calendarDate(value, label);
}
function timestamp(value: unknown): string {
  const result = text(value, "처리 시각", 40);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(result)) throw new Error("처리 시각은 시간대가 포함된 ISO 형식이어야 합니다.");
  calendarDate(result.slice(0, 10), "처리 시각");
  if (Number(result.slice(11, 13)) > 23 || Number(result.slice(14, 16)) > 59 || Number(result.slice(17, 19)) > 59 || !Number.isFinite(Date.parse(result))) throw new Error("처리 시각을 확인해 주세요.");
  if (!result.endsWith("Z")) {
    const offset = result.slice(-5), hours = Number(offset.slice(0, 2)), minutes = Number(offset.slice(3));
    if (hours > 14 || minutes > 59 || hours === 14 && minutes !== 0) throw new Error("처리 시각의 시간대를 확인해 주세요.");
  }
  return result;
}

export function defaultDutySchedule(): { kind: "none"; dueDate: null } {
  return { kind: "none", dueDate: null };
}

export function normalizeDutyRoleTitle(value: string): string {
  return value === "행정팀장" ? "부원장" : value;
}

/** Reconstructed v3 validation from the recovered v1 helpers and v3 UI contract. */
export function validateDutySchedule(value: unknown): DutySchedule {
  const input = object(value, "업무 일정");
  if (input.kind === "none") return { kind: "none", dueDate: nullableDate(input.dueDate, "마감일") };
  if (input.kind === "dates") {
    const dates = array(input.dates, "작업 날짜", 366).map(value => calendarDate(value, "작업 날짜"));
    if (!dates.length || new Set(dates).size !== dates.length) throw new Error("작업 날짜를 중복 없이 한 개 이상 선택해 주세요.");
    return { kind: "dates", dates: dates.sort() };
  }
  if (input.kind !== "daily" && input.kind !== "weekly" && input.kind !== "monthly") throw new Error("업무 반복 주기를 확인해 주세요.");
  const startDate = calendarDate(input.startDate, "반복 시작일"), endDate = nullableDate(input.endDate, "반복 종료일");
  if (endDate !== null && endDate < startDate) throw new Error("반복 종료일은 시작일보다 빠를 수 없습니다.");
  if (input.kind === "daily") {
    if (typeof input.weekdaysOnly !== "boolean") throw new Error("평일 반복 여부를 확인해 주세요.");
    return { kind: "daily", startDate, endDate, weekdaysOnly: input.weekdaysOnly };
  }
  const weekly = input.kind === "weekly", key = weekly ? "weekdays" : "days", max = weekly ? 7 : 31;
  // Version 2 documents selected a single weekday/month-day.
  const raw = input[key] ?? [input[weekly ? "weekday" : "day"]];
  const values = array(raw, "반복 날짜", max).map(value => integer(value, "반복 날짜", 1, max));
  if (!values.length || new Set(values).size !== values.length) throw new Error("반복 날짜를 중복 없이 한 개 이상 선택해 주세요.");
  values.sort((a, b) => a - b);
  return weekly ? { kind: "weekly", startDate, endDate, weekdays: values } : { kind: "monthly", startDate, endDate, days: values };
}

function workType(value: unknown): DutyWorkType {
  if (value !== null && value !== "primary" && value !== "secondary") throw new Error("주업무·부업무 구분을 확인해 주세요.");
  return value;
}

/** A one-off child may be scheduled without rewriting an undated/daily parent. */
export function dutyChecklistScheduleAllowed(parent: DutySchedule, child: DutySchedule | null): boolean {
  return child === null || child.kind === parent.kind
    || child.kind === "dates" && (parent.kind === "none" || parent.kind === "daily");
}

function dutyPeriodKey(value: unknown): string {
  const key = text(value, "업무 회차", 100);
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
    // A January occurrence can belong to a week starting in the previous year.
    const time = Date.parse(`${key}T00:00:00Z`);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== key) throw new Error("업무 회차 날짜를 확인해 주세요.");
    return key;
  }
  if (!/^\d{4}:(?:standing|dates)$/.test(key) && !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(key)) throw new Error("업무 회차를 확인해 주세요.");
  return key;
}

function readHandoff(value: unknown, year: number, tasks: ReadonlyMap<string, DutyTask>, roleIds: ReadonlySet<string>): DutyHandoff {
  const row = object(value, "업무 인계");
  const ownerRoleId = id(row.ownerRoleId, "원 담당 직책"), deputyRoleId = id(row.deputyRoleId, "대체 직책");
  if (ownerRoleId === deputyRoleId) throw new Error("다른 대체 직책을 선택해 주세요.");
  const taskId = id(row.taskId, "인계 업무"), occurrenceKey = text(row.occurrenceKey, "인계 회차", 512);
  let parts: unknown;
  try { parts = JSON.parse(occurrenceKey); } catch { throw new Error("인계 회차가 올바르지 않습니다."); }
  if (!Array.isArray(parts) || parts.length !== 4 || parts[0] !== taskId || parts[1] !== ownerRoleId ||
    JSON.stringify([taskId, ownerRoleId, integer(parts[2], "반복 설정 버전", 0, Number.MAX_SAFE_INTEGER), dutyPeriodKey(parts[3])]) !== occurrenceKey) {
    throw new Error("원 담당과 인계 회차를 확인해 주세요.");
  }
  const itemId = row.itemId === null ? null : id(row.itemId, "인계 세부 업무");
  const startDate = calendarDate(row.startDate, "휴가 시작일"), endDate = calendarDate(row.endDate, "휴가 종료일");
  const assignmentYear = startDate.slice(0, 4);
  if (startDate > endDate || endDate.slice(0, 4) !== assignmentYear) throw new Error("한 계획 연도 안에서 휴가 시작일과 종료일을 확인해 주세요.");
  const workDates = array(row.workDates, "인계 작업일", 366).map(date => calendarDate(date, "인계 작업일")).sort();
  const dueDate = nullableDate(row.dueDate, "인계 회차 마감일");
  if (new Set(workDates).size !== workDates.length || workDates.some(date => date.slice(0, 4) !== assignmentYear) ||
      (workDates.length ? !workDates.some(date => startDate <= date && date <= endDate) : parts[3] !== assignmentYear + ":standing" || dueDate !== null)) {
    throw new Error("인계할 실제 작업일이나 상시 회차를 확인해 주세요.");
  }
  const status = row.status;
  if (status !== "pending" && status !== "approved" && status !== "rejected") throw new Error("인계 승인 상태를 확인해 주세요.");
  const proposedAt = timestamp(row.proposedAt);
  const reviewedAt = row.reviewedAt === null ? null : timestamp(row.reviewedAt);
  const reviewedByRoleId = row.reviewedByRoleId === null ? null : id(row.reviewedByRoleId, "검토 직책");
  const acknowledgedAt = row.acknowledgedAt === null ? null : timestamp(row.acknowledgedAt);
  if (status === "pending" ? reviewedAt !== null || reviewedByRoleId !== null : !reviewedAt || !reviewedByRoleId || !isDutyHandoffManager(reviewedByRoleId)) throw new Error("인계 검토 정보를 확인해 주세요.");
  if (reviewedAt && Date.parse(reviewedAt) < Date.parse(proposedAt) ||
      acknowledgedAt && (status !== "approved" || !reviewedAt || Date.parse(acknowledgedAt) < Date.parse(reviewedAt))) throw new Error("인계 처리 순서를 확인해 주세요.");
  if (itemId === null && row.itemTitle !== null) throw new Error("인계 세부 업무 이름을 확인해 주세요.");
  if (row.assignmentEnded !== undefined && row.assignmentEnded !== true) throw new Error("인계 배정 종료 상태를 확인해 주세요.");
  // A transfer closes the prior delegation permanently, even if its owner returns.
  // The occurrence's own completion history remains on its original key.
  const assigned = tasks.get(taskId);
  const assignmentEnded = row.assignmentEnded || assignmentYear !== String(year) || !roleIds.has(deputyRoleId) || !assigned || assigned.roleId !== ownerRoleId || assigned.scheduleVersion !== parts[2]
    || (itemId === null ? assigned.checklist.length > 0 : !assigned.checklist.some(item => item.id === itemId));
  return { id: id(row.id, "인계 식별자"), occurrenceKey, taskId, itemId, taskTitle: text(row.taskTitle, "인계 당시 업무명", 1000),
    itemTitle: itemId === null ? null : text(row.itemTitle, "인계 당시 세부 업무명", 1000), ownerRoleId, deputyRoleId,
    ownerRoleTitle: text(row.ownerRoleTitle, "원 담당 직책명", 100), deputyRoleTitle: text(row.deputyRoleTitle, "대체 직책명", 100),
    startDate, endDate, workDates, dueDate, instructions: text(row.instructions, "인계 수행 안내", 3000), proposedAt, status, reviewedAt, reviewedByRoleId, acknowledgedAt,
    ...(assignmentEnded ? { assignmentEnded: true } : {}) };
}

function validateHandoffHistory(rows: DutyHandoff[], progress: DutyProgressEvent[]): void {
  unique(rows, "인계 기록");
  const approvedEnd = new Map<string, string>();
  for (const row of rows.filter(row => row.status === "approved" && !row.assignmentEnded).sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    const leaf = JSON.stringify([row.occurrenceKey, row.itemId]);
    if ((approvedEnd.get(leaf) ?? "") >= row.startDate) throw new Error("같은 업무 회차에 승인된 인계 기간이 겹칩니다.");
    approvedEnd.set(leaf, row.endDate);
  }
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const event of progress) {
    if (!event.handoffId) continue;
    const row = byId.get(event.handoffId);
    if (!row || row.status !== "approved" || !row.acknowledgedAt || Date.parse(event.at) < Date.parse(row.acknowledgedAt) ||
      row.occurrenceKey !== JSON.stringify([event.taskId, event.roleId, event.scheduleVersion, event.periodKey]) || row.itemId !== (event.checklistItemId ?? null) ||
      row.deputyRoleId !== event.byRoleId || event.referenceDate < row.startDate || event.referenceDate > row.endDate) throw new Error("승인된 대체 직책과 완료 기록이 일치하지 않습니다.");
  }
}

/** Read explicit supported fields only; imported properties cannot add authority. */
export function validateDutyPlan(value: unknown): DutyPlan {
  const input = object(value, "업무분장표");
  const hasChecklist = input.version === 3 || input.version === 4 || input.version === 5 || input.version === 6;
  if (input.version !== 1 && input.version !== 2 && !hasChecklist) throw new Error("지원하는 업무분장 파일 버전이 아닙니다.");
  const legacy = input.version === 1;
  const year = integer(input.year, "대상 연도", 2000, 2200);
  const roles = array(input.roles, "직책", limits.roles, true).map(value => {
    const role = object(value, "직책");
    return { id: id(role.id, "직책 식별자"), title: normalizeDutyRoleTitle(text(role.title, "직책명", 100)), subtitle: text(role.subtitle, "직책 설명", 240, true) };
  });
  const domains = array(input.domains, "업무 구분", limits.domains).map(value => {
    const domain = object(value, "업무 구분");
    const menuKey = domain.menuKey === null ? null : text(domain.menuKey, "업무 메뉴", 100);
    if (menuKey !== null && !menuKeys.has(menuKey)) throw new Error("현재 사이트의 업무 메뉴인지 확인해 주세요.");
    return { id: id(domain.id, "업무 구분 식별자"), title: text(domain.title, "업무 구분명", 100), menuKey };
  });
  unique(roles, "직책"); unique(domains, "업무 구분");
  const roleIds = new Set(roles.map(role => role.id)), domainIds = new Set(domains.map(domain => domain.id));
  const tasks: DutyTask[] = array(input.tasks, "업무", limits.tasks).map(value => {
    const task = object(value, "업무"), source = object(task.origin, "업무 출처");
    if (source.kind !== "hwp" && source.kind !== "site" && source.kind !== "manual") throw new Error("업무 출처를 확인해 주세요.");
    const origin: DutyOrigin = { kind: source.kind, title: text(source.title, "원문 업무", 2000, true), role: text(source.role, "원문 직책", 100, true) };
    if (source.detail !== undefined) origin.detail = text(source.detail, "출처 설명", 5000, true);
    const schedule = legacy ? defaultDutySchedule() : validateDutySchedule(task.schedule);
    const checklist = (hasChecklist ? array(task.checklist, "세부 업무", 100) : []).map(value => {
      const item = object(value, "세부 업무");
      const ownSchedule = item.schedule === null ? null : validateDutySchedule(item.schedule);
      if (!dutyChecklistScheduleAllowed(schedule, ownSchedule)) throw new Error("세부 업무는 상위 반복 방식을 따릅니다. 상시·일 단위 업무 아래에서는 이번만 날짜를 따로 지정할 수 있습니다.");
      return { id: id(item.id, "세부 업무 식별자"), title: text(item.title, "세부 업무명", 1000), workType: workType(item.workType), schedule: ownSchedule, ...dateOverrideField(item.extraDates), ...dateOverrideField(item.excludedDates, "excludedDates") };
    });
    unique(checklist, "세부 업무");
    return { id: id(task.id, "업무 식별자"), title: text(task.title, "업무명", 1000), domainId: reference(task.domainId, domainIds, "업무 구분"), roleId: reference(task.roleId, roleIds, "담당 직책"), origin,
      workType: legacy ? null : workType(task.workType), schedule, scheduleVersion: legacy ? 0 : integer(task.scheduleVersion, "반복 설정 버전", 0, Number.MAX_SAFE_INTEGER), checklist, ...(hasChecklist ? dateOverrideField(task.extraDates) : {}), ...(hasChecklist ? dateOverrideField(task.excludedDates, "excludedDates") : {}) };
  });
  unique(tasks, "업무");
  const taskIds = new Set(tasks.map(task => task.id));
  const progress: DutyProgressEvent[] = (legacy ? [] : array(input.progress, "완료 기록", 20000)).map(value => {
    const event = object(value, "완료 기록");
    if (typeof event.done !== "boolean") throw new Error("완료 상태를 확인해 주세요.");
    const taskId = requiredReference(event.taskId, taskIds, "완료 업무"), roleId = requiredReference(event.roleId, roleIds, "완료 직책");
    const periodKey = dutyPeriodKey(event.periodKey);
    const checked: DutyProgressEvent = { id: id(event.id, "완료 기록 식별자"), taskId, roleId, scheduleVersion: integer(event.scheduleVersion, "반복 설정 버전", 0, Number.MAX_SAFE_INTEGER), periodKey,
      dueDate: nullableDate(event.dueDate, "완료 회차 마감일"), referenceDate: calendarDate(event.referenceDate, "업무 기준일"), done: event.done, at: timestamp(event.at), byRoleId: requiredReference(event.byRoleId, roleIds, "처리 직책"), taskTitle: text(event.taskTitle, "처리 당시 업무명", 1000), roleTitle: text(event.roleTitle, "처리 당시 직책명", 100) };
    // Historical checklist IDs can outlive later editing; keep them as history.
    if (event.checklistItemId !== undefined) checked.checklistItemId = event.checklistItemId === null ? null : id(event.checklistItemId, "세부 업무 식별자");
    if (event.checklistItemTitle !== undefined) checked.checklistItemTitle = text(event.checklistItemTitle, "처리 당시 세부 업무명", 1000);
    if (event.handoffId !== undefined) checked.handoffId = id(event.handoffId, "인계 식별자");
    return checked;
  });
  unique(progress, "완료 기록");
  const instructions: DutyInstruction[] = (hasChecklist ? array(input.instructions, "업무 지시", 20000) : []).map(value => {
    const row = object(value, "업무 지시");
    return { id: id(row.id, "업무 지시 식별자"), taskId: requiredReference(row.taskId, taskIds, "지시 업무"), byRoleId: requiredReference(row.byRoleId, roleIds, "지시 직책"), byRoleTitle: text(row.byRoleTitle, "지시 당시 직책명", 100), toRoleId: requiredReference(row.toRoleId, roleIds, "수신 직책"), at: timestamp(row.at), message: text(row.message, "업무 지시 내용", 5000),
      ...(row.acknowledgedAt === undefined ? {} : { acknowledgedAt: timestamp(row.acknowledgedAt) }),
      ...(row.scheduleVersion === undefined ? {} : { scheduleVersion: integer(row.scheduleVersion, "지시 업무 일정 버전", 0, Number.MAX_SAFE_INTEGER) }) };
  });
  unique(instructions, "업무 지시");
  // Older editors reject v4 instead of silently stripping individual workdays.
  const hasExtraDates = tasks.some(task => task.extraDates?.length || task.checklist.some(item => item.extraDates?.length));
  const handoffInputs = input.handoffs === undefined ? [] : array(input.handoffs, "인계 기록", 5000);
  const tasksById = new Map(tasks.map(task => [task.id, task]));
  const handoffs = handoffInputs.map(row => readHandoff(row, year, tasksById, roleIds));
  validateHandoffHistory(handoffs, progress);
  const tipKeys = new Set<string>();
  const tips: DutyTip[] = (input.tips === undefined ? [] : array(input.tips, "업무 팁", 10000)).map(value => {
    const row = object(value, "업무 팁");
    const taskId = requiredReference(row.taskId, taskIds, "팁 업무");
    const itemId = row.itemId === null ? null : id(row.itemId, "팁 세부업무");
    if (itemId && !tasksById.get(taskId)!.checklist.some(item => item.id === itemId)) throw new Error("해당 업무에 속하는 세부업무의 팁만 저장할 수 있습니다.");
    const authorRoleId = requiredReference(row.authorRoleId, roleIds, "팁 작성 직책");
    const key = JSON.stringify([taskId, itemId, authorRoleId]);
    if (tipKeys.has(key)) throw new Error("같은 업무에 동일한 직책의 팁이 중복되었습니다.");
    tipKeys.add(key);
    const createdAt = timestamp(row.createdAt), updatedAt = timestamp(row.updatedAt);
    if (Date.parse(updatedAt) < Date.parse(createdAt)) throw new Error("팁 수정 시각이 작성 시각보다 빠릅니다.");
    return { taskId, itemId, authorRoleId, authorRoleTitle: text(row.authorRoleTitle, "팁 작성 당시 직책명", 100),
      text: text(row.text, "업무 팁", DUTY_TIP_MAX_LENGTH), createdAt, updatedAt };
  });
  const hasInstructionMetadata = instructions.some(row => row.acknowledgedAt !== undefined || row.scheduleVersion !== undefined);
  const hasExcludedDates = tasks.some(task => task.excludedDates?.length || task.checklist.some(item => item.excludedDates?.length));
  return { version: hasExcludedDates || tips.length ? 6 : handoffs.length || hasInstructionMetadata ? 5 : hasExtraDates ? 4 : 3, year, roles, domains, tasks, progress, instructions, ...(handoffs.length ? { handoffs } : {}), ...(tips.length ? { tips } : {}) };
}

export function createEmptyDutyPlan(): DutyPlan {
  return {
    version: 3,
    year: Number(seoulToday().slice(0, 4)) + 1,
    roles: [
      { id: "director", title: "교육원장", subtitle: "기존 직책" },
      { id: "administration", title: "부원장", subtitle: "기존 직책" },
      { id: "education", title: "교육팀장", subtitle: "기존 직책" },
      { id: "educator", title: "평생교육사", subtitle: "기존 직책" },
      { id: "new-role", title: "신규 담당(미정)", subtitle: "직책·담당 분야 조정" },
    ],
    domains: workGroups.map(group => ({ id: group.key, title: group.label, menuKey: group.key })),
    tasks: [],
    progress: [],
    instructions: [],
  };
}

export function moveDutyTask(
  plan: DutyPlan,
  taskId: string,
  target: { domainId: string | null; roleId: string | null },
  beforeId?: string,
): DutyPlan {
  const next = validateDutyPlan(plan);
  const task = next.tasks.find(task => task.id === taskId);
  if (!task) throw new Error("이동할 업무를 찾지 못했습니다.");
  reference(target.domainId, new Set(next.domains.map(domain => domain.id)), "업무 구분");
  reference(target.roleId, new Set(next.roles.map(role => role.id)), "담당 직책");
  if (beforeId === taskId) return next;
  const before = beforeId === undefined ? null : next.tasks.find(task => task.id === beforeId);
  if (beforeId !== undefined && (!before || before.domainId !== target.domainId || before.roleId !== target.roleId)) {
    throw new Error("같은 칸 안의 업무를 기준으로 순서를 지정해 주세요.");
  }
  const moved = { ...task, domainId: target.domainId, roleId: target.roleId };
  const remaining = next.tasks.filter(task => task.id !== taskId);
  const index = before ? remaining.findIndex(task => task.id === before.id) : remaining.length;
  remaining.splice(index, 0, moved);
  return validateDutyPlan({ ...next, tasks: remaining });
}

export function renameDutyEntity(plan: DutyPlan, kind: "role" | "domain" | "task", entityId: string, title: string): DutyPlan {
  const next = validateDutyPlan(plan);
  const entities = kind === "role" ? next.roles : kind === "domain" ? next.domains : next.tasks;
  const entity = entities.find(entity => entity.id === entityId);
  if (!entity) throw new Error("수정할 항목을 찾지 못했습니다.");
  const checkedTitle = text(title, kind === "role" ? "직책명" : kind === "domain" ? "업무 구분명" : "업무명", kind === "task" ? 1000 : 100);
  entity.title = kind === "role" ? normalizeDutyRoleTitle(checkedTitle) : checkedTitle;
  return next;
}

export function reorderDutyDomain(plan: DutyPlan, domainId: string, beforeId: string | null): DutyPlan {
  const next = validateDutyPlan(plan);
  const domain = next.domains.find(domain => domain.id === domainId);
  if (!domain || beforeId !== null && !next.domains.some(domain => domain.id === beforeId)) throw new Error("이동할 업무 구분을 찾지 못했습니다.");
  if (domainId === beforeId) return next;
  const remaining = next.domains.filter(domain => domain.id !== domainId);
  remaining.splice(beforeId === null ? remaining.length : remaining.findIndex(domain => domain.id === beforeId), 0, domain);
  return { ...next, domains: remaining };
}

/** Remove a planning category only after all of its tasks have been moved. */
export function removeDutyDomain(plan: DutyPlan, domainId: string): DutyPlan {
  const next = validateDutyPlan(plan);
  if (!next.domains.some(domain => domain.id === domainId)) throw new Error("제거할 업무 구분을 찾지 못했습니다.");
  if (next.tasks.some(task => task.domainId === domainId)) throw new Error("이 구분의 업무를 다른 구분으로 옮긴 뒤 삭제해 주세요.");
  next.domains = next.domains.filter(domain => domain.id !== domainId);
  return validateDutyPlan(next);
}

function csvCell(value: string): string {
  // Quoting alone does not stop spreadsheet formula evaluation.
  const safe = /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** A single matrix, including every unclassified or unassigned task. */
export function dutyPlanCsv(plan: DutyPlan): string {
  const checked = validateDutyPlan(plan);
  const rows: string[][] = [[`${checked.year}년 업무 구분`, ...checked.roles.map(role => role.title), "기타·미배정"]];
  for (const domain of [...checked.domains, { id: null, title: "기타", menuKey: null }]) {
    const tasks = checked.tasks.filter(task => task.domainId === domain.id);
    rows.push([
      domain.title,
      ...checked.roles.map(role => tasks.filter(task => task.roleId === role.id).map(task => [task.title, ...task.checklist.map(item => `  · ${item.title}`)].join("\n")).join("\n")),
      tasks.filter(task => task.roleId === null).map(task => [task.title, ...task.checklist.map(item => `  · ${item.title}`)].join("\n")).join("\n"),
    ]);
  }
  return `\uFEFF${rows.map(row => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

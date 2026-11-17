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
  checklist: DutyChecklistItem[];
};
export type DutyChecklistItem = { id: string; title: string; workType: DutyWorkType; schedule: DutySchedule | null };
export type DutyInstruction = { id: string; taskId: string; byRoleId: string; byRoleTitle: string; toRoleId: string; at: string; message: string };
export type DutyPlan = {
  version: 3;
  year: number;
  roles: DutyRole[];
  domains: DutyDomain[];
  tasks: DutyTask[];
  progress: DutyProgressEvent[];
  instructions: DutyInstruction[];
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

/** Read explicit supported fields only; imported properties cannot add authority. */
export function validateDutyPlan(value: unknown): DutyPlan {
  const input = object(value, "업무분장표");
  if (input.version !== 1 && input.version !== 2 && input.version !== 3) throw new Error("지원하는 업무분장 파일 버전이 아닙니다.");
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
    const checklist = (input.version === 3 ? array(task.checklist, "세부 업무", 100) : []).map(value => {
      const item = object(value, "세부 업무");
      const ownSchedule = item.schedule === null ? null : validateDutySchedule(item.schedule);
      if (!dutyChecklistScheduleAllowed(schedule, ownSchedule)) throw new Error("세부 업무는 상위 반복 방식을 따릅니다. 상시·일 단위 업무 아래에서는 이번만 날짜를 따로 지정할 수 있습니다.");
      return { id: id(item.id, "세부 업무 식별자"), title: text(item.title, "세부 업무명", 1000), workType: workType(item.workType), schedule: ownSchedule };
    });
    unique(checklist, "세부 업무");
    return { id: id(task.id, "업무 식별자"), title: text(task.title, "업무명", 1000), domainId: reference(task.domainId, domainIds, "업무 구분"), roleId: reference(task.roleId, roleIds, "담당 직책"), origin,
      workType: legacy ? null : workType(task.workType), schedule, scheduleVersion: legacy ? 0 : integer(task.scheduleVersion, "반복 설정 버전", 0, Number.MAX_SAFE_INTEGER), checklist };
  });
  unique(tasks, "업무");
  const taskIds = new Set(tasks.map(task => task.id));
  const progress: DutyProgressEvent[] = (legacy ? [] : array(input.progress, "완료 기록", 20000)).map(value => {
    const event = object(value, "완료 기록");
    if (typeof event.done !== "boolean") throw new Error("완료 상태를 확인해 주세요.");
    const taskId = requiredReference(event.taskId, taskIds, "완료 업무"), roleId = requiredReference(event.roleId, roleIds, "완료 직책");
    const periodKey = text(event.periodKey, "업무 회차", 100);
    if (!/^\d{4}:(?:standing|dates)$/.test(periodKey) && !/^\d{4}-\d{2}-\d{2}$/.test(periodKey) && !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(periodKey)) throw new Error("업무 회차를 확인해 주세요.");
    if (/^\d{4}-\d{2}-\d{2}$/.test(periodKey)) {
      const time = Date.parse(`${periodKey}T00:00:00Z`);
      if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== periodKey) throw new Error("업무 회차 날짜를 확인해 주세요.");
    }
    const checked: DutyProgressEvent = { id: id(event.id, "완료 기록 식별자"), taskId, roleId, scheduleVersion: integer(event.scheduleVersion, "반복 설정 버전", 0, Number.MAX_SAFE_INTEGER), periodKey,
      dueDate: nullableDate(event.dueDate, "완료 회차 마감일"), referenceDate: calendarDate(event.referenceDate, "업무 기준일"), done: event.done, at: timestamp(event.at), byRoleId: requiredReference(event.byRoleId, roleIds, "처리 직책"), taskTitle: text(event.taskTitle, "처리 당시 업무명", 1000), roleTitle: text(event.roleTitle, "처리 당시 직책명", 100) };
    // Historical checklist IDs can outlive later editing; keep them as history.
    if (event.checklistItemId !== undefined) checked.checklistItemId = event.checklistItemId === null ? null : id(event.checklistItemId, "세부 업무 식별자");
    if (event.checklistItemTitle !== undefined) checked.checklistItemTitle = text(event.checklistItemTitle, "처리 당시 세부 업무명", 1000);
    return checked;
  });
  unique(progress, "완료 기록");
  const instructions: DutyInstruction[] = (input.version === 3 ? array(input.instructions, "업무 지시", 20000) : []).map(value => {
    const row = object(value, "업무 지시");
    return { id: id(row.id, "업무 지시 식별자"), taskId: requiredReference(row.taskId, taskIds, "지시 업무"), byRoleId: requiredReference(row.byRoleId, roleIds, "지시 직책"), byRoleTitle: text(row.byRoleTitle, "지시 당시 직책명", 100), toRoleId: requiredReference(row.toRoleId, roleIds, "수신 직책"), at: timestamp(row.at), message: text(row.message, "업무 지시 내용", 5000) };
  });
  unique(instructions, "업무 지시");
  return { version: 3, year, roles, domains, tasks, progress, instructions };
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
  return { ...next, tasks: remaining };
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

/** Remove a planning category, preserving assigned roles and every task record. */
export function removeDutyDomain(plan: DutyPlan, domainId: string): DutyPlan {
  const next = validateDutyPlan(plan);
  if (!next.domains.some(domain => domain.id === domainId)) throw new Error("제거할 업무 구분을 찾지 못했습니다.");
  next.domains = next.domains.filter(domain => domain.id !== domainId);
  for (const task of next.tasks) if (task.domainId === domainId) task.domainId = null;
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

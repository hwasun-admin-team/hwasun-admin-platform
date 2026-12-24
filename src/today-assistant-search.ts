import { seoulToday } from "./directory-presentation";
import { todayDutyHref } from "./today-overdue";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import { dutyDatePlan } from "./shared-duty-calendar-layout";
import { calendarPersonalDone } from "./shared-duty-calendar-signals";
import { completedToday } from "./today-timeline-model";
import { opsDate } from "./operations-model";
import { isDutyAssignedTo } from "./shared-duty-assignees";
import { dutyCalendarInterval, dutyCalendarOccurrences, dutyChecklistShape } from "./shared-duty-calendar-layout";
import { createDutySearch } from "./shared-duty-search";
import { SharedDutyError, type SharedDuty } from "./shared-staff-duty-api";
import { dutyDateAdd, dutyWeekRange } from "./staff-duty-progress";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { createStaffWorkflowFilesApi, WorkflowMaterialItem } from "./staff-workflow-files-api";

export type AssistantTask = {
  key: string;
  href: string;
  title: string;
  parentTitle: string;
  shape: "bar" | "dot";
  date: string | null;
};

type FileApi = ReturnType<typeof createStaffWorkflowFilesApi>;
type Period = { start: string; end: string };
const periodToken = /(?:^|\s)((?:지난|저번|이번|다음)\s*(?:달|주)|오늘|내일|어제|그저께|모레|(?:\d{4}년\s*)?\d{1,2}월(?:\s*\d{1,2}일)?|\d{4}[-./]\d{1,2}[-./]\d{1,2})(?:에|의)?(?=\s|$)/u;
const dayOffsets = new Map([["그저께", -2], ["어제", -1], ["오늘", 0], ["내일", 1], ["모레", 2]]);

function periodOf(token: string, today: string): Period | undefined {
  const day = dayOffsets.get(token);
  if (day !== undefined) {
    const date = dutyDateAdd(today, day);
    return { start: date, end: date };
  }
  const offset = token.startsWith("이번") ? 0 : token.startsWith("다음") ? 1 : -1;
  if (token.endsWith("주")) {
    const { from, to } = dutyWeekRange(dutyDateAdd(today, 7 * offset));
    return { start: from, end: to };
  }
  const [thisYear, thisMonth] = today.split("-").map(Number);
  const numbers = token.match(/\d+/g)?.map(Number) ?? [];
  const year = numbers[0] >= 1000 ? numbers.shift()! : thisYear;
  const [month, date] = numbers;
  if (token.endsWith("달")) {
    return monthPeriod(thisYear, thisMonth + offset);
  }
  if (month < 1 || month > 12) return;
  const range = monthPeriod(year, month);
  if (date === undefined) return range;
  const start = range.start.slice(0, 8) + String(date).padStart(2, "0");
  if (opsDate(start)) return { start, end: start };
}

function monthPeriod(year: number, month: number): Period {
  const asDay = (day: number) => new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
  return { start: asDay(1), end: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) };
}

function filters(query: string, today: string) {
  const token = query.match(periodToken);
  const period = token && periodOf(token[1], today);
  const terms = period ? query.replace(periodToken, " ").replace(/(?:^|\s)(?:올린|제출한|등록한|작성한|진행한|했던)(?=\s|$)/g, " ") : query;
  return { period, matches: createDutySearch(terms) };
}

/** Only project visible labels. No memos, responses, recipients, attachments or commands in a draft. */
export function searchAssistantTasks(tasks: readonly SharedDuty[], plans: readonly WorkflowDotPlan[],
  query: string, today: string, actorId: string): AssistantTask[] {
  if (!actorId || !opsDate(today)) return [];
  const { matches, period } = filters(query, today);
  const hits = new Map<string, AssistantTask>();
  for (const task of tasks) {
    // An administrator's snapshot can also contain other staff's private duties.
    if (!isDutyAssignedTo(task, actorId) && task.visibility !== "team" && !task.sharedByStageHelp) continue;
    if (task.completedAt && !completedToday(task.completedAt, today)) continue;
    function add(index?: number) {
      if (calendarPersonalDone(task, index) && !completedToday(task.personalCompletedAt, today)) return;
      const child = index === undefined ? undefined : task.structure?.checklist[index];
      if (matches && !matches(task.title, task.structure?.section, child?.title, child?.section)) return;
      const done = task.completedSubtasks?.find(item => item.index === index)?.completedAt ?? task.completedAt;
      if (done && !completedToday(done, today)) return;
      let interval = dutyCalendarInterval(task, index);
      if (period) {
        const dates = dutyCalendarOccurrences(task, index, period, done ? today : null)
          .filter(row => row.from <= period.end && row.through >= period.start);
        if (!dates.length) return;
        interval = dates.reduce((latest, row) => row.through > latest.through ? row : latest);
      }
      const key = "duty:" + task.id + ":" + (index ?? "main");
      hits.set(key, {
        href:todayDutyHref(task.id,index,dutyDatePlan(task,index).recurring?interval?.through:undefined),
        key, title: child?.title ?? task.title, parentTitle: child ? task.title : "",
        shape: interval?.shape ?? dutyChecklistShape(task, index) ?? (task.calendar?.importance === "low" ? "dot" : "bar"),
        date: interval?.through ?? null,
      });
    }
    add();
    task.structure?.checklist.forEach((_, index) => add(index));
  }
  for (const plan of plans) {
    if (plan.assigneeId !== actorId && plan.requesterId !== actorId) continue;
    if (plan.done && !completedToday(plan.completedAt, today)) continue;
    if (matches && !matches(plan.caseTitle, plan.stepTitle, plan.dotTitle)) continue;
    const dates = [plan.dueOn, plan.startOn, plan.occurrenceOn];
    const date = dates.find(day => day && (!period || day >= period.start && day <= period.end));
    if (period && !date) continue;
    const key = "plan:" + plan.id;
    hits.set(key, { key, href:dotAssignmentHref(plan.id), title: plan.dotTitle, parentTitle: [plan.caseTitle, plan.stepTitle].filter(Boolean).join(" · "),
      shape: "dot", date: date ?? null });
  }
  return [...hits.values()].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.title.localeCompare(b.title, "ko"));
}

/** Search only metadata from the authenticated material library. Never send the user's message or read bytes.
 * The cursor counts inspected originals, not matches. A sparse search can have a next page even with no hits. */
export async function searchAssistantMaterials(api: Pick<FileApi, "searchMaterials">, query: string,
  today: string, offset = 0, active = () => true): Promise<{ items: WorkflowMaterialItem[]; nextOffset: number | null }> {
  const items: WorkflowMaterialItem[] = [];
  if (!opsDate(today)) return { items, nextOffset: null };
  const { matches, period } = filters(query, today);
  function checkScope() {
    if (!active()) throw new SharedDutyError("access", "자료 검색 화면을 다시 열어 주세요.");
  }
  for (let batch = 0; batch < 3; batch++) {
    checkScope();
    const page = await api.searchMaterials({ offset });
    checkScope();
    for (const [i, item] of page.items.entries()) {
      offset++;
      const { file } = item;
      if (matches && !matches(file.name, item.caseTitle, item.originalCaseTitle, item.section, item.stepTitle, item.dotTitle)) continue;
      if (period) {
        const day = seoulToday(new Date(file.uploadedAt));
        if (day < period.start || day > period.end) continue;
      }
      if (items.some(hit => hit.file.caseId === file.caseId && hit.file.id === file.id)) continue;
      items.push(item);
      if (items.length === 6) return { items, nextOffset: i + 1 < page.items.length || page.hasMore ? offset : null };
    }
    if (!page.hasMore || !page.items.length) return { items, nextOffset: null };
  }
  return { items, nextOffset: offset };
}

/** Confirm that the exact original is still selectable in the registration picker. The server checks again on save. */
export async function verifyAssistantMaterial(api: Pick<FileApi, "listMapFiles">, item: WorkflowMaterialItem,
  active: () => boolean): Promise<boolean> {
  const { file } = item;
  if (file.kind !== "material" || file.originalFileId) return false;
  const context = { caseId: file.caseId, originalsOnly: true } as const;
  let offset = 0;
  while (active()) {
    const page = await api.listMapFiles(context, offset);
    if (!active()) return false;
    const original = page.items.find(row => row.file.id === file.id && row.file.caseId === file.caseId)?.file;
    if (original) return original.kind === file.kind && original.name === file.name &&
      original.sha256 === file.sha256 && original.size === file.size;
    if (!page.hasMore || !page.items.length) return false;
    offset += page.items.length;
  }
  return false;
}

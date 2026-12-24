import { receivedDotPresence } from "./received-help";
import { opsDate } from "./operations-model";
import { isDutyAssignedTo } from "./shared-duty-assignees";
import { dutyCalendarOccurrences, dutyDatePlan, dutyPriority, type CalendarInterval } from "./shared-duty-calendar-layout";
import { calendarCooperation, calendarPersonalDone } from "./shared-duty-calendar-signals";
import { agendaTime } from "./shared-duty-row-time";
import type { SharedDuty, SharedDutyList } from "./shared-staff-duty-api";
import { dutyBandPalette, dutyBandScope, resolveDutyCalendarColor } from "./shared-duty-calendar-colors";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";

export type TodayTimelineRow = {
  key: string;
  title: string;
  parentTitle: string;
  startTime: string | null;
  endTime: string | null;
  dueOn: string | null;
  shape: CalendarInterval["shape"];
  markerColor?: string | null;
  markerAccent?: string | null;
  occurrenceOn?: string;
  important: boolean;
  shared: boolean;
  recurring: boolean;
  endsSeries: boolean;
  dailyCheck?: boolean;
  done: boolean;
  canComplete: boolean;
  blockedReason?: string;
} & (
  | { kind: "duty"; task: SharedDuty; childIndex?: number }
  | { kind: "plan"; plan: WorkflowDotPlan }
);

// Use the actual finish time. A due date, last edit or reply cannot establish completion.
export function completedToday(at: string | null | undefined, today: string) {
  if (!at) return false;
  const elapsed = Date.parse(at) - Date.parse(today + "T00:00:00+09:00");
  return elapsed >= 0 && elapsed < 86_400_000;
}

const timeOf = (row: TodayTimelineRow) => row.startTime ?? row.endTime ?? "99:99";
const titleOrder = new Intl.Collator("ko", { numeric: true });

/** Project the personal calendar for one Seoul date, independent of the opener's filters. */
export function todayTimelineRows(tasks: readonly SharedDuty[], plans: readonly WorkflowDotPlan[],
  actorId: string, today: string, teams?: Pick<SharedDutyList, "actorTeam" | "assignees">): TodayTimelineRow[] {
  if (!actorId || !opsDate(today)) return [];
  const bounds = { start: today, end: today };
  const onDay = (item: CalendarInterval) => item.from <= today && today <= item.through;
  const rows = new Map<string, TodayTimelineRow>();
  const parents = new Map<string, SharedDuty>();
  const teamById = new Map(teams?.assignees.map(person => [person.id, person.team]));
  if (teams) teamById.set(actorId, teams.actorTeam);
  for (const task of tasks) {
    if (plans.length) parents.set(task.id, task);
    if (task.assignmentRole === "viewer" || !isDutyAssignedTo(task, actorId)) continue;
    if (task.completedAt && !completedToday(task.completedAt, today)) continue;
    const children = task.structure?.checklist ?? [];
    const checks = new Map(task.completedSubtasks?.map(item => [item.index, item.completedAt]));
    const pending = children.some((_, i) => task.occurrenceChecks ? !task.occurrenceChecks[today]?.[i] : !checks.has(i));
    // As in the day agenda, a child inheriting its dates replaces the parent
    // on the calendar unless the parent was separately placed on this date.
    const explicitOnly = children.some(child => !child.schedule && child.childKind !== "dot");
    const primary = task.assigneeId === actorId && task.assignmentRole !== "coassignee";
    function append(childIndex?: number) {
      const child = childIndex === undefined ? undefined : children[childIndex];
      const personal = !primary && calendarPersonalDone(task, childIndex);
      if (personal && !completedToday(task.personalCompletedAt, today)) return;
      const completedAt = (childIndex === undefined ? (personal ? task.personalCompletedAt : null) : checks.get(childIndex)) ?? task.completedAt;
      if (childIndex !== undefined && checks.has(childIndex) && !completedToday(completedAt, today)) return;
      const schedule = dutyDatePlan(task, childIndex);
      const completedOn = completedAt && schedule.repeat ? today : null;
      const occurrence = dutyCalendarOccurrences(task, childIndex, bounds, completedOn, !child && explicitOnly).find(onDay);
      if (!occurrence) return;
      const scope = occurrence.shape === "bar" && dutyBandScope(task, teamById.get(task.assigneeId));
      const time = agendaTime({ task, childIndex, occurrence }, today);
      const dailyCheck = !child && !!task.completedOccurrences && !!schedule.repeat && occurrence.shape === "dot";
      const done = !!completedAt || dailyCheck && !!task.completedOccurrences?.[today];
      const blockedReason = !primary ? "대표 담당자만 완료할 수 있습니다." :
        !child && pending ? "남은 체크 항목을 먼저 완료해 주세요." : undefined;
      const key = "duty:" + task.id + ":" + (childIndex ?? "main") + ":" + today;
      rows.set(key, {
        kind: "duty", task, childIndex, key, title: child?.title ?? task.title, parentTitle: child ? task.title : "",
        startTime: time?.start ?? null, endTime: time?.end ?? null, dueOn: occurrence.dueOn,
        shape: occurrence.shape, occurrenceOn: occurrence.occurrenceOn, important: dutyPriority(task.calendar) === "high",
        markerColor: scope ? dutyBandPalette[scope].color : occurrence.color,
        markerAccent: scope && (task.calendar?.color || task.calendar?.defaultColor) ? occurrence.color : null,
        shared: task.visibility === "team" || !!task.coAssignees?.length, recurring: schedule.recurring,
        ...(dailyCheck ? {dailyCheck:true} : {}), endsSeries: !!schedule.repeat && !dailyCheck, done, canComplete: !done && !blockedReason,
        blockedReason: done ? undefined : blockedReason,
      });
    }
    append();
    children.forEach((_, index) => append(index));
  }

  for (const plan of plans) {
    // An assigned DOT has its own access and schedule even when its parent is
    // private. A sender or administrator can see others' DOTs in the calendar.
    if ((plan.assigneeId ?? plan.requesterId) !== actorId) continue;
    if (plan.done && !completedToday(plan.completedAt, today)) continue;
    const parent = parents.get(plan.dutyId);
    const occurrence = dutyCalendarOccurrences({
      id: plan.id,
      datePresence: receivedDotPresence(plan,actorId,today),
      dueOn: plan.dueOn, calendar: { startOn: plan.startOn, importance: "low", recurring: false,
        color: parent ? resolveDutyCalendarColor(parent.calendar, parent.id) : plan.color },
    }, undefined, bounds).find(onDay);
    if (!occurrence) continue;
    const cooperation = calendarCooperation(plan, actorId);
    const key = "plan:" + plan.id + ":" + today;
    rows.set(key, {
      kind: "plan", plan, key, title: plan.dotTitle, parentTitle: [plan.caseTitle, plan.stepTitle].filter(Boolean).join(" · "),
      startTime: null, endTime: null, dueOn: cooperation ? cooperation.dueOn : plan.dueOn,
      shape: "dot", markerColor: occurrence.color, occurrenceOn: plan.occurrenceOn ?? undefined, important: false, shared: !!cooperation,
      recurring: !!plan.occurrenceOn, endsSeries: false, done: plan.done, canComplete: plan.canWork && !plan.done,
      blockedReason: !plan.done && !plan.canWork ? "현재 상태에서는 완료할 수 없습니다." : undefined,
    });
  }
  return [...rows.values()].sort((a, b) => Number(a.done) - Number(b.done)
    || timeOf(a).localeCompare(timeOf(b))
    || (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999")
    || Number(b.important) - Number(a.important)
    || titleOrder.compare(a.title, b.title) || a.key.localeCompare(b.key));
}

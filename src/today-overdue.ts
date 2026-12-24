import { useCallback, useMemo, useReducer, useSyncExternalStore } from "react";
import { overdueDays, overdueKey, readDismissals } from "./calendar-overdue-list";
import { owesCalendarWork, overdueWorkFinished, useOverdueProgress, type LoadOverdueProgress } from "./calendar-overdue-rules";
import { lateCategory, type LateCategory } from "./duty-late-badge";
import { resolveDutyCalendarColor } from "./shared-duty-calendar-colors";
import { opsDate } from "./operations-model";
import { dutyCalendarOccurrences, dutyDatePlan } from "./shared-duty-calendar-layout";
import { calendarCooperation } from "./shared-duty-calendar-signals";
import type { SharedDuty } from "./shared-staff-duty-api";
import { dutyDateAdd } from "./staff-duty-progress";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";

type PersonalWork = {
  tasks: readonly SharedDuty[];
  plans: readonly WorkflowDotPlan[];
  actorId: string;
  today: string;
};
type Options = PersonalWork & { revision: number; loadProgress: LoadOverdueProgress; storageScope: string };
type Candidate = {
  row: { key: string; title: string; dueOn: string; href: string; context: string; joint?: boolean; category?: LateCategory; color: string | null; shape: "bar" | "dot" };
  caseId: string;
  occurrence: string | null;
  stepKey?: string;
};

export function todayDutyHref(id: string, childIndex?: number, date?: string) {
  const params = new URLSearchParams({ view: "common-staff-duties", resultDuty: id });
  if (childIndex !== undefined) params.set("resultChild", String(childIndex));
  if (date) params.set("resultDate", date);
  return "?" + params.toString();
}

// Keep the calendar's per-deadline keys, including its separate suffix for
// generated repeats. A new deadline must not inherit a previous dismissal.
export function todayOverdueCandidates({ tasks, plans, actorId, today }: PersonalWork, dismissals: string | null) {
  if (!actorId || !opsDate(today)) return [];
  const hidden = readDismissals(dismissals, today);
  const bounds = { start: dutyDateAdd(today, -13), end: dutyDateAdd(today, -1) };
  const candidates = new Map<string, Candidate>();
  const parents = new Map<string, SharedDuty>();
  for (const task of tasks) {
    if (plans.length) parents.set(task.id, task);
    if (task.completedAt) continue;
    const children = task.structure?.checklist ?? [];
    const checked = new Set(task.completedSubtasks?.map(item => item.index));
    const inherited = children.some(child => !child.schedule && child.childKind !== "dot");
    function add(title: string, childIndex?: number) {
      if (!owesCalendarWork({ task, childIndex, done: childIndex !== undefined && checked.has(childIndex) }, actorId)) return;
      const recurring = dutyDatePlan(task, childIndex).recurring;
      const base = "duty:" + task.id + (childIndex === undefined ? "" : ":" + childIndex);
      const explicitOnly = childIndex === undefined && inherited;
      for (const { dueOn, through, occurrenceOn, color, shape } of dutyCalendarOccurrences(task, childIndex, bounds, null, explicitOnly)) {
        if (!dueOn || through !== dueOn || !overdueDays(dueOn, today)) continue;
        if (childIndex === undefined && task.completedOccurrences?.[dueOn]) continue;
        const key = overdueKey({ id: occurrenceOn ? base + ":" + occurrenceOn : base, dueOn });
        if (hidden.has(key)) continue;
        const href = todayDutyHref(task.id, childIndex, recurring ? dueOn : undefined);
        const joint = task.assigneeId !== actorId || task.assignmentRole === "coassignee";
        const context = [joint ? "공동 담당" : "내 업무", recurring && "반복 일정",
          childIndex !== undefined && task.title].filter(Boolean).join(" · ");
        candidates.set(key, { row: { key, title, dueOn, href, context, color, shape,
          category: lateCategory(task), ...(joint ? {joint:true} : {}) }, caseId: task.id, occurrence: recurring ? dueOn : null });
      }
    }
    add(task.title);
    children.forEach((child, index) => add(child.title, index));
  }

  // A directly assigned DOT may be visible without its parent. A one-day
  // cooperation marker has no deadline, even when its calendar date is past.
  for (const plan of plans) {
    const parent = parents.get(plan.dutyId);
    if (!plan.canWork || plan.done || parent?.completedAt || (plan.assigneeId ?? plan.requesterId) !== actorId) continue;
    const request = calendarCooperation(plan, actorId);
    const dueOn = request ? request.dueOn : plan.dueOn;
    if (!dueOn || !overdueDays(dueOn, today)) continue;
    const key = overdueKey({ id: "dot:" + plan.id, dueOn });
    if (hidden.has(key)) continue;
    candidates.set(key, {
      row: { key, title: plan.dotTitle, dueOn, href: dotAssignmentHref(plan.id), shape: "dot",
        category: lateCategory(parent, plan),
        color: (parent ? resolveDutyCalendarColor(parent.calendar, parent.id) : plan.color) ?? resolveDutyCalendarColor(undefined, plan.id),
        context: [request ? "협조 요청 · " + plan.requesterName : "점 업무", plan.caseTitle, plan.stepTitle].filter(Boolean).join(" · ") },
      caseId: plan.dutyId, stepKey: plan.stepKey, occurrence: plan.occurrenceOn,
    });
  }

  return [...candidates.values()].sort((a, b) => a.row.dueOn.localeCompare(b.row.dueOn)
    || a.row.title.localeCompare(b.row.title, "ko"));
}

export function todayOverdueResult(candidates: Candidate[], plans: PersonalWork["plans"], progress: ReturnType<typeof useOverdueProgress>) {
  const loading = !!candidates.length && progress === undefined;
  // Match the calendar when progress is unavailable: retain known deadlines
  // alongside the warning instead of treating an unavailable read as completion.
  const rows = loading ? [] : candidates.filter(item => !progress ||
    !overdueWorkFinished(progress, item.caseId, item.occurrence, plans, item.stepKey)).map(item => item.row);
  return { rows, loading, failed: !!candidates.length && progress === null };
}

export function useTodayOverdue({ tasks, plans, actorId, today, revision, loadProgress, storageScope }: Options, enabled = true) {
  const key = storageScope && storageScope + ":overdue-hidden";
  const subscribe = useCallback((changed: () => void) => {
    const update = (event: StorageEvent) => { if (event.key === key || event.key === null) changed(); };
    window.addEventListener("storage", update);
    window.addEventListener("focus", changed);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("focus", changed);
    };
  }, [key]);
  const dismissals = useSyncExternalStore(subscribe, () => {
    try { return key ? localStorage.getItem(key) : null; }
    catch { return null; }
  }, () => null);
  // Keep only currently authorized, unfinished rows available for restoration.
  const candidates = useMemo(() => enabled ? todayOverdueCandidates({ tasks, plans, actorId, today }, null) : [],
    [enabled, tasks, plans, actorId, today]);
  const progress = useOverdueProgress(candidates.length ? loadProgress : undefined, revision);
  const result = useMemo(() => todayOverdueResult(candidates, plans, progress), [candidates, plans, progress]);
  const hidden = readDismissals(dismissals, today);
  // A storage event is delivered only to other windows.
  const [, refreshLocal] = useReducer(n => n + 1, 0);
  function setExcluded(rowKey: string, exclude: boolean) {
    if (!key || !actorId || !result.rows.some(row => row.key === rowKey)) return false;
    try {
      const next = readDismissals(localStorage.getItem(key), today);
      if (exclude) next.add(rowKey); else next.delete(rowKey);
      localStorage.setItem(key, JSON.stringify([...next]));
      refreshLocal();
      return true;
    } catch { return false; }
  }
  return {
    loading: result.loading, failed: result.failed, setExcluded,
    rows: result.rows.filter(row => !hidden.has(row.key)),
    excluded: result.rows.filter(row => hidden.has(row.key)),
  };
}

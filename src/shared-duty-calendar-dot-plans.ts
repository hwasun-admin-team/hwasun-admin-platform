import { createContext, useCallback, useEffect, useState } from "react";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import { calendarAccessHeld, calendarDrawerAccessRestored } from "./shared-duty-drawer-events";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";

type Loader<T> = () => Promise<T[]>;
const emptyPlans: never[] = [];

// Only a matching loader can supply rows. The team calendar must never
// substitute its broader plans for the signed-in user's personal mailbox.
export type CalendarRows<T> = {
  load?: Loader<T>; plans: T[]; error: boolean; reason?: unknown; loading: boolean; retry: () => void;
};
export const CalendarInboxRows = createContext<{
  dot: CalendarRows<WorkflowDotPlan>; stage: CalendarRows<StageHelpRequest>;
} | null>(null);

export function useCalendarRows<T>(load: Loader<T> | undefined, revision: number, changeEvent = dotAssignmentChanged): CalendarRows<T> {
  const [result, setResult] = useState<{ load: Loader<T>; plans: T[]; error: boolean; reason?: unknown }>();
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(n => n + 1), []);
  useEffect(() => {
    if (!load) return;
    let sequence = 0;
    let resume: number | undefined;
    function refresh() {
      window.clearTimeout(resume);
      const version = ++sequence;
      if (calendarAccessHeld()) return;
      void load!().then(plans => {
        if (sequence !== version) return;
        // These are parsed JSON rows. Keeping the previous reference on an
        // unchanged poll also keeps the open date overflow and week layout.
        setResult(previous => previous && previous.load === load && !previous.error &&
          previous.plans.length === plans.length && JSON.stringify(previous.plans) === JSON.stringify(plans)
          ? previous : { load: load!, plans, error: false });
      }).catch(reason => {
        if (sequence === version && !calendarAccessHeld()) setResult({ load: load!, plans: emptyPlans, error: true, reason });
      });
    }
    function refreshVisible() {
      window.clearTimeout(resume);
      if (document.visibilityState === "visible") {
        sequence++;
        resume = window.setTimeout(refresh, 32);
      }
    }
    refresh();
    const timer = window.setInterval(refreshVisible, 60_000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    // A save often sends both an event and a new revision. A revision
    // arriving this frame replaces the scheduled event read.
    window.addEventListener(changeEvent, refreshVisible);
    window.addEventListener(calendarDrawerAccessRestored, refreshVisible);
    return () => {
      sequence++;
      window.clearTimeout(resume);
      clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener(changeEvent, refreshVisible);
      window.removeEventListener(calendarDrawerAccessRestored, refreshVisible);
    };
  }, [load, revision, changeEvent, attempt]);
  return result?.load === load && result ? { ...result, loading: false, retry }
    : { load, plans: emptyPlans, error: false, loading: !!load, retry };
}

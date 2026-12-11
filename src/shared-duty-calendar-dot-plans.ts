import { useEffect, useState } from "react";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";

type Loader = () => Promise<WorkflowDotPlan[]>;
const emptyPlans: WorkflowDotPlan[] = [];

export function useCalendarDotPlans(load: Loader | undefined, revision: number) {
  const [result, setResult] = useState<{ load: Loader; plans: WorkflowDotPlan[]; error: boolean }>();
  useEffect(() => {
    if (!load) return;
    let sequence = 0;
    function refresh() {
      const version = ++sequence;
      void load!().then(plans => {
        if (sequence === version) setResult({ load: load!, plans, error: false });
      }).catch(() => {
        if (sequence === version) setResult({ load: load!, plans: emptyPlans, error: true });
      });
    }
    function refreshVisible() { if (document.visibilityState === "visible") refresh(); }
    refresh();
    const timer = window.setInterval(refreshVisible, 60_000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener(dotAssignmentChanged, refresh);
    return () => {
      sequence++;
      clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener(dotAssignmentChanged, refresh);
    };
  }, [load, revision]);
  return result?.load === load && result ? { ...result, loading: false } : { plans: emptyPlans, error: false, loading: !!load };
}

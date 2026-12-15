import { useEffect, useState } from "react";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";

type Loader<T> = () => Promise<T[]>;
const emptyPlans: never[] = [];

export function useCalendarRows<T>(load: Loader<T> | undefined, revision: number, changeEvent = dotAssignmentChanged) {
  const [result, setResult] = useState<{ load: Loader<T>; plans: T[]; error: boolean }>();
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
    window.addEventListener(changeEvent, refresh);
    return () => {
      sequence++;
      clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener(changeEvent, refresh);
    };
  }, [load, revision, changeEvent]);
  return result?.load === load && result ? { ...result, loading: false } : { plans: emptyPlans, error: false, loading: !!load };
}

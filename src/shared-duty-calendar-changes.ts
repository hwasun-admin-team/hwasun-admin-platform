import { useEffect, useRef } from "react";

type CalendarScope = { projectId: string; userId: string };
const changeKey = (scope: CalendarScope) => "hwasun:calendar-changed:" + scope.projectId + ":" + scope.userId;

export function notifyCalendarSaved(scope: CalendarScope) {
  // Other windows re-read through their own verified client. Only a revision signal crosses windows.
  try { window.localStorage.setItem(changeKey(scope), crypto.randomUUID()); } catch { /* Storage may be unavailable. */ }
}

export function useCalendarWindowRefresh(scope: CalendarScope, defer: boolean, refresh: () => void) {
  const key = changeKey(scope);
  const pending = useRef<string | null>(null);
  const current = useRef({ defer, refresh });
  useEffect(() => {
    current.current = { defer, refresh };
    if (pending.current === key && !defer && !document.hidden && !document.querySelector("dialog[open]")) {
      pending.current = null;
      refresh();
    }
  }, [key, defer, refresh]);
  useEffect(() => {
    function apply() {
      if (pending.current !== key || current.current.defer || document.hidden || document.querySelector("dialog[open]")) return;
      pending.current = null;
      current.current.refresh();
    }
    function received(event: StorageEvent) {
      if (event.key !== key || !event.newValue) return;
      pending.current = key;
      apply();
    }
    window.addEventListener("storage", received);
    window.addEventListener("focus", apply);
    document.addEventListener("visibilitychange", apply);
    document.addEventListener("close", apply, true);
    return () => {
      window.removeEventListener("storage", received);
      window.removeEventListener("focus", apply);
      document.removeEventListener("visibilitychange", apply);
      document.removeEventListener("close", apply, true);
      pending.current = null;
    };
  }, [key]);
}

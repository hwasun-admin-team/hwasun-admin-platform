import { useEffect, useRef } from "react";
import { calendarAccessHeld, calendarDrawerAccessRestored, calendarDrawerClosed, protectedCalendarDrawer } from "./shared-duty-drawer-events";
import { watchStaffAssignments } from "./staff-assignment-sync";
import { invalidateCalendarReads } from "./staff-calendar-reads";

type CalendarScope = { projectId: string; userId: string };
export type CalendarChange = "duty" | "plan" | "all";
const changeKey = (scope: CalendarScope) => "hwasun:calendar-changed:" + scope.projectId + ":" + scope.userId;
const nonce = () => globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random();
// A separate BroadcastChannel sender also reaches listeners in this same
// document. Never echo its own confirmed write back into the local reader.
const sender = nonce();

export function notifyCalendarSaved(scope: CalendarScope, kind: CalendarChange = "all") {
  // Only a source hint and a nonce cross windows. Each reader uses its own
  // authenticated view. Preserve the existing bare UUID for general changes.
  const key = changeKey(scope);
  const signal = (kind === "all" ? "" : kind + ":") + nonce();
  try { window.localStorage.setItem(key, signal); }
  catch {
    // Do not send both signals on the normal path.
    try {
      const channel = new window.BroadcastChannel(key);
      try { channel.postMessage({ sender, signal }); } finally { channel.close(); }
    } catch { /* The authenticated subscription is still active. */ }
  }
}

// A plan may change the parent's personal completion. A plan refresh thus
// includes duties. Accumulate at most one follow-up while a read or edit runs.
export function mergeCalendarChange(previous: CalendarChange | undefined, next: CalendarChange): CalendarChange {
  if (previous === "all" || next === "all") return "all";
  return previous === "plan" || next === "plan" ? "plan" : "duty";
}

export function useCalendarWindowRefresh(scope: CalendarScope, defer: boolean, refresh: (kind: CalendarChange) => void,
  active: () => boolean, watchInBackground = false, deferSaved = defer, checkOpenDuty?: () => void) {
  const key = changeKey(scope);
  const {projectId,userId} = scope;
  const current = useRef({ defer, deferSaved, refresh, checkOpenDuty });
  const flush = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    current.current = { defer, deferSaved, refresh, checkOpenDuty };
    flush.current?.();
  }, [defer, deferSaved, refresh, checkOpenDuty]);
  useEffect(() => {
    let pending: CalendarChange | undefined;
    function apply() {
      if (!pending || !active() || calendarAccessHeld()) return;
      if (pending === "all") {
        if (current.current.defer || (!watchInBackground && document.hidden) || document.querySelector("dialog[open]")) return;
      } else if (current.current.deferSaved || protectedCalendarDrawer()) return;
      const kind = pending;
      pending = undefined;
      if (kind !== "duty") invalidateCalendarReads();
      current.current.refresh(kind);
    }
    flush.current = apply;
    function changed(kind: CalendarChange = "all") {
      pending = mergeCalendarChange(pending, kind);
      apply();
      // A dialog can postpone the full refresh, but not a withdrawal. Check
      // once per incoming signal, never on each render of the open form.
      if (pending && active() && !calendarAccessHeld()) current.current.checkOpenDuty?.();
    }
    function saved(signal: string) {
      // Same-account acknowledged writes do not wait on the socket debounce,
      // tab focus or a polling interval. Unknown signals retain the full path.
      if (signal.startsWith("duty:")) changed("duty");
      else if (signal.startsWith("plan:")) changed("plan");
      else if (!watchInBackground) changed();
      else return false;
      return true;
    }
    const reconcile = () => changed();
    const stop = watchStaffAssignments({projectId,userId}, active, reconcile, { includeStorage:watchInBackground, saved });
    let fallback: BroadcastChannel | undefined;
    try {
      fallback = new window.BroadcastChannel(key);
      fallback.onmessage = ({data}) => {
        if (data?.sender === sender) return;
        const signal = typeof data === "string" ? data : data?.signal;
        if (typeof signal === "string" && signal && !saved(signal)) reconcile();
      };
    } catch { /* Optional fallback for storage-restricted windows. */ }
    if (!watchInBackground) window.addEventListener(calendarDrawerAccessRestored, reconcile);
    window.addEventListener("focus", apply);
    document.addEventListener("visibilitychange", apply);
    window.addEventListener(calendarDrawerClosed, apply);
    document.addEventListener("close", apply, true);
    return () => {
      stop();
      fallback?.close();
      window.removeEventListener(calendarDrawerAccessRestored, reconcile);
      window.removeEventListener("focus", apply);
      document.removeEventListener("visibilitychange", apply);
      window.removeEventListener(calendarDrawerClosed, apply);
      document.removeEventListener("close", apply, true);
      flush.current = undefined;
    };
  }, [key, watchInBackground, projectId, userId, active]);
}

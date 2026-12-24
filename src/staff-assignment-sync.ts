import type { SharedDutyScope } from "./shared-staff-duty-api";

export const staffAssignmentRevision = "staff-assignment-revision";
type Signal = SharedDutyScope & { reason: "revision" | "reconnect"; revision?: string };
type PinApi = EventTarget & { window?: Window | null };
const topic = ({ projectId, userId }: SharedDutyScope) => "hwasun:staff-assignment:" + projectId + ":" + userId;
const validRevision = (value: unknown): value is string => typeof value === "string" && /^\d{1,19}$/.test(value);

/** The shell already owns the authenticated subscription, including in detached
 * windows. Only forward invalidations. Other windows never receive task data. */
export function signalStaffAssignments({ projectId, userId }: SharedDutyScope, reason: Signal["reason"], revision?: string) {
  const detail: Signal = { projectId, userId, reason, revision };
  window.dispatchEvent(new CustomEvent(staffAssignmentRevision, { detail }));
  if (reason !== "revision" || !validRevision(revision)) return;
  // A sibling's socket may be paused. A received message is never rebroadcast.
  try {
    const channel = new window.BroadcastChannel(topic(detail));
    try { channel.postMessage(revision); } finally { channel.close(); }
  } catch { /* The local subscription and calendar storage event still work. */ }
}

/** Today owns the detached window and its PiP portal. Ordinary calendars keep
 * their existing draft-aware storage and foreground handlers. */
export function watchStaffAssignments(scope: SharedDutyScope, active: () => boolean, changed: () => void,
  { includeStorage = true, saved }: { includeStorage?: boolean; saved?: (signal: string) => boolean } = {}) {
  const { projectId, userId } = scope;
  const key = "hwasun:calendar-changed:" + projectId + ":" + userId;
  let closed = false, pending = false;
  let timer: number | undefined;
  let lastRevision = "";
  let refreshedAt = Date.now();
  let channel: BroadcastChannel | undefined;
  let floating: Window | undefined;
  const canRead = () => !closed && active();
  function schedule() {
    if (!canRead()) return;
    pending = true;
    if (timer !== undefined || (!includeStorage && document.hidden)) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      if (!canRead()) { pending = false; return; }
      if (!includeStorage && document.hidden) return;
      pending = false;
      refreshedAt = Date.now();
      changed();
    }, 160);
  }
  function revision(value: unknown) {
    if (!canRead() || !validRevision(value) || (lastRevision && BigInt(value) <= BigInt(lastRevision))) return;
    lastRevision = value;
    schedule();
  }
  function local(event: Event) {
    const detail = (event as CustomEvent<Signal>).detail;
    if (detail?.projectId !== projectId || detail.userId !== userId) return;
    if (detail.reason === "reconnect" || (detail.reason === "revision" && !detail.revision)) schedule();
    else if (detail.reason === "revision") revision(detail.revision);
  }
  function storage(event: StorageEvent) {
    if (event.key !== key || !event.newValue || !canRead()) return;
    if (saved?.(event.newValue)) refreshedAt = Date.now();
    else if (includeStorage) schedule();
  }
  function foreground() {
    if (document.hidden && (!floating || floating.closed || floating.document.hidden)) return;
    if (pending || (includeStorage && Date.now() - refreshedAt >= 1500)) schedule();
  }
  function restored(event: PageTransitionEvent) { if (event.persisted) schedule(); }
  function unpin() {
    floating?.removeEventListener("focus", foreground);
    floating?.document.removeEventListener("visibilitychange", foreground);
    floating?.removeEventListener("pagehide", unpin);
    floating = undefined;
  }
  function pin() {
    unpin();
    const next = pip?.window;
    if (!next || next.closed) return;
    floating = next;
    floating.addEventListener("focus", foreground);
    floating.document.addEventListener("visibilitychange", foreground);
    floating.addEventListener("pagehide", unpin);
    foreground();
  }
  const pip = includeStorage ? (window as Window & { documentPictureInPicture?: PinApi }).documentPictureInPicture : undefined;
  try {
    channel = new window.BroadcastChannel(topic(scope));
    channel.onmessage = event => revision(event.data);
  } catch { /* Optional same-origin fallback. */ }
  window.addEventListener(staffAssignmentRevision, local);
  document.addEventListener("visibilitychange", foreground);
  if (includeStorage || saved) window.addEventListener("storage", storage);
  if (includeStorage) {
    window.addEventListener("focus", foreground);
    window.addEventListener("online", schedule);
    window.addEventListener("pageshow", restored);
    pip?.addEventListener?.("enter", pin);
    pin();
  }
  return () => {
    closed = true;
    window.clearTimeout(timer);
    channel?.close();
    window.removeEventListener(staffAssignmentRevision, local);
    document.removeEventListener("visibilitychange", foreground);
    if (includeStorage || saved) window.removeEventListener("storage", storage);
    if (includeStorage) {
      window.removeEventListener("focus", foreground);
      window.removeEventListener("online", schedule);
      window.removeEventListener("pageshow", restored);
      pip?.removeEventListener?.("enter", pin);
      unpin();
    }
  };
}

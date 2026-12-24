import type { SharedDutyScope } from "./shared-staff-duty-api";
import { calendarDrawerAccessRestored } from "./shared-duty-drawer-events";
import { stageHelpChanged } from "./staff-workflow-help-address";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";

// Coalesce overlapping reads within one window only. A write, revalidation or
// remote revision starts a new generation even when a previous RPC is pending.
export const reminderChanged = "staff-results-updated";
type Slot = { promise: Promise<unknown>; valid: () => boolean };
let pending = new WeakMap<object, Map<string, Slot>>();
export function invalidateCalendarReads() { pending = new WeakMap(); }

if (typeof window !== "undefined") {
  for (const event of [calendarDrawerAccessRestored, stageHelpChanged, dotAssignmentChanged, reminderChanged, "pageshow"]) {
    window.addEventListener(event, invalidateCalendarReads, true);
  }
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", invalidateCalendarReads, true);
  window.addEventListener("focus", invalidateCalendarReads);
  window.addEventListener("storage", event => {
    if (event.key?.startsWith("hwasun:calendar-changed:")) invalidateCalendarReads();
  });
}

export async function sharedCalendarRead<T>(
  client: object, scope: SharedDutyScope, kind: "reminders" | "help-inbox" | "my-plans" | "calendar-plans",
  active: () => boolean, read: () => PromiseLike<T>,
): Promise<T> {
  if (!active()) throw new Error("Inactive calendar reader");
  let slots = pending.get(client);
  if (!slots) { slots = new Map(); pending.set(client, slots); }
  const key = [scope.projectId, scope.userId, kind].join("/");
  let slot = slots.get(key);
  if (!slot?.valid()) {
    slot = { valid: active, promise: Promise.resolve(read()) };
    slots.set(key, slot);
  }
  try {
    const value = await slot.promise as T;
    if (!active()) throw new Error("Inactive calendar reader");
    // The reader that opened the request may have been unmounted.
    return slot.valid() ? value : await read();
  } finally {
    if (slots.get(key) === slot) slots.delete(key);
  }
}

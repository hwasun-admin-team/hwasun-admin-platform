import { validSignalFilters, type CalendarSignalFilters } from "./shared-duty-calendar-signals";
import { opsUUID } from "./operations-model";
import type { SharedDutyScope } from "./shared-staff-duty-api";

export type CalendarWindowFilters = { scope: SharedDutyScope; assignee: string; section: string; signals?: CalendarSignalFilters };
type StoredFilters = { ticket: string; assignee: string; section: string; signals?: CalendarSignalFilters; expires?: number };
const keyFor = ({projectId, userId}: SharedDutyScope) => "hwasun:calendar-window-filters:" + projectId + ":" + userId;

function read(storage: Storage, key: string, ticket: string): StoredFilters | undefined {
  const value = JSON.parse(storage.getItem(key) ?? "null") as StoredFilters | null;
  if (value?.ticket !== ticket || typeof value.assignee !== "string" || (value.assignee !== "" && !opsUUID(value.assignee)) ||
      (value.signals !== undefined && !validSignalFilters(value.signals)) || typeof value.section !== "string" || value.section.length > 200 || (value.expires !== undefined && value.expires <= Date.now())) return;
  return value;
}

// URL tickets are opaque UI handoffs. Employee IDs and section names stay in same-origin storage.
export function readWindowFilters(scope: SharedDutyScope, href: string) {
  const params = new URL(href).searchParams;
  const ticket = params.get("calendarPrefs");
  if (params.get("view") !== "common-staff-duties" || !opsUUID(ticket)) return;
  try {
    const key = keyFor(scope);
    return read(sessionStorage, key, ticket) ?? read(localStorage, key, ticket);
  } catch { return; }
}

export function storeWindowFilters(target: Window, ticket: string, values: CalendarWindowFilters, fallback = false) {
  const key = keyFor(values.scope);
  try {
    const store = fallback ? target.localStorage : target.sessionStorage;
    const entry: StoredFilters = { ticket, assignee: values.assignee, section: values.section, signals: values.signals };
    if (fallback) entry.expires = Date.now() + 60000;
    store.setItem(key, JSON.stringify(entry));
    if (fallback) target.setTimeout(() => {
      try { if (JSON.parse(store.getItem(key) ?? "null")?.ticket === ticket) store.removeItem(key); } catch { /* Optional UI state. */ }
    }, 60000);
    else if (read(target.localStorage, key, ticket)) target.localStorage.removeItem(key);
  } catch { /* The date, mode and scope still travel with the link. */ }
}

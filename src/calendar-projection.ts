import type { InstitutionEvent } from "./institution-calendar-data";
import { holidayKey, holidayKeysForDay, nationalHoliday, type HolidayData } from "./shared-duty-business-days";

type Range = { start: string; end: string };
export type CalendarItem = Range & {
  id: string;
  title: string;
  kind: InstitutionEvent["kind"];
  source: InstitutionEvent["source"] | "national";
  originals: InstitutionEvent[];
};

export function calendarItem(event: InstitutionEvent): CalendarItem {
  return { id: event.id, start: event.start, end: event.end, title: event.title, kind: event.kind,
    source: event.source, originals: [event] };
}

// No fuzzy matching of event names or of people. Unknown, local-only categories
// (counsel, recruitment, plan) must not all fall into a single "other" bucket.
function eventKey(event: InstitutionEvent, category = event.kind === "other" ? event.academicCategory ?? "other" : event.kind) {
  return JSON.stringify([event.start, event.end, category, event.title.normalize("NFKC").trim().replace(/\s+/gu, " ")]);
}

// The compact cell reserves its last slot for overflow. When there are only
// two visible rows, avoid letting a long local preview displace staff leave.
export function visibleCalendarMarkers(items: readonly InstitutionEvent[]) {
  if (items.length <= 3) return items;
  const confirmed = items.filter(e => e.source === "academic");
  const service = items.filter(e => e.source === "service");
  if (confirmed.length && service.length) return [confirmed[0], service[0]];
  return [...confirmed, ...service, ...items.filter(e => e.source === "draft")].slice(0, 2);
}

export function isDayOff(item: CalendarItem) {
  return item.kind === "holiday" && item.source !== "draft";
}

export function calendarSourceLabel(source: CalendarItem["source"]) {
  switch (source) {
    case "national": return "전국 공휴일";
    case "academic": return "교육원 확정";
    case "draft": return "학사 초안";
    case "service": return "복무";
  }
}

// Single read model for the dashboard, academic planner and staff calendars.
// An item is never a write payload. Only an original may be opened for editing.
export function mergeInstitutionEvents(published: readonly InstitutionEvent[], drafts: readonly InstitutionEvent[], range?: Range, data?: HolidayData): CalendarItem[] {
  const items: CalendarItem[] = [];
  const grouped = new Map<string, CalendarItem>();
  const holidayDates = new Map<string, Map<string, CalendarItem>>();
  if (range) {
    const end = Date.parse(range.end);
    for (let t = Date.parse(range.start); t <= end; t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      const day = new Map<string, CalendarItem>();
      for (const title of nationalHoliday(date, data).split(" · ")) {
        if (title) day.set(holidayKey(date, title, data), {
          id: "national:" + date + ":" + title, title, kind: "holiday", start: date, end: date,
          source: "national", originals: [],
        });
      }
      holidayDates.set(date, day);
    }
  }

  // The first representative wins. Published records precede local previews.
  for (const event of [...published, ...drafts]) {
    if (range && (event.end < range.start || event.start > range.end)) continue;
    if (event.source === "service") {
      items.push(calendarItem(event));
      continue;
    }
    if (range && event.kind === "holiday") {
      // Match only intersecting dates. A three-day closure may overlap a
      // national holiday on just one day and must retain its other two dates.
      const start = event.start < range.start ? range.start : event.start;
      const end = event.end > range.end ? range.end : event.end;
      const last = Date.parse(end);
      for (let t = Date.parse(start); t <= last; t += 86_400_000) {
        const date = new Date(t).toISOString().slice(0, 10);
        const day = holidayDates.get(date)!;
        for (const key of holidayKeysForDay(date, event.title, data)) {
          const found = day.get(key);
          if (found) found.originals.push(event);
          else day.set(key, { ...calendarItem(event), start: date, end: date });
        }
      }
      continue;
    }
    const key = eventKey(event);
    // The shared calendar stores general plans as “other”, without a draft category.
    const sharedPlan = event.source === "draft" && event.academicCategory === "plan"
      ? grouped.get(eventKey(event, "other")) : undefined;
    const found = grouped.get(key) ?? (sharedPlan?.source === "academic" ? sharedPlan : undefined);
    if (found) found.originals.push(event);
    else {
      const item = calendarItem(event);
      grouped.set(key, item);
      items.push(item);
    }
  }

  // Rejoin adjacent days with identical source records to keep multi-day
  // closures compact in monthly and annual lists.
  let previous = new Map<string, CalendarItem>();
  for (const day of holidayDates.values()) {
    for (const [key, item] of day) {
      const last = previous.get(key);
      if (last && item.source !== "national" && item.source === last.source &&
          item.originals.length === last.originals.length && item.originals.every((o, i) => last.originals[i] === o)) {
        last.end = item.end;
        day.set(key, last);
      } else items.push(item);
    }
    previous = day;
  }
  return items.sort((a,b) => a.start.localeCompare(b.start) || Number(isDayOff(b)) - Number(isDayOff(a)) ||
    a.end.localeCompare(b.end) || a.title.localeCompare(b.title, "ko"));
}

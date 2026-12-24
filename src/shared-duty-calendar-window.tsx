import { useEffect, useState } from "react";
import { opsDate } from "./operations-model";
import { storeWindowFilters, type CalendarWindowFilters } from "./shared-duty-calendar-filter-transfer";
import { WorkflowActionIcon } from "./workflow-action-button";

export type WindowCalendarRange = "mine" | "team" | "institution" | "all";
type CalendarViewState = {
  date: string;
  mode: "week" | "month";
  range: WindowCalendarRange;
  personal: boolean;
};
const dutyView = "common-staff-duties";
let openedCalendar: { window: Window; projectId: string; userId: string } | null = null;

export function readCalendarView(href: string): Partial<CalendarViewState> & { detached?: boolean; todayWindow?: boolean } {
  const url = new URL(href);
  const params = url.searchParams;
  const date = params.get("calendarDate");
  const range = params.get("calendarRange");
  if (params.get("view") !== dutyView) return {};
  return {
    date: opsDate(date) ? date : undefined,
    mode: params.get("calendarMode") === "week" ? "week" as const : "month" as const,
    range: range === "team" || range === "institution" || range === "all" ? range : "mine" as const,
    personal: params.get("calendarPersonal") === "1",
    detached: params.get("dutyWindow") === "calendar" || params.get("dutyWindow") === "today",
    todayWindow: params.get("dutyWindow") === "today",
  };
}

function setCalendarView(url: URL, view: CalendarViewState) {
  url.searchParams.set("calendarDate", view.date);
  url.searchParams.set("calendarMode", view.mode);
  url.searchParams.set("calendarRange", view.range);
  if (view.personal) url.searchParams.set("calendarPersonal", "1");
  else url.searchParams.delete("calendarPersonal");
}

export function calendarWindowUrl(href: string, view: CalendarViewState, detached: boolean) {
  const current = new URL(href);
  // Start from the canonical page, excluding task links and account callback parameters.
  const url = new URL(current.pathname, current.origin);
  url.searchParams.set("view", dutyView);
  if (detached) url.searchParams.set("dutyWindow", "calendar");
  setCalendarView(url, view);
  return url;
}

function showCalendarWindow(destination: URL, filters: CalendarWindowFilters) {
  try {
    const child = openedCalendar?.window;
    if (child && !child.closed && openedCalendar?.projectId === filters.scope.projectId && openedCalendar.userId === filters.scope.userId &&
        (child.location.href === "about:blank" || child.location.origin === location.origin && readCalendarView(child.location.href).detached)) {
      child.focus();
      return true;
    }
  } catch { /* A previous window may have navigated to another origin. */ }
  const width = Math.min(900, Math.max(320, window.screen.availWidth));
  const height = Math.min(850, Math.max(400, window.screen.availHeight));
  let child: Window | null;
  try { child = window.open("", "_blank", "popup=yes,resizable=yes,scrollbars=yes,width=" + width + ",height=" + height); }
  catch { return false; }
  if (!child) return false;
  try {
    child.opener = null;
    const ticket = destination.searchParams.get("calendarPrefs");
    if (ticket) storeWindowFilters(child, ticket, filters);
    child.location.replace(destination.href);
    openedCalendar = { window: child, projectId: filters.scope.projectId, userId: filters.scope.userId };
    child.focus();
    return true;
  } catch {
    child.close();
    return false;
  }
}

export function CalendarWindowLink({ date, mode, range, personal, filters }: CalendarViewState & {
  filters: CalendarWindowFilters;
}) {
  const detached = !!readCalendarView(location.href).detached;
  const view = { date, mode, range, personal };
  const [ticket] = useState(() => crypto.randomUUID());
  const destination = calendarWindowUrl(location.href, view, !detached);
  // The date and filters are only for returning to the previous calendar.
  const { section, assignee, scope, signals } = filters;
  const hasFilters = !!section || !!assignee || !!(signals?.deadline || signals?.help || signals?.team);
  if (hasFilters) destination.searchParams.set("calendarPrefs", ticket);
  const regular = destination.href;
  destination.searchParams.set("dutyWindow", "today");
  const href = destination.href;
  // A widget can be bookmarked or refreshed after navigating to another week.
  useEffect(() => {
    const current = new URL(location.href);
    if (current.searchParams.get("view") !== dutyView ||
        (!detached && !current.searchParams.has("calendarDate"))) return;
    const received = current.searchParams.get("calendarPrefs");
    if (hasFilters || received) storeWindowFilters(window, received ?? ticket, { section, assignee, scope, signals });
    if (hasFilters) current.searchParams.set("calendarPrefs", received ?? ticket);
    else current.searchParams.delete("calendarPrefs");
    setCalendarView(current, { date, mode, range, personal });
    if (current.href !== location.href) history.replaceState(history.state, "", current);
  }, [date, mode, range, personal, detached, section, assignee, scope.projectId, scope.userId, hasFilters, ticket, signals]);

  function prepareNewTab() {
    if (hasFilters) storeWindowFilters(window, ticket, filters, true);
  }
  return <>
    {detached && <a className="workflow-action-icon shared-calendar-window-link" href={regular}
      aria-label="일반 화면으로 돌아가기" title="일반 화면으로 돌아가기"
      onClick={() => { if (hasFilters) storeWindowFilters(window, ticket, filters); }}>
      <WorkflowActionIcon icon="returnWindow" /><span>일반 화면</span>
    </a>}
    <a className="workflow-action-icon shared-calendar-window-link" aria-label="오늘의 업무"
      title={detached ? "오늘의 업무로 돌아가기" : "오늘의 업무 새 창으로 열기"}
      href={href} target={detached ? undefined : "_blank"} rel={detached ? undefined : "noopener noreferrer"}
      onAuxClick={event => { if (event.button === 1) prepareNewTab(); }}
      onContextMenu={prepareNewTab}
      onClick={event => {
        if (event.defaultPrevented || event.button !== 0) return;
        const modified = event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
        if (modified) { prepareNewTab(); return; }
        if (detached) {
          if (hasFilters) storeWindowFilters(window, ticket, filters);
          return;
        }
        // Keep the ordinary link as the browser-tab fallback if the popup is blocked.
        if (showCalendarWindow(destination, filters)) event.preventDefault();
        else prepareNewTab();
      }}>
      <WorkflowActionIcon icon={detached ? "returnWindow" : "newWindow"} />
      <span>오늘의 업무</span>
    </a>
  </>;
}

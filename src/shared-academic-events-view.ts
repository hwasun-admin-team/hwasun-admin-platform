import type { SupabaseClient } from "@supabase/supabase-js";
import { seoulToday } from "./directory-presentation";
import { escapePageText } from "./role-page-groups";
import {
  eventMonth, readSharedEvents, upcomingPeriod, type EventPeriod, type SharedCalendarAccess, type SharedEvent,
} from "./shared-academic-events";
import { findScreen } from "./administration-catalog";
import { agendaPlan } from "./monthly-events-guide";
import { workflowEntry } from "./workflow-entry";
import "./shared-academic-events.css";

export function upcomingEventsCard(monthLink: boolean) {
  return `<section class="admin-card shared-agenda" aria-labelledby="upcoming-title">
    <header class="admin-card-header"><div><h2 class="admin-card-title" id="upcoming-title">다가오는 행사</h2>
      <p class="admin-card-description">학사일정에서 교육원에 공유한 행사</p></div>
      ${monthLink ? '<button type="button" class="admin-card-action" data-go="월중계획·행사">월별 보기</button>' : ""}
    </header>
    <div data-shared-agenda="home"></div>
  </section>`;
}

export function monthlyEventsPage() {
  const calendar = `<section class="admin-card shared-agenda" aria-labelledby="shared-month-title">
    <header class="admin-card-header"><h2 class="admin-card-title" id="shared-month-title">월별 공유 행사</h2></header>
    <div data-shared-agenda="month"></div>
  </section>`;
  return workflowEntry(findScreen("OPS-01")!, agendaPlan, calendar);
}

function dateLabel(date: string, year: boolean) {
  const [y, m, d] = date.split("-").map(Number);
  return `${year ? y + "년 " : ""}${m}월 ${d}일`;
}

function list(events: SharedEvent[], today: string) {
  return `<ul class="shared-agenda-list">${events.map(event => {
    const sameYear = event.start.slice(0, 4) === event.end.slice(0, 4);
    const dated = (date: string, year: boolean) => `<time datetime="${date}">${dateLabel(date, year)}</time>`;
    const start = dated(event.start, !sameYear || event.start.slice(0, 4) !== today.slice(0, 4));
    const end = event.start === event.end ? "" : ` – ${dated(event.end, !sameYear)}`;
    const current = event.start <= today && today <= event.end;
    return `<li><div class="shared-agenda-date">${start}${end}</div>
      <div>${current ? `<span class="shared-agenda-today">${end ? "진행 중" : "오늘"}</span>` : ""}${escapePageText(event.title)}</div></li>`;
  }).join("")}</ul>`;
}

function resultBody(events: SharedEvent[], month: boolean, today: string) {
  if (!events.length) return '<p role="status">이 기간에 공유된 행사가 없습니다.</p>';
  if (month || events.length <= 3) return list(events, today);
  return `${list(events.slice(0, 3), today)}
    <details><summary><span>행사 ${events.length - 3}건 더 보기</span><span>나머지 행사 접기</span></summary>${list(events.slice(3), today)}</details>`;
}

/** One in-memory read for the current route. Do not retain a previous
 * account's results while rechecking membership or switching months. */
export function sharedAgenda() {
  let token = "";
  let target: HTMLElement | null = null;
  let pending: AbortController | null = null;
  let body = "";
  let period: EventPeriod;
  let lastReadDay = "";
  let expanded = false;

  function clear() {
    pending?.abort();
    pending = null;
    target?.replaceChildren();
    token = body = lastReadDay = "";
    target = null;
    expanded = false;
  }

  function bind(host: HTMLElement | null, client: SupabaseClient | undefined, access: SharedCalendarAccess | null,
    current: () => SharedCalendarAccess | null) {
    if (!host || !access || !client) { clear(); return; }
    const today = seoulToday();
    const month = host.dataset.sharedAgenda === "month";
    const key = [access.projectId, access.userId, access.revision, month].join("/");
    const initial = key !== token;
    if (initial) {
      clear();
      token = key;
      if (month) period = eventMonth(today);
    }
    target = host;
    const active = () => {
      const live = current();
      return key === token && !!target?.isConnected && live?.projectId === access.projectId &&
        live.userId === access.userId && live.revision === access.revision;
    };
    function showResult() {
      if (!target || !active()) return;
      const results = target.querySelector<HTMLElement>(".shared-agenda-results")!;
      results.setAttribute("aria-busy", String(!!pending));
      results.innerHTML = body;
      target.querySelector("[data-agenda-refresh]")!.setAttribute("aria-disabled", String(!!pending));
      const horizon = target.querySelector("[data-agenda-period]");
      if (horizon) horizon.textContent = `오늘부터 ${dateLabel(period.to, period.to.slice(0, 4) !== period.from.slice(0, 4))}까지`;
      const monthLabel = target.querySelector("[data-month-label]");
      if (monthLabel) {
        const [year, mm] = period.from.split("-").map(Number);
        monthLabel.textContent = `${year}년 ${mm}월`;
      }
      const more = results.querySelector("details");
      if (more) {
        more.open = expanded;
        more.ontoggle = () => { if (more.isConnected) expanded = more.open; };
      }
    }

    async function refresh() {
      if (!active() || !client || !access) return;
      pending?.abort();
      const request = pending = new AbortController();
      // The dashboard can stay open overnight. A chosen month stays selected.
      const readDay = lastReadDay = seoulToday();
      if (!month) period = upcomingPeriod(readDay);
      body = '<p role="status">공유 행사를 불러오고 있습니다.</p>';
      showResult();
      const timeout = window.setTimeout(() => {
        if (pending !== request) return;
        pending = null;
        request.abort();
        if (!active()) { clear(); return; }
        body = '<p role="alert">공유 행사 조회가 지연됩니다. 새로고침해 주세요.</p>';
        showResult();
      }, 15000);
      try {
        const events = await readSharedEvents(client, access, period, active, request.signal);
        if (pending === request && active()) body = resultBody(events, month, readDay);
      } catch {
        if (pending === request && active()) body = '<p role="alert">공유 행사를 불러오지 못했습니다. 연결과 권한을 확인하고 새로고침해 주세요.</p>';
      } finally {
        window.clearTimeout(timeout);
        if (pending === request) {
          pending = null;
          if (!active()) clear();
          else showResult();
        }
      }
    }

    host.innerHTML = `<div class="shared-agenda-period">
      ${month ? `<button type="button" data-month-shift="-1">이전 달</button>
        <strong data-month-label aria-live="polite"></strong>
        <button type="button" data-month-shift="1">다음 달</button>`
        : '<span data-agenda-period></span>'}
      <button type="button" data-agenda-refresh aria-label="공유 행사 새로고침">새로고침</button>
    </div><div class="shared-agenda-results" aria-live="polite"></div>`;
    host.querySelectorAll<HTMLButtonElement>("[data-month-shift]").forEach(button => {
      button.onclick = () => {
        if (!active()) return;
        const next = eventMonth(period.from, Number(button.dataset.monthShift));
        if (next.from < "1900-01-01" || next.to > "2200-12-31") return;
        period = next;
        void refresh();
      };
    });
    const reload = host.querySelector<HTMLButtonElement>("[data-agenda-refresh]")!;
    reload.onclick = () => { if (!pending && active()) void refresh(); };
    if (initial || lastReadDay !== today) void refresh();
    else showResult();
  }
  return { bind, clear };
}

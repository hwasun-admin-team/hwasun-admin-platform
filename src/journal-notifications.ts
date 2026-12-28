import { adminIcon } from "./administration-shell";
import { escapeText as esc } from "./practical-workspace";
import { journalHref } from "./journal-link";
import type { JournalScope } from "./journal-repository";
import { helpPopupsMuted, setHelpPopupsMuted, watchHelpPopupPreference } from "./staff-help-popup-preference";
import "./journal-notifications.css";

type Scope = JournalScope & { revision: number; combined: boolean; operator?: boolean };
export type JournalNotice = {
  programId: string; instructorId: string; session: number; title: string;
  instructorName: string; status: "submitted" | "returned"; at: string | null;
};
const clock = new Intl.DateTimeFormat("ko-KR", {
  timeZone:"Asia/Seoul", month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", hourCycle:"h23",
});
const journalStamp = (at: string) => clock.format(new Date(at));
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const key = (r: JournalNotice) => [r.programId,r.instructorId,r.session,r.status,r.at].join(":");
const label = (r: JournalNotice) => r.status === "returned" ? "보완 요청" : "제출 · 검토 요청";
const title = (r: JournalNotice) => [r.session+"강", r.title, r.status === "submitted" && r.instructorName].filter(Boolean).join(" · ");

export function checkedJournalNotices(value: unknown, scope: Omit<JournalScope, "client">): JournalNotice[] {
  const data = value as { actorId: string; projectId: string; items: JournalNotice[] } | null;
  if (!data || data.actorId !== scope.userId || data.projectId !== scope.projectId || !Array.isArray(data.items) ||
      data.items.some(r => !r || typeof r.programId !== "string" || typeof r.instructorId !== "string" ||
        !uuid.test(r.programId) || !uuid.test(r.instructorId) ||
        !Number.isInteger(r.session) || r.session < 1 || r.session > 500 ||
        typeof r.title !== "string" || typeof r.instructorName !== "string" ||
        !(r.at === null || typeof r.at === "string" && Number.isFinite(Date.parse(r.at))) ||
        (scope.instructorId === undefined ? r.status !== "submitted"
          : r.status !== "returned" || r.instructorId !== scope.instructorId))) {
    throw new Error("journal_notice_scope");
  }
  return data.items;
}

function noticeLink(r: JournalNotice) {
  const stamp = r.at ? `<time datetime="${esc(r.at)}">${esc(journalStamp(r.at))}</time>` : "";
  return `<a class="jn-item" href="${esc(journalHref(r))}" data-status="${r.status}">
    <span>${label(r)}</span>${stamp}<strong>${esc(title(r))}</strong><b>일지 열기 ›</b></a>`;
}

export function journalNotifications(changeCount: (count: number) => void, navigate: (href: string) => void) {
  let scope: Scope | undefined, binding = "", valid = () => false;
  let items: JournalNotice[] = [], last: Set<string> | undefined;
  let timer: number | undefined, resumeTimer: number | undefined, toastTimer: number | undefined;
  let busy = false, queued = false, failed = false;
  let host: HTMLElement | null = null, markup = "";
  let dialog: HTMLDialogElement | undefined, popup: HTMLElement | undefined;
  let unwatch: (() => void) | undefined;

  function closePopup() {
    window.clearTimeout(toastTimer);
    popup?.remove();
    popup = undefined;
  }
  function open(event: MouseEvent, row: JournalNotice) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (!valid() || !items.some(item => key(item) === key(row))) return;
    dialog?.close();
    closePopup();
    navigate(journalHref(row));
  }
  function announce(row: JournalNotice) {
    closePopup();
    if (!scope || helpPopupsMuted(scope) || host?.isConnected) return;
    const box = document.createElement("aside");
    popup = box;
    box.className = "jn-popup";
    box.dataset.notice = key(row);
    box.setAttribute("aria-label","교육일지 알림");
    box.setAttribute("role","status");
    box.innerHTML = `<a href="${esc(journalHref(row))}"><strong>교육일지 ${row.status === "returned" ? "보완 요청" : "제출"}</strong>
      ${row.at ? `<time>${esc(journalStamp(row.at))}</time>` : ""}<span>${esc(title(row))}</span></a>
      <button type="button" aria-label="교육일지 알림 닫기">×</button>`;
    box.querySelector("a")!.onclick = e => open(e,row);
    box.querySelector("button")!.onclick = closePopup;
    const delay = () => {
      window.clearTimeout(toastTimer);
      if (!box.matches(":hover, :focus-within")) toastTimer = window.setTimeout(closePopup, 8000);
    };
    box.onpointerenter = () => window.clearTimeout(toastTimer);
    box.addEventListener("focusin", () => window.clearTimeout(toastTimer));
    box.onpointerleave = delay;
    box.addEventListener("focusout", () => queueMicrotask(() => { if (popup === box) delay(); }));
    document.body.append(box);
    delay();
  }

  // An instructor has no staff inbox grant. Reuse the bell with a dedicated,
  // journal-only dialog and never start any staff readers for this account.
  function showDialog() {
    if (dialog?.isConnected || !scope || !valid()) return;
    const d = document.createElement("dialog");
    dialog = d;
    d.className = "staff-results-dialog jn-dialog";
    d.setAttribute("aria-label","교육일지 알림");
    d.innerHTML = `<section class="stage-notification-page">
      <header class="stage-notification-heading"><h2>교육일지 알림</h2>
        <button type="button" class="stage-notification-action">닫기</button></header>
      <div data-journal-notices></div>
      <button type="button" class="stage-help-popup-settings" role="switch">팝업 알림</button></section>`;
    document.querySelector(".admin-app")?.append(d);
    if (!d.isConnected) return;
    d.querySelector("button")!.onclick = () => d.close();
    d.querySelector<HTMLButtonElement>('[role="switch"]')!.onclick = () => {
      if (scope && valid()) setHelpPopupsMuted(scope,!helpPopupsMuted(scope));
    };
    d.onclose = () => {
      d.remove();
      if (dialog === d) { dialog = undefined; host = null; }
    };
    closePopup();
    display();
    d.showModal();
    void refresh();
  }

  function display() {
    if (!scope || !valid()) return;
    changeCount(scope.combined ? items.length : 0);
    if (!scope.combined) {
      // An unassigned operator must not get an empty journal bell or lose
      // the inbox used by other work areas.
      if (scope.operator && !items.length) {
        document.querySelector("[data-journal-bell]")?.remove();
        dialog?.close();
        return;
      }
      if (!scope.operator) document.querySelector('.admin-notification[data-go="알림"]')?.remove();
      let bell = document.querySelector<HTMLButtonElement>("[data-journal-bell]");
      if (!bell) {
        bell = document.createElement("button");
        bell.type = "button";
        bell.className = "admin-notification";
        bell.dataset.journalBell = "";
        bell.setAttribute("aria-haspopup","dialog");
        bell.innerHTML = adminIcon("bell");
        bell.onclick = showDialog;
        document.querySelector(".admin-topbar-actions .account-nav")?.before(bell);
      }
      if (items.length) bell.dataset.stageHelpCount = String(items.length);
      else delete bell.dataset.stageHelpCount;
      bell.title = "교육일지 알림" + (items.length ? " "+items.length+"건" : "");
      bell.setAttribute("aria-label",bell.title);
    }
    dialog?.querySelector('[role="switch"]')?.setAttribute("aria-checked", String(!helpPopupsMuted(scope)));
    const target = document.querySelector<HTMLElement>("[data-journal-notices]");
    if (target !== host) { host = target; markup = ""; }
    if (!host) return;
    closePopup();
    const header = scope.combined ? `<h2>교육일지 ${items.length}건</h2>` : "";
    const html = failed ? '<p role="status">교육일지 알림을 불러오지 못했습니다. <button type="button" class="stage-notification-action">다시 시도</button></p>'
      : items.length ? header + items.map(noticeLink).join("")
      : scope.combined ? "" : `<p role="status">${last ? "처리할 교육일지가 없습니다." : "알림을 확인하고 있습니다."}</p>`;
    host.hidden = !html;
    if (markup === html) return;
    const focus = host.contains(document.activeElement) && document.activeElement instanceof HTMLAnchorElement ? document.activeElement.href : "";
    markup = html;
    host.innerHTML = html;
    const retry = host.querySelector("button");
    if (retry) retry.onclick = () => void refresh();
    host.querySelectorAll("a").forEach((link,i) => {
      const row = items[i];
      link.onclick = event => open(event,row);
      if (focus === link.href) link.focus({preventScroll:true});
    });
  }

  async function refresh() {
    const current = scope;
    if (!current || !valid() || document.hidden) return;
    if (busy) { queued = true; return; }
    busy = true;
    try {
      const {data,error} = await current.client.rpc("portal_journal_notifications", {
        p_project_id:current.projectId, p_expected_actor_id:current.userId,
      });
      if (current !== scope || !valid() || queued) return;
      if (error) throw error;
      items = checkedJournalNotices(data,current);
      failed = false;
      const next = new Set(items.map(key));
      if (popup && !next.has(popup.dataset.notice!)) closePopup();
      const previous = last;
      const arrived = previous && items.find(row => !previous.has(key(row)));
      last = next;
      if (arrived && !document.hidden) announce(arrived);
    } catch {
      if (current !== scope) return;
      failed = true;
      items = [];
      closePopup();
    } finally {
      if (current === scope) {
        busy = false;
        if (!valid()) clear();
        else if (queued) { queued = false; void refresh(); }
        else display();
      }
    }
  }
  function resume() {
    window.clearTimeout(resumeTimer);
    if (!document.hidden) resumeTimer = window.setTimeout(refresh, 80);
  }
  function clear() {
    if (!scope) return;
    window.clearInterval(timer);
    window.clearTimeout(resumeTimer);
    window.removeEventListener("focus",resume);
    document.removeEventListener("visibilitychange",resume);
    window.removeEventListener("journal-status-changed",refresh);
    unwatch?.();
    dialog?.remove();
    dialog = undefined;
    closePopup();
    document.querySelector("[data-journal-bell]")?.remove();
    host?.replaceChildren();
    if (host) host.hidden = true;
    host = null;
    scope = undefined;
    last = undefined;
    valid = () => false;
    busy = queued = failed = false;
    items = [];
    changeCount(0);
  }
  function bind(next: Scope, active: () => boolean) {
    if (dialog && !dialog.isConnected) dialog = undefined;
    const id = [next.userId,next.projectId,next.instructorId,next.revision,next.combined,next.operator].join(":");
    if (scope && binding === id) {
      valid = active;
      const opened = next.combined && !host?.isConnected && !!document.querySelector("[data-journal-notices]");
      display();
      if (opened) void refresh();
      return;
    }
    clear();
    scope = next;
    binding = id;
    valid = active;
    unwatch = watchHelpPopupPreference(next, () => {
      if (helpPopupsMuted(next)) closePopup();
      display();
    });
    window.addEventListener("focus",resume);
    document.addEventListener("visibilitychange",resume);
    window.addEventListener("journal-status-changed",refresh);
    timer = window.setInterval(() => { if (!busy) void refresh(); }, 30000);
    display();
    void refresh();
  }
  return { bind, clear };
}

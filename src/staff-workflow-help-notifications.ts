import type { SupabaseClient } from "@supabase/supabase-js";
import type { SharedDutyScope } from "./shared-staff-duty-api";
import type { StageHelpAlerts, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpChanged, stageHelpHref, stageHelpLabel, stageHelpTargetLabel } from "./staff-workflow-help-address";

import { helpPopupPreferenceLabel, helpPopupsMuted, setHelpPopupsMuted, watchHelpPopupPreference, type HelpPopupScope } from "./staff-help-popup-preference";
import { staffHelpPopups } from "./staff-workflow-help-popups";

const date = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" });
const compareTime = (r: StageHelpRequest) => r.resolvedAt || r.answeredAt || r.requestedAt;
const actionable = (r: StageHelpRequest, userId: string) => r.state === "requested" && r.canAnswer && r.recipientId === userId || r.state === "answered" && r.canResolve && r.senderId === userId;

/** One read for the account bell and its page; late results must not outlive the verified project. */
export function staffHelpNotifications() {
  let denied = false;
  let key = "", run = 0, phase: "loading" | "ready" | "error" = "loading";
  let rows: StageHelpRequest[] = [], count = 0, actorId = "", loading = false, queued = false;
  let current = () => false;
  let load: ((includeList: boolean) => Promise<{ count: number; rows: StageHelpRequest[]; summary: StageHelpAlerts | null }>) | null = null;
  let popupScope: HelpPopupScope | undefined;
  let popups: ReturnType<typeof staffHelpPopups> | undefined;
  let unwatchPreference: (() => void) | undefined;
  let timer: number | undefined, boundHost: HTMLElement | null = null;

  function displayPreference() {
    const button = document.querySelector<HTMLButtonElement>("[data-stage-help-popup-preference]");
    if (!button) return;
    const scope = popupScope;
    button.hidden = !scope || !current();
    if (!scope || !current()) { button.onclick = null; return; }
    button.textContent = helpPopupPreferenceLabel(helpPopupsMuted(scope));
    button.onclick = () => {
      if (current()) setHelpPopupsMuted(scope, !helpPopupsMuted(scope));
    };
  }

  function display() {
    displayPreference();
    const bell = document.querySelector<HTMLButtonElement>(".admin-notification");
    const personal = current() && phase === "ready" ? rows : [];
    const visibleCount = current() && phase === "ready" ? count : 0;
    const badge = document.querySelector<HTMLElement>("[data-stage-help-count-label]");
    if (badge) badge.textContent = visibleCount ? `${visibleCount}건` : "";
    if (bell) {
      if (visibleCount) { bell.dataset.stageHelpCount = String(visibleCount); bell.setAttribute("aria-label", `내 알림 · 단계 요청 ${visibleCount}건`); }
      else { delete bell.dataset.stageHelpCount; bell.setAttribute("aria-label", "내 알림"); }
    }
    let calendarBell = document.querySelector<HTMLAnchorElement>("a.workflow-scope-notification");
    if (!bell && visibleCount) {
      if (!calendarBell) {
        calendarBell = document.createElement("a"); calendarBell.className = "workflow-scope-notification";
        calendarBell.href = "?view=common-staff-duties&stageInbox=1";
        document.querySelector(".admin-topbar-actions")?.prepend(calendarBell);
      }
      calendarBell.textContent = `요청 ${visibleCount}`;
      calendarBell.setAttribute("aria-label", `단계 자료 요청 알림 ${visibleCount}건`);
    } else calendarBell?.remove();
    const host = document.querySelector<HTMLElement>("[data-stage-notification-list]");
    if (!host) { boundHost = null; return; }
    boundHost = host;
    if (!current()) { host.replaceChildren(); return; }
    const activeLink = host.contains(document.activeElement) ? document.activeElement?.getAttribute("href") : null;
    if (phase !== "ready" || !personal.length) {
      const p = document.createElement("p"); p.setAttribute("role", phase === "error" ? "alert" : "status");
      p.textContent = phase === "error" ? "업무 단계 알림을 불러오지 못했습니다." : phase === "loading" ? "알림을 확인하고 있습니다." : "받은 요청이나 확인할 답변이 없습니다.";
      host.replaceChildren(p);
      if (phase === "error" && !denied) {
        const button = document.createElement("button"); button.type = "button"; button.textContent = "다시 조회"; button.onclick = refresh; host.append(button);
      }
      return;
    }
    const list = document.createElement("ul"); list.className = "workflow-notification-list";
    for (const row of [...personal].sort((a,b) => Number(actionable(b, actorId)) - Number(actionable(a, actorId)) || compareTime(b).localeCompare(compareTime(a)))) {
      const item = document.createElement("li"), link = document.createElement("a"), title = document.createElement("strong"),
        note = document.createElement("span"), meta = document.createElement("small");
      link.href = stageHelpHref(row.id); title.textContent = `${row.caseTitle} · ${row.stepTitle} · ${stageHelpTargetLabel(row)}`;
      note.textContent = row.response && row.senderId === actorId ? row.response : row.material || row.note;
      const received = row.recipientId === actorId;
      if (received && row.state === "requested") link.dataset.receivedRequest = "true";
      meta.textContent = `${received ? "받은 요청" : "보낸 요청"} · ${stageHelpLabel[row.state]} · 자료 제공 ${row.recipientName} → 자료 수령 ${row.senderName} · ${date.format(new Date(compareTime(row)))}`;
      link.append(title, note, meta); item.append(link); list.append(item);
    }
    host.replaceChildren(list);
    if (activeLink) Array.from(list.querySelectorAll("a")).find(a => a.getAttribute("href") === activeLink)?.focus({ preventScroll: true });
  }
  function refresh() {
    if (!load || !current() || document.hidden || denied) return;
    if (loading) { queued = true; return; }
    loading = true; queued = false; const generation = run;
    const list = document.querySelector<HTMLElement>("[data-stage-notification-list]");
    void load(!!list).then(value => {
      if (run !== generation || !current()) return;
      phase = "ready"; count = value.count; rows = list?.isConnected ? value.rows : [];
      if (value.summary) popups?.update(value.summary.alerts);
      else popups?.clearVisible();
      display();
    }).catch((error: unknown) => { if (run === generation && current()) {
      denied = !!error && typeof error === "object" && "code" in error && error.code === "access";
      count = 0; rows = []; phase = "error"; popups?.clearVisible(); display();
    } })
      .finally(() => { if (run === generation) { loading = false; if (queued) refresh(); } });
  }
  function clear() {
    popups?.dispose(); popups = undefined; popupScope = undefined;
    unwatchPreference?.(); unwatchPreference = undefined;
    run++; denied = false; key = ""; load = null; current = () => false; rows = []; count = 0; actorId = ""; phase = "loading"; loading = false; queued = false;
    window.clearInterval(timer); window.removeEventListener(stageHelpChanged, refresh); window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", refresh); display();
  }
  function bind(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean, membershipRevision: number) {
    const next = scope.projectId + ":" + scope.userId + ":" + membershipRevision;
    if (key === next) {
      current = active;
      const nextHost = document.querySelector("[data-stage-notification-list]");
      const opened = !!nextHost && boundHost !== nextHost; if (opened) phase = "loading";
      if (!nextHost) rows = []; display(); if (opened) refresh(); return;
    }
    clear(); key = next; actorId = scope.userId; current = active;
    const generation = run;
    popupScope = scope;
    popups = staffHelpPopups(scope, () => generation === run && current());
    unwatchPreference = watchHelpPopupPreference(scope, displayPreference);
    let supportsPopups = true;
    const api = import("./staff-workflow-stage-help-api").then(({ createStaffStageHelpApi }) =>
      createStaffStageHelpApi(client, scope, () => generation === run && current()));
    load = async includeList => {
      const source = await api;
      const alerts = supportsPopups ? source.alerts().then(value => {
        if (!value) supportsPopups = false;
        return value;
      }).catch((error: unknown) => {
        if (error && typeof error === "object" && "code" in error && error.code === "access") throw error;
        return null;
      }) : Promise.resolve(null);
      if (!includeList) {
        const summary = await alerts;
        return { count: summary?.count ?? await source.count(), rows: [], summary };
      }
      const [summary, items] = await Promise.all([alerts, source.inbox()]);
      return { count: summary?.count ?? items.filter(row => actionable(row, scope.userId)).length, rows: items, summary };
    };
    window.addEventListener(stageHelpChanged, refresh); window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh); timer = window.setInterval(refresh, 60000);
    display(); refresh();
  }
  return { clear, bind };
}

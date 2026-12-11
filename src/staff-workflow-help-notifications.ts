import type { SupabaseClient } from "@supabase/supabase-js";
import type { SharedDutyScope } from "./shared-staff-duty-api";
import type { StageHelpAlerts, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpChanged } from "./staff-workflow-help-address";
import { createStageHelpNotificationList, stageHelpNeedsAction } from "./staff-workflow-help-notification-list";

import { helpPopupPreferenceLabel, helpPopupsMuted, setHelpPopupsMuted, watchHelpPopupPreference, type HelpPopupScope } from "./staff-help-popup-preference";
import { staffHelpPopups } from "./staff-workflow-help-popups";

const bindingKey = (scope: HelpPopupScope, membershipRevision: number) => scope.projectId + ":" + scope.userId + ":" + membershipRevision;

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
  const notificationList = createStageHelpNotificationList(refresh);

  function displayPreference() {
    const button = document.querySelector<HTMLButtonElement>("[data-stage-help-popup-preference]");
    if (!button) return;
    const scope = popupScope;
    button.hidden = !scope || !current();
    if (!scope || !current()) { button.onclick = null; return; }
    const muted = helpPopupsMuted(scope);
    button.textContent = "팝업 알림";
    button.setAttribute("role", "switch");
    button.setAttribute("aria-checked", String(!muted));
    button.title = helpPopupPreferenceLabel(muted);
    button.onclick = () => {
      if (current()) setHelpPopupsMuted(scope, !helpPopupsMuted(scope));
    };
  }

  function display() {
    displayPreference();
    const bell = document.querySelector<HTMLButtonElement>(".admin-notification");
    const active = current();
    const visibleCount = active && phase === "ready" ? count : 0;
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
    boundHost = host;
    if (!host || !active) {
      if (active) notificationList.detach();
      else { notificationList.clear(); host?.replaceChildren(); }
      return;
    }
    notificationList.update(host, { actorId, phase: denied ? "denied" : phase, rows, refreshing: loading });
  }
  function refresh() {
    if (!load || !current() || document.hidden || denied) return;
    if (loading) { queued = true; return; }
    loading = true; queued = false; const generation = run;
    const includeList = !!boundHost;
    display();
    void load(includeList).then(value => {
      if (run !== generation || !current()) return;
      count = value.count;
      if (boundHost && !includeList) queued = true;
      else { phase = "ready"; rows = boundHost ? value.rows : []; }
      if (value.summary) popups?.update(value.summary.alerts);
      else popups?.clearVisible();
    }).catch((error: unknown) => { if (run === generation && current()) {
      denied = !!error && typeof error === "object" && "code" in error && error.code === "access";
      count = 0; rows = []; phase = "error"; popups?.clearVisible();
    } })
      .finally(() => {
        if (run !== generation) return;
        loading = false; display();
        if (queued) refresh();
      });
  }
  function clear() {
    popups?.dispose(); popups = undefined; popupScope = undefined;
    unwatchPreference?.(); unwatchPreference = undefined;
    run++; denied = false; key = ""; load = null; current = () => false; rows = []; count = 0; actorId = ""; phase = "loading"; loading = false; queued = false;
    window.clearInterval(timer); window.removeEventListener(stageHelpChanged, refresh); window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", refresh); display();
  }
  function bind(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean, membershipRevision: number) {
    const next = bindingKey(scope, membershipRevision);
    if (key === next) {
      current = active;
      const nextHost = document.querySelector("[data-stage-notification-list]");
      const opened = !!nextHost && boundHost !== nextHost;
      if (opened && !boundHost && !denied) phase = "loading";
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
      const personal = items.filter(row => row.senderId === scope.userId || row.recipientId === scope.userId);
      return { count: summary?.count ?? personal.filter(row => stageHelpNeedsAction(row, scope.userId)).length, rows: personal, summary };
    };
    window.addEventListener(stageHelpChanged, refresh); window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh); timer = window.setInterval(refresh, 60000);
    display(); refresh();
  }
  return {
    clear, bind,
    mounted: (scope: HelpPopupScope, membershipRevision: number) =>
      !!boundHost?.isConnected && current() && key === bindingKey(scope, membershipRevision),
  };
}

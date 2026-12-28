import type { SupabaseClient } from "@supabase/supabase-js";
import type { SharedDutyScope } from "./shared-staff-duty-api";
import type { StageHelpAlerts, StageHelpRequest, StaffStageHelpApi } from "./staff-workflow-stage-help-api";
import { adjustmentResult, staffResultApi, watchStaffResults, type StaffResult } from "./staff-result-notifications";
import { adjustmentFeed, latestNotices } from "./dot-adjustment-notices";
import { bindTransferOffers } from "./dot-offer-dialog";
import { createDotAdjustmentNoticeApi } from "./staff-dot-adjustments";
import { reminderChanged, staffReminderApi, type ReminderApi, type StaffReminder } from "./staff-request-reminders";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";
import { stageHelpChanged } from "./staff-workflow-help-address";
import { createStageHelpNotificationList, stageHelpNeedsAction, isReceivedNotice, receiptKey, type StaffNotice } from "./staff-workflow-help-notification-list";

import { helpPopupPreferenceLabel, helpPopupsMuted, setHelpPopupsMuted, watchHelpPopupPreference, type HelpPopupScope } from "./staff-help-popup-preference";
import { staffHelpPopups } from "./staff-workflow-help-popups";
import { bindWorkReceipts, receiptAlerts, refreshWorkReceipts } from "./work-receipts";
import { receiptNoticeSurface } from "./work-receipt-alerts";
import { bindPendingMaterials, materialAlertCount, materialAlertSummary } from "./pending-materials";

const bindingKey = (scope: HelpPopupScope, membershipRevision: number) => scope.projectId + ":" + scope.userId + ":" + membershipRevision;
type NoticeSnapshot = {
  count: number; rows: StageHelpRequest[]; summary: StageHelpAlerts | null;
  results: StaffResult[]; reminders: StaffReminder[]; warning: string;
};

// Alert timestamps have microsecond precision. A late click on a reminder
// must not clear a newer message in the same conversation.
function micros(time: string) {
  const fraction = /\.(\d+)/.exec(time)?.[1] ?? "";
  return Date.parse(time) * 1000 + Number(fraction.padEnd(6, "0").slice(3, 6));
}

/** One read for the account bell and its page; late results must not outlive the verified project. */
export function staffHelpNotifications() {
  let denied = false;
  let key = "", run = 0, phase: "loading" | "ready" | "error" = "loading";
  let rows: StaffNotice[] = [], received = 0, sent = 0, actorId = "", loading = false, queued = false;
  let resultApi: ReturnType<typeof staffResultApi> | undefined;
  let adjustments: ReturnType<typeof createDotAdjustmentNoticeApi> | undefined;
  let unbindOffers: (() => void) | undefined;
  let stopReceipts: (() => void) | undefined;
  let materials: ReturnType<typeof bindPendingMaterials> | undefined;
  let receiptSurface: ReturnType<typeof receiptNoticeSurface> | undefined;
  let stopWatching: (() => void) | undefined;
  let resultCount = 0, warning = "";
  let reminderApi: ReminderApi | undefined;
  let reminders: StaffReminder[] = [];
  let originals: StageHelpRequest[] = [];
  let opening: StaffReminder | undefined;
  let scopedDialog: HTMLDialogElement | undefined;
  let receiptRevision = 0;
  let sourceApi: Promise<StaffStageHelpApi> | undefined;
  let current = () => false;
  let load: ((includeList: boolean) => Promise<NoticeSnapshot>) | null = null;
  let popupScope: HelpPopupScope | undefined;
  let popups: ReturnType<typeof staffHelpPopups> | undefined;
  let unwatchPreference: (() => void) | undefined;
  let timer: number | undefined, boundHost: HTMLElement | null = null;
  let realtime = false;
  let lastRead = 0;
  const notificationList = createStageHelpNotificationList(refresh, async row => {
    const generation = run;
    if (!sourceApi || !resultApi || !current() || !rows.includes(row)) return;
    const saved = "source" in row ? row.source === "adjustment" ? await adjustments?.dismissAdjustment(row.change)
      : await resultApi.acknowledge(row) : await (await sourceApi).acknowledge(row);
    if (run !== generation || !current()) return;
    receiptRevision++;
    if (saved && boundHost) {
      rows = rows.map(item => receiptKey(item) === receiptKey(row) ? { ...item, unread: false } : item);
      if ("source" in row && row.source === "adjustment") publishAdjustments();
      countCards();
      display();
    }
    refresh();
  }, openReminder);

  async function markReminderRead(row: StaffReminder) {
    const generation = run, api = reminderApi, source = sourceApi;
    if (!api || !source || !current() || !reminders.includes(row)) return;
    const original = row.source === "stage" && originals.find(item => item.id === row.id && item.unread && item.alertAt &&
      row.remindedAt && micros(item.alertAt) <= micros(row.remindedAt));
    if (await api.acknowledge(row) && original && generation === run && current()) {
      await (await source).acknowledge(original);
    }
  }

  async function openReminder(row: StaffReminder, href: string) {
    const host = boundHost, generation = run;
    if (!host || !current() || !reminders.includes(row) || opening) return;
    opening = row;
    // Do not block navigation on an unavailable receipt service.
    let timeout: number | undefined;
    try {
      await Promise.race([markReminderRead(row), new Promise<void>(resolve => { timeout = window.setTimeout(resolve, 2200); })]);
    } catch { /* The unread request will remain available on the next read. */ }
    finally { window.clearTimeout(timeout); }
    if (generation !== run || opening !== row) return;
    opening = undefined;
    if (current() && boundHost === host && host.isConnected) window.location.assign(href);
  }

  function publishAdjustments(source:readonly StaffNotice[] = rows) {
    adjustmentFeed.publish(popupScope ? popupScope.projectId + ":" + popupScope.userId : "",
      source.flatMap(row => "source" in row && row.source === "adjustment" && row.unread ? [row.change] : []));
  }
  function countCards() {
    received = reminders.length + rows.filter(row => row.unread && isReceivedNotice(row, actorId)).length;
    sent = rows.filter(row => row.unread && !isReceivedNotice(row, actorId)).length;
    resultCount = reminders.length + rows.filter(row => row.unread && "source" in row).length;
  }

  // Some staff can use the calendar but have no general notifications page.
  // Keep the same scoped reads and receipts available from their header.
  function showScopedResults(event: MouseEvent) {
    if (!current() || !(resultCount || receiptAlerts().length || materialAlertCount()) || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (scopedDialog) return;
    const dialog = document.createElement("dialog");
    dialog.className = "staff-results-dialog";
    dialog.setAttribute("aria-label", "업무 요청과 결과");
    dialog.innerHTML = '<section class="stage-notification-page"><header class="stage-notification-heading"><h1>업무 요청과 결과</h1><button type="button" class="stage-notification-action">닫기</button></header><div data-stage-notification-list></div></section>';
    document.querySelector(".admin-app")?.append(dialog);
    if (!dialog.isConnected) return;
    scopedDialog = dialog;
    dialog.querySelector("button")!.onclick = () => dialog.close();
    dialog.onclose = () => {
      dialog.remove();
      if (dialog !== scopedDialog) return;
      scopedDialog = undefined;
      rows = []; originals = [];
      display();
    };
    phase = "loading";
    display();
    dialog.showModal();
    refresh();
  }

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

  let journalCount = 0;
  function displayBell() {
    const bell = document.querySelector<HTMLButtonElement>(".admin-notification:not([data-journal-bell])");
    const active = current();
    const ready = active && phase === "ready";
    const receiptRows = active ? receiptAlerts() : [];
    const mine = receiptRows.filter(r=>r.recipientId===actorId).length;
    const incoming = (ready ? received : 0)+mine, outgoing = (ready ? sent : 0)+receiptRows.length-mine;
    const gaps = active ? materialAlertCount() : 0;
    const evidence = gaps ? materialAlertSummary() : "";
    const visibleCount = incoming + outgoing + gaps + journalCount;
    const badge = document.querySelector<HTMLElement>("[data-stage-help-count-label]");
    if (badge) badge.textContent = visibleCount ? `${visibleCount}건` : "";
    if (bell) {
      if (incoming + gaps + journalCount) bell.dataset.stageHelpCount = String(incoming + gaps + journalCount);
      else delete bell.dataset.stageHelpCount;
      if (outgoing) bell.dataset.stageSentCount = String(outgoing);
      else delete bell.dataset.stageSentCount;
      const priority = ready && reminders.length ? "재요청 " + reminders.length + "건" : "";
      bell.setAttribute("aria-label", ["내 알림", journalCount && `교육일지 ${journalCount}건`, evidence, priority, incoming && `${priority || resultCount ? "받은 요청" : "단계 요청"} ${incoming}건`, outgoing && `보낸 요청 처리 ${outgoing}건`].filter(Boolean).join(" · "));
      bell.title = visibleCount ? (priority ? priority + " · " : "") + `받은 요청 ${incoming}건 · 보낸 요청 처리 ${outgoing}건` : "내 알림";
      if (gaps || journalCount) bell.title = bell.getAttribute("aria-label")!;
    }
    let calendarBell = document.querySelector<HTMLAnchorElement>("a.workflow-scope-notification");
    if (!bell && visibleCount) {
      if (!calendarBell) {
        calendarBell = document.createElement("a"); calendarBell.className = "workflow-scope-notification";
        document.querySelector(".admin-topbar-actions")?.prepend(calendarBell);
      }
      calendarBell.href = gaps && !incoming && !outgoing ? "?view=common-staff-duties"
        : "?view=common-staff-duties&stageInbox=1" + (incoming ? "" : "&stageDirection=sent");
      calendarBell.onclick = resultCount || receiptRows.length || gaps ? showScopedResults : null;
      calendarBell.textContent = [incoming && `${reminders.length ? "재요청 포함 " : "요청 "}${incoming}`, outgoing && `처리 ${outgoing}`].filter(Boolean).join(" · ");
      calendarBell.setAttribute("aria-label", reminders.length ? `재요청 ${reminders.length}건 포함 · 받은 요청 ${incoming}건 · 보낸 요청 처리 ${outgoing}건` : outgoing
        ? `받은 요청 ${incoming}건 · 보낸 요청 처리 ${outgoing}건`
        : resultCount ? `받은 요청 알림 ${incoming}건` : `단계 자료 요청 알림 ${incoming}건`);
      if (gaps) {
        calendarBell.textContent = [calendarBell.textContent,"자료 "+gaps].filter(Boolean).join(" · ");
        calendarBell.setAttribute("aria-label",[incoming||outgoing ? calendarBell.getAttribute("aria-label") : "", evidence].filter(Boolean).join(" · "));
      }
    } else calendarBell?.remove();
  }
  function display() {
    displayPreference();
    displayBell();
    const active = current();
    const host = document.querySelector<HTMLElement>("[data-stage-notification-list]");
    boundHost = host;
    receiptSurface?.display(active ? host : null);
    if (!host || !active) {
      if (active) notificationList.detach();
      else { notificationList.clear(); host?.replaceChildren(); }
      return;
    }
    notificationList.update(host, { actorId, phase: denied ? "denied" : phase, rows, reminders, refreshing: loading, warning });
  }
  function refresh() {
    if (!load || !current() || document.hidden) return;
    if (loading) { queued = true; return; }
    lastRead = Date.now();
    refreshWorkReceipts();
    materials?.poll();
    loading = true; queued = false; const generation = run;
    const includeList = !!boundHost, revision = receiptRevision;
    display();
    void load(includeList).then(value => {
      if (run !== generation || !current()) return;
      if (revision !== receiptRevision) { queued = true; return; }
      denied = false;
      warning = value.warning;
      reminders = value.reminders;
      const stageReminders = reminders.filter(row => row.source === "stage");
      const stageIds = new Set(stageReminders.map(row => row.id));
      const alerts = value.summary?.alerts ?? [];
      const duplicate = alerts.filter(row => row.kind === "request" && stageIds.has(row.id));
      // A summary contains only the twelve most recent alerts. Older servers
      // lack originalUnread, so only subtract a matching alert in that case.
      const duplicateCount = stageReminders.filter(row =>
        row.originalUnread ?? duplicate.some(original => original.id === row.id)).length;
      received = reminders.length + Math.max(0, (value.summary?.receivedCount ?? value.count) - duplicateCount);
      const unreadResults = value.results.filter(row => row.unread);
      publishAdjustments(unreadResults);
      const incomingResults = unreadResults.filter(row => isReceivedNotice(row, actorId)).length;
      received += incomingResults;
      resultCount = reminders.length + unreadResults.length;
      sent = (value.summary?.sentCount ?? 0) + unreadResults.length - incomingResults;
      if (boundHost && !includeList) queued = true;
      else {
        phase = "ready";
        originals = boundHost ? value.rows.filter(row => stageIds.has(row.id) && row.recipientId === actorId) : [];
        rows = boundHost ? [...value.rows.filter(row => !originals.includes(row)), ...value.results] : [];
        // Both badges and tabs reflect the same snapshot, even if a check was
        // undone between the parallel summary and inbox reads.
        if (boundHost && rows.every(row => row.unread !== undefined)) countCards();
      }
      popups?.update([...alerts.filter(row => !duplicate.includes(row)), ...unreadResults,
        ...reminders.map(row => ({...row, kind:"reminder" as const, occurredAt:row.remindedAt!}))]);
    }).catch((error: unknown) => { if (run === generation && current()) {
      denied = !!error && typeof error === "object" && "code" in error && error.code === "access";
      resultCount = received = sent = 0; rows = []; reminders = []; originals = []; phase = "error"; popups?.clearVisible();
      publishAdjustments([]);
    } })
      .finally(() => {
        if (run !== generation) return;
        loading = false; display();
        if (queued) refresh();
      });
  }
  let scheduled = false;
  function changed() {
    // One revision wakes several views. Read the bell only once per change.
    if (scheduled) return;
    const generation = run;
    scheduled = true;
    queueMicrotask(() => {
      if (generation !== run) return;
      scheduled = false;
      refresh();
    });
  }
  // Returning to a tab can emit visibilitychange and focus more than once.
  // Keep actual assignment changes independent of this foreground burst.
  let foreground: number | undefined;
  function resume() {
    window.clearTimeout(foreground);
    if (!document.hidden) foreground = window.setTimeout(refresh, 40);
  }
  const events = [stageHelpChanged, dotAssignmentChanged, reminderChanged];
  function clear() {
    receiptSurface?.dispose(); receiptSurface=undefined;
    stopReceipts?.(); stopReceipts=undefined;
    materials?.dispose(); materials=undefined;
    stopWatching?.(); stopWatching = undefined; resultApi = undefined;
    unbindOffers?.(); unbindOffers = undefined;
    adjustments = undefined; publishAdjustments([]);
    lastRead = 0; realtime = false;
    reminderApi = undefined; reminders = []; originals = []; opening = undefined; scheduled = false;
    scopedDialog?.remove(); scopedDialog = undefined; resultCount = 0; warning = "";
    popups?.dispose(); popups = undefined; popupScope = undefined;
    unwatchPreference?.(); unwatchPreference = undefined;
    run++; denied = false; key = ""; load = null; sourceApi = undefined; current = () => false;
    rows = []; received = sent = 0; actorId = ""; phase = "loading"; loading = false; queued = false;
    events.forEach(event => window.removeEventListener(event, changed));
    window.clearTimeout(foreground);
    window.clearInterval(timer); window.removeEventListener("focus", resume);
    document.removeEventListener("visibilitychange", resume); display();
  }
  function bind(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean, membershipRevision: number) {
    const next = bindingKey(scope, membershipRevision);
    if (key === next) {
      current = active;
      const nextHost = document.querySelector("[data-stage-notification-list]");
      const opened = !!nextHost && boundHost !== nextHost;
      if (opened && !boundHost && !denied) phase = "loading";
      if (!nextHost) { rows = []; originals = []; }
      display(); if (opened) refresh(); return;
    }
    clear(); key = next; actorId = scope.userId; current = active;
    const generation = run;
    popupScope = scope;
    popups = staffHelpPopups(scope, () => generation === run && current(), row => {
      const match = reminders.find(r => r.source === row.source && r.id === row.id && r.remindedAt === row.remindedAt);
      if (match) void markReminderRead(match).catch(() => { /* Keep it in the bell for a retry. */ });
    });
    unwatchPreference = watchHelpPopupPreference(scope, () => {displayPreference();receiptSurface?.display(boundHost);});
    let supportsPopups = true;
    const api = import("./staff-workflow-stage-help-api").then(({ createStaffStageHelpApi }) =>
      createStaffStageHelpApi(client, scope, () => generation === run && current()));
    sourceApi = api;
    const valid = () => generation === run && current();
    stopReceipts=bindWorkReceipts(client,scope,valid);
    materials=bindPendingMaterials(client,scope,valid,display);
    receiptSurface=receiptNoticeSurface(scope,valid,display,showScopedResults);
    const resultsApi = staffResultApi(client, scope, valid);
    const adjustmentApi = createDotAdjustmentNoticeApi(client, scope, valid);
    adjustments = adjustmentApi;
    unbindOffers = bindTransferOffers(scope.projectId + ":" + scope.userId, valid, adjustmentApi);
    const remindersApi = staffReminderApi(client, scope, valid);
    reminderApi = remindersApi;
    resultApi = resultsApi;
    // The existing focus/visibility checks and polling also cover blocked sockets.
    try {
      stopWatching = watchStaffResults(client, scope, valid, () => {
        window.dispatchEvent(new Event(dotAssignmentChanged));
        window.dispatchEvent(new Event(stageHelpChanged));
        window.dispatchEvent(new Event(reminderChanged));
      }, connected => { if (generation === run) realtime = connected; });
    } catch { /* Realtime unavailable in this browser. */ }
    load = async includeList => {
      // Read each permission-checked source independently. A partial failure
      // never keeps stale rows or suppresses another source's valid results.
      const stages = api.then(async source => {
        const alerts = supportsPopups ? source.alerts().then(value => {
          if (!value) supportsPopups = false;
          return value;
        }).catch(() => null) : Promise.resolve(null);
        const [summary, items] = await Promise.all([alerts, includeList ? source.inbox() : []]);
        const personal = items.filter(row => row.senderId === scope.userId || row.recipientId === scope.userId);
        const count = summary?.count ?? (includeList
          ? personal.filter(row => stageHelpNeedsAction(row, scope.userId)).length : await source.count());
        return { count, rows: personal, summary };
      });
      let partial = false;
      const [stage, outcome, reminder, changes] = await Promise.allSettled([
        stages, resultsApi.list(includeList, () => { partial = true; }), remindersApi.list(), adjustmentApi.adjustmentNotices(),
      ]);
      const results = outcome.status === "fulfilled" ? outcome.value : [];
      if (changes.status === "fulfilled") results.push(...latestNotices(changes.value).map(adjustmentResult));
      const reminders = reminder.status === "fulfilled" ? reminder.value
        .filter(row => row.direction === "received" && row.unread && row.remindedAt)
        .sort((a, b) => micros(b.remindedAt!) - micros(a.remindedAt!)) : [];
      if (stage.status === "rejected" && !results.length && !reminders.length) throw stage.reason;
      const missing = [stage.status === "rejected" && "단계 요청", (outcome.status === "rejected" || partial) && "협조·공유 결과",
        reminder.status === "rejected" && "재요청", changes.status === "rejected" && "협조 변경 알림"].filter(Boolean);
      return {
        ...(stage.status === "fulfilled" ? stage.value : { count: 0, rows: [], summary: null }),
        reminders, results, warning: missing.length ? missing.join(", ") + " 일부를 불러오지 못했습니다." : "",
      };
    };
    events.forEach(event => window.addEventListener(event, changed));
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    // Subscription events and manual reads remain immediate. Poll at the
    // original cadence after any failure, or when the socket is unavailable.
    timer = window.setInterval(() => {
      if (loading || (realtime && phase === "ready" && !warning && Date.now() - lastRead < 59_000)) return;
      refresh();
    }, 15_000);
    display(); refresh();
  }
  return {
    clear, bind,
    setJournalCount(count: number) {
      if (journalCount !== count) { journalCount = count; displayBell(); }
    },
    mounted: (scope: HelpPopupScope, membershipRevision: number) =>
      !!boundHost?.isConnected && current() && key === bindingKey(scope, membershipRevision),
  };
}

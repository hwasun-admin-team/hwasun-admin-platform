import { stageHelpHref } from "./staff-workflow-help-address";
import type { StageHelpAlert as StageAlert } from "./staff-workflow-stage-help-api";
import { resultHref, resultLabel, resultPerson, type StaffResult } from "./staff-result-notifications";
import type { StaffReminder } from "./staff-request-reminders";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import { isTransferOffer, noticeAction, showTransferOffer } from "./dot-adjustment-notices";
type StageHelpAlert = StageAlert | StaffResult | (StaffReminder & { kind:"reminder"; occurredAt:string });
import { helpPopupsMuted, setHelpPopupsMuted, watchHelpPopupPreference, type HelpPopupScope } from "./staff-help-popup-preference";
import "./staff-workflow-help-popups.css";
import { statusToastDuration } from "./status-toast";

const alertKey = (alert: StageHelpAlert) => ["source" in alert ? alert.source : "stage", alert.kind, alert.id, alert.occurredAt,
  alert.kind === "adjustment" && alert.change.canOpen].join(":");
const alertOrder = (a: StageHelpAlert, b: StageHelpAlert) => b.occurredAt.localeCompare(a.occurredAt);
const clock = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit",
});

export function staffHelpPopups(scope: HelpPopupScope, active: () => boolean, onOpenReminder: (row: StaffReminder) => void) {
  const box = document.createElement("section");
  box.className = "stage-help-popups";
  box.setAttribute("aria-label", "새 업무 알림");
  const announcement = document.createElement("p");
  announcement.className = "stage-help-popup-announcement";
  announcement.setAttribute("role", "status");
  const cards = new Map<string, HTMLElement>();
  box.append(announcement);
  let timer: number | undefined;
  let initialized = false;
  // A later result from another feed must not suppress a delayed priority alert.
  const streams = ["reminder","adjustment","work"].map(kind => ({kind, newest:"", seen:new Set<string>()}));
  let visible: StageHelpAlert[] = [];
  let returnFocus: HTMLElement | undefined;

  function attach() {
    if (!visible.length || !active() || helpPopupsMuted(scope)) return;
    const drawers = document.querySelectorAll<HTMLDialogElement>("dialog.shared-duty-calendar-drawer[open]");
    const owner = drawers[drawers.length - 1] ?? document.body;
    if (box.parentElement !== owner) owner.append(box);
  }

  const drawers = new MutationObserver(changes => {
    if (visible.length && changes.some(change => change.type === "attributes" || change.target === document.body)) attach();
  });

  function clearVisible() {
    window.clearTimeout(timer);
    visible = [];
    cards.clear();
    announcement.textContent = "";
    box.replaceChildren(announcement);
    box.remove();
    drawers.disconnect();
  }

  function startTimer() {
    window.clearTimeout(timer);
    if (visible.length && !box.matches(":hover") && !box.contains(document.activeElement)) {
      timer = window.setTimeout(clearVisible, statusToastDuration);
    }
  }

  box.addEventListener("pointerenter", () => window.clearTimeout(timer));
  box.addEventListener("pointerleave", startTimer);
  box.addEventListener("focusin", event => {
    if (event.relatedTarget instanceof HTMLElement && !box.contains(event.relatedTarget)) returnFocus = event.relatedTarget;
    window.clearTimeout(timer);
  });
  box.addEventListener("focusout", () => queueMicrotask(startTimer));

  function labelledButton(label: string, style: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = style;
    button.textContent = label;
    return button;
  }

  function dismiss(alert: StageHelpAlert) {
    const restore = box.contains(document.activeElement);
    visible = visible.filter(item => alertKey(item) !== alertKey(alert));
    render();
    if (restore) (box.querySelector("a") ?? returnFocus)?.focus({ preventScroll: true });
  }

  function card(alert: StageHelpAlert) {
    const item = document.createElement("article");
    item.className = "stage-help-popup";
    const caption = document.createElement("div");
    caption.className = "stage-help-popup-heading";
    const kind = document.createElement("strong");
    const request = alert.kind === "request";
    const completion = alert.kind === "completion";
    if (alert.kind === "reminder") item.dataset.priority = "reminder";
    kind.textContent = alert.kind === "reminder" ? "재요청 · 우선 처리" : "source" in alert ? resultLabel(alert) : request ? "받은 자료 요청" : completion ? "요청한 업무 완료" : "자료 답변 도착";
    const at = document.createElement("time");
    at.dateTime = alert.occurredAt;
    at.textContent = clock.format(new Date(alert.occurredAt));
    const close = labelledButton("×", "stage-help-popup-close");
    close.setAttribute("aria-label", "이 알림 닫기");
    close.onclick = () => dismiss(alert);
    caption.append(kind, at, close);

    const task = document.createElement("p");
    task.className = "stage-help-popup-task";
    task.textContent = [...new Set([alert.kind === "reminder" ? "요청자 " + alert.person : "source" in alert ? resultPerson(alert) : "", alert.title, alert.stepTitle,
      "source" in alert && alert.source === "handoff" ? "" : alert.target].filter(Boolean))].join(" · ");
    const actions = document.createElement("div");
    actions.className = "stage-help-popup-actions";
    const link = document.createElement("a");
    if (alert.kind === "reminder") {
      link.href = alert.source === "dot" ? dotAssignmentHref(alert.id) : stageHelpHref(alert.id);
      link.onclick = () => { if (active()) onOpenReminder(alert); };
    } else link.href = "source" in alert ? resultHref(alert) : stageHelpHref(alert.id);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = alert.kind === "adjustment" ? noticeAction(alert.change)
      : alert.kind === "reminder" ? "협조 열기" : "source" in alert ? "결과 열기" : request || completion ? "요청 열기" : "답변 열기";
    link.setAttribute("aria-description", "새 탭에서 열기");
    const mute = labelledButton("팝업 끄기", "stage-help-popup-mute");
    mute.onclick = () => {
      setHelpPopupsMuted(scope, true);
      returnFocus?.focus({ preventScroll: true });
    };
    if (alert.kind === "adjustment" && isTransferOffer(alert.change)) {
      const respond = labelledButton(noticeAction(alert.change), "stage-help-popup-offer");
      respond.onclick = () => {
        if (active()) showTransferOffer(alert.change);
        dismiss(alert);
      };
      actions.append(respond);
    } else if (alert.kind !== "adjustment" || alert.change.canOpen) actions.append(link);
    actions.append(mute);
    item.append(caption, task, actions);
    return item;
  }

  function render(announced = 0) {
    if (!visible.length) { clearVisible(); return; }
    const keys = new Set(visible.map(alertKey));
    for (const [key, item] of cards) {
      if (keys.has(key)) continue;
      item.remove();
      cards.delete(key);
    }
    let previous: HTMLElement = announcement;
    for (const alert of visible) {
      const key = alertKey(alert);
      const item = cards.get(key) ?? card(alert);
      cards.set(key, item);
      if (previous.nextElementSibling !== item) previous.after(item);
      previous = item;
    }
    attach();
    drawers.observe(document.body, { attributes: true, attributeFilter: ["open"], childList: true, subtree: true });
    if (announced) requestAnimationFrame(() => { announcement.textContent = (visible.some(row => row.kind === "reminder") ? "우선 재요청 포함 · 새 업무 알림 " : "새 단계 업무 알림 ") + announced + "건"; });
    startTimer();
  }

  function update(alerts: StageHelpAlert[]) {
    const sorted = [...alerts].sort(alertOrder);
    const found: StageHelpAlert[] = [];
    for (const stream of streams) {
      const group = sorted.filter(row => (row.kind === "reminder" || row.kind === "adjustment" ? row.kind : "work") === stream.kind);
      if (initialized) found.push(...group.filter(row => row.occurredAt > stream.newest ||
        row.occurredAt === stream.newest && !stream.seen.has(alertKey(row))));
      if (group.length && group[0].occurredAt > stream.newest) {
        stream.newest = group[0].occurredAt;
        stream.seen.clear();
      }
      for (const row of group) {
        if (row.occurredAt === stream.newest) stream.seen.add(alertKey(row));
      }
    }
    initialized = true;
    if (helpPopupsMuted(scope)) return;
    const stillPending = new Set(alerts.map(alertKey));
    const retained = visible.filter(alert => stillPending.has(alertKey(alert)));
    if (found.length || retained.length !== visible.length) {
      // Keep the timestamp watermark chronological, prioritize only the display.
      visible = [...found, ...retained]
        .sort((a,b) => Number(b.kind === "reminder") - Number(a.kind === "reminder")).slice(0, 3);
      render(found.length);
    }
  }

  const unwatch = watchHelpPopupPreference(scope, () => {
    if (helpPopupsMuted(scope)) clearVisible();
  });
  return { update, clearVisible, dispose: () => { unwatch(); clearVisible(); } };
}

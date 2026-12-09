import { stageHelpHref } from "./staff-workflow-help-address";
import type { StageHelpAlert } from "./staff-workflow-stage-help-api";
import { helpPopupsMuted, setHelpPopupsMuted, watchHelpPopupPreference, type HelpPopupScope } from "./staff-help-popup-preference";
import "./staff-workflow-help-popups.css";

const expiry = 12_000;
const alertKey = (alert: StageHelpAlert) => [alert.kind, alert.id, alert.occurredAt].join(":");
const alertOrder = (a: StageHelpAlert, b: StageHelpAlert) => b.occurredAt.localeCompare(a.occurredAt);
const clock = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit",
});

export function staffHelpPopups(scope: HelpPopupScope, active: () => boolean) {
  const box = document.createElement("section");
  box.className = "stage-help-popups";
  box.setAttribute("aria-label", "새 업무 알림");
  const announcement = document.createElement("p");
  announcement.className = "stage-help-popup-announcement";
  announcement.setAttribute("role", "status");
  const cards = new Map<string, HTMLElement>();
  box.append(announcement);
  let timer: number | undefined;
  let newest: string | undefined;
  const seenAtNewest = new Set<string>();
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
      timer = window.setTimeout(clearVisible, expiry);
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
    kind.textContent = request ? "받은 자료 요청" : "자료 답변 도착";
    const at = document.createElement("time");
    at.dateTime = alert.occurredAt;
    at.textContent = clock.format(new Date(alert.occurredAt));
    const close = labelledButton("×", "stage-help-popup-close");
    close.setAttribute("aria-label", "이 알림 닫기");
    close.onclick = () => dismiss(alert);
    caption.append(kind, at, close);

    const task = document.createElement("p");
    task.className = "stage-help-popup-task";
    task.textContent = alert.title === alert.stepTitle ? alert.title : alert.title + " · " + alert.stepTitle;
    const actions = document.createElement("div");
    actions.className = "stage-help-popup-actions";
    const link = document.createElement("a");
    link.href = stageHelpHref(alert.id);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = request ? "요청 열기" : "답변 열기";
    link.setAttribute("aria-description", "새 탭에서 열기");
    const mute = labelledButton("팝업 끄기", "stage-help-popup-mute");
    mute.onclick = () => {
      setHelpPopupsMuted(scope, true);
      returnFocus?.focus({ preventScroll: true });
    };
    actions.append(link, mute);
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
    for (const alert of [...visible].reverse()) {
      const key = alertKey(alert);
      if (cards.has(key)) continue;
      const item = card(alert);
      cards.set(key, item);
      announcement.after(item);
    }
    attach();
    drawers.observe(document.body, { attributes: true, attributeFilter: ["open"], childList: true, subtree: true });
    if (announced) requestAnimationFrame(() => { announcement.textContent = "새 단계 업무 알림 " + announced + "건"; });
    startTimer();
  }

  function update(alerts: StageHelpAlert[]) {
    const sorted = [...alerts].sort(alertOrder);
    const baseline = newest;
    const found = baseline === undefined ? [] : sorted.filter(alert =>
      alert.occurredAt > baseline || alert.occurredAt === baseline && !seenAtNewest.has(alertKey(alert)));
    const latest = sorted[0]?.occurredAt;
    if (newest === undefined || latest && latest > newest) {
      newest = latest ?? "";
      seenAtNewest.clear();
    }
    for (const alert of sorted) {
      if (alert.occurredAt === newest) seenAtNewest.add(alertKey(alert));
    }
    if (helpPopupsMuted(scope)) return;
    const stillPending = new Set(alerts.map(alertKey));
    const retained = visible.filter(alert => stillPending.has(alertKey(alert)));
    if (found.length || retained.length !== visible.length) {
      visible = [...found, ...retained].slice(0, 3);
      render(found.length);
    }
  }

  const unwatch = watchHelpPopupPreference(scope, () => {
    if (helpPopupsMuted(scope)) clearVisible();
  });
  return { update, clearVisible, dispose: () => { unwatch(); clearVisible(); } };
}

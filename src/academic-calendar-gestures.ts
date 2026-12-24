import { calendarWeekStart } from "./staff-duty-calendar-days";
import { dutyDateAdd } from "./staff-duty-progress";
import "./academic-calendar-gestures.css";

const daySelector = ".schedule-days button.schedule-day[data-date]:enabled";
const ordered = (a: string, b: string): [string, string] => a <= b ? [a, b] : [b, a];

function destination(day: string, key: string, shift: boolean) {
  switch (key) {
    case "ArrowLeft": return dutyDateAdd(day, -1);
    case "ArrowRight": return dutyDateAdd(day, 1);
    case "ArrowUp": return dutyDateAdd(day, -7);
    case "ArrowDown": return dutyDateAdd(day, 7);
    case "Home": return calendarWeekStart(day);
    case "End": return dutyDateAdd(calendarWeekStart(day), 6);
    case "PageUp":
    case "PageDown": {
      const date = new Date(day + "T00:00:00Z");
      const delta = (key === "PageUp" ? -1 : 1) * (shift ? 12 : 1);
      date.setUTCMonth(date.getUTCMonth() + delta, 1);
      const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      date.setUTCDate(Math.min(last, Number(day.slice(8))));
      return date.toISOString().slice(0, 10);
    }
  }
}

/** Only a completed gesture opens an editor. Normal day clicks belong to the workspace. */
export function bindAcademicGestures(root: HTMLElement, signal: AbortSignal, handlers: {
  range(start: string, end: string): void;
  openDay(date: string): void;
  moveMonth(date: string): void;
}) {
  const find = (day: string) => root.querySelector<HTMLButtonElement>(daySelector + '[data-date="' + day + '"]');
  const cell = (target: EventTarget | null) => {
    const button = target instanceof Element ? target.closest<HTMLButtonElement>(daySelector) : null;
    return button && root.contains(button) ? button : null;
  };
  const under = (event: PointerEvent) => cell(document.elementFromPoint(event.clientX, event.clientY))?.dataset.date;
  let drag: { id: number; origin: HTMLButtonElement; last?: string } | undefined;
  let anchor = "";
  let suppressClick = false;

  function paint(first: string, last: string) {
    const [start, end] = ordered(first, last);
    root.querySelectorAll<HTMLButtonElement>(daySelector).forEach(button => {
      const date = button.dataset.date!;
      if (date >= start && date <= end) {
        button.dataset.rangePreview = date === start || date === end ? "edge" : "inside";
      } else delete button.dataset.rangePreview;
    });
  }
  function clear() {
    root.querySelectorAll<HTMLElement>("[data-range-preview]").forEach(el => {
      delete el.dataset.rangePreview;
      el.removeAttribute("aria-description");
    });
  }
  function cancel() {
    if (drag) {
      const { origin, id } = drag;
      drag = undefined;
      suppressClick = true;
      if (origin.hasPointerCapture(id)) origin.releasePointerCapture(id);
    }
    anchor = "";
    clear();
  }
  signal.addEventListener("abort", cancel, { once: true });
  window.addEventListener("blur", cancel, { signal });

  root.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    if (anchor || drag) cancel();
    suppressClick = false;
    const origin = cell(event.target);
    // Touch uses the editor's calendar so scrolling a long month stays native.
    if (!origin || event.pointerType === "touch") return;
    origin.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, origin, last: origin.dataset.date };
  }, { signal });
  root.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.id) return;
    const day = under(event);
    if (drag.last === day) return;
    drag.last = day;
    suppressClick = true;
    if (day) paint(drag.origin.dataset.date!, day);
    else clear();
  }, { signal });
  root.addEventListener("pointerup", event => {
    if (event.pointerId !== drag?.id) return;
    const start = drag.origin.dataset.date!, end = under(event);
    drag = undefined;
    clear();
    if (end === start) return;
    suppressClick = true;
    if (end) handlers.range(...ordered(start, end));
  }, { signal });
  const interrupted = (event: PointerEvent) => { if (event.pointerId === drag?.id) cancel(); };
  root.addEventListener("pointercancel", interrupted, { signal });
  root.addEventListener("lostpointercapture", interrupted, { signal });
  root.addEventListener("click", event => {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { signal, capture: true });

  root.addEventListener("focusout", event => {
    if (anchor && !cell(event.relatedTarget)) cancel();
  }, { signal });
  root.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape" && (anchor || drag)) {
      event.preventDefault();
      const origin = drag?.origin ?? find(anchor);
      cancel();
      origin?.focus();
      return;
    }
    const day = cell(event.target)?.dataset.date;
    if (!day || drag) return;
    if (anchor && event.key === "Enter") {
      event.preventDefault();
      const dates = ordered(anchor, day);
      cancel();
      handlers.range(...dates);
      return;
    }
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      cancel();
      handlers.openDay(day);
      return;
    }
    const next = destination(day, event.key, event.shiftKey);
    if (!next) {
      if (anchor && (event.key === "Tab" || event.key === " ")) cancel();
      return;
    }
    event.preventDefault();
    if (next < "1900-01-01" || next > "2100-12-31") return;
    const target = find(next);
    if (event.shiftKey && event.key.startsWith("Arrow")) {
      if (!target) return;
      anchor ||= day;
      clear();
      paint(anchor, next);
      const [from, to] = ordered(anchor, next);
      target.setAttribute("aria-description", from + "부터 " + to + "까지 선택. Enter로 등록 창 열기, Escape로 취소");
    } else cancel();
    if (target) target.focus();
    else handlers.moveMonth(next);
  }, { signal });
}

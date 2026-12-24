import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useResultNotice } from "./status-toast-view";
import { createPortal } from "react-dom";
import { opsDate, opsUUID } from "./operations-model";
import "./workflow-inbox-calendar.css";

type Dates = Record<string, string>;
const emptyDates: Dates = {};

function readDates(prefix: string): Dates {
  const dates: Dates = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const id = key.slice(prefix.length), day = localStorage.getItem(key);
    if (opsUUID(id) && opsDate(day)) dates[id] = day;
  }
  return dates;
}

export function useInboxFollowUps(scope?: string) {
  const key = scope && scope + ":personal-dot-followup:";
  const [saved, setSaved] = useState<{ key: string; dates: Dates }>();
  useEffect(() => {
    if (!key) return;
    const prefix = key;
    function load() {
      try { setSaved({ key: prefix, dates: readDates(prefix) }); }
      catch { setSaved(undefined); }
    }
    function changed(event: StorageEvent) { if (event.key === null || event.key.startsWith(prefix)) load(); }
    load();
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [key]);
  function save(id: string, day: string): boolean {
    if (!key || !opsUUID(id) || day && !opsDate(day)) return false;
    try {
      if (day) localStorage.setItem(key + id, day);
      else localStorage.removeItem(key + id);
      setSaved({ key, dates: readDates(key) });
      return true;
    } catch { return false; }
  }
  return { dates: saved && saved.key === key ? saved.dates : emptyDates, save };
}

export type RequestPreview = {
  key: string; title: string; message: string; person: string; action: string; open: () => void;
};

export function CalendarRequestBubble({ anchor, request, dismiss }: {
  anchor: HTMLElement; request: RequestPreview; dismiss: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const description = useId();
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    const previous = anchor.getAttribute("aria-describedby");
    anchor.setAttribute("aria-describedby", description);
    function place() {
      if (!node || !anchor.isConnected || !anchor.offsetWidth) { dismiss(); return; }
      const rect = anchor.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = node;
      const center = rect.left + rect.width / 2;
      const above = rect.top >= height + 20 || rect.top > innerHeight - rect.bottom;
      const left = Math.max(10, Math.min(innerWidth - width - 10, center - width / 2));
      node.hidden = rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth;
      node.style.left = left + "px";
      node.style.top = (above ? rect.top - height - 12 : rect.bottom + 12) + "px";
      node.style.setProperty("--pointer", Math.max(16, Math.min(width - 16, center - left)) + "px");
      node.dataset.above = String(above);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (node?.contains(document.activeElement)) anchor.focus({ preventScroll: true });
        dismiss();
      } else if (event.key === "Tab" && !event.shiftKey && event.target === anchor && !node?.hidden) {
        event.preventDefault();
        node?.querySelector("button")?.focus();
      }
    }
    function outside(event: Event) {
      if (event.target instanceof Node && !node?.contains(event.target) && !anchor.contains(event.target)) dismiss();
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(anchor);
    observer.observe(node);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      observer.disconnect();
      if (anchor.getAttribute("aria-describedby") === description) {
        if (previous) anchor.setAttribute("aria-describedby", previous);
        else anchor.removeAttribute("aria-describedby");
      }
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [anchor, description, dismiss]);
  return createPortal(<div ref={panel} className="calendar-request-bubble" role="group" aria-label="협조 요청 미리보기">
    <div id={description} role="status" data-status-toast="inline">
      <strong>{request.person ? request.person + " · " : ""}{request.title}</strong>
      <p>{request.message}</p>
    </div>
    <button type="button" className="calendar-request-go" onClick={request.open}>{request.action}</button>
    <button type="button" className="calendar-request-close" aria-label="요청 말풍선 닫기"
      onClick={() => { anchor.focus({ preventScroll: true }); dismiss(); }}>×</button>
  </div>, document.body);
}

export type InboxCalendar = {
  showReceived?: RefObject<(() => void) | null>;
  target: (kind: "dot" | "duty", id: string) => { date: string; reveal: (fallback?: () => void, request?: RequestPreview) => void } | undefined;
  clearPreview?: () => void;
  followUpTarget: (id: string, date: string) => (() => void) | undefined;
  followUps: ReturnType<typeof useInboxFollowUps>;
  detailHost?: HTMLDivElement | null;
};
export const InboxCalendarContext = createContext<InboxCalendar | null>(null);

export function InboxFollowUp({ id }: { id: string }) {
  const calendar = useContext(InboxCalendarContext);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [notice, setNotice, toastMode] = useResultNotice();
  if (!calendar) return null;
  const day = calendar.followUps.dates[id];
  const locate = day ? calendar.followUpTarget(id, day) : undefined;
  function save(value: string) {
    if (!calendar?.followUps.save(id, value)) {
      setNotice("이 브라우저에 후속 날짜를 저장하지 못했습니다. 저장 권한과 날짜를 확인해 주세요.");
      return;
    }
    setEditing(false);
    setNotice(value ? "내 후속 날짜를 저장했습니다." : "내 후속 날짜를 지웠습니다.", true);
  }
  return <div className="workflow-inbox-followup">
    {!editing ? <>{locate && <button type="button" onClick={locate}>내 후속일 {day}</button>}
      <button type="button" onClick={() => { setDraft(day ?? ""); setNotice(""); setEditing(true); }}>
      {locate ? "후속일 변경" : day ? "내 후속일 " + day + " 변경" : "내 후속일 지정"}
    </button></> : <form onSubmit={event => { event.preventDefault(); if (opsDate(draft)) save(draft); }}>
      <label>내 후속일<input type="date" min="1900-01-01" max="2200-12-31" required value={draft}
        onChange={event => setDraft(event.currentTarget.value)} /></label>
      <small>이 기기의 내 캘린더에만 표시됩니다.</small>
      <div><button type="submit" disabled={!opsDate(draft)}>후속일 저장</button>
        {day && <button type="button" onClick={() => save("")}>후속일 지우기</button>}
        <button type="button" onClick={() => { setEditing(false); setNotice(""); }}>취소</button></div>
    </form>}
    {notice && <p role="status" data-status-toast={toastMode}>{notice}</p>}
  </div>;
}

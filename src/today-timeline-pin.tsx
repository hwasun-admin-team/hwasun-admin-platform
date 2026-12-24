import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import timelineStyles from "./today-timeline.css?inline";
import statusStyles from "./status-toast.css?inline";
import { attachCalendarClock } from "./shared-duty-clock";
import { observeStatusToasts } from "./status-toast-observer";

type PinWindow = Window & {
  documentPictureInPicture?: {
    requestWindow: (options: { width: number; height: number }) => Promise<Window>;
  };
};

const unsupported = "이 환경에서는 창을 고정할 수 없습니다. PC용 Chrome이나 Edge에서 열거나 이 창을 다른 창 옆에 두세요.";
const failed = "창을 고정하지 못했습니다. 브라우저의 화면 속 화면 권한을 확인한 뒤 다시 시도해 주세요.";
const returned = "고정 창이 닫혔습니다. 다시 시도해도 바로 닫힌다면 주소를 복사해 PC용 Chrome이나 Edge에서 열어 주세요.";

// A new about:blank PiP document can defer fetching external stylesheets.
// Bring the timeline, its bundled font and the shared result layer with us.
function prepareDocument(target: Document) {
  target.title = "오늘 내 업무";
  target.documentElement.lang = "ko";
  target.body.classList.add("today-pin-window");
  const base = target.createElement("base");
  base.href = new URL(".", location.href).href;
  target.head.append(base);
  const style = target.createElement("style");
  style.textContent = timelineStyles + "\n" + statusStyles;
  target.head.append(style);
}

// A normal minimize leaves the PiP visible. Only try to raise the existing
// document when both surfaces actually go hidden in the same transition.
// Chrome can decline focus. Never poll, open another window or focus the host.
function watchPinVisibility(floating: Window) {
  const pip = floating.document;
  let hostHiddenAt = -Infinity;
  let pinHiddenAt = -Infinity;
  let attempted = false;
  let timer: number | undefined;
  function visibility(event: Event) {
    if (event.target === document) hostHiddenAt = document.hidden ? performance.now() : -Infinity;
    if (event.target === pip) pinHiddenAt = pip.hidden ? performance.now() : -Infinity;
    if (!document.hidden || !pip.hidden) {
      window.clearTimeout(timer);
      timer = undefined;
      if (!document.hidden && !pip.hidden) attempted = false;
      return;
    }
    if (attempted || timer !== undefined || Math.abs(hostHiddenAt - pinHiddenAt) > 1200) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      if (floating.closed || !document.hidden || !pip.hidden) return;
      attempted = true;
      try { floating.focus(); } catch { /* The user can still unpin in the original window. */ }
    }, 250);
  }
  document.addEventListener("visibilitychange", visibility);
  pip.addEventListener("visibilitychange", visibility);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", visibility);
    pip.removeEventListener("visibilitychange", visibility);
  };
}

// The abort signal belongs to this particular open request. It also covers
// logout or navigation while the browser is still creating the window.
export async function attachTodayPin(home: HTMLElement, panel: HTMLElement, signal: AbortSignal, onClosed: () => void) {
  const api = (window as PinWindow).documentPictureInPicture;
  if (signal.aborted || window.top !== window || !window.isSecureContext || !api?.requestWindow) return false;
  // Keep this call in the original click's transient user activation.
  const floating = await api.requestWindow({
    width: Math.min(420, Math.max(320, window.innerWidth)),
    height: Math.min(720, Math.max(420, window.screen.availHeight - 96)),
  });
  if (floating === window || floating.closed) throw Error();
  if (signal.aborted || !home.isConnected) {
    floating.close();
    return false;
  }
  let stopWatching: (() => void) | undefined;
  let stopClock: (() => void) | undefined;
  let stopStatuses: (() => void) | undefined;
  function restore() {
    stopClock?.();
    stopStatuses?.();
    stopWatching?.();
    signal.removeEventListener("abort", unpin);
    floating.removeEventListener("pagehide", closed);
    if (panel.parentElement !== home) home.append(panel);
  }
  function closed() {
    restore();
    onClosed();
  }
  function unpin() {
    restore();
    if (!floating.closed) floating.close();
  }
  try {
    prepareDocument(floating.document);
    stopStatuses = observeStatusToasts(floating.document);
    floating.addEventListener("pagehide", closed, { once: true });
    signal.addEventListener("abort", unpin, { once: true });
    // Move one persistent portal. Selection and pending saves belong to the
    // original authenticated React tree throughout.
    floating.document.body.append(panel);
    stopWatching = watchPinVisibility(floating);
    stopClock = attachCalendarClock(floating);
  } catch (error) {
    unpin();
    throw error;
  }
  return true;
}

function useTimelinePin() {
  const slot = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [panel] = useState(() => {
    const host = document.createElement("div");
    host.className = "today-pin-root";
    return host;
  });
  const [notice, setNotice] = useState("");
  const [pinned, setPinned] = useState(false);
  const [opening, setOpening] = useState(false);
  const request = useRef<AbortController | null>(null);
  const restoreFocus = useRef(false);

  useLayoutEffect(() => {
    slot.current!.append(panel);
    function dispose() {
      request.current?.abort();
      request.current = null;
    }
    function leave() {
      dispose();
      setOpening(false);
      setPinned(false);
    }
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      dispose();
      panel.remove();
    };
  }, [panel]);

  useLayoutEffect(() => {
    if (restoreFocus.current && !opening) {
      restoreFocus.current = false;
      button.current?.focus({ preventScroll: true });
    }
  }, [opening, pinned, notice]);

  const unpin = useCallback(() => {
    restoreFocus.current = true;
    try { window.focus(); } catch { /* The browser controls focus between windows. */ }
    request.current?.abort();
    request.current = null;
    setPinned(false);
  }, []);

  async function pin() {
    if (request.current || !slot.current) return;
    const ticket = new AbortController();
    request.current = ticket;
    setOpening(true);
    setNotice("");
    const started = Date.now();
    function closed() {
      if (request.current !== ticket) return;
      request.current = null;
      restoreFocus.current = document.hasFocus();
      setOpening(false);
      setPinned(false);
      if (Date.now() - started < 3000) setNotice(returned);
    }
    // Some embedded browsers expose the API but leave the request pending.
    const timeout = window.setTimeout(() => {
      if (request.current !== ticket) return;
      request.current = null;
      ticket.abort();
      setOpening(false);
      setNotice(unsupported);
    }, 10_000);
    try {
      const opened = await attachTodayPin(slot.current, panel, ticket.signal, closed);
      if (request.current !== ticket) return;
      if (!opened) {
        request.current = null;
        setNotice(unsupported);
      }
      setPinned(opened);
    } catch {
      if (request.current !== ticket) return;
      request.current = null;
      setNotice(failed);
    } finally {
      window.clearTimeout(timeout);
    }
    restoreFocus.current = true;
    setOpening(false);
  }
  function dismiss() {
    restoreFocus.current = true;
    setNotice("");
  }
  return { panel, slot, button, pin, unpin, pinned, opening, notice, dismiss };
}

function PinHelp({ notice, dismiss }: { notice: string; dismiss: () => void }) {
  const [copy, setCopy] = useState<"ready" | "copied" | "manual">("ready");
  // No user identifiers, filters, callback parameters or selected date in the link.
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("view", "common-staff-duties");
  url.searchParams.set("dutyWindow", "today");
  const linkLabel = "오늘의 업무 주소";
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(url.href);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  }
  return <div className="today-pin-notice" role="status">
    <div>{notice}
      {copy === "manual" ? <input aria-label={linkLabel} readOnly value={url.href} onFocus={e => e.currentTarget.select()} /> :
        <button type="button" onClick={() => void copyAddress()}>{copy === "copied" ? "주소 복사됨" : linkLabel + " 복사"}</button>}
    </div>
    <button type="button" aria-label="고정 안내 닫기" onClick={dismiss}>×</button>
  </div>;
}

export function TodayTimelinePin({ children }: {
  children: (pin: ReactNode, pinned: boolean, notice: ReactNode) => ReactNode;
}) {
  const { panel, slot, button, pin, unpin, pinned, opening, notice, dismiss } = useTimelinePin();
  const label = pinned ? "고정 해제" : "항상 위에 고정";
  const control = <button ref={button} className="today-pin" type="button"
    aria-label={label} title={label} disabled={opening} aria-pressed={pinned}
    onClick={pinned ? unpin : () => void pin()}>
    <svg viewBox="0 0 24 24" width="18" height="18" fill={pinned ? "currentColor" : "none"}
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 3h10v2l-1.5 1v5l3 3v2h-13v-2l3-3V6L7 5Z M12 16v5"/>
    </svg>
    <span>{pinned ? "고정 해제" : opening ? "여는 중" : "고정"}</span>
  </button>;
  const message = notice && <PinHelp notice={notice} dismiss={dismiss} />;
  return <>
    <div ref={slot} className="today-pin-slot" hidden={pinned}/>
    {pinned && <section className="today-pin-placeholder">
      <h2>오늘 내 업무를 고정했습니다</h2>
      <p>이 창은 열어 두고 캘린더 창을 최소화하세요. 이 창을 닫으면 고정 창도 닫힙니다.</p>
      <button type="button" className="today-pin-find" onClick={() => {
        const target = panel.ownerDocument.defaultView;
        if (!target || target.closed) { unpin(); return; }
        try { target.focus(); } catch { unpin(); }
      }}>고정 창 찾기</button>
      <button type="button" className="today-pin-return" onClick={unpin}>고정 해제하고 이 창에서 보기</button>
    </section>}
    {createPortal(children(control, pinned, message), panel)}
  </>;
}

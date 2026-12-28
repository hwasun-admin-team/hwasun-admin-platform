import { useEffect, useLayoutEffect, useRef, useState } from "react";
import "./shared-duty-quick-fan.css";

export function useQuickFanPreference(pinKey?: string) {
  const key = pinKey && pinKey + ":band-fan";
  const [enabled, setEnabled] = useState(() => {
    try { return !key || localStorage.getItem(key) !== "off"; }
    catch { return true; }
  });
  useEffect(() => {
    if (!key) return;
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) setEnabled(event.newValue !== "off");
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  return [enabled, (next: boolean) => {
    setEnabled(next);
    try { if (key) localStorage.setItem(key, next ? "on" : "off"); }
    catch { /* This tab can still change modes when browser storage is unavailable. */ }
  }] as const;
}

export function QuickFanSwitch({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  return <button type="button" role="switch" aria-label="띠 업무 부채꼴 메뉴" aria-checked={enabled}
    className="quick-fan-switch" onClick={() => onChange(!enabled)}>
    <span aria-hidden="true" />부채꼴 {enabled ? "끄기" : "켜기"}
  </button>;
}

type Run = (opener: HTMLButtonElement) => void;
type Props = {
  id: string; opener: HTMLButtonElement; title: string; day: string;
  existing: boolean; shared: boolean; pinned: boolean; recurring: boolean; busy: boolean;
  onCopy?: Run; onDetail?: Run; onReuse?: Run; onRepeat?: Run; onPin?: Run; onEdit?: Run;
  onClose: () => void;
};

const paths = {
  copy: "M7 8V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2 M5 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM7 14.5h5M9.5 12v5",
  detail: "M6 3h8l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM13 3v6h6M8 13h7M8 17h4",
  reuse: "M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M10 14l1-4 7-7a2.1 2.1 0 0 1 3 3l-7 7-4 1ZM16 5l3 3",
  repeat: "M3 11V9a3 3 0 0 1 3-3h14l-3.5-3.5M20 6l-3.5 3.5M21 13v2a3 3 0 0 1-3 3H4l3.5 3.5M4 18l3.5-3.5",
  pin: "M8 3h8l-1 6 3 4v2H6v-2l3-4-1-6ZM12 15v6",
  edit: "M4 20l5-1L21 7a2.8 2.8 0 0 0-4-4L5 15l-1 5ZM14 6l4 4",
  more: "M5.5 5.5h3v3h-3zM15.5 5.5h3v3h-3zM5.5 15.5h3v3h-3zM15.5 15.5h3v3h-3z",
};
type Action = { kind: keyof typeof paths; text: string; label?: string; run?: Run; pressed?: boolean };

// Only the second tier springs in. The three labels travel as a single
// column while the button hit boxes and the entire first tier stay put.
function unfold(group: HTMLElement, origin: HTMLElement) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const direction = group.getBoundingClientRect().left > origin.getBoundingClientRect().left ? 1 : -1;
  const shift = (px: number) => "translateX(" + direction * px + "px)";
  group.querySelectorAll<HTMLElement>(".quick-fan-content").forEach(node => {
    node.getAnimations().forEach(a => a.cancel());
    node.animate([
      { transform: shift(-14), opacity: 0 },
      { transform: shift(1.5), opacity: 1, offset: .64 },
      { transform: shift(-.5), opacity: 1, offset: .84 },
      { transform: "none", opacity: 1 },
    ], { duration: 205, easing: "cubic-bezier(.18,.66,.36,1)" });
  });
}

// The origin is the selected row's edge. Both fans are measured before the
// first paint, including the hidden outer tier. No layout depends on 'expanded'.
function placeFan(root: HTMLElement, anchor: Element, primary: HTMLElement, outer: HTMLElement | null) {
  const viewport = window.visualViewport;
  const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
  const w = Math.min(viewport?.width ?? innerWidth, document.documentElement.clientWidth);
  const h = viewport?.height ?? window.innerHeight;
  const box = anchor.getBoundingClientRect();
  const edge = 8;
  const header = document.querySelector(".admin-topbar")?.getBoundingClientRect();
  const nav = document.querySelector(".admin-mobile-nav")?.getBoundingClientRect();
  const top = Math.max(y, header && header.top <= y && header.bottom < y + h/2 ? header.bottom : y) + edge;
  const bottom = Math.min(y + h, nav?.height && nav.top > y+h/2 ? nav.top : y+h) - edge;
  const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(v, high));
  const rootGap = clamp(Math.round(w * .06), 18, 42);
  const branchGap = outer ? clamp(Math.round(w * .07), 22, 56) : 0;
  const room = Math.max(0, w - 2*edge - rootGap - branchGap);
  // Both tiers have a fixed leading edge. A long date may wrap inside the
  // first button, but no text shrinks or changes width when More is pressed.
  const limit = outer ? Math.floor(room * .57) : room;
  primary.style.maxWidth = limit + "px";
  if (outer) outer.style.maxWidth = room - limit + "px";
  const width = rootGap + primary.offsetWidth + branchGap + (outer?.offsetWidth ?? 0);
  const height = Math.max(primary.offsetHeight, outer?.offsetHeight ?? 0);
  const right = x + w - edge - box.right, left = box.left - x - edge;
  const side = Math.max(right, left) >= width;
  const toLeft = side && right < width;
  const below = bottom - box.bottom >= box.top - top;
  const cy = (box.top + box.bottom)/2;
  // On phones, reserve the two columns together above or below the selected
  // row. Keeping the stem in the left margin leaves the row's tools clickable.
  const ox = side ? (toLeft ? box.left : box.right) :
    clamp((box.left + box.right - width)/2, x + edge, x + w - edge - width);
  const oy = side ? cy : below ? box.bottom : box.top;
  const columnY = clamp(side ? cy - primary.offsetHeight/2 :
    below ? oy + 10 : oy - height - 10, top, bottom - height);
  root.style.left = ox + "px";
  root.style.top = oy + "px";

  function place(group: HTMLElement, offset: number, yPos: number, startX: number, startY: number, path: string) {
    group.style.left = (toLeft ? -offset - group.offsetWidth : offset) + "px";
    group.style.top = yPos - oy + "px";
    // Curve between facing edges, never through another button or its text.
    const lines = Array.from(group.querySelectorAll("button"), button => {
      const rect = button.getBoundingClientRect();
      const endX = (toLeft ? rect.right : rect.left) - ox;
      const endY = rect.top + rect.height/2 - oy;
      const bend = (endX - startX) * .42;
      return `M${startX},${startY} C${startX+bend},${startY} ${endX-bend},${endY} ${endX},${endY}`;
    });
    root.querySelector(path)?.setAttribute("d", lines.join(" "));
  }

  place(primary, rootGap, columnY, 0, 0, ".quick-fan-links");
  const more = primary.querySelector('[data-action="more"]')?.getBoundingClientRect();
  if (outer && more) {
    const center = more.top + more.height/2;
    const nextY = side ? clamp(center - outer.offsetHeight/2, top, bottom - outer.offsetHeight) : columnY;
    place(outer, rootGap + primary.offsetWidth + branchGap, nextY,
      (toLeft ? more.left : more.right) - ox, center - oy, ".quick-fan-branches");
  }
}

export function QuickFan(p: Props) {
  const { opener, onClose } = p;
  const dismiss = useRef(onClose);
  dismiss.current = onClose;
  const root = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const extra = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const verb = p.existing ? "복사" : "등록";
  const direct: Action[] = [
    { kind: "copy", text: p.day + "에 " + verb, run: p.onCopy },
    { kind: "detail", text: p.shared ? "원본 상세" : "업무 상세", run: p.onDetail },
  ];
  const secondary: Action[] = [
    { kind: "reuse", text: "다시 등록", label: "새 업무로 다시 등록", run: p.onReuse },
    { kind: "repeat", text: p.recurring ? "반복 해제" : "반복 지정",
      label: p.recurring ? "반복 업무 해제" : "반복 업무로 지정", run: p.onRepeat, pressed: p.recurring },
    { kind: "pin", text: p.pinned ? "고정 해제" : "상단 고정", run: p.onPin, pressed: p.pinned },
    { kind: "edit", text: "정보 수정", run: p.onEdit },
  ];
  const first = direct.filter(item => item.run);
  const rest = secondary.filter(item => item.run).slice(0,3);
  while (first.length < 2 && rest.length) first.push(rest.shift()!);
  if (rest.length === 1) first.push(rest.pop()!);
  if (rest.length) first.push({ kind: "more", text: "더보기" });
  const open = expanded && rest.length > 0;
  const close = () => { onClose(); opener.focus({ preventScroll: true }); };
  const collapse = () => { setExpanded(false); more.current?.focus({ preventScroll: true }); };

  useLayoutEffect(() => {
    const panel = root.current!;
    const primary = main.current!;
    const anchor = opener.closest("li") ?? opener;
    const viewport = window.visualViewport;
    const place = () => placeFan(panel, anchor, primary, extra.current);
    const visible = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) dismiss.current();
    });
    visible.observe(opener);
    place();
    const observer = new ResizeObserver(place);
    observer.observe(anchor);
    observer.observe(primary);
    if (extra.current) observer.observe(extra.current);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    primary.querySelector("button")?.focus({ preventScroll: true });
    // Even a second click during entry sees stationary labels and targets.
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      primary.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: "ease-out" });
    }
    return () => {
      visible.disconnect();
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
    };
  }, [opener]);
  useLayoutEffect(() => {
    if (open && extra.current && more.current) {
      unfold(extra.current, more.current);
      extra.current.querySelector("button")?.focus({ preventScroll: true });
    }
  }, [open]);
  useEffect(() => {
    const outside = (e: Event) => {
      if (e.target instanceof Node && !root.current?.contains(e.target) && !opener.contains(e.target)) onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [opener, onClose]);

  function action(a: Action) {
    const parent = a.kind === "more";
    return <button type="button" key={a.kind} data-action={a.kind} aria-label={a.label}
      ref={parent ? more : undefined} disabled={p.busy && !parent} aria-pressed={a.pressed}
      aria-expanded={parent ? open : undefined} aria-controls={parent ? p.id + "-extra" : undefined}
      title={parent ? open ? "추가 도구 접기" : "추가 도구 펼치기" : a.label}
      data-mobile-back={parent && open ? "" : undefined} onClick={() => {
        if (parent) { if (open) collapse(); else setExpanded(true); }
        else if (!p.busy && a.run) { close(); a.run(opener); }
      }}>
      <span className="quick-fan-content">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round">
            <path d={paths[a.kind]}/>
        </svg>
        <span className="quick-fan-label">{a.text}</span>
      </span>
    </button>;
  }

  return <div className="quick-fan" ref={root} id={p.id} role="group" aria-label={p.title + " 빠른 도구"}
    onDragStart={e => { e.preventDefault(); e.stopPropagation(); }}
    onKeyDown={e => {
      if (e.key === "Escape") {
        e.stopPropagation(); e.preventDefault();
        if (open) collapse(); else close();
      } else if (["ArrowRight","ArrowLeft","ArrowDown","ArrowUp"].includes(e.key)) {
        const row = (e.target as Element).closest(".quick-fan-main,.quick-fan-extra");
        if (!row) return;
        e.preventDefault(); e.stopPropagation();
        const buttons = Array.from(row.querySelectorAll<HTMLButtonElement>("button:enabled"));
        const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
        buttons[(buttons.indexOf(e.target as HTMLButtonElement) + step + buttons.length) % buttons.length]?.focus({ preventScroll: true });
      }
    }}>
    <svg className="quick-fan-stem" width="1" height="1" aria-hidden="true">
      <path className="quick-fan-links" />
      <path className="quick-fan-branches" visibility={open ? "visible" : "hidden"} />
      <circle r="4" fill="currentColor" stroke="white" strokeWidth="2"/>
    </svg>
    <div className="quick-fan-main" ref={main}>{first.map(action)}</div>
    {rest.length > 0 && <div className="quick-fan-extra" id={p.id + "-extra"} role="group" aria-label="추가 도구"
      ref={extra} inert={!open} data-open={open}>{rest.map(action)}</div>}
  </div>;
}

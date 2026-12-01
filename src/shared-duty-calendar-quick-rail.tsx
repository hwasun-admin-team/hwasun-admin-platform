import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { CalendarQuickCategory, CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import { workflowSectionKey } from "./staff-workflow-model";
import "./shared-duty-calendar-quick-rail.css";

export const calendarTemplateDragType = "application/x-hwasun-calendar-template";

type Props = {
  categories: readonly CalendarQuickCategory[];
  pinStorageKey?: string;
  selectedDate: string;
  busy: boolean;
  onChoose: (task: CalendarQuickTask, opener: HTMLButtonElement) => void;
  onCreate?: (opener: HTMLButtonElement) => void;
  onDrag: (id: string | null) => void;
  onDragPoint: (x: number, y: number, drop: boolean) => void;
};

function pinIdentity(task: CalendarQuickTask) {
  if (task.id.startsWith("board:")) return task.id;
  return "recent:" + JSON.stringify([workflowSectionKey(task.category), workflowSectionKey(task.title), task.shape]);
}

function readPins(storageKey?: string): string[] | null {
  if (!storageKey) return null;
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? "[]") as unknown;
    return Array.isArray(stored) ? [...new Set(stored.filter((key): key is string => typeof key === "string"))] : [];
  } catch {
    return null;
  }
}

export function CalendarQuickRail({ categories, pinStorageKey, selectedDate, busy, onChoose, onCreate, onDrag, onDragPoint }: Props) {
  const [shape, setShape] = useState<"all" | "bar" | "dot">("all");
  const [query, setQuery] = useState("");
  const [pins, setPins] = useState<string[]>(() => readPins(pinStorageKey) ?? []);
  const storageUnavailable = useRef(false);
  const pinFocus = useRef<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const finger = useRef<{ x: number; y: number; id: string; moved: boolean } | null>(null);
  const skipClick = useRef(false);
  const groups = useMemo(() => {
    const terms = workflowSectionKey(query).split(/\s+/u).filter(Boolean);
    const pinned = new Set(pins);
    const visiblePins = new Map<string, CalendarQuickTask>();
    const filtered = categories.map(group => {
      const category = workflowSectionKey(group.category);
      const tasks = group.tasks.filter(task => {
        if (shape !== "all" && task.shape !== shape) return false;
        const title = workflowSectionKey(task.title);
        if (!terms.every(term => category.includes(term) || title.includes(term))) return false;
        const key = pinIdentity(task);
        if (!pinned.has(key)) return true;
        visiblePins.set(key, task);
        return false;
      });
      return { key: "group:" + group.key, category: group.category, tasks, pinned: false };
    }).filter(group => group.tasks.length);
    const pinnedTasks = pins.flatMap(key => visiblePins.get(key) ?? []);
    if (pinnedTasks.length) filtered.unshift({ key: "pins", category: "고정한 업무", tasks: pinnedTasks, pinned: true });
    return filtered;
  }, [categories, pins, shape, query]);
  const filtering = !!query.trim() || shape !== "all";
  const count = groups.reduce((total, group) => total + group.tasks.length, 0);

  useEffect(() => {
    if (!pinStorageKey) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === pinStorageKey || event.key === null) {
        const current = readPins(pinStorageKey);
        if (current) setPins(current);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [pinStorageKey]);

  function togglePin(task: CalendarQuickTask) {
    const key = pinIdentity(task);
    const current = storageUnavailable.current ? pins : readPins(pinStorageKey) ?? pins;
    const next = current.includes(key) ? current.filter(pin => pin !== key) : [key, ...current];
    if (pinStorageKey && !storageUnavailable.current) {
      try { localStorage.setItem(pinStorageKey, JSON.stringify(next)); }
      catch { storageUnavailable.current = true; }
    }
    pinFocus.current = task.id;
    setPins(next);
  }

  useLayoutEffect(() => {
    const area = results.current;
    if (!area || !pinFocus.current) return;
    const button = Array.from(area.querySelectorAll<HTMLButtonElement>("[data-calendar-pin]"))
      .find(item => item.dataset.calendarPin === pinFocus.current);
    pinFocus.current = null;
    if (!button) return;
    button.focus({ preventScroll: true });
    const region = area.getBoundingClientRect();
    const control = button.getBoundingClientRect();
    if (control.top < region.top) area.scrollTop += control.top - region.top;
    else if (control.bottom > region.bottom) area.scrollTop += control.bottom - region.bottom;
  }, [pins]);

  function clearSearch(resetShape = false) {
    setQuery("");
    if (resetShape) setShape("all");
    search.current?.focus();
  }

  function touchMove(event: PointerEvent<HTMLSpanElement>) {
    const contact = finger.current;
    if (!contact || busy) return;
    if (!contact.moved && Math.hypot(event.clientX - contact.x, event.clientY - contact.y) < 6) return;
    if (!contact.moved) {
      contact.moved = true;
      skipClick.current = true;
      onDrag(contact.id);
    }
    onDragPoint(event.clientX, event.clientY, false);
  }

  return <aside className="shared-calendar-quick-rail" aria-label="자주 쓰는 업무">
    <details open>
      <summary>자주 쓰는 업무</summary>
      <p id={hintId}>날짜에 끌어 놓거나 선택한 날짜에 추가하세요.</p>
      <div className="shared-calendar-quick-search">
        <input type="search" ref={search} aria-label="자주 쓰는 업무 검색" placeholder="업무명·분류 검색"
          value={query} onChange={event => {
            setQuery(event.currentTarget.value);
            if (results.current) results.current.scrollTop = 0;
          }} onKeyDown={event => {
            if (event.key === "Escape" && query && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
              event.preventDefault();
              event.stopPropagation();
              clearSearch();
            }
          }} />
        {query && <button type="button" aria-label="검색어 지우기" onClick={() => clearSearch()}>×</button>}
      </div>
      <div className="shared-calendar-quick-filters" role="group" aria-label="자주 쓰는 업무 유형">
        {(["all", "bar", "dot"] as const).map((value, i) => <button type="button" key={value}
          aria-pressed={value === shape} onClick={() => setShape(value)}>{["전체", "띠", "점"][i]}</button>)}
      </div>
      <span className="visually-hidden" role="status">{filtering ? `검색 결과 ${count}개` : ""}</span>
      <div className="shared-calendar-quick-groups" ref={results}>
        {groups.map(group => <section key={group.key} data-calendar-pinned={group.pinned || undefined}>
          <h4>{group.category}</h4>
          <ul>{group.tasks.map(task => <li key={task.id} className="shared-calendar-quick-row">
            <button type="button" className="shared-calendar-quick-item" draggable={!busy} disabled={busy}
              data-calendar-quick-task={task.id} data-shape={task.shape}
              aria-label={task.title + " · " + (task.shape === "bar" ? "띠" : "점") + " 일정 · " + selectedDate + "에 추가"}
              aria-describedby={hintId}
              onPointerDownCapture={() => { skipClick.current = false; }}
              onKeyDownCapture={() => { skipClick.current = false; }}
              onClick={event => {
                if (!skipClick.current) onChoose(task, event.currentTarget);
                skipClick.current = false;
              }}
              onDragStart={event => {
                if (busy) { event.preventDefault(); return; }
                event.dataTransfer.setData(calendarTemplateDragType, task.id);
                event.dataTransfer.effectAllowed = "copy";
                onDrag(task.id);
              }} onDragEnd={() => onDrag(null)}>
              <span className="shared-calendar-quick-shape" aria-hidden="true" />
              <span className="shared-calendar-quick-title">{task.title}</span>
              <span className="shared-calendar-quick-grip" aria-hidden="true"
                onPointerDown={event => {
                  if (event.pointerType === "mouse" || busy) return;
                  finger.current = { x: event.clientX, y: event.clientY, id: task.id, moved: false };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={touchMove}
                onPointerUp={event => {
                  if (finger.current?.moved) onDragPoint(event.clientX, event.clientY, true);
                  finger.current = null;
                }}
                onPointerCancel={() => { finger.current = null; skipClick.current = false; onDrag(null); }} />
            </button>
            <button type="button" className="shared-calendar-pin" data-calendar-pin={task.id}
              aria-pressed={group.pinned} disabled={busy} title={group.pinned ? "고정 해제" : "상단에 고정"}
              aria-label={(group.pinned ? "업무 고정 해제 · " : "업무 고정 · ") + task.title}
              onClick={() => togglePin(task)}>
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
                <path d="M8 3h8l-1 6 3 4v2H6v-2l3-4-1-6Z M12 15v6"
                  fill={group.pinned ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" />
              </svg>
            </button>
          </li>)}</ul>
        </section>)}
        {!groups.length && <div className="shared-calendar-quick-empty">
          <p>{filtering ? "조건에 맞는 업무가 없습니다." : "빠른 등록에 표시할 업무가 없습니다."}</p>
          {filtering && <button type="button" onClick={() => clearSearch(true)}>검색 조건 초기화</button>}
          {onCreate && <button type="button" disabled={busy} onClick={event => onCreate(event.currentTarget)}
            aria-label={selectedDate + "에 새 업무 등록"}>새 업무 등록</button>}
        </div>}
      </div>
    </details>
  </aside>;
}

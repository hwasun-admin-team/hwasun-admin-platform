import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from "react";
import type { CalendarQuickCategory, CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import type { DutyHistoryIsolation, FavoriteDutyShape } from "./shared-duty-personal-categories";
import { dutyRepeatLabels } from "./shared-duty-calendar-settings";
import { dutyDateSummary } from "./shared-duty-editor";
import { createDutySearch } from "./shared-duty-search";
import { workflowSectionKey } from "./staff-workflow-model";
import "./shared-duty-calendar-quick-rail.css";

export const calendarTemplateDragType = "application/x-hwasun-calendar-template";

type Props = {
  rail?: "favorites" | "recurring";
  categories: readonly CalendarQuickCategory[];
  pinStorageKey?: string;
  isolation?: DutyHistoryIsolation;
  selectedDate: string;
  busy: boolean;
  query?: string;
  filters?: ReactNode;
  defaultShape?: FavoriteDutyShape;
  onClearQuery?: () => void;
  onChoose: (task: CalendarQuickTask, opener: HTMLButtonElement) => void;
  canEdit?: (task: CalendarQuickTask) => boolean;
  onEdit?: (task: CalendarQuickTask, opener: HTMLButtonElement) => void;
  canReuse?: (task: CalendarQuickTask) => boolean;
  onReuse?: (task: CalendarQuickTask, opener: HTMLButtonElement, customize?: boolean) => void;
  onCreate?: (opener: HTMLButtonElement) => void;
  onCreateRecurring?: (opener: HTMLButtonElement, date: string) => void;
  selectedDateTaskIds?: ReadonlySet<string>;
  canToggleDate?: (task: CalendarQuickTask) => boolean;
  onToggleDate?: (task: CalendarQuickTask, opener: HTMLButtonElement) => void;
  canToggleRecurring?: (task: CalendarQuickTask) => boolean;
  onToggleRecurring?: (task: CalendarQuickTask) => void;
  onPlace?: (task: CalendarQuickTask, opener: HTMLButtonElement) => void;
  onDrag: (id: string | null) => void;
  onDragPoint: (x: number, y: number, drop: boolean) => void;
};

function legacyPin(task: CalendarQuickTask) {
  return "recent:" + JSON.stringify([workflowSectionKey(task.category), workflowSectionKey(task.title), task.shape]);
}

function resolvePins(pins: string[], aliases: ReadonlyMap<string, string | null>) {
  return [...new Set(pins.map(key => aliases.get(key) ?? key))];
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

export function CalendarQuickRail({
  rail: presentation = "favorites", categories, pinStorageKey, isolation, selectedDate, busy, query = "", filters,
  defaultShape = "all", onClearQuery, onChoose, canEdit, onEdit, canReuse, onReuse,
  onCreate, onCreateRecurring, selectedDateTaskIds, canToggleDate, onToggleDate, canToggleRecurring, onToggleRecurring,
  onPlace, onDrag, onDragPoint,
}: Props) {
  const recurring = presentation === "recurring";
  const heading = recurring ? "반복 업무" : "자주 쓰는 업무";
  const [shape, setShape] = useState<FavoriteDutyShape>(defaultShape);
  const [expanded, setExpanded] = useState(() => !window.matchMedia("(max-width: 720px)").matches);
  const [toolsFor, setToolsFor] = useState<string | null>(null);
  const rail = useRef<HTMLElement>(null);
  const [pins, setPins] = useState<string[]>(() => readPins(pinStorageKey) ?? []);
  const storageUnavailable = useRef(false);
  const pinFocus = useRef<string | null>(null);
  const results = useRef<HTMLDivElement>(null);
  const isolatedHeading = useRef<HTMLElement>(null);
  const historyFocus = useRef<string | null>(null);
  const toolsPrefix = useId();
  const bodyId = useId();
  const finger = useRef<{ x: number; y: number; id: string; moved: boolean } | null>(null);
  const skipClick = useRef(false);
  const aliases = useMemo(() => {
    const entries = new Map<string, string | null>();
    for (const group of categories) {
      for (const task of group.tasks) {
        if (task.kind === "template" || task.id === task.boardKey || task.childIndex !== undefined) continue;
        const old = legacyPin(task);
        entries.set(old, entries.has(old) && entries.get(old) !== task.id ? null : task.id);
      }
    }
    return entries;
  }, [categories]);

  const resolvedPins = useMemo(() => resolvePins(pins, aliases), [pins, aliases]);
  const { groups, isolated } = useMemo(() => {
    const matches = createDutySearch(query);
    const pinned = new Set(recurring ? [] : resolvedPins);
    const visiblePins = new Map<string, CalendarQuickTask>();
    const isolated: CalendarQuickTask[] = [];
    const filtered = categories.map(group => {
      const tasks = group.tasks.filter(task => {
        if (recurring ? !task.recurring : task.recurring && !task.completed && !(shape === "dot" && task.personal)) return false;
        if (shape !== "all" && task.shape !== shape) return false;
        if (matches && !matches(task.title, task.category, task.parentTitle)) return false;
        if (group.key === "history" && isolation?.ids.has(task.id)) {
          isolated.push(task);
          return false;
        }
        if (!pinned.has(task.id)) return true;
        visiblePins.set(task.id, task);
        return false;
      });
      if (recurring || shape === "dot") tasks.sort((a, b) => Number(b.repeat === "daily") - Number(a.repeat === "daily"));
      return { key: "group:" + group.key, category: group.category, tasks };
    }).filter(group => group.tasks.length);
    const pinnedTasks = resolvedPins.flatMap(key => visiblePins.get(key) ?? []);
    if (pinnedTasks.length) filtered.unshift({ key: "pins", category: "고정한 업무", tasks: pinnedTasks });
    return { groups: filtered, isolated };
  }, [categories, resolvedPins, recurring, shape, query, isolation?.ids]);
  const filtering = !!query.trim() || shape !== "all";
  const count = groups.reduce((total, group) => total + group.tasks.length, 0);

  useLayoutEffect(() => {
    const width = rail.current?.closest(".shared-duty-workspace")?.getBoundingClientRect().width;
    if (width && width <= 720) setExpanded(false);
  }, []);

  useEffect(() => {
    if (!pinStorageKey || storageUnavailable.current) return;
    const stored = readPins(pinStorageKey);
    if (!stored) return;
    const next = resolvePins(stored, aliases);
    if (next.length === stored.length && next.every((key, i) => key === stored[i])) return;
    try { localStorage.setItem(pinStorageKey, JSON.stringify(next)); }
    catch { storageUnavailable.current = true; }
    setPins(next);
  }, [pinStorageKey, aliases]);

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
    const current = resolvePins(storageUnavailable.current ? pins : readPins(pinStorageKey) ?? pins, aliases);
    const next = current.includes(task.id) ? current.filter(pin => pin !== task.id) : [task.id, ...current];
    if (pinStorageKey && !storageUnavailable.current) {
      try { localStorage.setItem(pinStorageKey, JSON.stringify(next)); }
      catch { storageUnavailable.current = true; }
    }
    pinFocus.current = task.id;
    setPins(next);
  }

  function isolate(id: string, value: boolean) {
    setToolsFor(null);
    historyFocus.current = value ? "summary" : id;
    isolation?.update(id, value);
  }

  useLayoutEffect(() => {
    const target = historyFocus.current;
    if (!target) return;
    historyFocus.current = null;
    if (target === "summary") isolatedHeading.current?.focus();
    else Array.from(results.current?.querySelectorAll<HTMLButtonElement>("[data-calendar-quick-task]") ?? [])
      .find(button => button.dataset.calendarQuickTask === target)?.focus();
  }, [isolation?.ids]);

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

  useEffect(() => {
    setToolsFor(null);
    if (results.current) results.current.scrollTop = 0;
  }, [query, shape]);
  useEffect(() => setShape(defaultShape), [defaultShape]);

  function startDrag(event: DragEvent<HTMLElement>, task: CalendarQuickTask) {
    if (busy || !(task.canPlace ?? task.kind !== "existing")) { event.preventDefault(); return; }
    event.dataTransfer.setData(calendarTemplateDragType, task.id);
    event.dataTransfer.effectAllowed = task.kind === "existing" && !task.recurring ? "move" : "copy";
    onDrag(task.id);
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

  return <aside ref={rail} className="shared-calendar-quick-rail" data-quick-rail={presentation} aria-label={heading}>
    <header className="shared-calendar-quick-rail-header">
      <h3><button type="button" className="shared-calendar-quick-disclosure" aria-expanded={expanded}
        aria-controls={bodyId} onClick={() => setExpanded(value => !value)}>{heading}</button></h3>
      {recurring && onCreateRecurring && <button type="button" className="shared-calendar-quick-add-recurring" disabled={busy}
        aria-label="새 반복 업무 추가" title="새 반복 업무 추가" onClick={event => {
          setExpanded(true);
          setShape("all");
          onCreateRecurring(event.currentTarget, selectedDate);
        }}>
        <span aria-hidden="true">+</span>
      </button>}
    </header>
    <div id={bodyId} className="shared-calendar-quick-body" hidden={!expanded}>
      {filters}
      {(!recurring || categories.length > 0) && <div className="shared-calendar-quick-filters" role="group" aria-label={heading + " 유형"}>
        {(["all", "bar", "dot"] as const).map((value, i) => <button type="button" key={value}
          aria-pressed={value === shape} onClick={() => setShape(value)}>{["전체", "띠", "점"][i]}</button>)}
      </div>}
      <span className="visually-hidden" role="status">{filtering ? `검색 결과 ${count}개` : ""}</span>
      <div className="shared-calendar-quick-groups" ref={results}>
        {groups.map(group => {
          const entries = <ul>{group.tasks.map(task => {
            const existing = task.kind === "existing";
            const placeable = (task.canPlace ?? !existing) && (!task.recurring || (canToggleDate?.(task) ?? true));
            const editable = !(recurring && task.completed) && !!onEdit && (canEdit?.(task) ?? true);
            const toggleDate = !!onToggleDate && (canToggleDate?.(task) ?? placeable);
            const toggleRecurring = !!onToggleRecurring && !!canToggleRecurring?.(task);
            const reusable = (existing || recurring) && !!onReuse && !!canReuse?.(task);
            const onSelectedDate = !!selectedDateTaskIds?.has(task.id);
            const canPin = !recurring && task.childIndex === undefined;
            const pinned = resolvedPins.includes(task.id);
            const showDetail = existing && !recurring;
            const canIsolate = !!isolation && !!task.personal;
            const hasTools = canPin || placeable || editable || toggleDate || toggleRecurring || reusable || showDetail || canIsolate;
            const toolsOpen = toolsFor === task.id;
            const toolsId = toolsPrefix + "-" + encodeURIComponent(task.id);
            const context = [task.category, task.parentTitle].filter(Boolean).join(" · ");
            const name = task.title + " · " + context;
            const titleOpensTools = !recurring && hasTools;
            const descriptionId = toolsId + "-description";
            return <li key={task.id} className="shared-calendar-quick-row" data-single-action={!hasTools || undefined}
              data-role-assigned={task.assigned || undefined}>
              <button type="button" className="shared-calendar-quick-item" draggable={placeable && !busy}
                disabled={busy || !recurring && !hasTools}
                data-calendar-quick-task={task.id} data-shape={task.shape}
                aria-label={recurring ? name + " · " + (existing || onSelectedDate ? "업무 열기" : selectedDate + "에 새 업무 등록") : name}
                aria-expanded={titleOpensTools ? toolsOpen : undefined} aria-controls={titleOpensTools ? toolsId : undefined}
                aria-describedby={descriptionId} title={task.title}
                aria-keyshortcuts={editable ? "F2" : undefined}
                onPointerDownCapture={() => { skipClick.current = false; }}
                onKeyDown={event => {
                  skipClick.current = false;
                  if (editable && event.key === "F2") {
                    event.preventDefault();
                    onEdit(task, event.currentTarget);
                  }
                }}
                onClick={event => {
                  if (!skipClick.current) {
                    if (titleOpensTools) setToolsFor(task.id);
                    else if (recurring) onChoose(task, event.currentTarget);
                  }
                  skipClick.current = false;
                }}
                onDoubleClick={event => { if (editable && !recurring) onEdit(task, event.currentTarget); }}
                onDragStart={event => startDrag(event, task)} onDragEnd={() => onDrag(null)}>
                <span className="shared-calendar-quick-shape" aria-hidden="true" style={{ backgroundColor:task.color }} />
                <span id={descriptionId} className="visually-hidden">
                  {task.shape === "dot" ? "점 일정" : "띠 일정"}{task.assigned ? " · 직급 배정 업무" : ""}
                  {recurring && task.repeat ? " · " + dutyRepeatLabels[task.repeat] + " 반복" : ""}
                </span>
                <span className="shared-calendar-quick-title">{task.title}</span>
                {recurring && <span className="shared-calendar-quick-meta">
                  {task.shape === "dot" ? "점" : "띠"} · {task.repeat ? dutyRepeatLabels[task.repeat] : "필요한 날"}
                </span>}
                {(group.key === "pins" || task.parentTitle || recurring && task.completed) &&
                  <span className="shared-calendar-quick-context">{context}</span>}
                {task.workType && <span className="shared-calendar-quick-meta" data-quick-work-type={task.workType}>
                  {task.workType === "primary" ? "주업무" : "부업무"}
                </span>}
              </button>
              {hasTools && <button type="button" className="shared-calendar-quick-tools-toggle" aria-expanded={toolsOpen} aria-controls={toolsId}
                aria-label={"업무 도구 · " + name} onClick={() => setToolsFor(toolsOpen ? null : task.id)}>
                <span aria-hidden="true">···</span>
              </button>}
              {recurring && toggleDate && <button type="button" className="shared-calendar-repeat-date"
                disabled={busy} data-in-calendar={onSelectedDate || undefined}
                aria-label={selectedDate + (onSelectedDate ? " 업무 열기 · " : "에 추가 · ") + task.title}
                onClick={event => onSelectedDate ? onChoose(task, event.currentTarget) : onToggleDate(task, event.currentTarget)}>
                <span aria-hidden="true">{onSelectedDate ? "✓" : "+"}</span>
                <span>{dutyDateSummary(selectedDate)} {onSelectedDate ? "열기" : "추가"}</span>
              </button>}
              {recurring && reusable && <button type="button" disabled={busy} className="shared-calendar-repeat-copy"
                aria-label={"수정 후 사용 · " + task.title} title="원본을 유지하고 선택한 날짜에 새 업무로 등록합니다."
                onClick={event => onReuse(task, event.currentTarget, true)}>수정 후 사용</button>}
              {hasTools && <div id={toolsId} className="shared-calendar-quick-tools" role="group" aria-label={name + " 도구"} hidden={!toolsOpen}>
                {existing && reusable && <button type="button" disabled={busy} onClick={event => onReuse(task, event.currentTarget)}>
                  새 업무로 다시 등록
                </button>}
                {showDetail && <button type="button" disabled={busy} onClick={event => onChoose(task, event.currentTarget)}>
                  업무 상세
                </button>}
                {toggleDate && (!recurring || onSelectedDate) && <button type="button" disabled={busy}
                  data-calendar-quick-date-toggle={task.id} data-in-calendar={onSelectedDate || undefined} aria-pressed={onSelectedDate}
                  onClick={event => onToggleDate(task, event.currentTarget)}>
                  {onSelectedDate ? "선택일에서 제거" : "선택일에 추가"}
                </button>}
                {editable && <button type="button" disabled={busy} onClick={event => onEdit(task, event.currentTarget)}>
                  {recurring ? (existing && !task.boardKey ? "원본 정보 수정" : "내 기본값 수정") : "정보 수정"}
                </button>}
                {toggleRecurring && !task.repeat && <button type="button" disabled={busy} aria-pressed={!!task.recurring} onClick={() => onToggleRecurring(task)}>
                  {task.recurring ? "반복 업무 해제" : "반복 업무로 지정"}
                </button>}
                {canIsolate && <button type="button" disabled={busy} onClick={() => isolate(task.id, true)}>이력에서 격리</button>}
                {canPin && <button type="button" className="shared-calendar-pin" data-calendar-pin={task.id}
                  aria-pressed={pinned} disabled={busy}
                  aria-label={(pinned ? "업무 고정 해제 · " : "업무 고정 · ") + name} onClick={() => togglePin(task)}>
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
                    <path d="M8 3h8l-1 6 3 4v2H6v-2l3-4-1-6Z M12 15v6" fill={pinned ? "currentColor" : "none"}
                      stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" />
                  </svg>
                  {pinned ? "고정 해제" : "상단 고정"}
                </button>}
                {existing && placeable && onPlace && <button type="button" disabled={busy}
                  onClick={event => onPlace(task, event.currentTarget)}>{recurring ? "반복 일정 설정" : "일정 변경"}</button>}
                {placeable && <span className="shared-calendar-quick-grip" aria-hidden="true" draggable={!busy}
                  onDragStart={event => startDrag(event, task)} onDragEnd={() => onDrag(null)}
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
                  onPointerCancel={() => { finger.current = null; skipClick.current = false; onDrag(null); }}>
                  날짜로 끌기
                </span>}
              </div>}
            </li>;
          })}</ul>;
          if (recurring && group.key === "group:completed-repeats") return <details key={group.key} className="shared-calendar-repeat-done">
            <summary>{group.category} {group.tasks.length}건</summary>
            <p>완료 기록은 유지하고 새 업무로 사용합니다.</p>
            {entries}
          </details>;
          return <section key={group.key} data-calendar-pinned={group.key === "pins" || undefined}>
            <h4>{group.category}</h4>{entries}
          </section>;
        })}
        {!count && !isolated.length && <div className="shared-calendar-quick-empty">
          <p>{filtering ? "조건에 맞는 업무가 없습니다." : recurring && onCreateRecurring
            ? "업무 상세에서 ‘반복 지정’을 누르거나 ＋로 점·띠 업무를 추가하세요." : recurring ? "지정한 반복 업무가 없습니다." : "표시할 업무가 없습니다."}</p>
          {filtering && <button type="button" onClick={() => { setShape("all"); onClearQuery?.(); }}>검색 조건 초기화</button>}
          {!recurring && onCreate && <button type="button" disabled={busy} onClick={event => onCreate(event.currentTarget)}
            aria-label={selectedDate + "에 새 업무 등록"}>새 업무 등록</button>}
        </div>}
      </div>
      {!!isolated.length && <details className="shared-calendar-isolated">
        <summary ref={isolatedHeading}>격리 {isolated.length}건</summary>
        <p>이 브라우저의 목록에서만 숨겼습니다. 일정과 기록은 유지됩니다.</p>
        <ul>{isolated.map(task => <li key={task.id}>
          <strong>{task.title}</strong>
          <span>{[task.shape === "bar" ? "띠" : "점", task.category, task.parentTitle].filter(Boolean).join(" · ")}</span>
          <button type="button" disabled={busy} aria-label={"격리 해제 · " + task.title}
            onClick={() => isolate(task.id, false)}>격리 해제</button>
        </li>)}</ul>
      </details>}
      {isolation?.temporary && <p role="status">격리 설정을 저장하지 못해 현재 창에서만 적용합니다.</p>}
    </div>
  </aside>;
}

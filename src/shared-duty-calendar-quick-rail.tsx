import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from "react";
import type { CalendarQuickCategory, CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import type { DutyRailTrash, FavoriteDutyShape } from "./shared-duty-personal-categories";
import { dutyRepeatLabels } from "./shared-duty-calendar-settings";
import { dutyDateSummary } from "./shared-duty-editor";
import { createDutySearch } from "./shared-duty-search";
import { workflowSectionKey } from "./staff-workflow-model";
import { WorkflowActionIcon } from "./workflow-action-button";
import { QuickFan, QuickFanSwitch, useQuickFanPreference } from "./shared-duty-quick-fan";
import { copyNumber } from "./calendar-favorite-title";
import "./shared-duty-calendar-quick-rail.css";

export const calendarTemplateDragType = "application/x-hwasun-calendar-template";
export type QuickRailFilters = { category: ReactNode; settings: ReactNode; status?: ReactNode };

type Props = {
  rail?: "favorites" | "recurring";
  reveal?: { id: string };
  categories: readonly CalendarQuickCategory[];
  pinStorageKey?: string;
  trash?: DutyRailTrash;
  selectedDate: string;
  busy: boolean;
  query?: string;
  filters?: QuickRailFilters;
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
  onCopyDate?: (task: CalendarQuickTask, opener: HTMLButtonElement) => void;
  onDrag: (id: string | null, rail: "favorites" | "recurring") => void;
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
  rail: presentation = "favorites", reveal, categories, pinStorageKey, trash, selectedDate, busy, query = "", filters,
  defaultShape = "mine", onClearQuery, onChoose, canEdit, onEdit, canReuse, onReuse,
  onCreate, onCreateRecurring, selectedDateTaskIds, canToggleDate, onToggleDate, canToggleRecurring, onToggleRecurring,
  onPlace, onCopyDate, onDrag, onDragPoint,
}: Props) {
  const recurring = presentation === "recurring";
  const heading = recurring ? "반복 업무" : "자주 쓰는 업무";
  const [shape, setShape] = useState<"all" | "bar" | "dot">("all");
  const [source, setSource] = useState<FavoriteDutyShape>(defaultShape);
  const sourceId = useId();
  const [selectedCategory, setSelectedCategory] = useState("");
  const repeatCategories = useMemo(() => recurring
    ? [...new Set(categories.flatMap(group => group.tasks.map(task => task.category)))].sort((a,b) => a.localeCompare(b,"ko"))
    : [], [categories, recurring]);
  const repeatCategory = repeatCategories.includes(selectedCategory) ? selectedCategory : "";
  const [expanded, setExpanded] = useState(() => !window.matchMedia("(max-width: 720px)").matches);
  const [toolsFor, setToolsFor] = useState<string | null>(null);
  const [fanEnabled, setFanEnabled] = useQuickFanPreference(pinStorageKey);
  const [fanFor, setFanFor] = useState<{ id: string; opener: HTMLButtonElement } | null>(null);
  const toolsOpener = useRef<HTMLButtonElement>(null);
  const [highlight, setHighlight] = useState<typeof reveal>();
  const focused = useRef<typeof reveal>(undefined);
  const rail = useRef<HTMLElement>(null);
  const [pins, setPins] = useState<string[]>(() => readPins(pinStorageKey) ?? []);
  const storageUnavailable = useRef(false);
  const pinFocus = useRef<string | null>(null);
  const results = useRef<HTMLDivElement>(null);
  const trashButton = useRef<HTMLButtonElement>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const trashLabel = heading + " 임시 휴지통";
  const trashId = useId();
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const dismissals = recurring ? undefined : trash?.dismissed;
  const trashFocus = useRef<string | null>(null);
  const toolsPrefix = useId();
  const bodyId = useId();
  const dragId = useRef<string | null>(null);
  const [trashTarget, setTrashTarget] = useState<"ready" | "over">();
  const finger = useRef<{ x: number; y: number; pointerId: number } | null>(null);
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
  const pinnedIds = useMemo(() => new Set(resolvedPins), [resolvedPins]);
  const selectedDayLabel = dutyDateSummary(selectedDate);
  const groups = useMemo(() => {
    const matches = createDutySearch(query);
    const visiblePins = new Map<string, CalendarQuickTask>();
    const revealed: CalendarQuickTask[] = [];
    const filtered = categories.map(group => {
      const tasks = group.tasks.filter(task => {
        if (trash?.ids.has(task.id)) return false;
        if (recurring ? !task.recurring : (task.favoriteSource ?? "mine") !== source) return false;
        if (recurring && highlight?.id === task.id) {
          revealed.push(task);
          return false;
        }
        if (shape !== "all" && task.shape !== shape) return false;
        if (matches && !matches(task.title, task.category, task.parentTitle, task.sharedBy)) return false;
        if (repeatCategory && task.category !== repeatCategory) return false;
        if (recurring || !pinnedIds.has(task.id)) return true;
        visiblePins.set(task.id, task);
        return false;
      });
      if (recurring) tasks.sort((a, b) => Number(b.repeat === "daily") - Number(a.repeat === "daily"));
      return { key: "group:" + group.key, category: group.category, tasks };
    }).filter(group => group.tasks.length);
    const pinnedTasks = resolvedPins.flatMap(key => visiblePins.get(key) ?? []);
    if (pinnedTasks.length) filtered.unshift({ key: "pins", category: "고정한 업무", tasks: pinnedTasks });
    if (revealed.length) filtered.unshift({ key: "recent-repeat", category: revealed[0].completed
      ? categories.find(group => group.key === "completed-shortcuts")?.category ?? "완료 업무 바로가기" : "방금 지정", tasks: revealed });
    return filtered;
  }, [categories, resolvedPins, pinnedIds, recurring, shape, source, query, trash?.ids, highlight, repeatCategory]);
  const filtering = !!query.trim() || shape !== "all" || !!repeatCategory;
  const count = groups.reduce((total, group) => total + group.tasks.length, 0);
  const showEmpty = !count && (!recurring || !onCreateRecurring || filtering || !!trash?.entries.length);

  useLayoutEffect(() => {
    const width = rail.current?.closest(".shared-duty-workspace")?.getBoundingClientRect().width;
    if (width && width <= 720) setExpanded(false);
  }, []);

  // Keep the calendar's own search intact while surfacing the new shortcut.
  useLayoutEffect(() => { setHighlight(undefined); }, [query, shape, repeatCategory]);
  useLayoutEffect(() => {
    if (!reveal) return;
    setHighlight(reveal);
    setTrashOpen(false);
    setToolsFor(null);
    if (results.current) results.current.scrollTop = 0;
  }, [reveal]);
  useLayoutEffect(() => {
    if (!expanded || busy || !highlight || focused.current === highlight) return;
    const target = results.current?.querySelector<HTMLButtonElement>("[data-repeat-highlight] .shared-calendar-quick-item");
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      if (!target.isConnected || target.disabled) return;
      focused.current = highlight;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block:"nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, busy, highlight, groups]);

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

  function updateTrash(id: string, hidden: boolean) {
    setToolsFor(null);
    setDismissedId(null);
    if (hidden && highlight?.id === id) setHighlight(undefined);
    trashFocus.current = hidden ? "trash" : id;
    trash?.update(id, hidden);
  }

  function dismissFavorite(id: string, dismissed: boolean) {
    if (busy || !dismissals) return;
    setDismissedId(dismissed ? id : null);
    trashFocus.current = "trash";
    dismissals.update(id, dismissed);
  }

  useLayoutEffect(() => {
    const target = trashFocus.current;
    if (!target) return;
    trashFocus.current = null;
    const restored = target === "trash" ? undefined :
      Array.from(results.current?.querySelectorAll<HTMLButtonElement>("[data-calendar-quick-task]") ?? [])
        .find(button => button.dataset.calendarQuickTask === target);
    const completedGroup = restored?.closest("details");
    if (completedGroup) completedGroup.open = true;
    setRestoredId(target !== "trash" && !restored ? target : null);
    (restored ?? trashButton.current)?.focus();
  }, [trash?.ids]);

  // Keep the selected title and its menu together inside the narrow, scrollable list.
  useLayoutEffect(() => {
    const area = results.current;
    if (!area || !toolsFor) return;
    const row = area.querySelector(".shared-calendar-quick-tools:not([hidden])")?.parentElement;
    if (!row) return;
    const viewport = area.getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    if (bounds.top < viewport.top) area.scrollTop += bounds.top - viewport.top;
    else if (bounds.bottom > viewport.bottom) area.scrollTop += Math.min(bounds.top - viewport.top, bounds.bottom - viewport.bottom);
  }, [toolsFor]);

  useLayoutEffect(() => {
    const area = results.current;
    if (!area || !pinFocus.current) return;
    const button = Array.from(area.querySelectorAll<HTMLButtonElement>("[data-calendar-pin]"))
      .find(item => item.dataset.calendarPin === pinFocus.current)
      ?? Array.from(area.querySelectorAll<HTMLButtonElement>("[data-calendar-quick-task]"))
        .find(item => item.dataset.calendarQuickTask === pinFocus.current);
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
    setFanFor(null);
    if (results.current) results.current.scrollTop = 0;
  }, [query, shape, source, repeatCategory]);
  useEffect(() => setSource(defaultShape), [defaultShape]);

  function beginDrag(id: string, placeable: boolean) {
    setFanFor(null);
    dragId.current = id;
    if (trash) setTrashTarget("ready");
    // A source that cannot be copied or placed can still be hidden locally.
    if (placeable) onDrag(id, presentation);
  }

  function finishDrag() {
    dragId.current = null;
    setTrashTarget(undefined);
    onDrag(null, presentation);
  }

  function dropInTrash(id: string) {
    // Only accept the drag that started in this rail, even when the same ID appears in both.
    if (!busy && trash && dragId.current === id && groups.some(group => group.tasks.some(task => task.id === id))) {
      updateTrash(id, true);
    }
    finishDrag();
  }

  function startDrag(event: DragEvent<HTMLElement>, task: CalendarQuickTask, placeable: boolean) {
    if (busy || !placeable && !trash) { event.preventDefault(); return; }
    finger.current = null;
    event.dataTransfer.setData(calendarTemplateDragType, task.id);
    event.dataTransfer.effectAllowed = placeable ? "copyMove" : "move";
    beginDrag(task.id, placeable);
  }

  function touchDrag(id: string, placeable: boolean) {
    const overTrash = (event: PointerEvent) =>
      trashButton.current?.contains(document.elementFromPoint(event.clientX, event.clientY));
    return {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (!event.isPrimary || event.pointerType === "mouse" || busy || !placeable && !trash) return;
        finger.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const contact = finger.current;
        if (contact?.pointerId !== event.pointerId || busy) return;
        if (!dragId.current) {
          if (Math.hypot(event.clientX - contact.x, event.clientY - contact.y) < 6) return;
          skipClick.current = true;
          beginDrag(id, placeable);
        }
        if (trash) setTrashTarget(overTrash(event) ? "over" : "ready");
        if (placeable) onDragPoint(event.clientX, event.clientY, false);
      },
      onPointerUp(event: PointerEvent<HTMLElement>) {
        if (finger.current?.pointerId !== event.pointerId) return;
        finger.current = null;
        if (!dragId.current) return;
        if (overTrash(event)) {
          // A touch drag can suppress a follow-up tap. Expose restore immediately.
          if (!busy) setTrashOpen(true);
          dropInTrash(id);
        }
        else {
          if (placeable && !busy) onDragPoint(event.clientX, event.clientY, true);
          finishDrag();
        }
      },
      onPointerCancel(event: PointerEvent<HTMLElement>) {
        if (finger.current?.pointerId !== event.pointerId) return;
        finger.current = null;
        skipClick.current = false;
        finishDrag();
      },
    };
  }

  return <aside ref={rail} className="shared-calendar-quick-rail" data-quick-rail={presentation} aria-label={heading}>
    <header className="shared-calendar-quick-rail-header">
      <h3><button type="button" className="shared-calendar-quick-disclosure" aria-expanded={expanded}
        aria-controls={bodyId} onClick={() => { setFanFor(null); setExpanded(value => !value); }}>{heading}</button></h3>
      {recurring && onCreateRecurring && <button type="button" className="shared-calendar-quick-add-recurring" disabled={busy}
        aria-label="반복 업무 추가" title="반복 업무 추가" onClick={event => {
          setExpanded(true);
          setShape("all");
          onCreateRecurring(event.currentTarget, selectedDate);
        }}>
        <span aria-hidden="true">+</span>
      </button>}
    </header>
    <div id={bodyId} className="shared-calendar-quick-body" hidden={!expanded}>
      {(filters || trash) && <div className="shared-calendar-board-rail shared-quick-category-icons">
        {recurring ? <label data-active={!!repeatCategory || undefined} title={"반복 업무 분류 · " + (repeatCategory || "모든 분류")}>
          <WorkflowActionIcon icon="filter" />
          <select aria-label="반복 업무 분류" value={repeatCategory} onChange={event => setSelectedCategory(event.currentTarget.value)}>
            <option value="">모든 분류</option>
            {repeatCategories.map(name => <option key={name}>{name}</option>)}
          </select>
        </label> : filters?.category}
        {trash && <button type="button" ref={trashButton} className="shared-quick-trash-button"
          aria-label={trashLabel} title={trashLabel + " · " + trash.entries.length + "건"}
          aria-description={trash.entries.length + "건"} aria-expanded={trashOpen} aria-controls={trashId}
          data-drag-target={trashTarget}
          onDragOver={event => {
            if (busy || !dragId.current) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setTrashTarget("over");
          }}
          onDragLeave={() => { if (dragId.current) setTrashTarget("ready"); }}
          onDrop={event => {
            if (!dragId.current) return;
            event.preventDefault();
            dropInTrash(event.dataTransfer.getData(calendarTemplateDragType));
          }}
          onClick={() => { setToolsFor(null); setRestoredId(null); setDismissedId(null); setTrashOpen(!trashOpen); }}>
          <WorkflowActionIcon icon="trash" />
          {trash.entries.length > 0 && <span aria-hidden="true">{trash.entries.length > 99 ? "99+" : trash.entries.length}</span>}
        </button>}
        {filters?.settings}
      </div>}
      {filters?.status}
      {trash && <section id={trashId} className="shared-calendar-isolated" aria-label={trashLabel} hidden={!trashOpen}>
        <h4>임시 휴지통 {trash.entries.length}건</h4>
        {dismissedId && dismissals?.ids.has(dismissedId) ? <div className="shared-quick-bin-note">
          <p role="status">목록에서 삭제했습니다. 캘린더 원본은 그대로입니다.</p>
          <button type="button" disabled={busy} onClick={() => dismissFavorite(dismissedId, false)}>실행 취소</button>
        </div> : dismissals && trash.entries.length > 0 && <p className="shared-quick-bin-note">캘린더 원본은 유지됩니다.</p>}
        {restoredId && !groups.some(group => group.tasks.some(task => task.id === restoredId)) &&
          <p role="status">복원했습니다. 현재 보기 조건에서는 목록에 표시되지 않습니다.</p>}
        {trashOpen && trash.entries.length > 0 && <ul>{trash.entries.map(task => {
          const remove = recurring ? trash.deleteAction?.(task) : undefined;
          return <li key={task.id}>
            <strong>{task.title}</strong>
            <span>{[!recurring && task.favoriteSource === "shared" && "공유 업무", task.shape === "bar" ? "띠" : "점", task.category, task.parentTitle].filter(Boolean).join(" · ")}</span>
            <div className="shared-quick-bin-actions">
              <button type="button" disabled={busy} aria-label={"복원 · " + task.title}
                onClick={() => {
                  if (!recurring) setSource(task.favoriteSource ?? "mine");
                  updateTrash(task.id, false);
                }}>복원</button>
              {dismissals && <button type="button" disabled={busy} className="shared-quick-bin-delete"
                aria-label={"목록 삭제 · " + task.title} title="자주 쓰는 업무 목록에서만 삭제합니다. 원본 일정과 기록은 유지됩니다."
                onClick={() => dismissFavorite(task.id, true)}>목록 삭제</button>}
              {remove && <button type="button" disabled={busy} className="shared-quick-bin-delete"
                aria-label={"삭제 · " + task.title} title="띠 업무 삭제" aria-haspopup="dialog"
                onClick={event => remove(event.currentTarget)}>삭제</button>}
            </div>
          </li>;
        })}</ul>}
      </section>}
      {trash?.temporary && <p role="status">임시 휴지통 변경을 저장하지 못해 현재 창에서만 적용합니다.</p>}
      {!recurring ? <div className="shared-calendar-quick-filters" role="tablist" aria-label={heading + " 구분"}>
        {(["mine", "shared"] as const).map(value => <button type="button" role="tab" key={value}
          id={sourceId + value} aria-controls={sourceId} aria-selected={value === source} tabIndex={value === source ? 0 : -1}
          onKeyDown={event => {
            const next = event.key === "Home" ? "mine" : event.key === "End" ? "shared" :
              event.key === "ArrowRight" || event.key === "ArrowLeft" ? value === "mine" ? "shared" : "mine" : null;
            if (!next) return;
            event.preventDefault();
            setSource(next);
            document.getElementById(sourceId + next)?.focus();
          }}
          onClick={() => setSource(value)}>{value === "mine" ? "내 업무" : "공유 업무"}</button>)}
      </div> : categories.length > 0 && <div className="shared-calendar-quick-filters" role="group" aria-label={heading + " 유형"}>
        {(["all", "bar", "dot"] as const).map((value, i) => <button type="button" key={value}
          aria-pressed={value === shape} onClick={() => setShape(value)}>{["전체", "띠", "점"][i]}</button>)}
      </div>}
      <span className="visually-hidden" role="status">{filtering ? `검색 결과 ${count}개` : ""}</span>
      <div className="shared-calendar-quick-groups" ref={results} id={sourceId}
        role={recurring ? undefined : "tabpanel"} aria-labelledby={recurring ? undefined : sourceId + source}>
        {groups.map(group => {
          const entries = <ul>{group.tasks.map(task => {
            const existing = task.kind === "existing";
            const numbered = !recurring && existing && copyNumber(task.title);
            const shared = !recurring && task.favoriteSource === "shared";
            const mayReuse = !!canReuse?.(task);
            const reusable = mayReuse && !!onReuse;
            const placeable = mayReuse && !!onCopyDate;
            const editable = !shared && !(recurring && task.completed) && !!onEdit && (canEdit?.(task) ?? true);
            const toggleDate = recurring && !!onToggleDate && (canToggleDate?.(task) ?? placeable);
            const toggleRecurring = !shared && !!onToggleRecurring && !!canToggleRecurring?.(task);
            const onSelectedDate = !!selectedDateTaskIds?.has(task.id);
            const canPin = !recurring && task.childIndex === undefined;
            const pinned = pinnedIds.has(task.id);
            const showDetail = existing && !recurring;
            const hasTools = canPin || placeable || editable || toggleDate || toggleRecurring || reusable || showDetail || !!trash;
            const toolsOpen = toolsFor === task.id;
            const toolsId = toolsPrefix + "-" + encodeURIComponent(task.id);
            const context = [task.category, task.parentTitle].filter(Boolean).join(" · ");
            const name = task.title + " · " + context;
            const titleOpensTools = !recurring && hasTools;
            const band = titleOpensTools && task.shape === "bar" &&
              (canPin || placeable || showDetail || editable || (toggleRecurring && !task.repeat));
            const fanOpen = band && expanded && fanEnabled && fanFor?.id === task.id;
            const fanId = toolsId + "-fan";
            const openFan = (button: HTMLButtonElement) => {
              setToolsFor(null);
              setFanFor({ id: task.id, opener: button });
            };
            const toggleTools = (button: HTMLButtonElement) => {
              setFanFor(null);
              toolsOpener.current = toolsOpen ? null : button;
              setToolsFor(toolsOpen ? null : task.id);
            };
            const descriptionId = toolsId + "-description";
            const workType = task.workType && <span className="shared-calendar-quick-meta" data-quick-work-type={task.workType}>
              {task.workType === "primary" ? "주업무" : "부업무"}
            </span>;
            const draggable = !busy && (placeable || !!trash);
            const touch = touchDrag(task.id, placeable);
            return <li key={task.id} className="shared-calendar-quick-row" data-single-action={!hasTools || undefined}
              data-fan-open={fanOpen || undefined}
              onKeyDown={event => {
                if (recurring || !toolsOpen || event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                const opener = toolsOpener.current;
                if (opener && event.currentTarget.contains(opener)) opener.focus();
                else event.currentTarget.querySelector<HTMLButtonElement>(".shared-calendar-quick-item")?.focus();
                setToolsFor(null);
              }}
              draggable={draggable} onDragStart={event => startDrag(event, task, placeable)} onDragEnd={finishDrag}
              data-role-assigned={task.assigned || undefined}>
              <button type="button" className="shared-calendar-quick-item" draggable={draggable}
                disabled={busy || !recurring && !hasTools}
                data-calendar-quick-task={task.id} data-shape={task.shape}
                aria-label={recurring ? name + " · " + (existing || onSelectedDate ? "업무 열기" : selectedDate + "에 새 업무 등록") : name}
                aria-expanded={titleOpensTools ? toolsOpen || fanOpen : undefined}
                aria-controls={fanOpen ? fanId : titleOpensTools ? toolsId : undefined}
                data-mobile-back={fanOpen ? "" : undefined}
                aria-describedby={descriptionId} title={task.title}
                aria-keyshortcuts={editable ? "F2" : undefined}
                onPointerDownCapture={() => { skipClick.current = false; }}
                onKeyDown={event => {
                  skipClick.current = false;
                  if (editable && event.key === "F2") {
                    event.preventDefault();
                    setFanFor(null);
                    onEdit(task, event.currentTarget);
                  }
                }}
                onClick={event => {
                  if (!skipClick.current) {
                    if (band && fanEnabled && !toolsOpen) {
                      if (fanOpen) setFanFor(null);
                      else openFan(event.currentTarget);
                    } else if (titleOpensTools) toggleTools(event.currentTarget);
                    else if (recurring) onChoose(task, event.currentTarget);
                  }
                  skipClick.current = false;
                }}
                onDoubleClick={event => { if (editable && !recurring) onEdit(task, event.currentTarget); }}
                {...touch}>
                <span className="shared-calendar-quick-shape" aria-hidden="true" style={{ backgroundColor:task.color }} />
                <span id={descriptionId} className="visually-hidden">
                  {task.shape === "dot" ? "점 일정" : "띠 일정"}{task.assigned ? " · 직급 배정 업무" : ""}
                  {recurring && task.repeat ? " · " + dutyRepeatLabels[task.repeat] + " 반복" : ""}
                  {!recurring && task.recentCount > 1 ? " · 최근 90일 " + task.recentCount + "회 사용" : ""}
                  {placeable ? " · 날짜로 끌면 내 업무로 복사합니다." : ""}
                  {shared && task.sharedBy ? " · 등록 " + task.sharedBy : ""}
                </span>
                {numbered ? <span className="favorite-numbered-title">
                  <span className="shared-calendar-quick-title">{numbered.base}</span>
                  <span className="favorite-number"> ({numbered.number})</span>
                </span> : <span className="shared-calendar-quick-title">{task.title}</span>}
                {!recurring && (task.sharedBy || task.recentCount > 1 || workType || task.boardKey) && <span className="shared-calendar-quick-stats">
                  {task.sharedBy && <span>{task.sharedBy}</span>}
                  {existing && task.boardKey && <span>분장표</span>}
                  {task.recentCount > 1 && <span>{task.recentCount}회</span>}
                  {workType}
                </span>}
                {recurring && <span className="shared-calendar-quick-meta">
                  {task.shape === "dot" ? "점" : "띠"} · {task.repeat ? dutyRepeatLabels[task.repeat] : "필요한 날"}
                </span>}
                {(group.key === "pins" || task.parentTitle || recurring && task.completed) &&
                  <span className="shared-calendar-quick-context">{context}</span>}
                {recurring && workType}
              </button>
              {hasTools && <button type="button" className="shared-calendar-quick-tools-toggle" aria-expanded={toolsOpen} aria-controls={toolsId}
                title={band ? "전체 도구 · 부채꼴 메뉴 설정" : undefined}
                aria-label={"업무 도구 · " + name} onClick={event => toggleTools(event.currentTarget)}>
                {recurring ? <span aria-hidden="true">···</span> : <WorkflowActionIcon icon="more" />}
              </button>}
              {recurring && (onSelectedDate ? toggleDate : placeable && !task.completed) && <button type="button" className="shared-calendar-repeat-date"
                disabled={busy} data-in-calendar={onSelectedDate || undefined}
                aria-label={selectedDate + (onSelectedDate ? " 업무 열기 · " : "에 추가 · ") + task.title}
                title={onSelectedDate ? "기존 일정 열기" : "선택일에 내 업무로 새로 복사합니다."}
                onClick={event => onSelectedDate ? onChoose(task, event.currentTarget) : onCopyDate?.(task, event.currentTarget)}>
                <span aria-hidden="true">{onSelectedDate ? "✓" : "+"}</span>
                <span>{selectedDayLabel} {onSelectedDate ? "열기" : "추가"}</span>
              </button>}
              {recurring && reusable && <button type="button" disabled={busy} className="shared-calendar-repeat-copy"
                aria-label={"수정 후 사용 · " + task.title} title="원본을 유지하고 선택한 날짜에 새 업무로 등록합니다."
                onClick={event => onReuse(task, event.currentTarget, true)}>수정 후 사용</button>}
              {fanOpen && <QuickFan
                id={fanId} opener={fanFor.opener} title={task.title} busy={busy}
                day={selectedDayLabel} existing={existing} shared={shared} pinned={pinned} recurring={!!task.recurring}
                onCopy={placeable && onCopyDate ? opener => onCopyDate(task, opener) : undefined}
                onDetail={showDetail ? opener => onChoose(task, opener) : undefined}
                onReuse={existing && reusable && !shared ? opener => onReuse(task, opener) : undefined}
                onRepeat={toggleRecurring && !task.repeat ? () => onToggleRecurring(task) : undefined}
                onPin={canPin ? () => togglePin(task) : undefined}
                onEdit={editable ? opener => onEdit(task, opener) : undefined}
                onClose={() => setFanFor(null)} />}
              {hasTools && <div id={toolsId} className="shared-calendar-quick-tools" role="group" aria-label={name + " 도구"} hidden={!toolsOpen}>
                {toolsOpen && <>
                {band && <QuickFanSwitch enabled={fanEnabled} onChange={enabled => {
                  setFanEnabled(enabled);
                  if (enabled) {
                    const title = toolsOpener.current?.closest("li")?.querySelector<HTMLButtonElement>(".shared-calendar-quick-item");
                    if (title) openFan(title);
                  }
                }} />}
                {!recurring && placeable && onCopyDate && <button type="button" className="shared-calendar-copy-date"
                  disabled={busy} title="원본을 유지하고 선택일에 내 업무를 새로 만듭니다."
                  onClick={event => onCopyDate(task, event.currentTarget)}>{selectedDayLabel}에 {existing ? "복사" : "등록"}</button>}
                {existing && reusable && !shared && <button type="button" disabled={busy} onClick={event => onReuse(task, event.currentTarget)}>
                  새 업무로 다시 등록
                </button>}
                {showDetail && <button type="button" disabled={busy} onClick={event => onChoose(task, event.currentTarget)}>
                  {shared ? "원본 상세" : "업무 상세"}
                </button>}
                {trash && <button type="button" disabled={busy} onClick={() => updateTrash(task.id, true)}
                  title={heading + "에서만 숨깁니다. 일정과 기록은 유지됩니다."}>임시 휴지통으로 이동</button>}
                {toggleDate && onSelectedDate && <button type="button" disabled={busy}
                  data-calendar-quick-date-toggle={task.id} data-in-calendar={onSelectedDate || undefined} aria-pressed={onSelectedDate}
                  onClick={event => onToggleDate(task, event.currentTarget)}>
                  선택일에서 제거
                </button>}
                {editable && <button type="button" disabled={busy} onClick={event => onEdit(task, event.currentTarget)}>
                  {existing && !task.boardKey ? "원본 정보 수정" : "내 기본값 수정"}
                </button>}
                {toggleRecurring && !task.repeat && <button type="button" disabled={busy} aria-pressed={!!task.recurring} onClick={() => onToggleRecurring(task)}>
                  {task.recurring ? "반복 업무 해제" : "반복 업무로 지정"}
                </button>}
                {canPin && <button type="button" className="shared-calendar-pin" data-calendar-pin={task.id}
                  aria-pressed={pinned} disabled={busy}
                  aria-label={(pinned ? "업무 고정 해제 · " : "업무 고정 · ") + name} onClick={() => togglePin(task)}>
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
                    <path d="M8 3h8l-1 6 3 4v2H6v-2l3-4-1-6Z M12 15v6" fill={pinned ? "currentColor" : "none"}
                      stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" />
                  </svg>
                  {pinned ? "고정 해제" : "상단 고정"}
                </button>}
                {existing && !shared && task.canPlace && onPlace && <button type="button" disabled={busy}
                  onClick={event => onPlace(task, event.currentTarget)}>{recurring ? "반복 일정 설정" : "원본 일정 변경"}</button>}
                {(placeable || trash) && <span className="shared-calendar-quick-grip" aria-hidden="true" draggable={draggable} {...touch}>
                  {placeable && trash ? "날짜·휴지통으로 끌기" : placeable ? "날짜로 끌기" : "휴지통으로 끌기"}
                </span>}
                </>}
              </div>}
            </li>;
          })}</ul>;
          if (recurring && group.key === "group:completed-repeats") return <details key={group.key} className="shared-calendar-repeat-done">
            <summary>{group.category} {group.tasks.length}건</summary>
            <p>완료 기록은 유지하고 새 업무로 사용합니다.</p>
            {entries}
          </details>;
          return <section key={group.key} data-calendar-pinned={group.key === "pins" || undefined}
            data-repeat-highlight={group.key === "recent-repeat" || undefined}>
            <h4>{!recurring && (group.key === "group:history" || group.key === "group:shared")
              ? "최근 90일 사용순" : group.category}</h4>{entries}
          </section>;
        })}
        {showEmpty && <div className="shared-calendar-quick-empty">
          <p>{filtering ? "조건에 맞는 업무가 없습니다." : trash?.entries.length ? "목록이 비어 있습니다." : recurring ? "지정한 반복 업무가 없습니다." :
            source === "shared" ? "공유받은 업무가 없습니다." : "내가 등록한 업무가 없습니다."}</p>
          {filtering && <button type="button" onClick={() => { setShape("all"); setSelectedCategory(""); onClearQuery?.(); }}>검색 조건 초기화</button>}
          {!recurring && source === "mine" && onCreate && <button type="button" disabled={busy} onClick={event => onCreate(event.currentTarget)}
            aria-label={selectedDate + "에 새 업무 등록"}>새 업무 등록</button>}
        </div>}
      </div>
    </div>
  </aside>;
}

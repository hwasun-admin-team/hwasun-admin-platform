import { useEffect, useRef, type DragEvent, type HTMLAttributes, type PointerEvent } from "react";
import type { StockItem } from "./inventory-stock-model";

export type StockMoveKind = "category" | "location" | "purpose";
export type StockSelection = { revision: number; items: Map<string, number> };

type Gesture = {
  pointerId: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
};
const zoneSelector = "details[data-stock-drop-kind]";

export function useStockDrag(enabled: boolean, revision: number, selection: StockSelection | null,
  move: (source: StockSelection, kind: StockMoveKind, value: string) => void) {
  const list = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const source = useRef<StockSelection | null>(null);
  const zone = useRef<HTMLDetailsElement | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const scrollFrame = useRef(0);
  const expandTimer = useRef(0);
  const skipClick = useRef(false);

  function highlight(next: HTMLDetailsElement | null) {
    if (next === zone.current) return;
    window.clearTimeout(expandTimer.current);
    zone.current?.classList.remove("is-drop-target");
    zone.current = next;
    if (!next) return;
    next.classList.add("is-drop-target");
    if (!next.open) expandTimer.current = window.setTimeout(() => { next.open = true; }, 650);
  }
  function clear() {
    window.cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = 0;
    highlight(null);
    source.current = null;
    gesture.current = null;
    if (preview.current) preview.current.hidden = true;
    list.current?.querySelectorAll(".is-drag-source").forEach(node => node.classList.remove("is-drag-source"));
  }
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") clear(); };
    const hidden = () => { if (document.hidden) clear(); };
    document.addEventListener("keydown", escape);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("blur", clear);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("blur", clear);
      clear();
    };
  }, [enabled, revision]);

  function selectionFor(row: StockItem): StockSelection {
    return selection?.items.has(row.item.id) ? selection : { revision, items: new Map([[row.item.id, row.item.revision]]) };
  }
  function lift(row: StockItem) {
    const selected = selectionFor(row);
    source.current = selected;
    list.current?.querySelectorAll<HTMLElement>(".si-stock-row").forEach(node => {
      if (selected.items.has(node.dataset.itemId!)) node.classList.add("is-drag-source");
    });
    const ghost = preview.current!;
    ghost.firstElementChild!.textContent = row.displayName;
    if (selected.items.size > 1) ghost.dataset.count = selected.items.size + "종";
    else delete ghost.dataset.count;
    ghost.hidden = false;
    return ghost;
  }
  function destination(target: EventTarget | null) {
    const next = target instanceof Element ? target.closest<HTMLDetailsElement>(zoneSelector) : null;
    return next && list.current?.contains(next) ? next : null;
  }
  function release(target: HTMLDetailsElement | null) {
    const selected = source.current;
    clear();
    if (selected && target) move(selected, target.dataset.stockDropKind as StockMoveKind, target.dataset.stockDropValue!);
  }

  // Follow a finger over the tree, including while edge scrolling brings a new group under it.
  function touchFrame() {
    scrollFrame.current = 0;
    const point = gesture.current, ghost = preview.current;
    if (!point || !ghost || !source.current) return;
    const x = Math.max(4, Math.min(point.x - 22, window.innerWidth - ghost.offsetWidth - 4));
    ghost.style.transform = `translate3d(${x}px,${Math.max(0, point.y - ghost.offsetHeight - 14)}px,0)`;
    highlight(destination(document.elementFromPoint(point.x, point.y)));
    const edge = 64;
    const delta = point.y < edge ? point.y - edge : Math.max(0, point.y - (window.innerHeight - edge));
    if (delta) {
      const before = window.scrollY;
      window.scrollBy(0, Math.sign(delta) * Math.min(14, Math.ceil(Math.abs(delta) / 4)));
      if (window.scrollY !== before) scrollFrame.current = requestAnimationFrame(touchFrame);
    }
  }
  function rowProps(row: StockItem): HTMLAttributes<HTMLElement> | undefined {
    if (!enabled) return;
    return {
      draggable: true,
      onDragStart(event) {
        event.stopPropagation();
        if (gesture.current) { event.preventDefault(); return; }
        clear();
        const ghost = lift(row);
        ghost.style.transform = `translate3d(${event.clientX}px,${event.clientY}px,0)`;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-inventory-stock-move", "move");
        event.dataTransfer.setDragImage(ghost, 18, 16);
        requestAnimationFrame(() => { if (!gesture.current) ghost.hidden = true; });
      },
      onDragEnd: clear,
    };
  }
  function grip(row: StockItem, choose: (items: StockSelection) => void) {
    if (!enabled) return null;
    function start(event: PointerEvent<HTMLButtonElement>) {
      skipClick.current = false;
      if (event.pointerType === "mouse" || !event.isPrimary || event.button !== 0) return;
      clear();
      event.currentTarget.setPointerCapture(event.pointerId);
      gesture.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY };
    }
    function trace(event: PointerEvent<HTMLButtonElement>) {
      const point = gesture.current;
      if (!point || point.pointerId !== event.pointerId) return;
      point.x = event.clientX; point.y = event.clientY;
      if (!source.current) {
        if (Math.hypot(point.x - point.startX, point.y - point.startY) < 7) return;
        skipClick.current = true;
        lift(row);
      }
      if (!scrollFrame.current) scrollFrame.current = requestAnimationFrame(touchFrame);
    }
    return <button type="button" className="si-stock-grip" draggable aria-label={row.displayName + " 이동"} title="끌어서 이동 · 눌러서 목적지 선택"
      onPointerDown={start} onPointerMove={trace}
      onPointerUp={event => {
        if (gesture.current?.pointerId !== event.pointerId) return;
        release(destination(document.elementFromPoint(event.clientX, event.clientY)));
      }}
      onPointerCancel={event => { if (gesture.current?.pointerId === event.pointerId) clear(); }}
      onLostPointerCapture={event => { if (gesture.current?.pointerId === event.pointerId) clear(); }}
      onClick={event => {
        if (!skipClick.current || event.detail === 0) choose(selectionFor(row));
        skipClick.current = false;
      }}>
      <svg viewBox="0 0 14 20" width="14" height="20" fill="currentColor" aria-hidden="true">
        <circle cx="4" cy="4" r="1.6"/><circle cx="10" cy="4" r="1.6"/>
        <circle cx="4" cy="10" r="1.6"/><circle cx="10" cy="10" r="1.6"/>
        <circle cx="4" cy="16" r="1.6"/><circle cx="10" cy="16" r="1.6"/>
      </svg>
    </button>;
  }
  const listProps = {
    ref: list,
    onDragOver(event: DragEvent<HTMLDivElement>) {
      if (!source.current) return;
      const target = destination(event.target);
      highlight(target);
      if (target) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }
    },
    onDragLeave(event: DragEvent<HTMLDivElement>) {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      highlight(null);
    },
    onDrop(event: DragEvent<HTMLDivElement>) {
      if (!source.current) return;
      event.preventDefault();
      release(destination(event.target));
    },
  };
  return { listProps, preview, rowProps, grip, clear };
}

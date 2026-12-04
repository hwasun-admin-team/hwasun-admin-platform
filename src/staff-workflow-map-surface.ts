import { useEffect, useRef, type PointerEvent, type RefObject } from "react";
import type { BoardPoint } from "./staff-workflow-map-geometry";
import type { MapPosition } from "./staff-workflow-map-layout";
import { nodesInRect, rectBetween, type Camera, type CanvasMode, type CanvasRefs, type WorldRect } from "./staff-workflow-map-camera";

type Stroke = { kind: "pan" | "area"; capture: Element; pointerId: number; start: BoardPoint; last: BoardPoint; origin: BoardPoint;
  camera: Camera; scroll: BoardPoint; additive: boolean; active: boolean; preview: Set<string> };

export function useMapSurface(refs: CanvasRefs, mode: CanvasMode, bounds: WorldRect, placed: MapPosition[],
  lens: { camera: RefObject<Camera>; paint: (next: Camera) => void }, enabled: boolean, areaMode: boolean, busy: RefObject<boolean>,
  onSelectArea?: (ids: string[], additive: boolean) => void) {
  const ignoreEdgeClick = useRef(false);
  const stroke = useRef<Stroke | null>(null), overlay = useRef<HTMLDivElement>(null), tick = useRef(0);

  function toWorld(client: BoardPoint): BoardPoint {
    const rect = refs.sheet.current!.getBoundingClientRect(), k = mode === "chart" ? lens.camera.current.zoom : 1;
    return { x: (client.x - rect.left) / k + bounds.x, y: (client.y - rect.top) / k + bounds.y };
  }
  function mark(id: string, active: boolean) {
    const el = refs.sheet.current?.querySelector<HTMLButtonElement>(`button[data-node-id="${CSS.escape(id)}"]`);
    if (el) el.toggleAttribute("data-in-area", active);
  }
  function update(item: Stroke) {
    const frame = refs.view.current;
    if (!frame || !refs.sheet.current) return;
    if (item.kind === "pan") {
      const dx = item.last.x - item.start.x, dy = item.last.y - item.start.y;
      if (mode === "chart") lens.paint({ ...item.camera, x: item.camera.x + dx, y: item.camera.y + dy });
      else { frame.scrollLeft = item.scroll.x - dx; frame.scrollTop = item.scroll.y - dy; }
      return;
    }
    if (!overlay.current) return;
    const viewRect = frame.getBoundingClientRect();
    const end = { x: Math.min(viewRect.right, Math.max(viewRect.left, item.last.x)), y: Math.min(viewRect.bottom, Math.max(viewRect.top, item.last.y)) };
    const box = rectBetween(item.origin, toWorld(end));
    const style = overlay.current.style;
    style.left = (box.x - bounds.x) + "px"; style.top = (box.y - bounds.y) + "px";
    style.width = box.width + "px"; style.height = box.height + "px";
    overlay.current.hidden = false;
    const hits = new Set(nodesInRect(box, placed));
    for (const id of hits) if (!item.preview.has(id)) mark(id, true);
    for (const id of item.preview) if (!hits.has(id)) mark(id, false);
    item.preview = hits;
  }
  function autoScroll() {
    const item = stroke.current, frame = refs.view.current;
    if (!item?.active || item.kind !== "area" || !frame) return;
    const rect = frame.getBoundingClientRect();
    const speed = (distance: number, size: number) => distance < 18 ? -8 : distance > size - 18 ? 8 : 0;
    const x = speed(item.last.x - rect.left, rect.width), y = speed(item.last.y - rect.top, rect.height);
    if (x || y) {
      if (mode === "chart") {
        const c = lens.camera.current;
        lens.paint({...c, x: c.x - x, y: c.y - y});
      } else frame.scrollBy(x, y);
      update(item);
    }
    tick.current = requestAnimationFrame(autoScroll);
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    const frame = refs.view.current;
    const panButton = event.button === 1 || (mode === "chart" && event.button === 2);
    if (!enabled || !event.isPrimary || stroke.current || (event.button !== 0 && !panButton) || !frame || !refs.sheet.current) return;
    const target = event.target instanceof Element ? event.target : null;
    const edge = target?.closest(".work-map-edge-target");
    if (target?.closest("form,input,textarea,select,[contenteditable=true]")) return;
    if (!edge && target?.closest("button,[role='button']") && !(mode === "chart" && panButton)) return;
    ignoreEdgeClick.current = false;
    const select = !panButton && onSelectArea && (event.pointerType !== "touch" || areaMode || event.shiftKey || event.ctrlKey || event.metaKey);
    const kind = select ? "area" : "pan";
    if (mode === "board" && kind === "pan" && event.pointerType === "touch") return; // native inertial scroll
    const capture = (panButton ? null : edge) ?? frame;
    if (capture === frame) {
      event.preventDefault();
      if (mode === "chart") frame.focus({preventScroll:true});
    }
    const pos = {x:event.clientX, y:event.clientY};
    stroke.current = { kind, capture, pointerId:event.pointerId, start:pos, last:pos, origin:toWorld(pos),
      camera:{...lens.camera.current},scroll:{x:frame.scrollLeft,y:frame.scrollTop},
      additive:event.ctrlKey || event.metaKey || event.shiftKey, active:false, preview:new Set() };
    capture.setPointerCapture(event.pointerId);
    busy.current = true;
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const item = stroke.current;
    if (item?.pointerId !== event.pointerId) return false;
    item.last = {x:event.clientX, y:event.clientY};
    if (!item.active && Math.hypot(item.last.x - item.start.x, item.last.y - item.start.y) >= 4) {
      item.active = true;
      if (item.kind === "area") tick.current = requestAnimationFrame(autoScroll);
      else refs.view.current?.setAttribute("data-panning", "");
    }
    if (item.active) update(item);
    return true;
  }
  function release(cancel: boolean) {
    const item = stroke.current;
    if (!item) return false;
    stroke.current = null;
    busy.current = false;
    refs.view.current?.removeAttribute("data-panning");
    cancelAnimationFrame(tick.current);
    if (item.capture.hasPointerCapture(item.pointerId)) item.capture.releasePointerCapture(item.pointerId);
    ignoreEdgeClick.current = item.active && item.capture !== refs.view.current;
    if (overlay.current) overlay.current.hidden = true;
    for (const id of item.preview) mark(id, false);
    if (!cancel && item.active && item.kind === "area") onSelectArea?.([...item.preview], item.additive);
    return true;
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancel = false) {
    const item = stroke.current;
    if (item?.pointerId !== event.pointerId) return false;
    if (!cancel && item.active) {
      item.last = {x:event.clientX, y:event.clientY};
      update(item);
    }
    return release(cancel || !enabled);
  }
  useEffect(() => () => { release(true); }, [mode, enabled, placed, bounds]);
  function shouldIgnoreEdgeClick() {
    const ignore = ignoreEdgeClick.current;
    ignoreEdgeClick.current = false;
    return ignore;
  }
  return { start, move, finish, cancel: () => release(true), overlay, toWorld, shouldIgnoreEdgeClick };
}

import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { WorldRect } from "./staff-workflow-map-camera";
import { applyInk, erases, inkColors, inkPath, loadInk, type InkChange, type InkColor, type InkPoint, type InkStroke } from "./staff-workflow-map-ink";
import "./staff-workflow-map-drawing.css";

type Tool = "browse" | "pen" | "erase";
type Gesture = { tool: Exclude<Tool, "browse">; pointer: number; points: InkPoint[]; erased: Set<string>; path: string };

const Stroke = memo(({ stroke }: { stroke: InkStroke }) =>
  <g data-stroke-id={stroke.id}><path stroke={inkColors[stroke.color].color} d={inkPath(stroke.points)} /></g>);

export function MapDrawing({ sheet, bounds, storageKey, blocked }: {
  sheet: RefObject<HTMLDivElement | null>; bounds: WorldRect; storageKey: string; blocked: boolean;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState<Tool>("browse");
  const [color, setColor] = useState<InkColor>("black");
  const [strokes, setStrokes] = useState<InkStroke[]>(() => { try { return loadInk(storageKey); } catch { return []; } });
  const [localOnly, setLocalOnly] = useState(false);
  const history = useRef<InkChange[]>([]), gesture = useRef<Gesture | null>(null);
  const layer = useRef<SVGSVGElement>(null), preview = useRef<SVGPathElement>(null);
  const toolbarId = useId();
  const active = open && !blocked && tool !== "browse";

  useEffect(() => {
    setHost(sheet.current);
    function sync(event: StorageEvent) {
      if (event.key !== storageKey && event.key !== null) return;
      try { setStrokes(loadInk(storageKey)); } catch { /* Keep the visible drawing if the store is unavailable. */ }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [sheet,storageKey]);

  useLayoutEffect(() => {
    if (!host) return;
    let right = 0, bottom = 0;
    for (const line of strokes) for (const [x,y] of line.points) {
      right = Math.max(right, x - bounds.x + 3);
      bottom = Math.max(bottom, y - bounds.y + 3);
    }
    host.style.setProperty("--map-ink-width", right + "px");
    host.style.setProperty("--map-ink-height", bottom + "px");
    return () => {
      host.style.removeProperty("--map-ink-width");
      host.style.removeProperty("--map-ink-height");
    };
  },[host,strokes,bounds.x,bounds.y]);

  function commit(change: InkChange, undo = false) {
    let current = strokes;
    if (!localOnly) { try { current = loadInk(storageKey); } catch { /* Use the copy already displayed. */ } }
    const removed = new Set(change.remove);
    if (!undo) history.current.push({add:current.filter(s => removed.has(s.id)), remove:change.add.map(s => s.id)});
    const next = applyInk(current, change);
    try {
      if (next.length) window.localStorage.setItem(storageKey, JSON.stringify(next));
      else window.localStorage.removeItem(storageKey);
      setLocalOnly(false);
    } catch { setLocalOnly(true); }
    setStrokes(next);
  }

  function finish(save: boolean) {
    const item = gesture.current;
    if (!item) return;
    gesture.current = null;
    if (layer.current?.hasPointerCapture(item.pointer)) layer.current.releasePointerCapture(item.pointer);
    preview.current?.removeAttribute("d");
    layer.current?.querySelectorAll("[data-erasing]").forEach(el => el.removeAttribute("data-erasing"));
    if (!save) return;
    if (item.tool === "erase") {
      if (item.erased.size) commit({ remove:[...item.erased], add:[] });
    } else commit({add:[{id:Date.now() + "-" + crypto.randomUUID(), color, points:item.points}], remove:[]});
  }

  function sample(item: Gesture, event: globalThis.PointerEvent, rect: DOMRect) {
    const p: InkPoint = [Math.round(2 * (bounds.x + Math.min(rect.width, Math.max(0,event.clientX - rect.left)) * layer.current!.clientWidth / rect.width)) / 2,
      Math.round(2 * (bounds.y + Math.min(rect.height, Math.max(0,event.clientY - rect.top)) * layer.current!.clientHeight / rect.height)) / 2];
    const previous = item.points.at(-1);
    if (previous && Math.hypot(previous[0] - p[0], previous[1] - p[1]) < 1) return;
    if (item.tool === "erase") {
      for (const stroke of strokes) {
        if (item.erased.has(stroke.id) || !erases(stroke,previous ?? p,p)) continue;
        item.erased.add(stroke.id);
        layer.current?.querySelector(`[data-stroke-id="${CSS.escape(stroke.id)}"]`)?.setAttribute("data-erasing", "");
      }
    } else item.path += previous ? " L" + p.join(" ") : inkPath([p]);
    item.points.push(p);
  }

  function draw(event: PointerEvent<SVGSVGElement>) {
    const item = gesture.current;
    if (!item || item.pointer !== event.pointerId) return;
    event.stopPropagation();
    const native = event.nativeEvent, rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    for (const point of native.getCoalescedEvents?.() ?? []) sample(item, point, rect);
    sample(item, native, rect);
    if (item.tool === "pen") preview.current?.setAttribute("d", item.path);
  }
  const select = (next: Tool) => { finish(false); setTool(next); };
  const close = () => { select("browse"); setOpen(false); };
  useEffect(() => { if (blocked) finish(false); }, [blocked]);
  useEffect(() => {
    if (!open) return;
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && gesture.current) { event.preventDefault(); finish(false); }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [open]);
  return <>
    <div className="work-map-ink-palette">
      <button type="button" aria-expanded={open} aria-controls={toolbarId} onClick={() => open ? close() : setOpen(true)}>필기 도구</button>
      {open && <div id={toolbarId} role="group" aria-label="필기 도구" className="work-map-ink-tools">
        <button type="button" aria-pressed={tool === "browse"} onClick={() => select("browse")}>카드 선택</button>
        <button type="button" aria-pressed={tool === "pen"} disabled={blocked} onClick={() => select("pen")}>펜</button>
        <div role="group" aria-label="펜 색상" className="work-map-ink-colors">{(Object.keys(inkColors) as InkColor[]).map(key =>
          <button key={key} type="button" aria-label={inkColors[key].name + " 펜"} title={inkColors[key].name + " 펜"} aria-pressed={color === key}
            disabled={blocked} onClick={() => { select("pen"); setColor(key); }}><i style={{background:inkColors[key].color}} /></button>)}</div>
        <button type="button" aria-pressed={tool === "erase"} disabled={blocked} onClick={() => select("erase")}>지우개</button>
        <button type="button" disabled={!history.current.length || blocked} onClick={() => {
          finish(false);
          const last = history.current.pop();
          if (last) commit(last,true);
        }}>실행 취소</button>
        <small role="status">{localOnly ? "저장 공간을 사용할 수 없어 이 창에만 표시됩니다." : "이 브라우저의 내 계정에 저장"}</small>
      </div>}
    </div>
    {host && createPortal(<svg ref={layer} className="work-map-ink-layer" aria-hidden="true" data-tool={active ? tool : undefined}
      onPointerDown={event => {
        if (!active || !event.isPrimary || event.button !== 0 || gesture.current) return;
        event.preventDefault(); event.stopPropagation();
        gesture.current = {tool,pointer:event.pointerId,points:[],erased:new Set(),path:""};
        event.currentTarget.setPointerCapture(event.pointerId);
        draw(event);
      }} onPointerMove={draw} onPointerUp={event => {
        if (gesture.current?.pointer !== event.pointerId) return;
        draw(event); finish(true);
      }} onPointerCancel={event => { if (gesture.current?.pointer === event.pointerId) finish(false); }}
      onLostPointerCapture={event => { if (gesture.current?.pointer === event.pointerId) finish(false); }}>
      <g transform={`translate(${-bounds.x} ${-bounds.y})`}>
        {strokes.map(stroke => <Stroke stroke={stroke} key={stroke.id} />)}
        <path ref={preview} stroke={inkColors[color].color} />
      </g>
    </svg>, host)}
  </>;
}

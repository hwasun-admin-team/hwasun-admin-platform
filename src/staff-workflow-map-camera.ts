import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { mapNodeHeight, mapNodeWidth, type MapPosition } from "./staff-workflow-map-layout";
import type { ChartOrientation } from "./staff-workflow-map-chart-layout";
import type { BoardPoint } from "./staff-workflow-map-geometry";

export type CanvasMode = "board" | "chart";
export type Camera = { x: number; y: number; zoom: number };
export type WorldRect = { x: number; y: number; width: number; height: number };
export type CanvasRefs = { view: RefObject<HTMLDivElement | null>; sheet: RefObject<HTMLDivElement | null> };

export function visibleRect(points: readonly MapPosition[]): WorldRect {
  if (!points.length) return { x: 0, y: 0, width: 1, height: 1 };
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const point of points) {
    x = Math.min(x, point.left); y = Math.min(y, point.top);
    right = Math.max(right, point.left + mapNodeWidth);
    bottom = Math.max(bottom, point.top + mapNodeHeight);
  }
  return { x, y, width: right - x, height: bottom - y };
}

export function zoomAbout(camera: Camera, focal: BoardPoint, zoom: number): Camera {
  const ratio = zoom / camera.zoom;
  return { x: focal.x - (focal.x - camera.x) * ratio, y: focal.y - (focal.y - camera.y) * ratio, zoom };
}

export function fitCamera(rect: WorldRect, bounds: WorldRect, width: number, height: number): Camera {
  const zoom = Math.min(1.35, Math.max(1, width - 48) / rect.width, Math.max(1, height - 48) / rect.height);
  return {
    x: width / 2 - (rect.x - bounds.x + rect.width / 2) * zoom,
    y: height / 2 - (rect.y - bounds.y + rect.height / 2) * zoom,
    zoom,
  };
}

export function rectBetween(a: BoardPoint, b: BoardPoint): WorldRect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

export function nodesInRect(rect: WorldRect, points: readonly MapPosition[]): string[] {
  return points.filter(({left, top}) => left <= rect.x + rect.width && left + mapNodeWidth >= rect.x
    && top <= rect.y + rect.height && top + mapNodeHeight >= rect.y).map(point => point.node.id);
}

// The camera is local to this view. Zooming and panning only transform the
// shared drawing surface; neither operation reroutes edges or saves positions.
export function useChartCamera({ view, sheet }: CanvasRefs, mode: CanvasMode, bounds: WorldRect,
  extent: WorldRect, scope: string, anchor: MapPosition | undefined, dragging: () => boolean, orientation: ChartOrientation) {
  const camera = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const readout = useRef<HTMLOutputElement>(null);
  const followExtent = useRef(true);
  const latest = useRef({ bounds, extent, anchor, dragging });
  latest.current = { bounds, extent, anchor, dragging };

  const paint = useCallback((next: Camera) => {
    const scaleChanged = camera.current.zoom !== next.zoom || !sheet.current?.style.transform;
    camera.current = next;
    if (sheet.current) {
      sheet.current.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.zoom})`;
      if (!scaleChanged) return;
      sheet.current.style.setProperty("--chart-type-scale", String(Math.max(1, Math.min(2, .76 / next.zoom))));
      sheet.current.toggleAttribute("data-overview", next.zoom < .7);
    }
    if (readout.current) readout.current.value = Math.round(next.zoom * 1000) / 10 + "%";
  }, [sheet]);

  const fit = useCallback((points?: readonly MapPosition[]) => {
    if (!view.current) return;
    const { bounds, extent } = latest.current;
    const frame = view.current;
    followExtent.current = !points?.length;
    paint(fitCamera(points?.length ? visibleRect(points) : extent, bounds, frame.clientWidth, frame.clientHeight));
  }, [view, paint]);

  const home = useCallback(() => {
    const frame = view.current, { extent, bounds, anchor } = latest.current;
    if (!frame) return;
    followExtent.current = true;
    const camera = fitCamera(extent,bounds,frame.clientWidth,frame.clientHeight);
    if (!anchor || camera.zoom >= .85) { paint(camera); return; }
    // Huge hierarchies open at their first root at reading size. Fit-all
    // remains available when the reader wants to see every group together.
    const zoom = .88;
    if (orientation === "horizontal") {
      paint({zoom, x:32 - (anchor.left - bounds.x)*zoom,
        y:frame.clientHeight/2 - (anchor.top - bounds.y + mapNodeHeight/2)*zoom});
    } else {
      paint({zoom, x:frame.clientWidth/2 - (anchor.left-bounds.x+mapNodeWidth/2)*zoom,
        y:32 - (anchor.top-bounds.y)*zoom});
    }
  }, [view, paint, orientation]);

  const zoomBy = useCallback((factor: number, focal?: BoardPoint) => {
    const frame = view.current;
    if (!frame || latest.current.dragging()) return;
    const { bounds, extent } = latest.current;
    const minimum = Math.min(.15, fitCamera(extent, bounds, frame.clientWidth, frame.clientHeight).zoom);
    followExtent.current = false;
    const nextZoom = Math.min(4, Math.max(minimum, camera.current.zoom * factor));
    paint(zoomAbout(camera.current, focal ?? { x: frame.clientWidth / 2, y: frame.clientHeight / 2 }, nextZoom));
  }, [view, paint]);

  useLayoutEffect(() => {
    const frame = view.current, plane = sheet.current;
    if (mode !== "chart" || !frame || !plane) return;
    home();
    let width = frame.clientWidth, height = frame.clientHeight;
    const observer = new ResizeObserver(() => {
      const dx = (frame.clientWidth - width) / 2, dy = (frame.clientHeight - height) / 2;
      width = frame.clientWidth; height = frame.clientHeight;
      if (dx || dy) paint({ ...camera.current, x: camera.current.x + dx, y: camera.current.y + dy });
    });
    function wheel(event: WheelEvent) {
      event.preventDefault();
      if (!frame) return;
      const rect = frame.getBoundingClientRect();
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? frame.clientHeight : 1;
      zoomBy(Math.exp(-Math.max(-500, Math.min(500, event.deltaY * units)) * .002),
        { x: event.clientX - rect.left, y: event.clientY - rect.top });
    }
    observer.observe(frame);
    frame.addEventListener("wheel", wheel, {passive: false});
    return () => { frame.removeEventListener("wheel", wheel); observer.disconnect(); plane.style.removeProperty("transform"); };
  }, [mode, scope, view, sheet, home, paint, zoomBy]);

  // Shared edits can extend the world to the left/top. Keep the same world
  // coordinates under the pointer when the SVG's local origin changes.
  const prior = useRef({ x: bounds.x, y: bounds.y, mode, scope });
  useLayoutEffect(() => {
    const previous = prior.current;
    if (mode === "chart" && previous.mode === mode && previous.scope === scope && (previous.x !== bounds.x || previous.y !== bounds.y)) {
      const c = camera.current;
      paint({ ...c, x: c.x + (bounds.x - previous.x) * c.zoom, y: c.y + (bounds.y - previous.y) * c.zoom });
    }
    prior.current = { x: bounds.x, y: bounds.y, mode, scope };
  }, [bounds.x, bounds.y, mode, scope, paint]);

  useLayoutEffect(() => {
    if (mode === "chart" && followExtent.current) home();
  }, [mode, home, extent.x, extent.y, extent.width, extent.height]);

  const pan = (next: Camera) => { followExtent.current = false; paint(next); };
  return { camera, readout, paint:pan, fit, zoomBy, holdView:() => { followExtent.current = false; } };

}

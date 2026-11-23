import type { ReceiptImageRegion } from "./receipt-image";

type Rectangle = Pick<ReceiptImageRegion, "x" | "y" | "width" | "height">;
export type Edge = "left" | "top" | "right" | "bottom";
export type Bounds = Record<Edge, number>;
export type EditableBounds = Record<Edge, number | "">;
export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type Point = { x: number; y: number };

const epsilon = 1e-9;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const percent = (n: number) => Math.round(n * 1e9) / 1e7;

export function regionBounds(region: Rectangle): Bounds {
  return { left: percent(region.x), top: percent(region.y), right: percent(region.x + region.width), bottom: percent(region.y + region.height) };
}

/** Percentage inputs round-trip through normalized page coordinates. */
export function sameReceiptRegion(a: ReceiptImageRegion, b: ReceiptImageRegion): boolean {
  return a.page === b.page && Math.abs(a.x - b.x) < 1e-7 && Math.abs(a.y - b.y) < 1e-7 &&
    Math.abs(a.width - b.width) < 1e-7 && Math.abs(a.height - b.height) < 1e-7;
}

function usable(region: ReceiptImageRegion) {
  return Number.isSafeInteger(region.page) && region.page >= 1 && [region.x, region.y, region.width, region.height].every(Number.isFinite)
    && region.width > 0 && region.height > 0 && region.x >= 0 && region.y >= 0
    && region.x + region.width <= 1 + epsilon && region.y + region.height <= 1 + epsilon;
}

export function containsReceiptRegion(bound: ReceiptImageRegion, candidate: ReceiptImageRegion): boolean {
  return usable(bound) && usable(candidate) && bound.page === candidate.page &&
    candidate.x >= bound.x - epsilon && candidate.y >= bound.y - epsilon &&
    candidate.x + candidate.width <= bound.x + bound.width + epsilon &&
    candidate.y + candidate.height <= bound.y + bound.height + epsilon;
}

/** Map a table-relative box onto the original page exactly once. */
export function regionWithinReceiptBound(bound: ReceiptImageRegion, relative: Rectangle): ReceiptImageRegion {
  return { page: bound.page, x: bound.x + relative.x * bound.width, y: bound.y + relative.y * bound.height,
    width: relative.width * bound.width, height: relative.height * bound.height };
}

/** Position a page selection on the actual pixels shown by the cropped editor. */
export function regionRelativeToFrame(region: Rectangle, frame: Rectangle): Rectangle {
  return { x: (region.x - frame.x) / frame.width, y: (region.y - frame.y) / frame.height,
    width: region.width / frame.width, height: region.height / frame.height };
}

export function selectionRegion(page: number, bounds: EditableBounds, minSpan: number, limit: ReceiptImageRegion): ReceiptImageRegion | null {
  const { left, top, right, bottom } = bounds;
  if (left === "" || top === "" || right === "" || bottom === "" || right - left + epsilon < minSpan || bottom - top + epsilon < minSpan) return null;
  const candidate = { page, x: left / 100, y: top / 100, width: (right - left) / 100, height: (bottom - top) / 100 };
  return containsReceiptRegion(limit, candidate) ? candidate : null;
}

export function boundPoint(point: Point, limit: Bounds): Point {
  return { x: clamp(point.x, limit.left, limit.right), y: clamp(point.y, limit.top, limit.bottom) };
}

export function drawBounds(first: Point, last: Point, limit: Bounds): Bounds {
  const end = boundPoint(last, limit);
  const left = Math.min(first.x, end.x), right = Math.max(first.x, end.x);
  return { left, right, top: Math.min(first.y, end.y), bottom: Math.max(first.y, end.y) };
}

export function resizeCorner(previous: Bounds, corner: Corner, dx: number, dy: number, minSpan: number, limit: Bounds): Bounds {
  const horizontal = corner.endsWith("left") ? "left" : "right";
  const vertical = corner.startsWith("top") ? "top" : "bottom";
  return { ...previous,
    [horizontal]: clamp(previous[horizontal] + dx, horizontal === "left" ? limit.left : previous.left + minSpan, horizontal === "left" ? previous.right - minSpan : limit.right),
    [vertical]: clamp(previous[vertical] + dy, vertical === "top" ? limit.top : previous.top + minSpan, vertical === "top" ? previous.bottom - minSpan : limit.bottom),
  };
}

export function moveBounds(previous: Bounds, dx: number, dy: number, limit: Bounds): Bounds {
  const x = clamp(dx, limit.left - previous.left, limit.right - previous.right);
  const y = clamp(dy, limit.top - previous.top, limit.bottom - previous.bottom);
  return { left: previous.left + x, right: previous.right + x, top: previous.top + y, bottom: previous.bottom + y };
}

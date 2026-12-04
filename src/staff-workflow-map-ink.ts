export const inkColors = {
  black: { name: "검은색", color: "#253b44" },
  red: { name: "빨간색", color: "#b82c37" },
  blue: { name: "파란색", color: "#175db4" },
  green: { name: "초록색", color: "#177347" },
} as const;
export type InkColor = keyof typeof inkColors;
export type InkPoint = [number, number];
export type InkStroke = { id: string; color: InkColor; points: InkPoint[] };
export type InkChange = { add: InkStroke[]; remove: string[] };

export function loadInk(key: string): InkStroke[] {
  const raw = window.localStorage.getItem(key);
  if (!raw) return [];
  const strokes: unknown = JSON.parse(raw);
  if (!Array.isArray(strokes)) return [];
  return strokes.filter((s): s is InkStroke => !!s && typeof s.id === "string" &&
    Object.hasOwn(inkColors, s.color) && Array.isArray(s.points) && s.points.length > 0 &&
    s.points.every((p: unknown) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)));
}

export function applyInk(strokes: InkStroke[], change: InkChange) {
  const removed = new Set(change.remove);
  const next = new Map(strokes.filter(s => !removed.has(s.id)).map(s => [s.id, s]));
  for (const stroke of change.add) next.set(stroke.id, stroke);
  // IDs begin with the creation timestamp. Restoring an erased line preserves the stacking order.
  return [...next.values()].sort((a,b) => a.id.localeCompare(b.id));
}

function distanceSquared(p: InkPoint, a: InkPoint, b: InkPoint) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length)) : 0;
  return (p[0] - a[0] - t * dx) ** 2 + (p[1] - a[1] - t * dy) ** 2;
}

function cross(a: InkPoint, b: InkPoint, c: InkPoint) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

// Sweep the full interval between two pointer samples, including fast movements across thin lines.
export function erases(stroke: InkStroke, from: InkPoint, to: InkPoint, radius = 9) {
  return stroke.points.some((a, i, points) => {
    const b = points[i + 1] ?? a;
    if (Math.min(a[0], b[0]) > Math.max(from[0], to[0]) + radius || Math.max(a[0], b[0]) < Math.min(from[0], to[0]) - radius ||
      Math.min(a[1], b[1]) > Math.max(from[1], to[1]) + radius || Math.max(a[1], b[1]) < Math.min(from[1], to[1]) - radius) return false;
    const intersects = cross(from,to,a) * cross(from,to,b) < 0 && cross(a,b,from) * cross(a,b,to) < 0;
    return intersects || Math.min(distanceSquared(a,from,to), distanceSquared(b,from,to),
      distanceSquared(from,a,b), distanceSquared(to,a,b)) <= radius * radius;
  });
}

export function inkPath(points: InkPoint[]) {
  return "M" + points[0].join(" ") + " L" + points.map(p => p.join(" ")).join(" ");
}

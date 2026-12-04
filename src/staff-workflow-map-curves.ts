export type BoardPoint = { x: number; y: number };
export type Obstacle = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};
export type Cubic = readonly [BoardPoint, BoardPoint, BoardPoint, BoardPoint];

const midpoint = (a: BoardPoint, b: BoardPoint): BoardPoint => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});
const pointText = ({ x, y }: BoardPoint) => Math.round(x * 100) / 100 + " " + Math.round(y * 100) / 100;
export const cubicPath = ([a, c1, c2, b]: Cubic) =>
  "M" + pointText(a) + " C" + pointText(c1) + " " + pointText(c2) + " " + pointText(b);

// Celestial links follow the direction between star centers. Their endpoints
// sit on the luminous discs, with enough room for the arrowhead at the target.
export function starCurve(source: Obstacle, target: Obstacle, bend: number, limits?: Obstacle): Cubic {
  const center = (box: Obstacle) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
  const a = center(source),
    b = center(target),
    dx = b.x - a.x,
    dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1,
    bow = Math.min(length, 440) * bend;
  const control = (t: number) => {
    let x = a.x + dx * t - (dy / length) * bow,
      y = a.y + dy * t + (dx / length) * bow;
    if (limits) {
      x = Math.max(limits.left, Math.min(limits.right, x));
      y = Math.max(limits.top, Math.min(limits.bottom, y));
    }
    return { x, y };
  };
  const c1 = control(1 / 3),
    c2 = control(2 / 3);
  const rim = (p: BoardPoint, c: BoardPoint) => {
    const d = Math.hypot(c.x - p.x, c.y - p.y) || 1,
      r = Math.min(8, length / 3);
    return { x: p.x + ((c.x - p.x) * r) / d, y: p.y + ((c.y - p.y) * r) / d };
  };
  return [rim(a, c1), c1, c2, rim(b, c2)];
}
function intersectsRect(left: number, top: number, right: number, bottom: number, box: Obstacle) {
  return left < box.right && right > box.left && top < box.bottom && bottom > box.top;
}

// Subdivide only when an obstacle reaches into the control hull's bounding box.
// The conservative last pixel also leaves clearance for the arrow and stroke.
export function curveEnters([a, c1, c2, b]: Cubic, rect: Obstacle, depth = 0): boolean {
  const left = Math.min(a.x, c1.x, c2.x, b.x),
    right = Math.max(a.x, c1.x, c2.x, b.x);
  const top = Math.min(a.y, c1.y, c2.y, b.y),
    bottom = Math.max(a.y, c1.y, c2.y, b.y);
  if (!intersectsRect(left, top, right, bottom, rect)) return false;
  if (depth >= 10 || Math.max(right - left, bottom - top) < 1) return true;
  // A curve entering the open rectangle already intersects it.
  if (a.x > rect.left && a.x < rect.right && a.y > rect.top && a.y < rect.bottom) return true;
  const ac = midpoint(a, c1),
    m = midpoint(c1, c2),
    db = midpoint(c2, b);
  const leftControl = midpoint(ac, m),
    rightControl = midpoint(m, db),
    center = midpoint(leftControl, rightControl);
  return (
    curveEnters([a, ac, leftControl, center], rect, depth + 1) ||
    curveEnters([center, rightControl, db, b], rect, depth + 1)
  );
}

export function roundedRoute(points: readonly BoardPoint[], boxes: readonly Obstacle[], clearance: number) {
  let path = "M" + pointText(points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const before = points[i - 1],
      turn = points[i],
      after = points[i + 1];
    const beforeLength = Math.hypot(turn.x - before.x, turn.y - before.y),
      afterLength = Math.hypot(after.x - turn.x, after.y - turn.y);
    if (!beforeLength || !afterLength) continue;
    let radius = Math.min(30, beforeLength / 2, afterLength / 2);
    const towards = (point: BoardPoint, length: number) => ({
      x: turn.x + ((point.x - turn.x) * radius) / length,
      y: turn.y + ((point.y - turn.y) * radius) / length,
    });
    let enter = towards(before, beforeLength),
      leave = towards(after, afterLength);
    // Never cut across the card at the inside of a turn.
    if (
      radius > 3 * clearance &&
      boxes.some((box) =>
        intersectsRect(
          Math.min(enter.x, turn.x, leave.x),
          Math.min(enter.y, turn.y, leave.y),
          Math.max(enter.x, turn.x, leave.x),
          Math.max(enter.y, turn.y, leave.y),
          box,
        ),
      )
    ) {
      // A rounded right angle moves at most radius / 4 from a clear leg.
      radius = 3 * clearance;
      enter = towards(before, beforeLength);
      leave = towards(after, afterLength);
    }
    path += " L" + pointText(enter) + " Q" + pointText(turn) + " " + pointText(leave);
  }
  return path + " L" + pointText(points[points.length - 1]);
}

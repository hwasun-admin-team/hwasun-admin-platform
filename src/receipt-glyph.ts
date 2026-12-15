// Work only on a small, isolated printed title. The input remains a local
// crop. No product name, product code, filename or other row is used to rank it.
export type GlyphShape = { ratio: number; cells: Float32Array };
const side = 16;
export function glyphShape(data: Uint8ClampedArray, width: number, height: number,
  left = 0, top = 0, stride = width): GlyphShape | undefined {
  let x0 = width, y0 = height, x1 = -1, y1 = -1, ink = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = 4 * ((y + top) * stride + x + left);
    const gray = (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
    if (gray > 146 || data[i + 3] < 192) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y); ink++;
  }
  const w = x1 - x0 + 1, h = y1 - y0 + 1, ratio = w / h;
  // Do not reinterpret clipped strokes, very small marks or an entire label.
  if (w < 16 || h < 16 || ratio < .58 || ratio > 1.35 || ink < .12 * w * h || ink > .7 * w * h ||
      x0 < 1 || y0 < 1 || x1 >= width - 1 || y1 >= height - 1) return;
  const cells = new Float32Array(side * side);
  let mass = 0;
  // Distribute each stroke between the four nearest cells. This tolerates
  // subpixel differences without erasing the position of small vowel strokes.
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = 4 * ((y + top) * stride + x + left);
    const gray = (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
    const weight = Math.max(0, 224 - gray) * data[i + 3] / 255;
    if (!weight) continue;
    const px = (x - x0 + .5) * (side - 1) / w, py = (y - y0 + .5) * (side - 1) / h;
    const a = Math.floor(px), b = Math.floor(py), u = px - a, v = py - b, j = b * side + a;
    cells[j] += weight * (1 - u) * (1 - v);
    cells[j + 1] += weight * u * (1 - v);
    cells[j + side] += weight * (1 - u) * v;
    cells[j + side + 1] += weight * u * v;
    mass += weight;
  }
  for (let i = 0; i < cells.length; i++) cells[i] /= mass;
  return { ratio, cells };
}

export function glyphDistance(a: GlyphShape, b: GlyphShape) {
  let delta = 0;
  for (let i = 0; i < a.cells.length; i++) delta += Math.abs(a.cells[i] - b.cells[i]);
  return delta / 2 + Math.abs(a.ratio - b.ratio) * .2;
}

// These cutoffs measure geometric similarity, not OCR accuracy. Even a
// distinctive match is only a suggestion next to the original, never a vote.
export function distinctGlyph(best: string, first: number, second: number) {
  return Number.isFinite(second) && first <= .085 && second - first >= .05 ? best : "";
}

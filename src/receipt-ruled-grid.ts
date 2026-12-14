type StatementGrid = { columns: number[]; rows: number[]; headerTop: number; footerRows?: number[] };

/** Reduce each narrow band of ink to the centre of its ruling. */
function rules(length: number, hit: (i: number) => boolean, thickness: number) {
  const lines: number[] = [];
  let start = -1;
  for (let i = 0; i <= length; i++) {
    if (i < length && hit(i)) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (i - start <= thickness) lines.push(Math.round((start + i - 1) / 2));
      start = -1;
    }
  }
  return lines;
}

/** A merged transaction-date heading opens into year/month/day. The totals
 * merge the date and description back into a single wide cell. */
export function statementGrid(canvas: HTMLCanvasElement): StatementGrid | null {
  const { width, height } = canvas;
  if (width < 300 || height < 100 || width * height > 24_000_000) return null;
  const context = canvas.getContext("2d");
  if (!context) return null;
  let rgba: Uint8ClampedArray;
  try { rgba = context.getImageData(0, 0, width, height).data; } catch { return null; }
  const ink = (i: number) => rgba[i + 3] > 90 && rgba[i] + 2 * rgba[i + 1] + rgba[i + 2] < 860;
  const thickness = Math.max(3, width * .009);
  const y = rules(height, row => {
    let count = 0;
    for (let i = row * width * 4, end = i + width * 4; i < end; i += 4) if (ink(i)) count++;
    return count >= width * .55;
  }, thickness);
  if (y.length < 5) return null;
  const bands = y.slice(1).map((bottom, row) => {
    const top = y[row], h = bottom - top;
    if (h < width * .016 || h > width * .10) return [];
    const pad = Math.max(1, Math.round(h * .08));
    return rules(width, x => {
      let hits = 0;
      for (let i = top + pad; i < bottom - pad; i++) if (ink((i * width + x) * 4)) hits++;
      return hits >= (h - 2 * pad) * .89;
    }, thickness);
  });
  let result: StatementGrid | null = null;
  for (let i = 1; i + 2 < bands.length; i++) {
    // A tall stroke in a product name can resemble a short vertical rule.
    // Only trust boundaries repeated across the first three item rows.
    if (bands[i].length < 8 || bands[i].length > 16) continue;
    const tolerance = Math.max(2, width * .004);
    const repeated = (row: number, x: number) => bands[row].some(p => Math.abs(p - x) <= tolerance);
    const sample = [bands[i], bands[i + 1], bands[i + 2]].sort((a, b) => a.length - b.length)[0];
    const columns = sample.filter(x => repeated(i, x) && repeated(i + 1, x) && repeated(i + 2, x));
    if (columns.length !== 8) continue;
    const span = columns[7] - columns[0];
    const ratios = columns.slice(1).map((x, j) => (x - columns[j]) / span);
    if (span < width * .6 || ratios.some((ratio, j) =>
      Math.abs(ratio - [.041, .03, .028, .569, .078, .145, .109][j]) > [.014, .011, .011, .055, .021, .034, .032][j])) continue;
    const near = (row: number, col: number) => repeated(row, columns[col]);
    const matches = (row: number, indices: number[]) => indices.every(col => near(row, col));
    const normalHeight = (row: number) => (y[row + 1] - y[row]) / span;
    if (!matches(i - 1, [0, 3, 4, 5, 6, 7]) || near(i - 1, 1) || near(i - 1, 2) ||
        normalHeight(i - 1) < .03 || normalHeight(i - 1) > .075) continue;
    let end = i;
    while (end < bands.length && matches(end, [0, 1, 2, 3, 4, 5, 6, 7])) {
      if (normalHeight(end) < .029 || normalHeight(end) > .078) return null;
      end++;
    }
    if (end - i < 3 || result) return null;
    let footer = end;
    while (footer < bands.length && footer - end < 4 && matches(footer, [0, 4, 7]) &&
      ![1, 2, 3].some(col => near(footer, col))) footer++;
    // A missing interior rule is not evidence that the table has ended.
    if (footer === end && end < bands.length && matches(end, [0, 7])) return null;
    if (end + 1 < bands.length && matches(end + 1, [0, 1, 2, 3, 4, 5, 6, 7])) return null;
    result = { columns, headerTop: y[i - 1], rows: y.slice(i, end + 1),
      ...(footer > end ? { footerRows: y.slice(end, footer + 1) } : {}) };
  }
  return result;
}

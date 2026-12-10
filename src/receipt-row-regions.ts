import type { InventoryReceiptPreview } from "./inventory-receipt";
import type { ReceiptLayoutPage } from "./operations-types";
import { receiptVisualRows } from "./receipt-layout-table";
import type { ReceiptImageRegion } from "./receipt-image";

const printKey = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/gu, "").replace(/(\d)개입/gu, "$1개");

/** Invert the preview/OCR scaling and optional horizontal paper rectification.
 * OCR rectangles are normalized to the chosen candidate image; results always
 * use the upright original file, as the manual region editor does. */
function originalRegion(page: ReceiptLayoutPage, x1: number, x2: number, y1: number, y2: number): ReceiptImageRegion | undefined {
  const frame = page.sourceFrame;
  if (!frame || page.width <= 0 || page.height <= 0) return;
  const inverse = (x: number, y: number) => {
    if (page.toSource) {
      const [a, b, c, d, e, f] = page.toSource;
      return { x: a * x + c * y + e, y: b * x + d * y + f };
    }
    const p = page.perspective;
    if (!p) return { x, y };
    const left = p.leftTop + y * (p.leftBottom - p.leftTop), right = p.rightTop + y * (p.rightBottom - p.rightTop);
    return { x: left + (p.start + x * p.span) * (right - left), y };
  };
  const corners = [x1, x2].flatMap(x => [y1, y2].map(y => inverse(x / page.width, y / page.height)));
  const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
  const left = Math.max(0, Math.min(...xs)), right = Math.min(1, Math.max(...xs));
  const top = Math.max(0, Math.min(...ys)), bottom = Math.min(1, Math.max(...ys));
  if (!(left < right && top < bottom)) return;
  return { page: page.page, x: frame.x + left * frame.width, y: frame.y + top * frame.height,
    width: (right - left) * frame.width, height: (bottom - top) * frame.height };
}

/** Position-aligned tables can use the source row even when its name is unreadable.
 * Plain POS text still requires a unique match on complete printed tokens. */
export function attachReceiptRowRegions(preview: InventoryReceiptPreview, pages: readonly ReceiptLayoutPage[]) {
  const rows = pages.filter(page => !!page.sourceFrame).flatMap(page =>
    receiptVisualRows(page.tokens).map((words, index) => ({ page, row: index + 1, words, keys: words.map(w => printKey(w.text)) })));
  for (const line of preview.lines) {
    const evidence = line.evidence;
    const name = printKey(line.name);
    if (!evidence) continue;
    const source = evidence.source;
    const positioned = source.page && source.sheet === `${source.page}쪽`
      ? rows.filter(row => source.page === row.page.page && (source.row === row.row || source.continuationRows?.includes(row.row)))
      : [];
    const found = positioned.length || !name || !/\p{L}/u.test(name) ? [] :
      rows.filter(row => (!source.page || source.page === row.page.page) && row.keys.some((first, index) => {
      if (!first || !name.startsWith(first)) return false;
      let phrase = first;
      for (let i = index + 1; phrase.length < name.length && i < row.keys.length; i++) phrase += row.keys[i];
      return phrase === name;
    }));
    const match = positioned[0] ?? (found.length === 1 ? found[0] : undefined);
    if (!match) continue;
    const following = rows[rows.indexOf(match) + 1];
    const code = evidence.productCode && printKey(evidence.productCode).replace(/^\*/u, "");
    const twoLines = code && following?.page === match.page && following.keys[0]?.replace(/^\*/u, "") === code;
    const words = positioned.length ? positioned.flatMap(row => row.words) : twoLines ? [...match.words, ...following.words] : match.words;
    const pad = Math.max(1, Math.min(...words.map(w => w.height || 1)) * .16);
    const region = originalRegion(match.page, Math.min(...words.map(w => w.x)) - pad, Math.max(...words.map(w => w.x + w.width)) + pad,
      Math.min(...words.map(w => w.y - (w.height || 1) / 2)) - pad, Math.max(...words.map(w => w.y + (w.height || 1) / 2)) + pad);
    if (region) evidence.source = { ...evidence.source, page: region.page, region };
  }
  return preview;
}

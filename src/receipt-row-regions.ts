import type { InventoryReceiptPreview, ReceiptCellSources } from "./inventory-receipt";
import type { ReceiptLayoutPage } from "./operations-types";
import { receiptSheetName, receiptColumns, receiptVisualRows } from "./receipt-layout-table";
import type { ReceiptImageRegion } from "./receipt-image";
import type { InventoryEvidenceTable } from "./inventory-evidence-parser";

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

function wordRegion(page: ReceiptLayoutPage, words: ReceiptLayoutPage["tokens"]) {
  const pad = Math.max(1, Math.min(...words.map(w => w.height || 1)) * .16);
  return originalRegion(page, Math.min(...words.map(w => w.x)) - pad, Math.max(...words.map(w => w.x + w.width)) + pad,
    Math.min(...words.map(w => w.y - (w.height || 1) / 2)) - pad, Math.max(...words.map(w => w.y + (w.height || 1) / 2)) + pad);
}

/** The source grid survives edits, including rows for which the first parser
 * produced no item. Retain the physical row for overlap checks after mapping. */
export function locateReceiptTableRows(table: InventoryEvidenceTable, page: ReceiptLayoutPage) {
  const rows = receiptVisualRows(page.tokens);
  for (const row of table.rows) {
    const words = rows[row.row - 1];
    if (!words || !row.visualLine || row.page !== page.page) continue;
    row.region = wordRegion(page, words);
    if (!row.uncertainCells?.length) continue;
    // A cropped sheet need not have headings. Match its literal cells to
    // consecutive words so remapping a title retains just that cell's crop.
    let cursor = 0;
    for (const [index, value] of row.cells.entries()) {
      const expected = printKey(value);
      if (!expected) continue;
      const start = cursor;
      let text = "";
      while (cursor < words.length && text.length < expected.length) text += printKey(words[cursor++].text);
      if (text !== expected) break;
      if (row.uncertainCells.includes(index)) {
        row.uncertainRegions ??= {};
        row.uncertainRegions[index] = wordRegion(page, words.slice(start, cursor));
      }
    }
  }
}

/** Only the printed column supplies text or numbers. Retain its position when blank. */
function locateCells(rows: ReturnType<typeof receiptColumns>) {
  const first = rows[0];
  if (!first || !first.cells.length) return;
  const fields: ReceiptCellSources = {};
  for (const cell of first.cells) {
    const field = cell.field;
    if (field !== "ordinal" && field !== "name" && field !== "spec" && field !== "unit" &&
        field !== "quantity" && field !== "unitPrice" && field !== "amount") continue;
    if (first.cells.filter(other => other.field === field).length !== 1) continue;
    const fragments = (field === "name" ? rows : [first]).flatMap(row => row.cells.filter(c => c.field === field));
    const tokens = fragments.flatMap(c => c.tokens);
    const rowWords = tokens.length ? tokens : first.words;
    const pad = Math.max(1, Math.min(...first.words.map(w => w.height || 1)) * .24);
    const extra = (field === "name" || field === "spec") && cell.weak ? pad * 5 : 0;
    const left = tokens.length ? Math.min(...tokens.map(w => w.x)) - extra : cell.left;
    const right = tokens.length ? Math.max(...tokens.map(w => w.x + w.width)) + extra : cell.right;
    const neighbours = first.cells.filter(other => other !== cell).flatMap(c => c.tokens);
    const previous = neighbours.filter(w => w.x + w.width <= left).map(w => w.x + w.width);
    const next = neighbours.filter(w => w.x >= right).map(w => w.x);
    const region = originalRegion(first.page, Math.max(left - pad, ...previous), Math.min(right + pad, ...next),
      Math.min(...rowWords.map(w => w.y - (w.height || 1) / 2)) - pad,
      Math.max(...rowWords.map(w => w.y + (w.height || 1) / 2)) + pad);
    if (!region) continue;
    const touches = neighbours.some(w => w.x < right && w.x + w.width > left);
    const label = cell.label, half = (label.height || 1) / 2;
    // The header crop is shared across all of its rows. Body glyph sizes vary.
    const margin = Math.max(1, half * .48);
    const header = cell.unclearHeader ? originalRegion(first.page, label.x - margin, label.x + label.width + margin,
      label.y - half - margin, label.y + half + margin) : undefined;
    const prior = tokens.find(t => t.otherReading);
    fields[field] = { region, ...(header ? { header: { region: header, raw: label.text } } : {}), raw: fragments.map(c => c.raw).join(" ").trim(),
      otherReading: prior?.otherReading, otherWeak: prior?.otherWeak,
      weak: fragments.some(c => c.weak), ambiguous: touches || cell.unclearHeader && !header };
  }
  return Object.keys(fields).length ? fields : undefined;
}

/** Position-aligned tables can use the source row even when its name is unreadable.
 * Plain POS text still requires a unique match on complete printed tokens. */
export function attachReceiptRowRegions(preview: InventoryReceiptPreview, pages: readonly ReceiptLayoutPage[]) {
  const rows = pages.filter(page => !!page.sourceFrame).flatMap(page =>
    receiptColumns(page).map(row => ({ ...row, keys: row.words.map(w => printKey(w.text)) })));
  for (const line of preview.lines) {
    const evidence = line.evidence;
    const name = printKey(line.name);
    if (!evidence) continue;
    const source = evidence.source;
    // POS titles and numeric values occupy separate lines. Keep their crops
    // even when the title is empty, or its spacing changed on a second read.
    const page = pages.length === 1 ? pages[0] : undefined;
    if (page && !source.sheet && (!source.page || page.page === source.page) && evidence.productCode && source.printedNumber) {
      const title = page.titleReads?.find(t => t.row === source.row);
      const printedTitle = page.text?.split(/\r?\n/u)[source.row - 1]?.trim() ?? "";
      const ordinal = /^(\d{1,3})[.)]?(?:\s+|$)/u.exec(printedTitle);
      if (title && ordinal?.[1] === source.printedNumber) {
        const { left, top, width, height } = title;
        const pad = Math.max(2, Math.round(height * .15));
        const region = originalRegion(page, left - pad, left + width + pad, top - pad, top + height + pad);
        if (region) {
          const literal = printedTitle.slice(ordinal[0].length).trim();
          const initial = !line.name && !line.spec && /^[A-Za-z]$/u.test(literal);
          line.cellSources = { name: { region, raw: initial ? literal : line.name, weak: initial || title.uncertain, ambiguous: false } };
          evidence.source = { ...source, page: page.page, region };
        }
      }
      for (const figure of page.posFigures ?? []) {
        if (figure.row !== source.row || figure.code !== evidence.productCode) continue;
        const { left, top, width, height, field } = figure;
        const region = originalRegion(page, left, left + width, top, top + height);
        if (!region) continue;
        line.cellSources ??= {};
        line.cellSources[field] = { region, raw: figure.text, weak: true, ambiguous: false,
          ...(field !== "quantity" && figure.corroborated && /^[1-9]\d{0,2}(?:,\d{3})+$/u.test(figure.corroborated) &&
              figure.corroborated === figure.text.replaceAll(".", ",") ? { otherReading: figure.corroborated } : {}) };
      }
    }
    const positioned = source.page && source.sheet
      ? rows.filter(row => source.page === row.page.page && source.sheet === receiptSheetName(row.page) &&
        (source.row === row.row || source.continuationRows?.includes(row.row)))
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
    const locations = locateCells(positioned);
    if (locations) {
      line.cellSources = locations;
      for (const [field, title] of [["name", "품명"], ["spec", "규격"]] as const) {
        const data = locations[field];
        if (data?.raw && (data.weak || data.ambiguous) && !evidence.warnings.some(note => note.startsWith(title + " 글자 확인 필요"))) {
          evidence.warnings.push(title + " 글자 확인 필요. 원문의 글자와 열 위치를 대조하세요.");
        }
      }
    }
    const following = rows[rows.indexOf(match) + 1];
    const code = evidence.productCode && printKey(evidence.productCode).replace(/^\*/u, "");
    const twoLines = code && following?.page === match.page && following.keys[0]?.replace(/^\*/u, "") === code;
    const words = positioned.length ? positioned.flatMap(row => row.words) : twoLines ? [...match.words, ...following.words] : match.words;
    const region = wordRegion(match.page, words);
    if (region) evidence.source = { ...evidence.source, page: region.page, region };
  }
  return preview;
}

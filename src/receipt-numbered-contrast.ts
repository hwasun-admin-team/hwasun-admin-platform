import type { ReceiptLayoutPage } from "./operations-types";
import { receiptColumns } from "./receipt-layout-table";

type Found = ReturnType<typeof receiptColumns>[number];
type Column = Found["cells"][number];
const compact = (s: string) => s.normalize("NFKC").replace(/\s/gu, "");
const keyText = (s: string) => compact(s).toUpperCase();
const get = (row: Found, key: string) => row.cells.find(c => c.field === key);
const digits = (cell?: Column) => cell && /^\d[\d,]*$/u.test(cell.raw) ? Number(cell.raw.replace(/,/gu, "")) : null;
const printed = (row: Found) => get(row, "ordinal")?.raw.replace(/[.)]$/u, "") ?? "";
const isNumbered = (row: Found) => /^\d{1,8}$/u.test(printed(row));
const hasLetters = (row: Found) => row.words.some(w => /\p{L}/u.test(w.text));

// A completely faded name can be recognised as digits. Retain its physical
// row for comparison only when the printed ordinal and both prices survived.
function fadedRow(row: Found) {
  const name = get(row, "name");
  return isNumbered(row) && !get(row, "ordinal")?.weak && name?.weak && digits(name) !== null &&
    (digits(get(row, "unitPrice")) ?? 0) > 0 && (digits(get(row, "amount")) ?? 0) > 0;
}

/** Contrast is a recovery pass for a numbered table, never a generic way to
 * turn a payment block or two neighbouring receipts into item rows. */
export function numberedTableSignal(page: ReceiptLayoutPage) {
  const text = compact(page.text ?? "");
  if (!/(?:연번|순번)/u.test(text) || /(?:카드번호|카드매출|승인번호|전화번호)/u.test(text)) return null;
  const visual = receiptColumns(page);
  const headers = visual.filter(r => {
    const value = compact(r.words.map(w => w.text).join(""));
    return /(?:연번|순번)/u.test(value) && /(?:단가|수량|금액|단위)/u.test(value);
  });
  if (headers.length !== 1) return null;
  const observations = visual.filter(r => r.row > headers[0].row &&
    r.words.filter(w => /^[\d,]+$/u.test(w.text)).length >= 3 && (hasLetters(r) || fadedRow(r)));
  if (observations.filter(hasLetters).length < 2) return null;
  const rows = observations.filter(isNumbered);
  const ids = new Set(rows.map(printed));
  const strong = rows.filter(r => {
    const name = get(r, "name"), q = get(r, "quantity"), amount = get(r, "amount");
    return name && /\p{L}/u.test(name.raw) && !name.weak && !q?.weak && (digits(q) ?? 0) > 0 &&
      ((digits(amount) ?? -1) >= 0 || (digits(get(r, "unitPrice")) ?? -1) >= 0);
  });
  const ready = ids.size === rows.length && strong.length === observations.length;
  return { rows, count: observations.length, ready, unique: ids.size === rows.length, strong: strong.length };
}

export function preferNumberedTable(original: ReceiptLayoutPage, alternate: ReceiptLayoutPage) {
  const a = numberedTableSignal(original), b = numberedTableSignal(alternate);
  if (!a || !b || a.ready || !b.unique || a.count !== b.count || b.strong < 2 || b.strong <= a.strong ||
      b.rows.length < a.rows.length || a.rows.some(row => !b.rows.some(r => printed(r) === printed(row)))) return false;
  for (const row of a.rows.filter(r => !hasLetters(r))) {
    const next = b.rows.find(r => printed(r) === printed(row));
    if (!a.unique || !next || get(next, "ordinal")?.weak || get(next, "name")?.weak || !/\p{L}/u.test(get(next, "name")?.raw ?? "") ||
        ["unitPrice", "amount"].some(field => digits(get(row, field)) !== digits(get(next, field)))) return false;
  }
  // Connect alternate readings only by a unique printed number on this page.
  // An incompatible fact remains unknown until the user sees its source.
  if (a.unique) for (const row of b.rows) {
    const prior = a.rows.find(r => printed(r) === printed(row));
    if (!prior) continue;
    for (const cell of row.cells) {
      if (!cell.field || !cell.tokens.length || !["name", "spec", "quantity", "unit", "unitPrice", "amount"].includes(cell.field)) continue;
      const first = get(prior, cell.field);
      if (!first?.raw || !cell.raw || keyText(first.raw) === keyText(cell.raw)) continue;
      // Ignore separate rule fragments beside an otherwise identical unit.
      if (cell.field === "unit" && first.weak && !cell.weak &&
          keyText(first.tokens.filter(w => !/^_+$/u.test(w.text)).map(w => w.text).join("")) === keyText(cell.raw)) continue;
      if (["quantity", "unitPrice", "amount"].includes(cell.field) && digits(first) !== null && digits(first) === digits(cell)) continue;
      cell.tokens[0].otherReading = first.raw;
      cell.tokens[0].otherWeak = first.weak || first.unclearHeader;
    }
  }
  return true;
}

/** Use only a fresh raster of the same bounds. Leave the original and its
 * coordinate frame intact. Keep intermediate gray levels on thin strokes. */
export function increasePaperContrast(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    const level = (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
    data[i] = data[i + 1] = data[i + 2] = (level - 155) * 2.65;
  }
  ctx.putImageData(pixels, 0, 0);
}

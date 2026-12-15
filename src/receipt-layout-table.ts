import type { ReceiptLayoutPage, ReceiptLayoutToken, ReceiptPosFigure } from "./operations-types";
import { inventoryEvidenceColumn, isInventoryItemHeader, isEvidenceFooterLabel, printedReceiptTotal, type InventoryEvidenceTable, type InventoryEvidenceTableRow } from "./inventory-evidence-parser";
import { isolatedPosInitial, numberedPosTable } from "./inventory-numbered-pos";
import { extractReceiptMetadata } from "./receipt-metadata";
import { isPosFooter } from "./receipt-parser";

type Word = ReceiptLayoutToken;
const center = (word: Word) => word.x + word.width / 2;
const end = (word: Word) => word.x + word.width;
const height = (word: Word) => word.height || 6;
const compact = (value: string) => value.replace(/\s/gu, "");

export function receiptVisualRows(words: readonly Word[]): Word[][] {
  const rows: Word[][] = [];
  for (const word of [...words].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (!row || word.y - row[0].y > Math.max(2.5, Math.min(height(word), height(row[0])) * .48)) rows.push([word]);
    else row.push(word);
  }
  return rows.map(row => row.sort((a, b) => a.x - b.x));
}

/** Word centres can differ by half a pixel along the same line. Require
 * a single non-overlapping row with literal left-to-right agreement. */
export function clearReceiptCell(words: readonly Word[], raw: string) {
  if (!words.length || !raw.trim() || /[\r\n]/u.test(raw)) return false;
  const rows = receiptVisualRows(words);
  return rows.length === 1 && rows[0].every((w, i, row) =>
    w.confidence !== undefined && w.confidence > 80 && (!i || end(row[i - 1]) <= w.x)) &&
    compact(rows[0].map(w => w.text).join("")) === compact(raw);
}

function joined(words: readonly Word[]) {
  return words.reduce((text, word, i) => {
    if (!i) return word.text;
    const previous = words[i - 1], gap = word.x - end(previous);
    const adjacent = gap < Math.min(height(previous), height(word)) * .22 &&
      (/[가-힣]$/u.test(previous.text) && /^[가-힣]/u.test(word.text) ||
       /[\d,]$/u.test(previous.text) && /^[\d,]/u.test(word.text));
    return text + (adjacent ? "" : " ") + word.text;
  }, "");
}

function observedGroups(words: Word[], region = false) {
  const groups: Word[][] = [];
  for (const word of words) {
    const group = groups.at(-1), prior = group?.at(-1);
    // Korean typefaces can leave a full character space between title words.
    // Keep the narrower column split for headings, units and numeric fields.
    const phrase = region && prior && /[가-힣]$/u.test(prior.text) && /^[가-힣]/u.test(word.text) &&
      !inventoryEvidenceColumn(prior.text) && !inventoryEvidenceColumn(word.text) &&
      !/^(?:개|장|병|팩|봉|권|매|대|통|세트|박스)$/u.test(word.text);
    if (!group || !prior || word.x - end(prior) > Math.max(3, Math.min(height(word), height(prior)) * (phrase ? 1.6 : 1.15))) {
      groups.push([word]);
    } else group.push(word);
  }
  return groups;
}

/** Derive column boundaries from the printed header. A missing cell stays in its
 * own column even when the following number is the only visible token. */
function heading(words: Word[]): Word[] | null {
  const labels: Word[] = [];
  for (let i = 0; i < words.length; ) {
    const first = words[i];
    let last = i, value = first.text, combined = first.text;
    // Korean OCR frequently splits e.g. 금 / 액 and 품명 / 및 / 규격.
    for (let j = i + 1; j < Math.min(i + 8, words.length); j++) {
      const gap = words[j].x - end(words[j - 1]);
      if (gap > Math.max(height(first) * 3, first.width)) break;
      combined += " " + words[j].text;
      if (inventoryEvidenceColumn(combined)) { last = j; value = combined; }
    }
    // Keep the damaged label intact for the grid. The proposal can still
    // compare the amount printed below it with the explicit price × quantity.
    if (last === i && /^=+$/u.test(value) && words[i + 1]?.text === "액" && words[i + 1].x - end(first) < height(first)) {
      last++; value += " " + words[last].text;
    }
    labels.push({ ...first, text: value, width: end(words[last]) - first.x });
    if (labels.length > 40) return null;
    i = last + 1;
  }
  const fields = labels.map(word => inventoryEvidenceColumn(word.text));
  return isInventoryItemHeader(fields) && (fields.includes("ordinal") || fields.includes("unitPrice") || fields.includes("amount"))
    ? labels : null;
}

export const receiptSheetName = (page: ReceiptLayoutPage) => page.page + "쪽" + (page.panel ? " " + page.panel : "");

/**
 * Split only a repeated, aligned item schema with evidence on both sides.
 * Never use a guessed midpoint or combine two independent payment slips.
 * Coordinates remain in the original OCR frame, including after deskew.
 */
export function receiptTablePanels(page: ReceiptLayoutPage): ReceiptLayoutPage[] {
  if (page.panel || !page.tokens.length) return [page];
  const rows = receiptVisualRows(page.tokens);
  if (rows.some(row => /(?:승인번호|사업자등록|카드번호|카드매출|카드결제|영수증번호|전화번호)/u.test(compact(joined(row))))) return [page];
  for (const [index, row] of rows.entries()) {
    if (row.length < 6 || row.length > 40) continue;
    const columns = row.filter(word => inventoryEvidenceColumn(word.text));
    if (columns.length < 6 || columns.length % 2) continue;
    const mid = columns.length / 2;
    const roles = columns.map(word => inventoryEvidenceColumn(word.text));
    const fields = roles.slice(0, mid);
    if (!isInventoryItemHeader(fields) || !fields.includes("quantity") ||
      !(fields.includes("unitPrice") || fields.includes("amount")) ||
      new Set(fields).size !== fields.length || fields.some((field, i) => field !== roles[mid + i]) ||
      columns.some(word => word.confidence !== undefined && word.confidence <= 80)) continue;
    const a = columns[mid - 1], b = columns[mid];
    if (b.x - end(a) < 2 * Math.min(height(a), height(b))) continue;
    const cut = (end(a) + b.x) / 2;
    const body = rows.slice(index + 1);
    if (body.some(words => words.some(word => word.x < cut && end(word) > cut))) continue;
    if (rows.some(words => [false, true].every(right => {
      const side = words.filter(word => (center(word) >= cut) === right);
      return /^(?:합계|총액|거래명세서|영수증|공급자|거래처|주문번호|매장명|발행일)/u.test(compact(joined(side)));
    }))) continue;
    const halves = [false, true].map(right => {
      const belongs = (word: Word) => (center(word) >= cut) === right;
      const content = rows.map(words => words.filter(belongs)).filter(words => words.length);
      return { ...page, panel: right ? "오른쪽" : "왼쪽", tokens: content.flat(), text: content.map(joined).join("\n"),
        titleReads: undefined, posFigures: undefined } as ReceiptLayoutPage;
    });
    if (!halves.every(side => {
      const table = positionedReceiptTable(side);
      if (!table.headerRow) return false;
      const name = fields.indexOf("name"), price = fields.indexOf("unitPrice"), amount = fields.indexOf("amount");
      return table.rows.filter(item => item.row > table.headerRow! && /\p{L}/u.test(item.cells[name] ?? "") &&
        [price, amount].some(n => n >= 0 && /^[\d,]+$/u.test(item.cells[n] ?? ""))).length >= 2;
    })) continue;
    return halves;
  }
  return [page];
}

/** Column evidence is transient. No guessed column width for an unheaded receipt. */
export function receiptColumns(page: ReceiptLayoutPage) {
  let anchors: Word[] | null = null;
  const printed = page.text?.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  return receiptVisualRows(page.tokens).map((words, index) => {
    const header = heading(words);
    if (header) anchors = header;
    else if (endsItemSection(observedGroups(words).map(joined))) anchors = null;
    const cells = !header && anchors ? alignedGroups(words, anchors).map((tokens, column) => {
      const label = anchors![column];
      const field = inventoryEvidenceColumn(label.text);
      const previous = anchors![column - 1], next = anchors![column + 1];
      const left = previous ? (end(previous) + label.x) / 2 : Math.max(0, label.x - label.width);
      const right = next ? (end(label) + next.x) / 2 : Math.min(page.width, end(label) + label.width);
      const weak = tokens.some(word => word.confidence !== undefined && word.confidence <= 80);
      const unclearHeader = label.confidence !== undefined && label.confidence <= 80;
      return { field, label, tokens, left, right, weak, unclearHeader, raw: joined(tokens) };
    }) : [];
    const values = printedSpacing(cells.map(cell => cell.raw), printed?.[index]);
    cells.forEach((cell, i) => { if (cell.field === "name" || cell.field === "spec") cell.raw = values[i]; });
    return { page, row: index + 1, words, cells };
  });
}

function alignedGroups(words: Word[], anchors: Word[]): Word[][] {
  const groups: Word[][] = anchors.map(() => []);
  const cuts = anchors.slice(1).map((next, i) => (end(anchors[i]) + next.x) / 2);
  let index = 0;
  for (const word of words) {
    while (index < cuts.length && center(word) >= cuts[index]) index++;
    groups[index].push(word);
  }
  return groups;
}

/** A POS code line must be a unique physical match for the printed code and
 * all three values. A short price is never guessed from its row total. */
export function numberedReceiptFigures(page: ReceiptLayoutPage): ReceiptPosFigure[] {
  if (!page.text || !page.tokens.some(token => token.confidence !== undefined)) return [];
  const table = numberedPosTable(page.text);
  if (!table || table.unheaded) return [];
  const rows = receiptVisualRows(page.tokens);
  const fields = table.priceFirst ? ["unitPrice", "quantity", "amount"] as const : ["quantity", "unitPrice", "amount"] as const;
  const result: ReceiptPosFigure[] = [];
  for (const row of table.itemRows) {
    const code = row.cells[5];
    if (!row.printedNumber || !code || !row.numberedValuesRow || row.numberedValuesRow === row.row) continue;
    const values = table.priceFirst ? [row.cells[3], row.cells[2], row.cells[4]] : row.cells.slice(2, 5);
    const matches = rows.filter(words => words.length >= 4 &&
      compact(words.slice(0, -3).map(w => w.text).join("")).replace(/^[*＊]/u, "") === code &&
      words.slice(-3).every((word, index) => word.text === values[index]));
    if (matches.length !== 1) continue;
    const words = matches[0];
    for (const [index, word] of words.slice(-3).entries()) {
      if ((word.confidence ?? 100) > 80 && !word.text.includes(".")) continue;
      const field = fields[index], h = height(word), pad = Math.max(2, Math.round(h * .2));
      const column = words.length - 3 + index;
      if (word.x - end(words[column - 1]) < pad || (words[column + 1] && words[column + 1].x - end(word) < pad)) continue;
      result.push({ row: row.row, valuesRow: row.numberedValuesRow, index, field, code, text: word.text,
        left: word.x - pad, top: word.y - h / 2 - pad, width: word.width + 2 * pad, height: h + 2 * pad });
    }
  }
  return result;
}

/** A title on a separate POS line can run across several columns. Match the
 * parser's source row to the same printed glyphs, keeping model and pack text
 * together and excluding its adjacent code, quantity, prices and footers. */
export function numberedReceiptTitleRegions(page: ReceiptLayoutPage) {
  if (!page.text || !page.tokens.some(word => word.confidence !== undefined)) return [];
  const table = numberedPosTable(page.text);
  if (!table) return [];
  const printed = page.text.split(/\r?\n/u);
  const physical = receiptVisualRows(page.tokens);
  const key = (text: string) => compact(text.normalize("NFKC"));
  const rowKeys = physical.map(words => key(words.map(word => word.text).join("")));
  let cursor = 0;
  return table.itemRows.flatMap(row => {
    if (!row.cells[5] || (!row.cells[0] && !(row.unreadableName && row.printedNumber))) return [];
    const title = (printed[row.row - 1] ?? "").trim();
    const index = rowKeys.indexOf(key(title), cursor);
    if (index < 0) return [];
    cursor = index + 1;
    const glyphs = physical[index];
    const ordinal = /^(\d{1,3})[.)]?(?:\s+|$)/u.exec(title);
    const words = ordinal && /^\d{1,3}[.)]?$/u.test(glyphs[0].text) ? glyphs.slice(1) : glyphs;
    // Some stores print the amount columns on the title line, with only
    // the code below. Without a separate printed title box, keep that row
    // for the ordinary parser rather than rereading its financial columns.
    const numberCell = /^[₩￦]?[\d,.]+(?:원|개|팩|박스)?$/u;
    if (!words.length || words.slice(-3).filter(word => numberCell.test(word.text)).length >= 2 ||
      words.some((word, i) => i > 0 && word.x - end(words[i - 1]) > height(word) * 1.8 && numberCell.test(word.text))) return [];
    const low = words.some(w => w.confidence !== undefined && (w.confidence <= 80 ||
      w.confidence < 85 && (/^[A-Z]{1,2}$/u.test(w.text) || /[=％%\uFFFDㄱ-ㅎㅏ-ㅣ]/u.test(w.text))));
    // One Korean syllable has no neighbouring letters to corroborate it.
    // Retain the box for individual review even if the engine scored it well.
    const single = !!row.printedNumber && !row.cells[1] && /^[가-힣]$/u.test(row.cells[0]);
    // A Korean glyph may be split into a pair of narrow Latin letters.
    // An uneven mix of syllable and word boxes can also mask a lost stroke.
    // Keep the literal text and ask for an individual image comparison.
    const narrow = words.length === 1 && /^[A-Za-z]{2}$/u.test(words[0].text) &&
      words[0].width <= height(words[0]) * 1.25;
    const uneven = words.length >= 3 && words.every(w => /^[가-힣]+$/u.test(w.text)) &&
      words.some(w => w.text.length > 1) && words.filter(w => w.text.length === 1).length >= 2;
    // Two boxes covering most of the same strokes do not corroborate
    // each other. Keep the first weak reading visible for individual review
    // even when an isolated pass repeats the spelling at a higher score.
    const overlap = low && words.some((w, i) => {
      const prior = words[i - 1];
      return prior && Math.min(prior.confidence ?? 100, w.confidence ?? 100) <= 80 &&
        /^[가-힣]+$/u.test(prior.text) && /^[가-힣]+$/u.test(w.text) &&
        Math.min(end(prior), end(w)) - w.x > .55 * Math.min(prior.width, w.width);
    });
    const shape = !row.printedNumber || row.cells[1] ? undefined : overlap ? "overlap" as const :
      low ? undefined : narrow ? "narrowLatin" as const : uneven ? "mixedHangul" as const : undefined;
    const previewOnly = !low && (single || !!shape || isolatedPosInitial(row));
    if (!low && !row.unreadableName && !previewOnly) return [];
    const left = words[0].x, top = Math.min(...words.map(w => w.y - height(w) / 2));
    const right = Math.max(...words.map(end)), bottom = Math.max(...words.map(w => w.y + height(w) / 2));
    return [{ row: row.row, words, previewOnly, shape, unreadable: !!row.unreadableName, original: title.replace(ordinal?.[0] ?? "", ""),
      left, top, width: right - left, height: bottom - top }];
  });
}

/** Cropping can improve a neighbouring glyph while losing a model, quantity
 * or unit that was legible on the full page. Require those anchors to agree. */
export function preservesTitleAnchors(words: Word[], candidate: string): boolean {
  const key = (value: string) => compact(value.normalize("NFKC")).toUpperCase();
  const confident = words.filter(word => (word.confidence ?? 0) >= 87);
  const stable = confident.filter(word => /^(?:[A-Z\d]*[A-Z][A-Z\d._/-]*|[가-힣]{2,})$/iu.test(word.text));
  if (stable.some(word => !key(candidate).includes(key(word.text)))) return false;
  // Korean titles are frequently split into several single-syllable tokens.
  // Protect the joined run as well as a clear, standalone item after a model.
  const korean = words.map(word => (word.confidence ?? 0) >= 80 && /^[가-힣]+$/u.test(word.text) ? word.text : "|").join("");
  if ((korean.match(/[가-힣]{2,}/gu) ?? []).some(part => !key(candidate).includes(part)) ||
    confident.some(word => /^[가-힣]$/u.test(word.text) && !key(candidate).includes(word.text))) return false;
  const amount = /\d+(?:[.,]\d+)*/gu;
  const digits = new Set(candidate.match(amount) ?? []);
  if (confident.some(word => [...word.text.matchAll(amount)].some(match => !digits.has(match[0])))) return false;
  // OCR often splits a pack size across the two boxes "280" and "개".
  const countUnit = /\d+(?:[.,]\d+)?\s*(?:개입|매입|장입|개|입|매|장|팩|박스|세트|묶음|봉|병|롤|권|kg|mg|ml|g|l)/giu;
  const units = key(candidate);
  const observed = words.map(word => (word.confidence ?? 0) >= 87 ? word.text.normalize("NFKC") : "|").join(" ");
  return ![...observed.matchAll(countUnit)].some(match => !units.includes(key(match[0])));
}

/** If the OCR engine supplied plain text as well as word boxes, take spacing
 * from the plain line only when every non-space character agrees. Korean words
 * can be split into several boxes with gaps as wide as genuine word breaks. */
function printedSpacing(cells: string[], line: string | undefined): string[] {
  if (!line || compact(cells.join("")) !== compact(line)) return cells;
  const letters = [...line.trim()];
  let cursor = 0;
  return cells.map(cell => {
    let count = [...compact(cell)].length;
    if (!count) return "";
    const start = cursor;
    while (count && cursor < letters.length) {
      if (!/\s/u.test(letters[cursor])) count--;
      cursor++;
    }
    return letters.slice(start, cursor).join("").trim();
  });
}

export function withReceiptHeader(table: InventoryEvidenceTable): InventoryEvidenceTable {
  const header = table.rows.find(row => {
    const columns = row.cells.map(inventoryEvidenceColumn);
    return isInventoryItemHeader(columns);
  });
  return header ? { ...table, headerRow: header.row } : table;
}

export function receiptTextTable(text: string, page = 1, region = false): InventoryEvidenceTable {
  const rows = text.split(/\r?\n/u).map((line, index) => {
    const cells = line.includes("\t") ? line.split("\t") : line.trim().split(/ {2,}/u);
    return { page, row: index + 1, cells: cells.map(value => value.trim()) };
  }).filter(row => row.cells.some(Boolean));
  const table = withReceiptHeader({ sheet: `${page}쪽`, rows });
  if (table.headerRow !== undefined) return table;
  // A crop can be a list of titles with spaces inside each product name.
  // Keep the words together unless the print suggests separate numeric cells.
  if (region) {
    if (rows.some(row => row.cells.length > 1 || inventoryEvidenceColumn(row.cells[0]) === "name")) return table;
    const values = rows.map(row => row.cells[0]);
    const names = values.filter(value => /\p{L}/u.test(value) && !/^[A-Z\d._/-]*\d[A-Z\d._/-]*$/iu.test(value));
    const listing = names.length >= 2 && !values.some(value => /\s+\d[\d,]*$/u.test(value) ||
      value.split(/\s+/u).some(label => inventoryEvidenceColumn(label) === "quantity"));
    if (listing) {
      const labels = values.map(value => /^(\d{1,8}[.)]?)\s+(.+)$/u.exec(value));
      if (labels.every(Boolean)) rows.forEach((row, i) => { row.cells = labels[i]!.slice(1); });
      return table;
    }
  }
  // With no stable columns, expose individual OCR words for manual mapping.
  // Leave headerRow unset so the text parser can handle wrapped POS lines.
  for (const row of rows) {
    if (row.cells.length !== 1) continue;
    const words = row.cells[0].split(/\s+/u);
    if (words.length <= 40) row.cells = words;
  }
  return table;
}

function endsItemSection(cells: string[]) {
  const visible = cells.filter(Boolean), first = visible[0] ?? "", text = visible.join(" ");
  // A mixed name such as "합계 2024" may precede a real quantity/price grid.
  const totalInNameOnly = visible.length > 1 && !!printedReceiptTotal([first]);
  return isEvidenceFooterLabel(first) || !totalInNameOnly && isPosFooter(text) || /^(?:카드번호|승인번호|수령인|구매자|주소|사업자등록번호)[:：]/u.test(compact(text));
}

function layoutTable(page: ReceiptLayoutPage, descriptionWords?: Word[], region = false): InventoryEvidenceTable {
  if (!page.tokens.length) return receiptTextTable(page.text ?? "", page.page, region);
  const printed = page.text?.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  let anchors: Word[] | null = null;
  let headerRow: number | undefined, inItems = false;
  let fields: ReturnType<typeof inventoryEvidenceColumn>[] = [];
  const rows = receiptVisualRows(page.tokens).map((words, index) => {
    const row = index + 1, detected = heading(words);
    if (detected) {
      anchors = detected;
      fields = detected.map(word => inventoryEvidenceColumn(word.text));
      inItems = true;
      headerRow ??= row;
      return { row, page: page.page, cells: detected.map(word => word.text) };
    }
    const groups = anchors ? alignedGroups(words, anchors) : observedGroups(words, region);
    const cells = printedSpacing(groups.map(joined), printed?.[index]);
    const total = printedReceiptTotal(cells);
    if (total ? total.key !== "section" : endsItemSection(cells)) inItems = false;
    const rereadCells: Record<number, string> = {};
    const nameOnly = !!cells[fields.indexOf("name")] && cells.filter(Boolean).length === 1;
    const numbered = /^\d{1,8}[.)]?$/u.test(cells[fields.indexOf("ordinal")] ?? "");
    if (inItems && anchors && (nameOnly || numbered || cells[fields.indexOf("quantity")]?.match(/\d/u))) {
      for (const [index, group] of groups.entries()) {
        if (fields[index] !== "name" && fields[index] !== "spec") continue;
        descriptionWords?.push(...group);
        if (group.some(word => word.reread)) {
          const verified = joined(group.map(word => ({ ...word, text: word.reread ?? word.text })));
          // A corroborated word must not reflow its neighbours using box gaps.
          rereadCells[index] = compact(verified) === compact(cells[index]) ? cells[index] : verified;
        }
      }
    }
    const uncertainCells: number[] = [], verifiedRereads: number[] = [];
    if (anchors || region) groups.forEach((group, i) => {
      const weak = group.filter(word => word.otherReading || word.confidence !== undefined && (word.confidence < 70 ||
        word.confidence <= 80 && ["quantity", "unitPrice", "amount", "unit", "ordinal", "supply", "tax"].includes(fields[i] ?? "") ||
        fields[i] === "spec" && word.confidence < 85 && /^[a-z]{1,3}$/iu.test(word.text) ||
        fields[i] === "name" && word.confidence < 85 && (/^[A-Za-z][sSoOlI]$/u.test(word.text) || /[\uFFFDㄱ-ㅎㅏ-ㅣ]/u.test(word.text))));
      if (weak.length) uncertainCells.push(i);
      if (weak.length && rereadCells[i] && weak.every(word => word.reread && !word.otherReading)) verifiedRereads.push(i);
    });
    const visualLine = { baseline: (Math.min(...words.map(word => word.y)) + Math.max(...words.map(word => word.y))) / 2,
      height: Math.min(...words.map(height)) };
    return { row, page: page.page, cells, visualLine, ...(Object.keys(rereadCells).length ? { rereadCells } : {}),
      ...(uncertainCells.length ? { uncertainCells } : {}), ...(verifiedRereads.length ? { verifiedRereads } : {}) };
  });
  return { sheet: receiptSheetName(page), rows, headerRow };
}

export function selectedReceiptTable(page: ReceiptLayoutPage): InventoryEvidenceTable {
  return layoutTable(page, undefined, true);
}

export function positionedReceiptTable(page: ReceiptLayoutPage): InventoryEvidenceTable {
  return layoutTable(page);
}

/** Only candidate product/specification glyphs may be re-read in isolation. */
export function receiptDescriptionWords(page: ReceiptLayoutPage): Word[] {
  const words: Word[] = [];
  layoutTable(page, words);
  return words;
}

/** Only a nearby name-only visual line can continue a supported item row.
 * A fragment evenly between two rows is left separate for source review. */
function mergeReceiptNameContinuations(rows: InventoryEvidenceTableRow[]): InventoryEvidenceTableRow[] {
  const continuations = new Map<number, { column: number; lines: InventoryEvidenceTableRow[] }>();
  const linked = new Set<number>();
  let fields: ReturnType<typeof inventoryEvidenceColumn>[] = [];
  for (const [index, row] of rows.entries()) {
    const columns = row.cells.map(inventoryEvidenceColumn);
    if (isInventoryItemHeader(columns)) { fields = columns; continue; }
    const name = fields.indexOf("name"), quantity = fields.indexOf("quantity"), ordinal = fields.indexOf("ordinal");
    if (name < 0 || !row.visualLine || !row.cells[name] || row.cells.filter(Boolean).length !== 1) continue;
    const candidates = [rows[index - 1], rows[index + 1]].flatMap(item => {
      if (!item?.visualLine || row.page !== item.page || Math.abs(row.row - item.row) !== 1 || endsItemSection(item.cells) ||
          quantity >= 0 && !/^\d[\d,]*(?:\s*(?:개|권|장|세트|박스|봉|대|통|병))?$/u.test(item.cells[quantity] ?? "") ||
          ordinal >= 0 && !/^\d{1,8}[.)]?$/u.test(item.cells[ordinal] ?? "")) return [];
      const gap = Math.abs(item.visualLine.baseline - row.visualLine!.baseline);
      // A wrapped line on a thermal receipt may sit farther from its title
      // than letters in a PDF. Require consecutive printed numbers on both
      // sides and an unambiguous closer baseline before extending the limit.
      const previous = rows[index - 1], following = rows[index + 1];
      const previousNo = previous?.cells[ordinal], nextNo = following?.cells[ordinal];
      const between = ordinal >= 0 && item === previous && following?.page === row.page && following.visualLine &&
        /^\d{1,8}$/u.test(previousNo ?? "") && Number(nextNo) === Number(previousNo) + 1 &&
        gap < (following.visualLine.baseline - row.visualLine!.baseline) * .75;
      const height = Math.max(item.visualLine.height, row.visualLine!.height);
      return gap <= height * (between ? 2 : 1.35) ? [{ item, gap }] : [];
    }).sort((a, b) => a.gap - b.gap);
    const [closest, next] = candidates;
    if (!closest || next && closest.gap > next.gap * .66) continue;
    const entry = continuations.get(closest.item.row) ?? { column: name, lines: [] };
    entry.lines.push(row);
    continuations.set(closest.item.row, entry);
    linked.add(row.row);
  }
  return rows.flatMap(row => {
    if (linked.has(row.row) && row.visualLine) return [];
    const entry = row.visualLine ? continuations.get(row.row) : undefined;
    if (!entry) return [row];
    const { column, lines } = entry;
    const title = [...lines, row].sort((a, b) => a.row - b.row);
    const cells = [...row.cells];
    cells[column] = title.map(line => line.cells[column]).filter(Boolean).join(" ");
    const uncertainCells = new Set(row.uncertainCells);
    if (lines.some(line => line.uncertainCells?.includes(column))) uncertainCells.add(column);
    const reread = title.some(line => line.rereadCells?.[column]);
    return [{ ...row, cells, continuationRows: lines.map(line => line.row),
      ...(uncertainCells.size ? { uncertainCells: [...uncertainCells] } : {}),
      ...(reread ? { rereadCells: { ...row.rereadCells, [column]: cells[column] } } : {}) }];
  });
}

/** Keep payment/identity rows in the source grid only. Expose explicit financial
 * summaries to the existing totals reconciler. Repeated headings reopen the table. */
export function receiptItemTable(table: InventoryEvidenceTable): InventoryEvidenceTable {
  const rows: InventoryEvidenceTableRow[] = [];
  let inItems = false;
  const fields = topReceiptMetadata([table]);
  if (fields.vendor) rows.push({ row: 1, cells: ["상호", fields.vendor] });
  if (fields.date) rows.push({ row: 1, cells: ["거래일자", fields.date] });
  if (fields.reference) rows.push({ row: 1, cells: ["증빙번호", fields.reference] });
  for (const row of table.rows) {
    const columns = row.cells.map(inventoryEvidenceColumn);
    if (isInventoryItemHeader(columns)) {
      inItems = true; rows.push(row); continue;
    }
    if (table.headerRow === undefined || row.row <= table.headerRow) continue;
    const visible = row.cells.filter(Boolean), first = visible[0] ?? "";
    if (!first) continue;
    const total = printedReceiptTotal(row.cells);
    if (total) {
      if (total.key !== "section") inItems = false;
      rows.push(row);
      continue;
    }
    if (endsItemSection(row.cells)) {
      inItems = false;
      // Avoid feeding identity fields into the document metadata parser.
      if (/^(?:합계|총액|총금액|할인|배송비|공급가액|세액|부가세|결제금액|총결제금액)/u.test(compact(first))) rows.push(row);
      continue;
    }
    if (inItems) {
      const cells = row.rereadCells ? row.cells.map((value, index) => row.rereadCells?.[index] ?? value) : row.cells;
      const uncertainCells = row.uncertainCells?.filter(index => !row.verifiedRereads?.includes(index));
      rows.push({ ...row, cells, uncertainCells });
    }
  }
  return { ...table, rows: mergeReceiptNameContinuations(rows) };
}

export function topReceiptMetadata(tables: readonly InventoryEvidenceTable[]) {
  const preamble = tables.map(table => {
    // With no detected heading, accept labeled metadata only from the beginning.
    const headerRows = table.headerRow === undefined ? table.rows.slice(0, 8) : table.rows.filter(row => row.row < table.headerRow!);
    return headerRows.map(row => row.cells.filter(Boolean).join(" ")).join("\n");
  }).join("\n");
  const references = new Set<string>();
  for (const line of preamble.split("\n")) {
    const pair = line.normalize("NFKC").match(/^([^:=]{1,40}?)\s*(?:[:=]\s*|\s+)([\p{L}\p{N}][\p{L}\p{N}._/-]{0,159})$/iu);
    if (pair && inventoryEvidenceColumn(pair[1]) === "reference") references.add(pair[2]);
  }
  return { ...extractReceiptMetadata(preamble), reference: references.size === 1 ? [...references][0] : "" };
}

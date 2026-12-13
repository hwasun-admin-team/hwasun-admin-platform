import type { ReceiptLayoutPage, ReceiptLayoutToken } from "./operations-types";
import { inventoryEvidenceColumn, isInventoryItemHeader, isEvidenceFooterLabel, printedReceiptTotal, type InventoryEvidenceTable, type InventoryEvidenceTableRow } from "./inventory-evidence-parser";
import { numberedPosTable } from "./inventory-numbered-pos";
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

function observedCells(words: Word[]): string[] {
  const groups: Word[][] = [];
  for (const word of words) {
    const group = groups.at(-1), prior = group?.at(-1);
    if (!group || !prior || word.x - end(prior) > Math.max(3, Math.min(height(word), height(prior)) * 1.15)) {
      groups.push([word]);
    } else group.push(word);
  }
  return groups.map(joined);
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
    if (!row.cells[5] || !row.cells[0] || row.unreadableName) return [];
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
    const low = words.some(w => w.confidence !== undefined && (w.confidence < 70 ||
      w.confidence < 85 && (/^[A-Z]{1,2}$/u.test(w.text) || /[=％%\uFFFDㄱ-ㅎㅏ-ㅣ]/u.test(w.text))));
    if (!low) return [];
    const left = words[0].x, top = Math.min(...words.map(w => w.y - height(w) / 2));
    const right = Math.max(...words.map(end)), bottom = Math.max(...words.map(w => w.y + height(w) / 2));
    return [{ row: row.row, words, original: title.replace(ordinal?.[0] ?? "", ""),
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

export function receiptTextTable(text: string, page = 1): InventoryEvidenceTable {
  const rows = text.split(/\r?\n/u).map((line, index) => {
    const cells = line.includes("\t") ? line.split("\t") : line.trim().split(/ {2,}/u);
    return { page, row: index + 1, cells: cells.map(value => value.trim()) };
  }).filter(row => row.cells.some(Boolean));
  const table = withReceiptHeader({ sheet: `${page}쪽`, rows });
  if (table.headerRow !== undefined) return table;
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

function layoutTable(page: ReceiptLayoutPage, descriptionWords?: Word[]): InventoryEvidenceTable {
  if (!page.tokens.length) return receiptTextTable(page.text ?? "", page.page);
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
    const groups = anchors ? alignedGroups(words, anchors) : undefined;
    const cells = printedSpacing(groups ? groups.map(joined) : observedCells(words), printed?.[index]);
    const total = printedReceiptTotal(cells);
    if (total ? total.key !== "section" : endsItemSection(cells)) inItems = false;
    const rereadCells: Record<number, string> = {};
    const nameOnly = !!cells[fields.indexOf("name")] && cells.filter(Boolean).length === 1;
    const numbered = /^\d{1,8}[.)]?$/u.test(cells[fields.indexOf("ordinal")] ?? "");
    if (inItems && groups && (nameOnly || numbered || cells[fields.indexOf("quantity")]?.match(/\d/u))) {
      for (const [index, group] of groups.entries()) {
        if (fields[index] !== "name" && fields[index] !== "spec") continue;
        descriptionWords?.push(...group);
        if (group.some(word => word.reread)) rereadCells[index] = joined(group.map(word => ({ ...word, text: word.reread ?? word.text })));
      }
    }
    const uncertainCells: number[] = [], verifiedRereads: number[] = [];
    groups?.forEach((group, i) => {
      const weak = group.filter(word => word.confidence !== undefined && (word.confidence < 70 ||
        fields[i] === "spec" && word.confidence < 85 && /^[a-z]{1,3}$/iu.test(word.text) ||
        fields[i] === "name" && word.confidence < 85 && (/^[A-Za-z][sSoOlI]$/u.test(word.text) || /[\uFFFDㄱ-ㅎㅏ-ㅣ]/u.test(word.text))));
      if (weak.length) uncertainCells.push(i);
      if (weak.length && rereadCells[i] && weak.every(word => word.reread)) verifiedRereads.push(i);
    });
    const visualLine = { baseline: (Math.min(...words.map(word => word.y)) + Math.max(...words.map(word => word.y))) / 2,
      height: Math.min(...words.map(height)) };
    return { row, page: page.page, cells, visualLine, ...(Object.keys(rereadCells).length ? { rereadCells } : {}),
      ...(uncertainCells.length ? { uncertainCells } : {}), ...(verifiedRereads.length ? { verifiedRereads } : {}) };
  });
  return { sheet: `${page.page}쪽`, rows, headerRow };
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
      return gap <= Math.max(item.visualLine.height, row.visualLine!.height) * 1.35 ? [{ item, gap }] : [];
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

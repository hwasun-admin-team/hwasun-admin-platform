import type { InventoryEvidenceTableRow } from "./inventory-evidence-parser";
import { inventoryReceiptLimits } from "./inventory-receipt";
import { splitInventoryPrintedTitle } from "./inventory-package-name";
import { extractReceiptMetadata } from "./receipt-metadata";
import { isPosFooter, isReceiptIdentityLine } from "./receipt-pos-sections";

const compact = (value: string) => value.replace(/\s+/gu, "");
// A plain item heading also establishes the number order when the shop wraps the
// SKU under the name. It does not, by itself, establish that there is a SKU.
function headingOrder(line: string) {
  const normalized = compact(line).replace(/[|_=]/gu, "");
  const match = /^(?:번호|순번)?(?:(?:상품|품목)?(?:코드|번호)|바코드|품번|SKU)?(?:품명|품목명|상품명|물품명|제품명)(?:(?:및|[/·])?규격)?(수량단가|단가수량)금액$/iu.exec(normalized);
  return match ? { priceFirst: match[1] === "단가수량", hasCode: /코드|품번|바코드|SKU|^(?:상품|품목)번호/iu.test(normalized) } : null;
}
const separator = /^[-=―─—*·_\s]+$/u;
const number = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/u;
const skuLabel = /^(?:상품\s*코드|품목\s*코드|제품\s*코드|매장\s*코드|바코드|품번|코드|SKU|barcode|code)(?:\s*[:：#=]\s*|\s+)(?=\S)/iu;
// A SKU is an opaque identifier, not a quantity and not an inventory ID.
function printedCode(raw: string) {
  const value = raw.trim().replace(/^[*＊]\s*/u, "").replace(skuLabel, "").replace(/^[*＊]\s*/u, "");
  if (!/^#?[A-Za-z0-9][A-Za-z0-9._/#:+*-]{0,127}$/u.test(value) || isReceiptIdentityLine(value)) return null;
  return value;
}
const endOfItems = (line: string) => isPosFooter(line) || /^(?:합계|총합계|상품합계|상품금액합계|물품금액합계|총판매금액|판매합계|과세(?:물품|상품|금액|매출)|면세(?:물품|상품|금액|매출|합계)|부가(?:가치)?세액?|세액|받을금액|받은금액|거스름돈)/u.test(compact(line));
function itemTitle(line: string) {
  if (!line || separator.test(line) || headingOrder(line) || isReceiptIdentityLine(line) || endOfItems(line)) return null;
  // Structured exports may have additional columns or non-POS header aliases.
  // Never pair the table heading with the first item, even if its name looks like a code.
  if (/(?:품명|품목명|상품명|물품명|제품명|\b(?:item|product|name|description)\b)/iu.test(line) &&
    /(?:수량|\b(?:quantity|qty)\b)/iu.test(line)) return null;
  const match = /^(\d{1,3})(?:[.)]\s*|\s+)(.+)$/u.exec(line);
  const name = (match?.[2] ?? line).trim();
  if (name.length > inventoryReceiptLimits.cell) throw new Error("전표의 품목 줄은 2,000자 이내로 나누어 준비하세요.");
  if (!/\p{L}/u.test(name) || isReceiptIdentityLine(name) || endOfItems(name) || skuLabel.test(name)) return null;
  // A complete single-line table already has its own reader.
  if (/(?:\s+[\d,]+){3}$/u.test(name)) return null;
  return { ordinal: match ? Number(match[1]) : 0, printedNumber: match?.[1], ...splitInventoryPrintedTitle(name) };
}

function numbers(cells: string[], priceFirst: boolean) {
  if (cells.length !== 3) return null;
  const values = cells.map(cell => cell.replace(/^[₩￦]|원$/gu, ""));
  if (!values.every(value => /^[\d,.?*|IlOㅇㅣ-]+$/u.test(value)) || values.filter(value => number.test(value)).length < 2) return null;
  return priceFirst ? [values[1], values[0], values[2]] : values;
}

// Compare the already printed digits only. A misplaced thousands mark is
// evidence about layout, never permission to fill an amount or a quantity.
const integer = (cell: string) => number.test(cell) ? Number(cell.replace(/,/gu, "")) : NaN;
function checkedExtension([quantity, price, total]: string[]) {
  const q = integer(quantity), p = integer(price);
  const sum = /^[1-9]\d{0,2}(?:\.\d{3})+$/u.test(total) ? Number(total.replace(/\./gu, "")) : integer(total);
  return q > 0 && p > 0 && Number.isSafeInteger(sum) && q * p === sum ? sum : null;
}

function matchesTillTotals(previous: InventoryEvidenceTableRow[], tail: InventoryEvidenceTableRow, subtotal: string, paid: string) {
  const merchandise = /^상품합계\s+([\d,]+)$/u.exec(subtotal);
  const payment = /^결제금액\s+([\d,]+)$/u.exec(paid);
  if (!merchandise || !payment || previous.length < 2 || !previous.at(-1)?.cells[0] || !previous.at(-2)?.cells[0]) return false;
  let sum = 0;
  for (const [i, row] of [...previous, tail].entries()) {
    if (Number(row.printedNumber) !== i + 1 || !row.cells[5]) return false;
    const value = checkedExtension(row.cells.slice(2, 5));
    if (value === null) return false;
    sum += value;
  }
  return Number.isSafeInteger(sum) && sum === integer(merchandise[1]) && sum === integer(payment[1]);
}

function itemDetails(lines: string[], index: number, priceFirst: boolean, codeColumn: boolean) {
  const line = lines[index] ?? "";
  const cells = line.split(/\s+/u);
  const code = printedCode(cells.slice(0, -3).join(" "));
  const inline = code && numbers(cells.slice(-3), priceFirst);
  if (inline) return { productCode: code, values: inline, last: index };
  // Some terminals wrap the store code alone, then print the three numeric cells.
  const separateCode = printedCode(line);
  const next = lines[index + 1];
  const wrapped = separateCode && next && numbers(next.split(/\s+/u), priceFirst);
  if (wrapped) return { productCode: separateCode, values: wrapped, last: index + 1 };
  // Without cell boundaries two printed numbers do not say which of the three
  // columns is missing. Preserve the code and request the figures from source.
  if (codeColumn || skuLabel.test(line)) {
    const partial = /^(.*?)\s+([\d,?]+(?:\s+[\d,?]+)?)$/u.exec(line);
    const partialCode = partial && printedCode(partial[1]);
    if (partialCode) return { productCode: partialCode, values: ["", "", ""], last: index };
  }
  return null;
}

// A single Latin initial can be a misread Korean syllable even at high OCR scores.
// Keep literal digital text and model names with their own qualifiers intact.
export function isolatedPosInitial(row: InventoryEvidenceTableRow) {
  return !!(row.printedNumber && row.cells[5] && !row.cells[1] && /^[a-z]$/iu.test(row.cells[0]));
}

/** Pair the printed title and retail detail rows by position. Repeated codes are
 * independent purchases, and an orphan detail retains only its own values. */
export function numberedPosTable(text: string) {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n").map(line =>
    line.normalize("NFKC").trim().replace(/(\d),\s+(?=\d{3}(?:\D|$))/gu, "$1,"));
  const heading = lines.findIndex(line => headingOrder(line));
  const order = headingOrder(lines[heading] ?? "");
  const body = heading < 0 ? 0 : heading + 1;
  // A genuine delimited export with both an explicit code and a populated name
  // cell already describes their relationship; leave it to the table reader.
  if (order?.hasCode && lines[heading].includes("\t")) {
    const fields = lines[heading].split("\t").map(compact);
    const nameColumn = fields.findIndex(field => /^(?:품명|품목명|상품명|물품명|제품명)/u.test(field));
    if (lines.slice(body).some(line => {
      const cells = line.split("\t");
      return cells.length === fields.length && Boolean(cells[nameColumn]?.trim());
    })) return null;
  }
  const details = lines.map((_, index) => itemDetails(lines, index, order?.priceFirst ?? false, !!order?.hasCode));

  const nextContent = (index: number) => {
    while (index < lines.length && !lines[index]) index++;
    return index;
  };
  const paired = lines.map((line, index) => {
    const next = nextContent(index + 1);
    const detail = details[next];
    if (detail && !details[index]) {
      const title = itemTitle(line);
      if (title) return { title, detail, valuesLine: detail.last };
    }
    // Some tills print a complete item and put only its code underneath.
    // Do not take the next title if it has its own numeric detail below.
    const following = lines[next] ?? "";
    const code = printedCode(following);
    if (!code || details[next] || details[nextContent(next + 1)]) return null;
    const cells = line.split(/\s+/u);
    const values = numbers(cells.slice(-3), order?.priceFirst ?? false);
    const title = values && itemTitle(cells.slice(0, -3).join(" "));
    return title && values ? { title, valuesLine: index, detail: { productCode: code, values, last: next } } : null;
  });
  // A damaged short name can resemble a partial price or punctuation. Preserve
  // only printed ordinals, each with its own complete detail row. A run needs
  // intact neighbours. At the very beginning require 01 and two later titles.
  const numberedHeader = order?.hasCode && /^(?:번호|순번)/u.test(compact(lines[heading]));
  function damagedRun(start: number, before: number, previous?: InventoryEvidenceTableRow) {
    if (!order?.hasCode) return;
    const first = !previous && numberedHeader && start === nextContent(body);
    if (!first && (!before || !previous?.cells[5] || !previous.numberedValuesRow ||
      Number(previous.printedNumber) !== before || nextContent(previous.numberedValuesRow) !== start)) return;
    const items: InventoryEvidenceTableRow[] = [];
    let at = start;
    // Limit the lookahead. Never join across a missing, repeated or reordered number.
    while (items.length < 8) {
      // A completely missing title can still have a printed ordinal inside
      // this run. Never start a run at a bare number or infer a skipped one.
      const part = /^(\d{1,3})[.)]?(?:\s+([\d?]{1,2}|[\p{P}\p{Sm}\p{So}]))?$/u.exec(lines[at]);
      if (!part?.[2] && (!numberedHeader || !items.length)) return;
      if (!part || Number(part[1]) !== before + items.length + 1) return;
      if (!numberedHeader && (items.length || !/^[\d?]+$/u.test(part[2]))) return;
      const detail = details[nextContent(at + 1)];
      if (!detail || !part[2] && checkedExtension(detail.values) === null) return;
      const doubtful = !detail.values.every(value => number.test(value));
      if (doubtful && (!numberedHeader || checkedExtension(detail.values) === null)) return;
      items.push({ row: at + 1, printedNumber: part[1], numberedValuesRow: detail.last + 1,
        cells: ["", "", ...detail.values, detail.productCode], unreadableName: true,
        ...(doubtful ? { uncertainCells: [4] } : {}) });
      at = nextContent(detail.last + 1);
      const right = paired[at];
      if (!right) {
        // With no following title, accept only one last ordinal after two
        // intact titles, checked against both complete printed totals.
        if (numberedHeader && items.length === 1 && matchesTillTotals(rows, items[0], lines[at], lines[nextContent(at + 1)])) {
          return { items, last: detail.last };
        }
        if (first) return;
        continue;
      }
      if (right.title.ordinal !== Number(part[1]) + 1) return;
      if (first && (paired[nextContent(right.detail.last + 1)]?.title.ordinal !== 3 ||
        !right.detail.values.every(value => number.test(value)))) return;
      return { items, last: detail.last };
    }
  }
  // A lone, single-line product with an English name or model is not evidence
  // of a SKU. It needs a separate detail line or a printed code column.
  if (!paired.some(Boolean) && !(order?.hasCode && details.some(Boolean))) return null;
  const rows: InventoryEvidenceTableRow[] = [];
  const fiscal = { supplyAmount: new Set<number>(), exemptAmount: new Set<number>(), taxAmount: new Set<number>() };
  let firstTitle = -1, previousOrdinal = 0, closed = false, unclear = false;
  for (let index = body; index < lines.length; index++) {
    const line = lines[index];
    if (!line || separator.test(line)) continue;
    if (/^코드앞에[*＊]/u.test(compact(line))) continue;
    if (headingOrder(line)) {
      if (closed) throw new Error("한 문서에 여러 전표가 있습니다. 한 전표의 품목 영역씩 선택해 읽으세요.");
      continue;
    }
    if (endOfItems(line) && (heading >= 0 || firstTitle >= 0)) closed = true;
    if (closed) {
      const fact = /^([^\d:：=₩￦-]{1,48}?)\s*[:：=]?\s*[₩￦]?\s*([\d,]+)\s*원?$/u.exec(line);
      if (!fact || !number.test(fact[2])) continue;
      const label = compact(fact[1]), amount = Number(fact[2].replace(/,/gu, ""));
      if (amount > 10_000_000_000) continue;
      if (/^(?:합계(?:금액)?|총합계|총판매금액|판매합계|받을금액|결제금액|총결제금액)$/u.test(label)) rows.push({ row: index + 1, cells: ["합계", fact[2]] });
      else if (/^(?:상품합계|상품금액합계|물품금액합계)$/u.test(label)) rows.push({ row: index + 1, cells: ["상품합계", fact[2]] });
      else if (/^(?:과세금액|과세공급가액|공급가액)$/u.test(label)) fiscal.supplyAmount.add(amount);
      else if (/^(?:면세금액|면세합계)$/u.test(label)) fiscal.exemptAmount.add(amount);
      else if (/^(?:부가(?:가치)?세(?:액)?|세액)$/u.test(label)) fiscal.taxAmount.add(amount);
      continue;
    }
    const pair = paired[index];
    const gap = !pair && damagedRun(index, previousOrdinal, rows.at(-1));
    if (gap) {
      if (firstTitle < 0) firstTitle = index;
      rows.push(...gap.items);
      previousOrdinal += gap.items.length;
      unclear = true;
      index = gap.last;
      continue;
    }
    const orphan = !pair && details[index];
    if (orphan) {
      if (firstTitle < 0) firstTitle = index;
      // Under a name heading an isolated token such as "A4", "3M" or "PEN"
      // may be the actual item in a mixed-format slip. Keep it for comparison.
      const possibleName = !order?.hasCode && orphan.last === index && /[a-z]/iu.test(orphan.productCode) &&
        line.split(/\s+/u)[0] === orphan.productCode;
      rows.push(possibleName
        ? { row: index + 1, numberedValuesRow: orphan.last + 1, cells: [orphan.productCode, "", ...orphan.values, ""],
          ...(order ? { nameRoleNeedsReview: true as const } : { uncertainCells: [0] }) }
        : { row: index + 1, numberedValuesRow: orphan.last + 1, cells: ["", "", ...orphan.values, orphan.productCode], unreadableName: true });
      unclear = true;
      index = orphan.last;
      continue;
    }
    const data = pair?.detail;
    const item = pair?.title ?? itemTitle(line);
    if (!item) {
      // Mixed slips may print some rows in full without a separate SKU.
      const cells = line.split(/\s+/u);
      const values = numbers(cells.slice(-3), order?.priceFirst ?? false);
      const complete = values && itemTitle(cells.slice(0, -3).join(" "));
      if (complete && values) {
        if (firstTitle < 0) firstTitle = index;
        rows.push({ row: index + 1, numberedValuesRow: index + 1, ...(complete.printedNumber ? { printedNumber: complete.printedNumber } : {}),
          cells: [complete.name, complete.spec, ...values, ""] });
      } else if (firstTitle >= 0) unclear = true;
      continue;
    }
    if (!data && (!item.ordinal || heading < 0 && firstTitle < 0)) {
      if (firstTitle >= 0) unclear = true;
      continue;
    }
    // In an otherwise numbered list a stray OCR glyph or echoed code cannot
    // replace the missing numbered title. Its detail row will still be retained.
    if (data && (line === data.productCode || !item.ordinal && previousOrdinal && /^[A-Z\d._/+:-]{1,3}$/u.test(line))) {
      unclear = true;
      continue;
    }
    if (firstTitle < 0) firstTitle = index;
    if (item.ordinal) {
      if (previousOrdinal && item.ordinal !== previousOrdinal + 1) unclear = true;
      previousOrdinal = item.ordinal;
    }
    const [qty, price, amount] = data?.values ?? ["", "", ""];
    rows.push({ row: index + 1, ...(item.printedNumber ? { printedNumber: item.printedNumber } : {}),
      ...(data ? { numberedValuesRow: (pair?.valuesLine ?? data.last) + 1 } : {}),
      cells: [item.name, item.spec, qty, price, amount, data?.productCode ?? ""] });
    if (!data || ![qty, price, amount].every(value => number.test(value))) unclear = true;
    if (data) index = data.last;
  }
  if (firstTitle < 0) return null;
  const headerRow: InventoryEvidenceTableRow = { row: (heading >= 0 ? heading : firstTitle) + 1, cells: ["품명", "규격", "수량", "단가", "금액", "상품코드"] };
  const preamble = lines.slice(0, heading >= 0 ? heading : firstTitle);
  const metadata = extractReceiptMetadata(preamble.join("\n"));
  const prefix: InventoryEvidenceTableRow[] = [];
  if (metadata.date) prefix.push({ row: 1, cells: ["거래일자", metadata.date] });
  if (metadata.vendor) prefix.push({ row: 1, cells: ["거래처", metadata.vendor] });
  const itemRows = rows.filter(row => row.cells.length === headerRow.cells.length);
  return { rows: [...prefix, headerRow, ...rows], itemRows, unclear, fiscal, unheaded: !order, priceFirst: !!order?.priceFirst };
}

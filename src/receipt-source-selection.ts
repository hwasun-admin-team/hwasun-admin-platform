import {
  inventoryEvidenceColumn, isEvidenceFooterLabel, parseInventoryEvidenceTables, printedReceiptTotal,
  type InventoryEvidenceTable, type InventoryEvidenceTableRow,
} from "./inventory-evidence-parser";
import { inventoryReceiptLimits, type InventoryReceiptLine } from "./inventory-receipt";
import type { ReceiptLayoutField, ReceiptLayoutMapping } from "./receipt-layout-memory";
import { isPosFooter, isReceiptIdentityLine } from "./receipt-pos-sections";
import { probeText } from "./receipt-inspection";

export const sourceFieldNames = {
  code: "코드", name: "품명", spec: "규격", unit: "단위", quantity: "수량", unitPrice: "단가", amount: "금액",
} satisfies Record<ReceiptLayoutField, string>;

export function receiptSourceWidth(table: InventoryEvidenceTable): number {
  return table.rows.reduce((width, row) => Math.max(width, row.cells.length), 0);
}

function recognizedFields(row: InventoryEvidenceTableRow) {
  return row.cells.map(inventoryEvidenceColumn);
}

function isHeader(row: InventoryEvidenceTableRow): boolean {
  const roles = recognizedFields(row);
  const monetary = roles.includes("unitPrice") || roles.includes("amount");
  if (roles.includes("name")) return roles.includes("quantity") || roles.includes("ordinal") || monetary ||
    row.cells.every((value, index) => !value.trim() || roles[index]);
  // A recurring supplier may call its item column "내역" or use another private label.
  const labels = row.cells.filter(cell => cell.trim());
  return roles.includes("quantity") && monetary && labels.length >= 3 && labels.every(cell => /\p{L}/u.test(cell));
}

export function receiptSourceHeader(table: InventoryEvidenceTable): InventoryEvidenceTableRow | undefined {
  return table.rows.find(row => row.row === table.headerRow) ?? table.rows.find(isHeader);
}

function sameHeader(a: InventoryEvidenceTableRow, b: InventoryEvidenceTableRow): boolean {
  const label = (cell: string) => cell.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();
  return a.cells.length === b.cells.length && a.cells.every((cell, i) => label(cell) === label(b.cells[i]));
}

export function splitReceiptSourceTables(tables: InventoryEvidenceTable[]): InventoryEvidenceTable[] {
  return tables.flatMap(table => {
    let header = receiptSourceHeader(table);
    if (!header) return [table];
    let start = 0;
    const parts: InventoryEvidenceTable[] = [];
    for (let index = table.rows.indexOf(header) + 1; index < table.rows.length; index++) {
      const row = table.rows[index];
      if (!isHeader(row)) continue;
      parts.push({ ...table, headerRow: header.row, rows: table.rows.slice(start, index) });
      start = index;
      header = row;
    }
    return parts.length ? [...parts, { ...table, headerRow: header.row, rows: table.rows.slice(start) }] : [table];
  });
}

export function receiptSourceMapping(header: InventoryEvidenceTableRow | undefined, width: number, region?: InventoryEvidenceTable): ReceiptLayoutMapping {
  const roles = header ? recognizedFields(header) : [];
  const mapping = Array.from({ length: width }, (_, index) => {
    const field = roles[index];
    if (!field || !Object.hasOwn(sourceFieldNames, field) || roles.indexOf(field) !== roles.lastIndexOf(field)) return undefined;
    return field as ReceiptLayoutField;
  });
  if (!region || roles.includes("name")) return mapping;
  // Cropping often removes the header. Prefer a column of repeated titles to
  // serials, product codes, units or amounts. Never infer a quantity or price.
  const scores = Array<number>(width).fill(0);
  for (const row of region.rows) {
    if (sourceRowIsProtected(row, header, mapping)) continue;
    row.cells.forEach((value, index) => {
      if (index >= width || roles[index] || !isProductTitle(value)) return;
      scores[index] += /^[A-Z\d._/-]*\d[A-Z\d._/-]*$/iu.test(value) ? 1 : 3;
    });
  }
  const best = Math.max(...scores);
  if (best > 0) mapping[scores.indexOf(best)] = "name";
  return mapping;
}

/** Preserve unambiguous supporting columns that an ordinary spreadsheet import already uses. */
export function receiptSupportingHeaders(header: InventoryEvidenceTableRow | undefined): (string | undefined)[] {
  if (!header) return [];
  const roles = recognizedFields(header);
  return roles.map((field, index) =>
    field && ["ordinal", "date", "category", "supply", "tax"].includes(field) && roles.indexOf(field) === roles.lastIndexOf(field)
      ? header.cells[index] : undefined);
}

function isDocumentLabel(value: string, dateColumn = false): boolean {
  return isEvidenceFooterLabel(value) || isPosFooter(value)
    || !dateColumn && isReceiptIdentityLine(value) && value.trim() !== "테이블"
    || /^(?:주문\s*번호|주문\s*일(?:자|시)?|증빙번호|문서번호|수취인|수신인|받는\s*분|구매인|배송\s*주소|이메일|비고|견적서|거래명세표|거래명세서|주문내역|주문상세|물품목록|감사합니다|recipient|buyer|ship\s*to|shipping\s*address)(?:\s|[:：=#]|$)/iu.test(value.trim())
    || /^(?:상호(?:명)?|거래처(?:명)?|공급자|공급받는자|거래일(?:자|시)?|사업자(?:등록)?번호|담당자|주소|전화|판매자|영수증번호|승인번호|참조번호|vendor|supplier|date)(?:\s|[:：]|$)/iu.test(value.trim())
    || !dateColumn && /^\d{4}[.\/-]\d{1,2}[.\/-]\d{1,2}(?:\s|$)/u.test(value.trim());
}

function isProductTitle(value: string) {
  const text = value.trim().normalize("NFKC");
  return /\p{L}/u.test(text) && !inventoryEvidenceColumn(text) && !isDocumentLabel(text)
    && !/^(?:[\d,.\s×x]+)?(?:원|개|권|장|세트|박스|봉|대|통|병|팩|매|kg|ml|mm|cm|ea)$/iu.test(text);
}

export function sourceRowIsProtected(row: InventoryEvidenceTableRow, header: InventoryEvidenceTableRow | undefined, mapping: readonly (ReceiptLayoutField | undefined)[]): boolean {
  const firstCol = row.cells.findIndex(cell => cell.trim());
  const first = row.cells[firstCol] ?? "";
  const name = row.cells[mapping.indexOf("name")] ?? "";
  // A statement cropped below its header may start with a date in its own
  // cell. Only a different column may then contribute a title.
  const dateColumn = inventoryEvidenceColumn(header?.cells[firstCol] ?? "") === "date" ||
    !header && mapping.indexOf("name") !== firstCol && row.cells.length > firstCol + 1 &&
      /^\d{4}[.\/-]\d{1,2}[.\/-]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/u.test(first.trim());
  if (header && row.row <= header.row || isHeader(row) || printedReceiptTotal(row.cells)) return true;
  const compact = row.cells.join("").replace(/\s/gu, "");
  // A faint total can be mistaken for a name. Exclude that OCR row without
  // promoting its number to a verified document amount.
  if (row.uncertainCells?.includes(firstCol) && /^(?:함계|합게|함게)[:：=]?[₩￦]?\d[\d,]*원?$/u.test(compact)) return true;
  if (/(?:카드매출전표|거래명세표|거래명세서|배송안내서|구매영수증)$|^(?:승인구분|승인일시|결제수단|결제방법|주문번호)/u.test(compact))
    return true;
  // A number printed in a title is distinct from the populated quantity column.
  if (printedReceiptTotal([name]) && /^\d[\d,]*$/u.test(row.cells[mapping.indexOf("quantity")]?.trim() ?? ""))
    return first !== name && isDocumentLabel(first, dateColumn);
  return isDocumentLabel(first, dateColumn) || isDocumentLabel(name) || isPosFooter(row.cells.join(" "));
}

/** Only a unique, preserved sequence column can stand in for a missing
 * quantity column. A product code or an arbitrary number is not a sequence. */
function ordinalColumn(header: InventoryEvidenceTableRow | undefined, mapping: readonly (ReceiptLayoutField | undefined)[]) {
  return receiptSupportingHeaders(header).findIndex((label, index) =>
    index < mapping.length && !mapping[index] && inventoryEvidenceColumn(label ?? "") === "ordinal");
}

export function canMapReceiptRows(header: InventoryEvidenceTableRow | undefined, mapping: readonly (ReceiptLayoutField | undefined)[], region = false) {
  return mapping.includes("name") && (region || mapping.includes("quantity") || ordinalColumn(header, mapping) >= 0);
}

function readableOrdinal(row: InventoryEvidenceTableRow, column: number) {
  return column >= 0 && !row.uncertainCells?.includes(column) && !row.formulaCells?.[column] &&
    /^\d{1,8}[.)]?$/u.test((row.cells[column] ?? "").trim().normalize("NFKC"));
}

export function suggestedReceiptRows(table: InventoryEvidenceTable, mapping: readonly (ReceiptLayoutField | undefined)[], header = receiptSourceHeader(table), region = false): number[] {
  if ((!header && !region) || !canMapReceiptRows(header, mapping, region)) return [];
  const ordinal = ordinalColumn(header, mapping);
  const indices: number[] = [];
  for (let index = header ? table.rows.findIndex(row => row.row === header.row) + 1 : 0; index < table.rows.length; index++) {
    const row = table.rows[index];
    if (isHeader(row)) {
      if (!header || !sameHeader(header, row)) break;
      continue;
    }
    if (printedReceiptTotal(row.cells)?.key === "section") continue;
    if (sourceRowIsProtected(row, header, mapping)) {
      if (region && !indices.length) continue;
      break;
    }
    const name = row.cells[mapping.indexOf("name")]?.trim();
    if (region) {
      if (name && isProductTitle(name)) indices.push(index);
      continue;
    }
    const quantity = row.cells[mapping.indexOf("quantity")]?.trim();
    const counted = quantity && /^\d[\d,]*(?:\s*(?:개|권|장|세트|박스|봉|대|통|병))?$/u.test(quantity);
    if (name && /\p{L}/u.test(name) && (counted || readableOrdinal(row, ordinal))) indices.push(index);
  }
  return indices;
}

export function suggestedRegionSelection(table: InventoryEvidenceTable) {
  const header = receiptSourceHeader(table);
  const mapping = receiptSourceMapping(header, receiptSourceWidth(table), table);
  return { header, mapping, indices: suggestedReceiptRows(table, mapping, header, true) };
}

export function mappedReceiptLines(
  table: InventoryEvidenceTable, mapping: readonly (ReceiptLayoutField | undefined)[], indices: readonly number[],
  filename: string, date: string, original: InventoryEvidenceTable = table, regionMode: boolean | "preview" = false,
): InventoryReceiptLine[] {
  const region = !!regionMode;
  const header = receiptSourceHeader(original);
  if (!canMapReceiptRows(header, mapping, region))
    throw new Error(region ? "품명 열을 지정하세요." : "품명 열을 지정하고 원문 연번을 유지하거나 수량 열을 지정하세요.");
  const ordinal = ordinalColumn(header, mapping);
  const assigned = mapping.filter(Boolean);
  if (new Set(assigned).size !== assigned.length) throw new Error("같은 항목은 한 열에만 지정하세요.");
  if (!indices.length || indices.length > inventoryReceiptLimits.rows || new Set(indices).size !== indices.length)
    throw new Error("검수표에 넣을 품목을 1~100행 선택하세요.");
  const selected = indices.map(index => {
    const row = table.rows[index], raw = original.rows[index];
    if (!raw || !row || sourceRowIsProtected(raw, header, mapping) || sourceRowIsProtected(row, header, mapping))
      throw new Error("제목·거래 정보·합계 행은 제외하고 품목 행을 선택하세요.");
    if (!row.cells[mapping.indexOf("name")]?.trim()) throw new Error(row.row + "행의 품명을 확인하세요.");
    // A typed correction replaces only its own low-confidence source cell.
    const uncertainCells = row.uncertainCells?.filter(column => row.cells[column] === raw.cells[column]);
    const corrected = { ...row, uncertainCells };
    if (!region && !mapping.includes("quantity") && !readableOrdinal(corrected, ordinal))
      throw new Error(row.row + "행의 연번을 원본에서 확인하세요.");
    return corrected;
  });
  // Use the same currency, quantity, formula and source checks as ordinary spreadsheet evidence.
  const supporting = receiptSupportingHeaders(header);
  const headers = mapping.map((field, index) => {
    if (!field) return supporting[index] ?? "";
    const label = header?.cells[index] ?? "";
    return inventoryEvidenceColumn(label) === field ? label : sourceFieldNames[field];
  });
  const inputRows = selected.map(row => ({ ...row, cells: row.cells.map((text, index) => headers[index] ? text : "") }));
  const read = parseInventoryEvidenceTables([{ sheet: table.sheet, rows: [{ row: 1, cells: headers }, ...inputRows] }],
    { filename, format: region ? "receipt" : "table", selectedNameColumn: region });
  if (read.lines.length !== selected.length) throw new Error("선택한 행을 모두 읽지 못했습니다. 열과 행을 다시 확인하세요.");
  read.lines.forEach((line, position) => {
    line.acquisitionDate ||= date;
    const raw = original.rows[indices[position]];
    if (region && raw.region && line.evidence) line.evidence.source.region = raw.region;
    // Only an explicit Apply can carry an uncertain title into the editable
    // grid. Its warning and unconfirmed status stay active until review.
    const title = mapping.indexOf("name");
    const cell = !raw.continuationRows?.length && raw.uncertainRegions?.[title];
    const area = cell || raw.region;
    if (regionMode === true && area && !line.name && line.evidence?.unconfirmedFields?.includes("name") &&
        selected[position].uncertainCells?.includes(title) && !raw.formulaCells?.[title] && isProductTitle(raw.cells[title] ?? "")) {
      line.name = probeText("name", raw.cells[title]);
      if (line.name) line.cellSources = { name: { region: area, raw: raw.cells[title], weak: true,
        ambiguous: !cell && raw.cells.filter(value => value.trim()).length > 1 } };
    }
    line.raw = raw.cells.map((value, index) => raw.uncertainCells?.includes(index) ? "" : value)
      .filter((_, index) => mapping[index]).join("\t");
  });
  return read.lines;
}

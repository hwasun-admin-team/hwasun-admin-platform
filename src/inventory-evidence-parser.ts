import { isPosFooter, parseReceiptText } from "./receipt-parser";
import { isPosTaxSummary, isReceiptPaymentSection, overlappingReceiptWarning, posPromotionAmount, readPosTaxAmounts, type PosTaxAmounts } from "./receipt-pos-sections";
import { isolatedPosInitial, numberedPosTable } from "./inventory-numbered-pos";
import type { ReceiptTitleRead } from "./operations-types";
import { inventoryPackageName, splitInventoryPrintedTitle } from "./inventory-package-name";
import {
  adaptReceiptDraft, InventoryReceiptItemLimitError, inventoryCategorySuggestion, inventoryReceiptLimits, inventorySheetImportHeadings,
  type InventoryDocumentEvidence, type InventoryEvidenceSource,
  type InventoryLineEvidence, type InventoryReceiptLine, type InventoryReceiptPreview, type InventoryReceiptUnconfirmedField,
} from "./inventory-receipt";

export type InventoryEvidenceTableRow = {
  row: number;
  cells: string[];
  page?: number;
  /** Local geometry of a row in a selected region, retained across column remapping. */
  region?: InventoryEvidenceSource["region"];
  uncertainRegions?: Record<number, InventoryEvidenceSource["region"]>;
  /** A printed sequence number is distinct from the visual row and product code. */
  printedNumber?: string;
  continuationRows?: number[];
  /** The printed POS line containing the paired figures. */
  numberedValuesRow?: number;
  /** A legible short item name may also look like a register code. */
  nameRoleNeedsReview?: true;
  visualLine?: { baseline: number; height: number };
  /** Column indices containing low-confidence OCR words in this row. */
  uncertainCells?: number[];
  /** Optional isolated word reread suggestions; cells retain the first OCR text. */
  rereadCells?: Record<number, string>;
  /** Columns for which the isolated crop verified every uncertain word. */
  verifiedRereads?: number[];
  /** A recognized register detail line whose preceding product name could not be read. */
  unreadableName?: true;
  /** Formula text is data only. The reader leaves its ordinary cell empty. */
  formulaCells?: Record<number, { expression: string; cachedValue: string }>;
};
export type InventoryEvidenceTable = { sheet: string; rows: InventoryEvidenceTableRow[]; headerRow?: number };
export class InventoryColumnReviewNeeded extends Error {}
export class InventoryPosBoundaryError extends Error {}
export type InventoryEvidenceContext = {
  filename?: string;
  page?: number;
  format?: InventoryDocumentEvidence["format"];
  /** Only a user-selected item area can supply an explicit name-only column. */
  selectedNameColumn?: boolean;
};

type Column = keyof typeof inventorySheetImportHeadings | "ordinal" | "name" | "spec" | "unit" | "quantity" | "unitPrice" | "supply" | "tax" | "date" | "vendor" | "reference";
const headers: Record<Column, string[]> = {
  ...inventorySheetImportHeadings,
  code: [...inventorySheetImportHeadings.code, "번호"],
  ordinal: ["연번", "순번", "no", "no."],
  name: ["품명및규격", "품명/규격", "품명(규격)", "품명·규격", "품명", "상품명", "물품명", "제품명", "품목명", "메뉴명", "상품명옵션", "상품명(옵션)", "상품명및옵션", "물품명및규격", "제품명및규격", "품목명및규격", "name", "item", "product", "description"],
  spec: ["규격", "물품규격", "옵션", "spec", "specification"],
  unit: ["단위", "unit"],
  quantity: ["수량", "주문수량", "구매수량", "개수", "물품개수", "qty", "quantity"],
  unitPrice: ["단가", "판매단가", "공급단가", "단가(원)", "unitprice", "unitprice(krw)", "price"],
  amount: [...inventorySheetImportHeadings.amount, "거래액(vat포함원화)", "거래액(vat포함)", "거래액(원)"],
  supply: ["공급가액", "공급금액", "공급가", "supplyamount"],
  tax: ["세액", "부가세", "부가가치세", "vat", "tax"],
  date: ["거래일시", "거래일자", "거래일", "구매일자", "구매일", "주문일자", "주문일", "입고일자", "입고일", "취득일자", "취득일", "작성일자", "작성일", "일자", "날짜", "date"],
  vendor: ["상호명", "거래처", "상호", "판매자", "공급처", "공급자상호", "공급자", "vendor", "supplier", "merchant"],
  reference: ["증빙번호", "영수증번호", "전표번호", "거래번호", "주문번호", "문서번호", "reference", "invoicenumber"],
};
const normalized = (value: string) => value.normalize("NFKC").replace(/[\s₩￦]/gu, "").toLowerCase().replace(/[：:]$/u, "");
export const inventoryEvidenceColumn = (value: string): Column | undefined => {
  const label = normalized(value), base = label.replace(/\((?:vat|부가세|부가가치세)(?:포함|별도|제외|included|excluded)(?:원화|원)?\)$/u, "");
  return (Object.keys(headers) as Column[]).find(key => headers[key].includes(label) || headers[key].includes(base));
};
const column = inventoryEvidenceColumn;
/** A printed sequence can anchor a product list even when there is no quantity column. */
export function isInventoryItemHeader(fields: readonly (Column | undefined)[]) {
  return fields.includes("name") && (fields.includes("quantity") || fields.includes("ordinal"));
}
const clean = (value: string) => value.trim();
const control = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const moneyMaximum = 10_000_000_000;
function money(value: string, discount = false): number | null {
  let text = value.trim().normalize("NFKC").replace(/^[₩￦]\s*/u, "").replace(/\s*원$/u, "").trim();
  if (discount) text = text.replace(/^[-−]\s*/u, "").replace(/^[₩￦]\s*/u, "");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(text)) return null;
  const n = Number(text.replace(/,/gu, ""));
  return Number.isSafeInteger(n) && n >= 0 && n <= moneyMaximum ? n : null;
}
function quantity(value: string): number | null {
  const text = value.trim().normalize("NFKC").replace(/\s*(?:개|권|장|세트|박스|봉|대|통|병)$/u, "");
  const n = money(text);
  return n !== null && n >= 1 && n <= 1_000_000 ? n : null;
}
function date(value: string): string {
  const m = value.trim().normalize("NFKC").match(/^(\d{4})(?:\s*[-./년]\s*|\s+)(\d{1,2})(?:\s*[-./월]\s*|\s+)(\d{1,2})(?:\s*일|\.?)(?:\s+\d\d?:\d\d(?::\d\d)?)?$/u);
  if (!m) return "";
  const result = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return result >= "1900-01-01" && result <= "2200-12-31" && Number.isFinite(Date.parse(result + "T00:00:00Z")) && new Date(result + "T00:00:00Z").toISOString().slice(0, 10) === result ? result : "";
}
const safeProduct = (a: number | null, b: number | null): number | null => a !== null && b !== null && Number.isSafeInteger(a * b) && a * b <= moneyMaximum ? a * b : null;
const distinctValue = <T>(values: Set<T>): T | null => values.size === 1 ? [...values][0] : null;
const add = (target: Set<string>, value: string, maximum: number) => { if (value.trim() && value.length <= maximum && !control.test(value)) target.add(value.trim()); };
const summaryKey = (value: string): "documentAmount" | "itemAmount" | "taxAmount" | "shippingAmount" | "discountAmount" | null => {
  const key = normalized(value).replace(/[()（）]/gu, "");
  if (/^(?:총거래액합계|상품금액합계|물품금액합계|상품합계|subtotal)$/u.test(key)) return "itemAmount";
  if (/^(?:실제총결제금액|총결제금액|결제금액|합계금액|합계액|금액|총금액|총액|총합계|합계|청구금액|grandtotal|total)$/u.test(key)) return "documentAmount";
  if (/^(?:배송비합계|배송비|배송료|운임|추가배송비|shipping|shippingfee)$/u.test(key)) return "shippingAmount";
  if (/^(?:할인금액|할인액|총할인(?:금액|액)?|할인|discount)$/u.test(key)) return "discountAmount";
  if (/^(?:부가세|부가가치세|세액|세액합계|vat|tax)$/u.test(key)) return "taxAmount";
  return null;
};
/** OCR can place a summary caption and its sole amount inside the name column.
 * Require the entire printed row to have that shape so a product/model name and
 * its independent quantity or price are never swallowed as a summary. */
export function printedReceiptTotal(cells: readonly string[]): { key: "section" | "documentAmount" | "itemAmount"; amount: number } | null {
  const text = cells.map(cell => cell.trim()).filter(Boolean).join(" ").normalize("NFKC");
  const match = /^([^0-9₩￦:：=]{1,30}?)\s*[:：=]?\s*([₩￦]?\s*\d[\d,]*(?:\s*원)?)$/u.exec(text);
  if (!match) return null;
  const label = normalized(match[1]);
  const key = label === "소계" ? "section" : summaryKey(label);
  if (key !== "section" && key !== "documentAmount" && key !== "itemAmount") return null;
  const amount = money(match[2]);
  return amount === null ? null : { key, amount };
}
const isFooter = (value: string) => !!summaryKey(value) || !!summaryKey(value.match(/^([^:：]{1,40})\s*[:：]/u)?.[1] ?? "") || /^(?:공급가액합계|총수량|총수량합계|면세합계|과세합계|결제수단|승인번호|사업자등록번호|등록번호|대표자|전화번호|연락처|주소|배송지|수령인|구매자|공급받는자|합계수량)$/u.test(normalized(value));
export const isEvidenceFooterLabel = isFooter;
function source(row: InventoryEvidenceTableRow, table: InventoryEvidenceTable, context: InventoryEvidenceContext, printedNumber: string): InventoryEvidenceSource {
  return { ...(context.filename ? { filename: context.filename } : {}), ...(table.sheet ? { sheet: table.sheet } : {}),
    ...((row.page ?? context.page) ? { page: row.page ?? context.page } : {}), row: row.row,
    ...(printedNumber ? { printedNumber } : {}), ...(row.continuationRows?.length ? { continuationRows: row.continuationRows } : {}) };
}
function columnLetters(index: number) {
  let value = "";
  for (let n = index + 1; n; n = Math.floor((n - 1) / 26)) value = String.fromCharCode(65 + (n - 1) % 26) + value;
  return value;
}
function verifiedFormulaAmount(row: InventoryEvidenceTableRow, index: number, quantityIndex: number, priceIndex: number, product: number | null): number | null {
  const formula = row.formulaCells?.[index];
  if (!formula || product === null || quantityIndex < 0 || priceIndex < 0) return null;
  let expression = formula.expression.trim().replace(/^=/u, "").replace(/\s|\$/gu, "").toUpperCase();
  if (expression.startsWith("SUM(") && expression.endsWith(")")) expression = expression.slice(4, -1);
  const q = columnLetters(quantityIndex) + row.row, p = columnLetters(priceIndex) + row.row;
  return (expression === `${q}*${p}` || expression === `${p}*${q}`) && money(formula.cachedValue) === product ? product : null;
}

/** Complete bounded tables, never the truncated foundation thumbnail preview. */
export function validateEvidenceSource(tables: readonly InventoryEvidenceTable[]) {
  if (!Array.isArray(tables) || !tables.length || tables.length > 10) throw new Error("입고 자료는 한 번에 1~10개 시트까지 읽을 수 있습니다.");
  let cells = 0, bytes = 0, rows = 0;
  for (const table of tables as readonly InventoryEvidenceTable[]) {
    if (!table || typeof table.sheet !== "string" || table.sheet.length > 200 || !Array.isArray(table.rows)) throw new Error("입고 표의 시트 구성을 확인하세요.");
    for (const row of table.rows) {
      if (!Number.isSafeInteger(row.row) || row.row < 1 || !Array.isArray(row.cells) || row.cells.length > 40) throw new Error("입고 표의 행·열 구성을 확인하세요.");
      if (++rows > 1000 || (cells += row.cells.length) > 20000) throw new Error("입고 표는 1,000행·20,000셀 이내로 나누어 준비하세요.");
      for (const value of row.cells) {
        if (typeof value !== "string" || value.length > inventoryReceiptLimits.cell || control.test(value)) throw new Error("입고 표에 너무 긴 셀이나 지원하지 않는 제어 문자가 있습니다.");
        bytes += new TextEncoder().encode(value).byteLength;
        if (bytes > inventoryReceiptLimits.bytes) throw new Error("입고 표의 문자 내용은 512KB 이내로 나누어 준비하세요.");
      }
    }
  }
}
export const inventoryProposalNotice = "자동으로 읽은 값은 입고 전 제안입니다. 원본의 물품·수량·규격·단위·날짜·금액을 확인하고 수정하세요.";

export function parseInventoryEvidenceTables(tables: readonly InventoryEvidenceTable[], context: InventoryEvidenceContext = {}): InventoryReceiptPreview {
  validateEvidenceSource(tables);
  const supplierTable = (tables as readonly InventoryEvidenceTable[]).some((table: InventoryEvidenceTable) => table.rows.some((row: InventoryEvidenceTableRow) => row.cells.some((value: string, index: number) => index >= 2 && normalized(value) === "공급자")) &&
    table.rows.some((row: InventoryEvidenceTableRow) => { const fields = row.cells.map(column); return ["code", "name", "spec", "unit", "quantity", "unitPrice", "amount"].every(field => fields.includes(field as Column)); }));
  const format = context.format && context.format !== "table" ? context.format : supplierTable || /바로존|barozon/iu.test(context.filename ?? "") ? "barozon" : "table";
  const warnings = new Set<string>([inventoryProposalNotice]);
  const vendors = new Set<string>(), references = new Set<string>(), dates = new Set<string>();
  const totals = Object.fromEntries(["documentAmount", "itemAmount", "taxAmount", "shippingAmount", "discountAmount"].map(key => [key, new Set<number>()])) as Record<"documentAmount" | "itemAmount" | "taxAmount" | "shippingAmount" | "discountAmount", Set<number>>;
  const output: InventoryReceiptLine[] = [];
  let arithmeticMismatch = false;
  const unknownTotals = new Set<keyof typeof totals>();
  const metadata = (row: InventoryEvidenceTableRow, tableColumns: (Column | undefined)[] | null = null) => {
    const confirmed = row.cells.map((cell, index) => row.uncertainCells?.includes(index) ? "" : cell);
    confirmed.forEach((cell, index) => {
      const key = column(cell);
      const nextIndex = row.cells.findIndex((value, i) => i > index && !!value.trim());
      const next = confirmed[nextIndex] ?? "";
      const colon = cell.match(/^([^:：]{1,30})\s*[:：]\s*(.+)$/u);
      const label = colon ? column(colon[1]) : key, value = colon?.[2] ?? next;
      if (label === "date") { const parsed = date(value); if (parsed) dates.add(parsed); }
      if (label === "reference") add(references, value, 160);
      if (label === "vendor") {
        // The supplied statement places supplier C4/D4 beside receiver A5/B5.
        if (normalized(colon?.[1] ?? cell) !== "상호" || (format === "barozon" ? index >= 2 : index === 0)) add(vendors, value, 200);
      }
      const totalKey = summaryKey(colon?.[1] ?? cell);
      if (totalKey) {
        const amountIndex = tableColumns?.indexOf("amount") ?? -1;
        // A fee printed as a table line has quantity/price before its amount.
        // Bare two-cell document summaries keep their adjacent amount instead.
        const quantityIndex = tableColumns?.indexOf("quantity") ?? -1, priceIndex = tableColumns?.indexOf("unitPrice") ?? -1;
        const hasAmountCell = !colon && amountIndex >= 0 && (row.cells[amountIndex]?.trim() || row.formulaCells?.[amountIndex]);
        let amount = hasAmountCell ? money(confirmed[amountIndex] ?? "", totalKey === "discountAmount") : money(value, totalKey === "discountAmount");
        if (!colon && amountIndex >= 0 && row.formulaCells?.[amountIndex]) amount = verifiedFormulaAmount(row, amountIndex, quantityIndex, priceIndex, safeProduct(quantity(row.cells[quantityIndex] ?? ""), money(row.cells[priceIndex] ?? "")));
        if (!hasAmountCell && !colon && amountIndex >= 0 && row.cells.length > amountIndex && quantity(row.cells[quantityIndex] ?? "") !== null && money(row.cells[priceIndex] ?? "") !== null) amount = null;
        if (amount !== null) totals[totalKey].add(amount);
        else { unknownTotals.add(totalKey); warnings.add("비용·합계 행의 미확인 금액이나 수식은 수량 값으로 대체하지 않았습니다."); }
      }
    });
  };
  for (const table of tables as readonly InventoryEvidenceTable[]) {
    let columns: (Column | undefined)[] | null = null;
    let combinedName = false, suspectAmountIndex = -1;
    let headerBasis: InventoryLineEvidence["amountBasis"] = "unspecified";
    for (const row of table.rows) {
      const candidate = row.cells.map(column);
      if (isInventoryItemHeader(candidate) || context.selectedNameColumn && row === table.rows[0] && candidate.includes("name")) {
        const recognized = candidate.filter((v): v is Column => !!v);
        if (new Set(recognized).size !== recognized.length) throw new InventoryColumnReviewNeeded("같은 뜻의 입고 열 제목이 중복되어 위치를 확정할 수 없습니다.");
        columns = candidate;
        combinedName = !columns.includes("spec") && /규격/u.test(row.cells[candidate.indexOf("name")]);
        // OCR sometimes reads spaced 금 액 as "= 액". Require an explicit
        // printed amount and an independent arithmetic match for each row.
        suspectAmountIndex = format === "receipt" && !columns.includes("amount") && !columns.includes("supply")
          && !columns.includes("tax") && /^(?:=+)?액$/u.test(normalized(row.cells.at(-1) ?? "")) ? columns.length - 1 : -1;
        const amountLabel = normalized(row.cells[candidate.indexOf("amount")] ?? "");
        headerBasis = /(?:vat|부가세|부가가치세)(?:포함|included)/u.test(amountLabel) ? "tax-included" : /(?:vat|부가세|부가가치세)(?:별도|제외|excluded)/u.test(amountLabel) ? "tax-excluded" : "unspecified";
        if (headerBasis === "tax-included") warnings.add("원문 거래액은 부가세 포함 금액입니다. 별도의 부가세를 임의로 더하지 않습니다.");
        continue;
      }
      const first = row.cells.find(value => value.trim()) ?? "";
      const total = printedReceiptTotal(row.cells);
      if (total && !Object.keys(row.formulaCells ?? {}).length) {
        const reliable = !row.uncertainCells?.some(index => !!row.cells[index]?.trim());
        // A section subtotal cannot certify that the whole document reconciles.
        if (total.key !== "section" && reliable) totals[total.key].add(total.amount);
        if (!reliable) warnings.add("흐린 합계 금액을 대조에 사용하지 않았습니다. 원본에서 확인하세요.");
        continue;
      }
      if (!columns || isFooter(first)) { metadata(row, columns); continue; }
      const uncertain = (field: Column) => row.uncertainCells?.includes(columns!.indexOf(field)) === true;
      const observed = (field: Column) => row.cells[columns!.indexOf(field)] ?? "";
      const get = (field: Column) => uncertain(field) ? "" : observed(field);
      const nameCell = get("name").replace(/\s*\n\s*/gu, " ").trim();
      // Only a printed physical measure or standard paper size at the end of a
      // combined field is unambiguous. Other options stay attached to the name.
      const split = combinedName ? nameCell.match(/^(.+?)\s+((?:[AB][0-8]|\d+(?:[.,]\d+)?(?:\s*[×xX]\s*\d+(?:[.,]\d+)?){0,2}\s*(?:mm|cm|m|km|mg|g|kg|ml|l|㎜|㎝|㎖)))$/iu) : null;
      const name = split?.[1] ?? nameCell, spec = split?.[2] ?? get("spec").trim();
      if (isFooter(name)) { metadata(row, columns); continue; }
      if (/^(?:작성자|담당자|수령인|주소|연락처|대표자)(?:\s|[:：])/u.test(name)) continue;
      const q = row.formulaCells?.[columns.indexOf("quantity")] ? null : quantity(get("quantity"));
      let price = row.formulaCells?.[columns.indexOf("unitPrice")] ? null : money(get("unitPrice"));
      let amount = money(get("amount")), supply = money(get("supply"));
      const tax = money(get("tax")), lineWarnings: string[] = [];
      const ordinal = (get("ordinal").trim() || row.printedNumber || "").normalize("NFKC");
      const printedNumber = /^\d{1,8}[.)]?$/u.test(ordinal) ? ordinal.replace(/[.)]$/u, "") : "";
      // Without a quantity column only a numbered line can establish a product.
      // Unnumbered headings, footnotes and contact details stay in the source.
      if (!context.selectedNameColumn && !columns.includes("quantity") && !printedNumber) {
        if (!name || !uncertain("ordinal")) continue;
        lineWarnings.push("연번을 읽지 못했습니다. 원문 행과 물품명을 대조하세요.");
      }
      const code = get("code").trim();
      const numericAnchor = q !== null && (price !== null || amount !== null || supply !== null);
      const identifiedRow = (printedNumber || code) && ["quantity", "unitPrice", "amount", "supply", "spec", "unit"].some(field => !!observed(field as Column).trim());
      if (!name && !observed("name").trim() && !row.unreadableName && !numericAnchor && !identifiedRow) {
        metadata(row, columns); continue;
      }
      const unconfirmedFields: InventoryReceiptUnconfirmedField[] = [];
      if (!name) unconfirmedFields.push("name");
      if (uncertain("spec")) unconfirmedFields.push("spec");
      if (uncertain("unit")) unconfirmedFields.push("unit");
      if (!name || row.nameRoleNeedsReview || row.rereadCells?.[columns.indexOf("name")] || combinedName && /\s\d+$/u.test(nameCell)) lineWarnings.push("품명 글자 확인 필요. 원본에서 품명과 규격을 대조하세요.");
      if (uncertain("spec") || row.rereadCells?.[columns.indexOf("spec")]) lineWarnings.push("규격 글자 확인 필요. 원본에 인쇄된 규격과 대조하세요.");
      if (row.rereadCells) lineWarnings.push("품명·규격의 흐린 글자를 다시 읽었습니다. 원문 표와 확인하세요.");
      const product = safeProduct(q, price);
      if (suspectAmountIndex >= 0 && product !== null && product > 0 && !row.formulaCells?.[suspectAmountIndex] && !row.uncertainCells?.includes(suspectAmountIndex)) {
        if (money(row.cells[suspectAmountIndex] ?? "") === product) {
          amount = product;
          lineWarnings.push("금액 열 제목이 흐려 인쇄된 숫자를 수량×단가와 대조했습니다. 원본에서 금액 열을 확인하세요.");
        }
      }
      for (const [field, amountValue] of [["amount", amount], ["supply", supply]] as const) {
        const index = columns.indexOf(field);
        if (index >= 0 && row.formulaCells?.[index]) {
          const verified = verifiedFormulaAmount(row, index, columns.indexOf("quantity"), columns.indexOf("unitPrice"), product);
          if (field === "amount") amount = verified; else supply = verified;
          lineWarnings.push(verified === null ? "금액 수식은 실행하지 않았으며 값을 확정하지 못했습니다." : "금액 수식을 실행하지 않고 원문 단가×수량과 일치하는 저장값만 대조했습니다.");
        }
      }
      if (row.formulaCells?.[columns.indexOf("quantity")] || row.formulaCells?.[columns.indexOf("unitPrice")]) lineWarnings.push("수량·단가 수식은 실행하지 않습니다. 원본과 대조해 직접 입력하세요.");
      let basis: InventoryLineEvidence["amountBasis"] = headerBasis;
      if (amount === null && supply !== null && !uncertain("amount") && (format !== "receipt" || !columns.includes("amount"))) { amount = supply; basis = "tax-excluded"; if (tax !== null && Number.isSafeInteger(supply + tax) && supply + tax <= moneyMaximum) { amount += tax; basis = "tax-included"; lineWarnings.push("원문의 공급가액과 세액을 더해 거래액을 계산했습니다."); } }
      let priceSource: InventoryLineEvidence["unitPriceSource"] = price === null ? "missing" : "explicit";
      if (price === null && !uncertain("unitPrice") && !observed("unitPrice").trim() && !row.formulaCells?.[columns.indexOf("unitPrice")]
          && (format !== "receipt" || !columns.includes("unitPrice")) && q !== null && amount !== null && amount % q === 0) {
        price = amount / q; priceSource = "derived"; lineWarnings.push("단가는 원문 거래액÷수량으로 계산한 제안입니다.");
      }
      if (product !== null && amount !== null && product !== amount && product !== supply) { arithmeticMismatch = true; lineWarnings.push("원문 단가×수량과 거래액이 다릅니다. 할인·세금과 금액을 확인하세요."); }
      if (q === null && columns.includes("quantity")) { unconfirmedFields.push("quantity"); lineWarnings.push("수량이 미확인입니다. 묶음 규격을 주문 수량으로 추정하지 않습니다."); }
      if (price === null && columns.includes("unitPrice")) unconfirmedFields.push("unitPrice");
      if (price === null && q !== null && amount !== null && amount % q !== 0) {
        lineWarnings.push("단가가 미확인입니다. 나누어떨어지지 않는 금액을 반올림하지 않습니다.");
      } else if (price === null && columns.includes("unitPrice")) {
        lineWarnings.push("단가가 미확인입니다. 확인한 단가만 입력하세요.");
      }
      if (amount === null && (columns.includes("amount") || columns.includes("supply") || suspectAmountIndex >= 0)) { unconfirmedFields.push("lineAmount"); lineWarnings.push("금액이 미확인입니다. 원본의 금액을 확인하세요."); }
      const lineDate = date(get("date")); if (lineDate) dates.add(lineDate);
      const category = get("category").trim(), suggestion = category ? { value: category, source: "explicit" as const, reason: "원문의 분류 열" } : inventoryCategorySuggestion(name);
      const location = get("location").trim();
      const raw = [get("date"), code, name, spec, get("unit"), q === null ? "" : get("quantity"), price === null ? "" : get("unitPrice"), amount === null ? "" : String(amount), location, category].join("\t").trimEnd();
      output.push({ category: suggestion.value, categorySource: suggestion.source, categoryReason: suggestion.reason, name: inventoryPackageName(name, spec), spec, unit: get("unit").trim(), quantity: q, unitPrice: price, acquisitionDate: lineDate, raw,
        ...(location ? { location } : {}),
        evidence: { source: source(row, table, context, printedNumber), ...(code ? { productCode: code } : {}),
          ...(unconfirmedFields.length ? { unconfirmedFields } : {}),
          lineAmount: amount, supplyAmount: supply, taxAmount: tax, amountBasis: basis, unitPriceSource: priceSource, warnings: lineWarnings } });
      if (get("vendor")) add(vendors, get("vendor"), 200);
      if (get("reference")) add(references, get("reference"), 160);
      if (output.length > inventoryReceiptLimits.rows) throw new InventoryReceiptItemLimitError("입고 품목은 한 번에 100행까지 검수합니다. 문서를 나누어 등록하세요. 일부 행만 잘라 가져오지 않습니다.");
    }
  }
  if (!output.length) throw new InventoryColumnReviewNeeded("명세서의 상품명·수량 열과 품목 행을 확인하지 못했습니다. 표 범위와 원본을 확인하세요.");
  const documentDate = distinctValue(dates) ?? "";
  if (!documentDate) warnings.add(dates.size > 1 ? "거래 날짜가 여러 개입니다. 날짜별로 나누어 입고하고 각 행의 원본 날짜를 확인하세요." : "원본의 거래 날짜를 확인하지 못했습니다. 오늘 날짜나 발급일로 대체하지 않습니다.");
  for (const line of output) { if (!line.acquisitionDate) line.acquisitionDate = documentDate; for (const warning of line.evidence?.warnings ?? []) warnings.add(warning); }
  if (vendors.size > 1) warnings.add("공급처 표기가 여러 개입니다. 공급자와 공급받는 자를 대조해 거래처를 입력하세요.");
  if (references.size > 1) warnings.add("증빙번호가 여러 개입니다. 문서별로 나누어 확인하세요.");
  for (const values of Object.values(totals)) if (values.size > 1) warnings.add("서로 다른 문서 합계 표기가 있습니다. 자동으로 합치지 않았습니다.");
  const sum = output.every(line => line.evidence?.lineAmount != null) ? output.reduce((n, line) => n + (line.evidence?.lineAmount ?? 0), 0) : null;
  const itemAmount = sum !== null && Number.isSafeInteger(sum) ? sum : null;
  const originalItems = distinctValue(totals.itemAmount), documentAmount = distinctValue(totals.documentAmount);
  const shipping = distinctValue(totals.shippingAmount), discount = distinctValue(totals.discountAmount), tax = distinctValue(totals.taxAmount);
  const included = output.every(line => line.evidence?.amountBasis === "tax-included");
  const unknownCharge = ["shippingAmount", "discountAmount"].some(key => unknownTotals.has(key as keyof typeof totals) && totals[key as keyof typeof totals].size === 0);
  const expected = itemAmount === null || unknownCharge ? null : itemAmount + (shipping ?? 0) - (discount ?? 0) + (!included && output.every(line => line.evidence?.amountBasis === "tax-excluded") ? tax ?? 0 : 0);
  const mismatch = arithmeticMismatch || originalItems !== null && itemAmount !== null && originalItems !== itemAmount || documentAmount !== null && expected !== null && documentAmount !== expected;
  const reconciliation = mismatch ? "mismatch" : documentAmount !== null && expected !== null && !Object.values(totals).some(v => v.size > 1) ? "matched" : "unavailable";
  if (mismatch) warnings.add("품목 거래액과 문서 합계가 일치하지 않습니다. 배송비·할인·세액과 빠진 행을 검수하세요.");
  if (shipping !== null || discount !== null) warnings.add("배송비·할인은 문서 금액 대조에만 사용하며 입고 품목으로 추가하거나 단가에 임의로 반영하지 않습니다.");
  const evidence: InventoryDocumentEvidence = { format, documentAmount, itemAmount, taxAmount: tax, shippingAmount: shipping, discountAmount: discount, reconciliation, warnings: [...warnings] };
  const vendor = distinctValue(vendors) ?? "", reference = distinctValue(references) ?? "";
  const rawText = [documentDate && `거래일자\t${documentDate}`, vendor && `거래처\t${vendor}`, reference && `증빙번호\t${reference}`, ...output.map(line => line.raw)].filter(Boolean).join("\n");
  return { date: documentDate, vendor, reference, lines: output, rawText, warnings: [...warnings], evidence };
}

export function delimitedEvidenceRows(text: string, delimiter = ","): InventoryEvidenceTableRow[] {
  const rows: InventoryEvidenceTableRow[] = [];
  let cells: string[] = [], cell = "", quoted = false, closed = false;
  const addCell = () => { cells.push(cell.trim()); cell = ""; closed = false; if (cells.length > 40) throw new Error("입고 표는 40열 이내로 준비하세요."); };
  const addRow = () => { addCell(); rows.push({ row: rows.length + 1, cells }); cells = []; if (rows.length > 1000) throw new Error("입고 표는 1,000행 이내로 준비하세요."); };
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (character === '"') { quoted = false; closed = true; }
      else cell += character;
    } else if (character === '"') {
      if (closed || cell.trim()) throw new Error("CSV 따옴표 위치를 확인하세요.");
      cell = ""; quoted = true;
    } else if (character === delimiter) addCell();
    else if (character === "\n" || character === "\r") { addRow(); if (character === "\r" && text[index + 1] === "\n") index++; }
    else {
      if (closed && character.trim()) throw new Error("CSV 닫힌 따옴표 뒤의 열 구분을 확인하세요.");
      if (!closed) cell += character;
    }
    if (cell.length > inventoryReceiptLimits.cell) throw new Error("입고 표의 셀은 2,000자 이내로 준비하세요.");
  }
  if (quoted) throw new Error("CSV 닫히지 않은 따옴표를 확인하세요.");
  if (cell || cells.length || closed) addRow();
  return rows;
}

type PosHeading = { fields: Column[]; unlabelledAmount: boolean };
function posHeading(value: string, imageOcr = false): PosHeading | null {
  // An OCR glyph after the Korean name heading can be split into short Latin
  // fragments. Accept them only before two explicit numeric column labels.
  const heading = imageOcr ? value.replace(
    /^(품명|상품명|물품명|제품명|품목명)[\p{P}\p{S}]{1,3}[A-Za-z]{1,3}(?:\s+[A-Za-z]{1,3})?\s+(?=(?:단가\s+수량|수량\s+단가)(?:\s|$))/u, "$1 ",
  ) : value;
  const words = heading.split(/\s+/u).filter(token => !/^[\p{P}\p{S}]+$/u.test(token))
    .map(token => token.replace(/^[._=|]+|[._=|]+$/gu, "")).filter(Boolean);
  const fields = words.map(column);
  if (fields[0] !== "name" || !fields.includes("quantity") || !fields.includes("unitPrice")) return null;
  if (fields.some(field => field && !["name", "quantity", "unitPrice", "amount"].includes(field))) return null;
  const known = fields.filter((field): field is Column => field !== undefined);
  if (new Set(known).size !== known.length) return null;
  const unknown = fields.indexOf(undefined);
  if (unknown >= 0 && (unknown !== fields.length - 1 || known.includes("amount"))) return null;
  return { fields: known.slice(1), unlabelledAmount: unknown >= 0 };
}

function joinedPosHeadings(line: string) {
  const words = line.trim().split(/\s+/u);
  if (words.length < 4 || column(words[0]) !== "name") return false;
  const fields = words.map(column);
  return fields.filter(field => field === "name").length > 1
    && fields.includes("quantity") && fields.includes("unitPrice");
}

/** PDF text layers and POS clipboard exports can have collapsing boundaries
 * or a second horizontal fiscal header below the product block. */
export function hasLoosePosColumns(text: string): boolean {
  const lines = text.split(/\r?\n/u);
  if (lines.some(joinedPosHeadings)) return true;
  if (lines.some(isPosTaxSummary) && lines.some(line => posHeading(line.trim().normalize("NFKC")))) return true;
  const header = lines.find(line => !line.includes("\t") && posHeading(line.trim().normalize("NFKC")));
  if (!header) return false;
  const cleanColumns = header.trim().split(/ {2,}/u).map(column);
  return !cleanColumns.includes("quantity") || !cleanColumns.includes("unitPrice")
    || cleanColumns.includes(undefined) || lines.some(line => /\d,\s+\d|\d (?:[_|] )?\d/u.test(line));
}

export const posReviewWarning = "품목 영역에 열을 구분하지 못한 줄이 있습니다. 원본에서 한 전표의 품목 영역만 선택해 누락·중복을 확인하세요.";
const posNumber = /^(?:[₩￦]?\d[\d,]*(?:원|개|권|장|세트|박스|봉|대|통|병)?)$/u;
const posPrivate = /^(?:수령인|수신인|수취인|받는\s*분|구매자|구매인|주문자|배송지|배송\s*주소|공급\s*받는\s*자|전화(?:번호)?|연락처|휴대전화|주소|대표자|이메일|신용카드|카드번호|승인번호|가맹점번호)(?:\s*[:：]\s*|\s+)/iu;

/** Convert only a headed POS item block to the same evidence model as a statement. */
export function parsePosEvidence(input: string, context: InventoryEvidenceContext, imageOcr: boolean): InventoryReceiptPreview | null {
  const lines = input.replace(/\r\n?/gu, "\n").split("\n").map(raw => raw.normalize("NFKC").trim()
    .replace(/(\d),\s+(?=\d{3}(?:\D|$))/gu, "$1,").replace(/(?:^|\s)[_|]+(?=\s|$)/gu, " ").trim());
  if (lines.some(joinedPosHeadings)) throw new InventoryColumnReviewNeeded(overlappingReceiptWarning);
  if (!lines.some(value => posHeading(value, imageOcr))) return null;
  const rows: InventoryEvidenceTableRow[] = [];
  const headingRow = ["품명", "수량", "단가", "금액", "단위"];
  const discounts: InventoryEvidenceTableRow[] = [];
  let lastProductRow = 0, hasDiscountTotal = false, inPayment = false, possibleCopy = false;
  let fiscal: PosTaxAmounts | null | undefined;
  let heading: PosHeading | null = null;
  let pendingName = "", pendingRow = 0, unclear = false, seenHeading = false;
  for (const [index, line] of lines.entries()) {
    if (!line) continue;
    const row = index + 1, nextHeading = posHeading(line, imageOcr);
    if (nextHeading) {
      // A new item block after the totals or card section may be a receipt copy.
      if (lastProductRow && !heading) { possibleCopy = true; break; }
      if (pendingName) unclear = true;
      heading = nextHeading; seenHeading = true; rows.push({ row, cells: headingRow }); pendingName = ""; continue;
    }
    if (!seenHeading) {
      // A receipt can contain a buyer address, card number or approval code.
      // Only take identified transaction fields from the preamble.
      const label = line.match(/^([^:：]{1,15})\s*[:：]\s*(.+)$/u);
      if (label && ["date", "vendor", "reference"].includes(column(label[1]) ?? "")) rows.push({ row, cells: [label[1], label[2]] });
      else if (date(line)) rows.push({ row, cells: ["거래일자", line] });
      continue;
    }
    if (isReceiptPaymentSection(line)) { inPayment = true; heading = null; pendingName = ""; }
    if (inPayment) continue;
    if (isPosTaxSummary(line)) {
      heading = null; pendingName = "";
      const summary = readPosTaxAmounts(lines, index, token => money(token));
      if (!summary) {
        fiscal = null; unclear = true;
      } else {
        const { order, supply, tax } = summary.amounts;
        if (fiscal === undefined) fiscal = summary.amounts;
        else if (fiscal?.order !== order || fiscal.supply !== supply || fiscal.tax !== tax) { fiscal = null; unclear = true; }
        rows.push({ row: summary.row, cells: ["부가세", String(tax)] });
      }
      continue;
    }
    // Promotions between menu lines do not end the item block. Prefer a
    // separately printed total discount when present, instead of counting both.
    const promotion = posPromotionAmount(line);
    if (promotion && (heading || /D\s*\/\s*C|%/iu.test(line))) {
      discounts.push({ row, cells: ["할인금액", promotion] });
      pendingName = ""; continue;
    }
    const summary = line.match(/^([^\d:：=₩￦-]{1,30})\s*[:：=]?\s*([-−]?[₩￦]?\d[\d,]*(?:\s*원)?)$/u);
    if (summary && normalized(summary[1]) === "소계") {
      if (pendingName) unclear = true;
      pendingName = ""; continue;
    }
    const summaryType = summary && summaryKey(summary[1]);
    if (summary && summaryType) {
      if (pendingName) unclear = true;
      if (summaryType === "discountAmount") hasDiscountTotal = true;
      rows.push({ row, cells: [summary[1].trim(), summary[2]] });
      heading = null; pendingName = ""; continue;
    }
    // A neighbouring copy or another monetary column may follow this number.
    // The label alone cannot identify which amount was actually charged.
    const mixedTotal = line.match(/^([^\d:：=₩￦−-]{1,30})[\s:：=]+[-−]?[₩￦]?\d[\d,]*(?:\s*원)?\s+\S/u);
    if (mixedTotal && summaryKey(mixedTotal[1])) {
      unclear = true; heading = null; pendingName = ""; continue;
    }
    if (isPosFooter(line) || posPrivate.test(line)) {
      if (pendingName) unclear = true;
      heading = null; pendingName = ""; continue;
    }
    if (!heading || /^[-–—=._*|\s]+$/u.test(line)) continue;
    let parts = line.split(/\s+/u);
    const numericCount = heading.fields.length + Number(heading.unlabelledAmount);
    const numbers = parts.slice(-numericCount);
    if (numbers.length !== numericCount || !numbers.every(token => posNumber.test(token))) {
      // A single wrapped name is safe to join only with a complete numeric row
      // immediately below it. Do not append unrecognised fragments to other names.
      if (pendingName || /\d/u.test(line)) unclear = true;
      pendingName = /\p{L}/u.test(line) && !/\d/u.test(line) ? line : "";
      pendingRow = row; continue;
    }
    parts = parts.slice(0, -numericCount);
    // A complete price/quantity/amount triple followed by another name in
    // the same visual row is evidence of adjacent slips, not part of a name.
    if (parts.some((word, i) => {
      if (i < 1 || i + 3 >= parts.length || !/\p{L}/u.test(parts[i + 3])) return false;
      const first = money(word), second = money(parts[i + 1]), third = money(parts[i + 2]);
      return first !== null && second !== null && third !== null && first * second === third;
    })) { possibleCopy = true; pendingName = ""; continue; }
    // A broken thousands separator must not become part of the product name.
    const lastNameToken = parts[parts.length - 1] ?? "";
    if (/^[-₩￦]?[\d,.]+$/u.test(lastNameToken)) { unclear = true; pendingName = ""; continue; }
    const name = parts.join(" ") || (pendingRow === row - 1 ? pendingName : "");
    const sourceRow = parts.length ? row : pendingRow;
    if (pendingName && parts.length) unclear = true;
    pendingName = "";
    if (!/\p{L}/u.test(name) || isPosFooter(name) || posPrivate.test(name)) { unclear = true; continue; }
    const data = Object.fromEntries(heading.fields.map((key, i) => [key, numbers[i]]));
    const expected = safeProduct(quantity(data.quantity ?? ""), money(data.unitPrice ?? ""));
    let amount = data.amount ?? "";
    if (heading.unlabelledAmount) {
      const trailing = numbers[numbers.length - 1];
      if (expected !== null && money(trailing) === expected) amount = trailing;
      else unclear = true;
    }
    const unit = data.quantity?.match(/(?:개|권|장|세트|박스|봉|대|통|병)$/u)?.[0] ?? "";
    rows.push({ row: sourceRow, cells: [name, data.quantity ?? "", data.unitPrice ?? "", amount, unit] });
    lastProductRow = row;
  }
  if (!hasDiscountTotal && discounts.length) {
    if (discounts.length === 1 && discounts[0].row > lastProductRow) rows.push(discounts[0]);
    else unclear = true;
  }
  if (possibleCopy && !lastProductRow) throw new InventoryColumnReviewNeeded(overlappingReceiptWarning);
  if (unclear && !lastProductRow) throw new InventoryPosBoundaryError("품목 줄의 열 경계를 확인하지 못했습니다. 원본에서 한 전표의 품명·수량·금액 열만 선택해 다시 읽으세요.");
  const preview = parseInventoryEvidenceTables([{ sheet: "", rows }], context);
  const evidence = preview.evidence!;
  if (fiscal !== undefined) {
    evidence.orderAmount = fiscal?.order ?? null;
    evidence.supplyAmount = fiscal?.supply ?? null;
    if (!fiscal) {
      if (evidence.reconciliation === "matched") evidence.reconciliation = "unavailable";
    } else if (fiscal.order !== fiscal.supply + fiscal.tax || (evidence.documentAmount !== null && fiscal.order !== evidence.documentAmount)) {
      evidence.reconciliation = "mismatch";
      const warning = "주문합계·공급가·부가세와 결제 합계의 대조값이 다릅니다. 추가 비용이나 누락된 금액을 확인하세요.";
      preview.warnings.push(warning); evidence.warnings.push(warning);
    }
  }
  if (possibleCopy) {
    if (evidence.reconciliation === "matched") evidence.reconciliation = "unavailable";
    preview.warnings.push(overlappingReceiptWarning); evidence.warnings.push(overlappingReceiptWarning);
  }
  if (possibleCopy || unclear || pendingName) {
    preview.warnings.push(posReviewWarning);
    preview.evidence?.warnings.push(posReviewWarning);
  }
  return preview;
}

export type ReceiptPosWeakCells = {
  numbers: readonly number[]; possibleName: boolean; figures?: import("./operations-types").ReceiptPosFigure[];
};

export function parseNumberedInventoryReceipt(text: string, context: InventoryEvidenceContext = {}, titleReads?: ReceiptTitleRead[],
  weakCellsAtRow?: (printedRow: number) => ReceiptPosWeakCells): InventoryReceiptPreview | null {
  const table = numberedPosTable(text);
  if (!table) return null;
  const readings = new Map(titleReads?.map(read => [read.row, read]));
  if (readings.size) {
    for (const row of table.itemRows) {
      const read = readings.get(row.row);
      if (!read || !row.cells[5] || !row.cells[0] || row.unreadableName) continue;
      if (read.candidate) {
        const { name, spec } = splitInventoryPrintedTitle(read.candidate);
        row.cells[0] = name;
        row.cells[1] = spec;
        row.rereadCells = { 0: name };
      }
      if (read.uncertain && !read.candidate) row.uncertainCells = row.cells[1] ? [0, 1] : [0];
    }
  }
  const columnOrder = table.priceFirst ? [3, 2, 4] : [2, 3, 4];
  for (const row of table.itemRows) {
    // Both orders produce the same total. With no printed heading, the
    // numbered row and amount cannot tell quantity and unit price apart.
    const weak = table.unheaded ? [2, 3] : [];
    // An OCR page may have lost the matching title box. Still require the
    // original before accepting a lone initial. Direct text has no OCR callback.
    if (weakCellsAtRow && isolatedPosInitial(row)) weak.push(0);
    const original = row.numberedValuesRow ? weakCellsAtRow?.(row.numberedValuesRow) : undefined;
    if (original) {
      weak.push(...original.numbers.map(index => columnOrder[index]));
      for (const cell of original.figures ?? []) {
        const column = columnOrder[cell.index];
        if (cell.row !== row.row || cell.code !== row.cells[5] || cell.text !== row.cells[column]) continue;
        const value = cell.corroborated;
        if (!table.unheaded && column !== 2 && value && /^[1-9]\d{0,2}(?:,\d{3})+$/u.test(value) &&
            value === cell.text.replaceAll(".", ",")) {
          row.cells[column] = value;
          if (weak.includes(column)) weak.splice(weak.indexOf(column), 1);
        } else if (cell.text.includes(".")) weak.push(column);
      }
      if (row.nameRoleNeedsReview && original.possibleName) weak.push(0);
    }
    if (weak.length) row.uncertainCells = [...new Set([...(row.uncertainCells ?? []), ...weak])];
  }
  const preview = parseInventoryEvidenceTables([{ sheet: "", rows: table.rows }], { ...context, format: "receipt" });
  const evidence = preview.evidence!;
  const { supplyAmount, exemptAmount, taxAmount } = table.fiscal;
  evidence.supplyAmount = distinctValue(supplyAmount);
  evidence.exemptAmount = distinctValue(exemptAmount);
  evidence.taxAmount = distinctValue(taxAmount);
  const warnings: string[] = [];
  if (table.unclear) warnings.push(posReviewWarning);
  preview.lines.forEach((line, index) => {
    if (weakCellsAtRow && line.evidence?.source.printedNumber && line.evidence.productCode &&
        !line.spec && /^[가-힣]$/u.test(line.name)) {
      line.evidence.warnings.push("품명 글자 확인 필요. 한 글자 품명을 원본과 대조하세요.");
    }
    const shape = weakCellsAtRow && line.evidence?.source.printedNumber && line.evidence.productCode &&
      readings.get(line.evidence.source.row)?.shape;
    if (shape) line.evidence?.warnings.push(shape === "narrowLatin"
      ? "품명 글자 확인 필요. 글자 한 칸에서 영문 두 글자가 읽혔습니다."
      : shape === "overlap" ? "품명 글자 확인 필요. 글자 영역이 겹칩니다."
      : "품명 글자 확인 필요. 글자 묶음이 불규칙합니다.");
    if (table.unheaded) line.evidence?.warnings.push("수량·단가 열 순서 확인 필요. 열 제목이 없어 원본에서 수량과 단가의 위치를 대조하세요.");
    if (/\(\s*\d+\s*\)$/u.test(line.spec)) {
      const warning = `${index + 1}행 규격의 괄호 숫자에 묶음 표시가 있는지 원본과 대조하세요.`;
      warnings.push(warning);
      line.evidence?.warnings.push(warning);
    }
  });
  const ambiguous = Object.values(table.fiscal).some(values => values.size > 1);
  if (ambiguous) {
    evidence.reconciliation = "unavailable";
    warnings.push("세금 소계에 서로 다른 원문 값이 있습니다. 과세·부가세·면세 금액을 확인하세요.");
  } else if (evidence.documentAmount !== null && evidence.supplyAmount !== null && evidence.taxAmount !== null &&
      evidence.supplyAmount + evidence.taxAmount + (evidence.exemptAmount ?? 0) !== evidence.documentAmount) {
    evidence.reconciliation = "mismatch";
    warnings.push("과세금액·부가세·면세금액의 합과 전표 총액을 대조하세요.");
  }
  preview.warnings.push(...warnings);
  evidence.warnings.push(...warnings);
  return preview;
}

/** OCR remains a proposal; only recognized item data is retained in its raw summary. */
export function parseInventoryEvidenceText(text: string, context: InventoryEvidenceContext = {}): InventoryReceiptPreview {
  if (typeof text !== "string" || new TextEncoder().encode(text).byteLength > inventoryReceiptLimits.bytes || control.test(text)) throw new Error("인식 문자는 512KB 이내의 일반 텍스트로 준비하세요.");
  const input = text.replace(/^\uFEFF/u, "");
  if (context.format !== "table") {
    const numbered = parseNumberedInventoryReceipt(input, context);
    if (numbered) return numbered;
  }
  if (context.format === "receipt" || !context.format && hasLoosePosColumns(input)) {
    const pos = parsePosEvidence(input, { ...context, format: "receipt" }, context.format === "receipt");
    if (pos) return pos;
  }
  const csv = input.includes(",") && input.split(/\r?\n/u).some(line => line.includes(",") &&
    isInventoryItemHeader(line.split(",").map(cell => column(cell.trim().replace(/^"|"$/gu, "")))));
  const rows = csv ? delimitedEvidenceRows(input) : input.replace(/\r\n?/gu, "\n").split("\n").map((line, index) => ({ row: index + 1, cells: line.includes("\t") ? line.split("\t").map(clean) : line.trim().split(/ {2,}/u).map(clean) }));
  if (rows.some(row => isInventoryItemHeader(row.cells.map(column)))) return parseInventoryEvidenceTables([{ sheet: "", rows }], context);
  const privateLabel = /^(?:수령인|수신인|수취인|받는\s*분|구매자|구매인|주문자|배송지|배송\s*주소|공급\s*받는\s*자|연락처|휴대전화|전화번호|이메일|recipient|buyer|ship\s*to|shipping\s*address)(?:\s*[:：]\s*|\s+)/iu;
  // Header fields may end in a telephone or street number. They are not
  // item/quantity lines, and must not be copied into the normalized raw summary.
  // A clearly counted product such as "배송지 라벨 2개 3000" stays reviewable.
  const original = text.replace(/\r\n?/gu, "\n").split("\n").map((raw, index) => ({ raw, row: index + 1 }));
  const privacyFiltered = original.filter(({ raw }) => !privateLabel.test(raw.trim()) || !/[:：]/u.test(raw) && /\d+\s*(?:개|권|장|세트|박스|봉|대|통|병)(?:\s|$)/u.test(raw));
  let probableItems = false, footerReached = false;
  const filtered = context.format === "receipt" ? privacyFiltered.filter(({ raw }) => {
    // Unheaded OCR can still expose names for review. Stop at the payment
    // section so a misread card approval or tax line cannot become a product.
    if (footerReached) return false;
    const compact = normalized(raw);
    if (probableItems && isReceiptPaymentSection(raw)) { footerReached = true; return false; }
    if (probableItems && isPosFooter(raw) && /(?:합계|할인|결제|부가세|승인번호|카드정보|카드번호|거스름돈|d\/c)/iu.test(compact)) {
      footerReached = true; return false;
    }
    if (!isPosFooter(raw) && /\p{L}.*\s+\d[\d,]*(?:원|개|권|장|세트|박스|봉|대|통|병)?\s*$/u.test(raw)) probableItems = true;
    return true;
  }) : privacyFiltered;
  const draft = adaptReceiptDraft(parseReceiptText(filtered.map(line => line.raw).join("\n")));
  if (!draft.lines.length) throw new InventoryColumnReviewNeeded("영수증의 품목 행을 확인하지 못했습니다. 품목표를 다시 읽거나 다른 증빙을 확인하세요.");
  let lastSource = -1;
  for (const [index, line] of draft.lines.entries()) {
    const sourceIndex = filtered.findIndex((value, sourceIndex) => sourceIndex > lastSource && value.raw.trim().normalize("NFKC") === line.raw.trim().normalize("NFKC"));
    const originalRow = sourceIndex >= 0 ? filtered[sourceIndex].row : index + 1;
    if (sourceIndex >= 0) lastSource = sourceIndex;
    line.raw = [line.name, line.spec, line.unit, line.quantity ?? "", line.unitPrice ?? ""].join("\t");
    line.evidence = { source: { ...(context.filename ? { filename: context.filename } : {}), ...(context.page ? { page: context.page } : {}), row: originalRow }, lineAmount: null, supplyAmount: null, taxAmount: null, amountBasis: "unspecified", unitPriceSource: line.unitPrice === null ? "missing" : "derived", warnings: ["영수증 인식 제안입니다. 금액과 단가의 의미를 원본에서 확인하세요."] };
  }
  if (privacyFiltered.length !== original.length) draft.warnings.push("수령인·구매자·배송지 등 개인정보 머리글은 품목 후보와 인식 요약에서 제외했습니다.");
  draft.rawText = [draft.date && `거래일자\t${draft.date}`, draft.vendor && `거래처\t${draft.vendor}`, draft.reference && `증빙번호\t${draft.reference}`, ...draft.lines.map(line => line.raw)].filter(Boolean).join("\n");
  draft.evidence = { format: context.format ?? "receipt", documentAmount: null, itemAmount: null, taxAmount: null, shippingAmount: null, discountAmount: null, reconciliation: "unavailable", warnings: [...draft.warnings] };
  return draft;
}

import type { InventoryEvidenceTable } from "./inventory-evidence-parser";
import type { ReceiptDraft } from "./operations-types";
import { inventoryPackageName } from "./inventory-package-name";

export const inventoryReceiptLimits = { bytes: 512 * 1024, rows: 100, columns: 20, cell: 2000 } as const;

/** Only standalone freight captions are fees. Keep products such as 택배용 박스. */
export function isReceiptShipping(name: string) {
  const key = name.normalize("NFKC").replace(/[\s()[\]]/gu, "");
  return /^(?:(?:기본|추가|일반|별도|선불|착불|도서산간|제주)?(?:배송비|배송료|택배비|택배료|운송비|운송료|운임|운임비|배달비|배달료|화물비|화물운임)(?:합계|선불|착불)?|shipping(?:fee|cost|charge)?|delivery(?:fee|charge)|freight)(?:[:=]?[₩￦]?\d[\d,]*원?)?$/iu.test(key);
}

/** Defaults belong to the stock receipt, never to the printed evidence. */
export const receiptQuantity = (value: string) => value.trim() || "1";
export const receiptStockLines = <T extends { name: string }>(lines: readonly T[]) =>
  lines.filter(line => !isReceiptShipping(line.name));

/** Preserve visibly invalid numeric input for correction instead of treating it as a blank. */
export function invalidReceiptQuantity(raw: string) {
  const text = raw.trim().normalize("NFKC").replace(/\s*(?:개|권|장|세트|박스|봉|대|통|병)$/u, "");
  if (!/^[−-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/u.test(text)) return;
  const value = text.replace(/,/gu, "").replace("−", "-");
  return /^\d+$/u.test(value) && Number(value) >= 1 && Number(value) <= 1_000_000 ? undefined : value;
}
/** Source grids may exceed the number of items permitted in one intake. */
export class InventoryReceiptItemLimitError extends Error {}
export type InventoryCategorySource = "explicit" | "suggested" | "missing";
export type InventoryCategoryProposal = { value: string; source: InventoryCategorySource; reason: string };
export type InventoryEvidenceSource = {
  region?: import("./receipt-image").ReceiptImageRegion;
  filename?: string; sheet?: string; page?: number; row: number;
  printedNumber?: string;
  continuationRows?: number[];
};
export type InventoryReceiptUnconfirmedField = "name" | "spec" | "unit" | "quantity" | "unitPrice" | "lineAmount";
/** Original financial facts remain separate from the editable inventory proposal. */
export type InventoryLineEvidence = {
  source: InventoryEvidenceSource;
  productCode?: string;
  unconfirmedFields?: InventoryReceiptUnconfirmedField[];
  lineAmount: number | null;
  supplyAmount: number | null;
  taxAmount: number | null;
  amountBasis: "tax-included" | "tax-excluded" | "unspecified";
  unitPriceSource: "explicit" | "derived" | "missing";
  warnings: string[];
};
export type InventoryDocumentEvidence = {
  format: "coupang" | "barozon" | "table" | "receipt";
  documentAmount: number | null;
  orderAmount?: number | null;
  supplyAmount?: number | null;
  exemptAmount?: number | null;
  itemAmount: number | null;
  taxAmount: number | null;
  shippingAmount: number | null;
  discountAmount: number | null;
  reconciliation: "matched" | "mismatch" | "unavailable";
  warnings: string[];
};
export type ReceiptProbeField = "name" | "spec" | "quantity" | "unit" | "unitPrice" | "amount" | "ordinal";
export type ReceiptCellSources = Partial<Record<ReceiptProbeField, {
  pdfReads?: import("./receipt-inspection").ReceiptProbeReading["reads"]; pdfTitle?: string;
  header?: { region: import("./receipt-image").ReceiptImageRegion; raw: string };
  region: import("./receipt-image").ReceiptImageRegion; raw: string; otherReading?: string; otherWeak?: boolean; weak: boolean; ambiguous: boolean;
}>>;
export type InventoryReceiptLine = {
  /** Local-only crop geometry and original print, separate from all ledger facts. */
  cellSources?: ReceiptCellSources;
  category: string;
  categorySource: InventoryCategorySource;
  categoryReason: string;
  name: string;
  spec: string;
  location?: string;
  unit: string;
  /** Review only. A proposed default is distinct from a printed or confirmed unit. */
  unitSuggested?: boolean;
  quantity: number | null;
  invalidQuantity?: string;
  unitPrice: number | null;
  acquisitionDate: string;
  raw: string;
  evidence?: InventoryLineEvidence;
};
export type InventoryReceiptPreview = {
  /** Full source cells for local review only; never part of a stock command. */
  sourceTables?: InventoryEvidenceTable[];
  /** How the full original was read. Manual mappings and legacy previews may omit it. */
  sourceReading?: "spreadsheet" | "pdf-text" | "ocr";
  ocrReview?: string[];
  date: string;
  vendor: string;
  reference: string;
  lines: InventoryReceiptLine[];
  rawText: string;
  warnings: string[];
  evidence?: InventoryDocumentEvidence;
};
export type InventoryReceiptIssue = {
  /** Zero-based row; null identifies a document-wide issue. */
  row: number | null;
  field: "lines" | "date" | "expiresOn" | "vendor" | "reference" | "category" | "location" | "name" | "spec" | "unit" | "quantity" | "unitPrice";
  message: string;
};

const unsafeControl = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const clean = (text: string) => text.trim();
const normalHeader = (text: string) => text.normalize("NFKC").replace(/\s+/gu, "").toLocaleLowerCase("en-US");
export const inventorySheetImportHeadings = {
  code: ["고유번호", "물품고유번호", "상품코드", "품목코드", "코드", "productcode"],
  location: ["보관위치", "보관장소", "location"],
  category: ["구분(물품분류)", "물품분류", "구분", "카테고리", "분류", "category"],
  amount: ["금액", "금액(원)", "거래액", "합계금액", "상품금액", "구매금액", "amount", "total"],
};
type Column = keyof typeof inventorySheetImportHeadings | "name" | "spec" | "unit" | "quantity" | "unitPrice" | "date" | "vendor" | "reference";
const aliases: Record<Column, readonly string[]> = {
  ...inventorySheetImportHeadings,
  name: ["물품명", "품명", "상품명", "제품명", "품목명", "name", "item", "product"],
  spec: ["물품규격", "규격", "spec", "specification"],
  unit: ["단위", "unit"],
  quantity: ["물품개수", "개수", "수량", "quantity", "qty"],
  unitPrice: ["단가", "unitprice", "price"],
  date: ["취득일", "취득일자", "구매일", "구매일자", "입고일", "입고일자", "거래일", "거래일자", "일자", "날짜", "date", "acquisitiondate", "purchasedate"],
  vendor: ["거래처", "상호", "판매자", "공급처", "vendor", "supplier"],
  reference: ["참조번호", "증빙번호", "영수증번호", "거래번호", "reference"],
};
const headerColumn = (text: string): Column | undefined => {
  const key = normalHeader(text);
  return (Object.keys(aliases) as Column[]).find(column => aliases[column].includes(key));
};
const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/u.test(value)
  && value >= "1900-01-01" && value <= "2200-12-31"
  && Number.isFinite(Date.parse(value + "T00:00:00Z"))
  && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
function normalizeDate(value: string): string {
  const match = value.trim().normalize("NFKC").match(/^(\d{4})\s*(?:[-./]|년)\s*(\d{1,2})\s*(?:[-./]|월)\s*(\d{1,2})\s*(?:일)?$/u);
  if (!match) return "";
  const result = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  return validDate(result) ? result : "";
}
function numeric(value: string, minimum: number, maximum: number, currency = false): number | null {
  let text = value.trim().normalize("NFKC");
  if (currency) text = text.replace(/^[₩￦]/u, "").replace(/원$/u, "").trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(text)) return null;
  const result = Number(text.replace(/,/gu, ""));
  return Number.isSafeInteger(result) && result >= minimum && result <= maximum ? result : null;
}
const safeNumber = (value: number | null, minimum: number, maximum: number) => value !== null && Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : null;
function boundedRaw(text: string) {
  if (typeof text !== "string" || !text.trim() || unsafeControl.test(text) || new TextEncoder().encode(text).byteLength > inventoryReceiptLimits.bytes)
    throw new Error("입고 표·인식 원문은 512KB 이내의 일반 텍스트로 입력하세요.");
}

/** A category proposal is never a saved or authoritative classification. */
export function inventoryCategorySuggestion(name: string, raw = ""): InventoryCategoryProposal {
  const explicit = raw.match(/(?:^|[\n|;])\s*(?:구분|카테고리|분류)\s*[:：]\s*([^\n|;\t]{1,80})\s*(?=$|[\n|;])/u)?.[1]?.trim();
  if (explicit) return { value: explicit, source: "explicit", reason: "원문의 구분 표기" };
  const rules: { category: string; pattern: RegExp }[] = [
    { category: "문구·사무용품", pattern: /볼펜|연필|노트|사인펜|파일철|복사용지|지우개/u },
    { category: "위생·청소용품", pattern: /세제|비누|소독제|휴지|물티슈/u },
    { category: "전기·전자용품", pattern: /배터리|건전지|멀티탭|충전기/u },
  ];
  const boundedName = String(name).slice(0, inventoryReceiptLimits.cell);
  for (const rule of rules) {
    const keyword = boundedName.match(rule.pattern)?.[0];
    if (keyword) return { value: rule.category, source: "suggested", reason: `물품명 ‘${keyword}’에 따른 분류 제안 · 직접 확인` };
  }
  return { value: "", source: "missing", reason: "구분을 원본과 대조해 입력하세요." };
}

function lineProposal(input: Omit<InventoryReceiptLine, "category" | "categorySource" | "categoryReason">, explicitCategory = "", globalCategory = ""): InventoryReceiptLine {
  const proposal = explicitCategory.trim()
    ? { value: explicitCategory.trim(), source: "explicit" as const, reason: "원문의 구분 열" }
    : globalCategory ? { value: globalCategory, source: "explicit" as const, reason: "원문의 공통 구분 표기" }
      : inventoryCategorySuggestion(input.name, input.raw);
  return { ...input, name: inventoryPackageName(input.name, input.spec), category: proposal.value, categorySource: proposal.source, categoryReason: proposal.reason };
}

function warningsFor(lines: InventoryReceiptLine[], existing: readonly string[] = []): string[] {
  const warnings = new Set(existing);
  warnings.add("자동 분류·인식은 입고 전 제안입니다. 원본과 대조하고 필요한 값을 수정한 뒤 확정하세요.");
  if (lines.some(line => line.categorySource === "suggested")) warnings.add("물품명 규칙으로 제안한 구분이 있습니다. 기관의 분류 기준으로 확인·수정하세요.");
  if (lines.some(line => !line.category)) warnings.add("구분을 확인하지 못한 행은 비워 두었습니다.");
  if (lines.some(line => line.quantity === null)) warnings.add("수량이 없거나 유효한 정수가 아닌 행은 비워 두었습니다.");
  if (lines.some(line => line.unitPrice === null)) warnings.add("확인되지 않은 단가는 미입력 상태입니다. 0원으로 추정하지 않습니다.");
  if (lines.some(line => !line.acquisitionDate)) warnings.add("취득일을 확인하지 못한 행은 비워 두었습니다. 오늘 날짜로 추정하지 않습니다.");
  if (new Set(lines.map(line => line.acquisitionDate).filter(Boolean)).size > 1) warnings.add("취득일이 다른 행은 날짜별로 나누어 입고하세요.");
  return [...warnings];
}

/** Preserve the browser OCR result; enrich only editable, visibly labelled proposals. */
export function adaptReceiptDraft(draft: ReceiptDraft): InventoryReceiptPreview {
  boundedRaw(draft.rawText);
  if (!Array.isArray(draft.lines)) throw new Error("입고 품목의 행 구성을 확인하세요.");
  if (draft.lines.length > inventoryReceiptLimits.rows)
    throw new InventoryReceiptItemLimitError("입고 품목은 한 번에 100행까지 확인할 수 있습니다. 문서를 나누어 등록하세요.");
  const date = normalizeDate(draft.date);
  const categories = new Map<string, string>();
  let columns: (Column | undefined)[] | null = null;
  let globalCategory = "";
  for (const raw of draft.rawText.replace(/\r\n?/gu, "\n").split("\n")) {
    const direct = raw.trim().match(/^(?:구분|카테고리|분류)\s*[:：]\s*([^\t|;]{1,80})$/u);
    if (direct) globalCategory = direct[1].trim();
    const cells = raw.includes("\t") ? raw.split("\t").map(clean) : raw.split(/ {2,}/u).map(clean);
    const headers = cells.map(headerColumn);
    if (headers.includes("name") && headers.includes("category")) { columns = headers; continue; }
    if (columns && cells.length === columns.length) {
      const index = columns.indexOf("category");
      if (index >= 0 && cells[index]) categories.set(raw.trim().normalize("NFKC"), cells[index]);
    }
  }
  const lines = draft.lines.map(line => lineProposal({
    name: line.name, spec: line.spec, unit: line.unit,
    quantity: safeNumber(line.quantity, 1, 1_000_000), invalidQuantity: invalidReceiptQuantity(String(line.quantity ?? "")),
    unitPrice: safeNumber(line.unitPrice, 0, 10_000_000_000),
    acquisitionDate: date, raw: line.raw,
  }, categories.get(line.raw.trim().normalize("NFKC")), globalCategory));
  return { date, vendor: draft.vendor, reference: draft.reference, lines, rawText: draft.rawText, warnings: warningsFor(lines, draft.warnings) };
}

type SheetRow = { cells: string[]; raw: string; row: number };
export function sheetDelimiter(text: string): "," | "\t" {
  let quoted = false, comma = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') { if (quoted && text[index + 1] === '"') index++; else quoted = !quoted; }
    else if (!quoted && character === "\t") return "\t";
    else if (!quoted && character === ",") comma = true;
    else if (!quoted && comma && (character === "\n" || character === "\r")) break;
  }
  return ",";
}
function sheetRows(text: string): SheetRow[] {
  const delimiter = sheetDelimiter(text), result: SheetRow[] = [];
  let cells: string[] = [], cell = "", quoted = false, closed = false, rowStart = 0;
  let sourceRow = 1;
  const pushCell = () => {
    if (cell.length > inventoryReceiptLimits.cell) throw new Error("입고 표의 각 셀은 2,000자 이내로 입력하세요.");
    cells.push(cell.trim()); cell = ""; closed = false;
    if (cells.length > inventoryReceiptLimits.columns) throw new Error("입고 표는 20열 이내로 입력하세요.");
  };
  const pushRow = (end: number) => {
    pushCell();
    const raw = text.slice(rowStart, end);
    if (cells.some(Boolean)) result.push({ cells, raw, row: sourceRow });
    sourceRow += raw.split(/\r\n?|\n/u).length;
    cells = [];
    if (result.length > inventoryReceiptLimits.rows + 1) throw new Error("입고 표는 열 제목을 제외하고 100행까지 입력할 수 있습니다.");
  };
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (character === '"') { quoted = false; closed = true; }
      else cell += character;
    } else if (character === '"') {
      if (closed || cell.trim()) throw new Error("따옴표로 묶인 표 형식을 확인하세요.");
      cell = ""; quoted = true;
    } else if (character === delimiter) pushCell();
    else if (character === "\n" || character === "\r") {
      pushRow(index);
      if (character === "\r" && text[index + 1] === "\n") index++;
      rowStart = index + 1;
    } else {
      if (closed && character.trim()) throw new Error("닫힌 따옴표 뒤의 열 구분을 확인하세요.");
      if (!closed) cell += character;
    }
    if (cell.length > inventoryReceiptLimits.cell) throw new Error("입고 표의 각 셀은 2,000자 이내로 입력하세요.");
  }
  if (quoted) throw new Error("입고 표의 닫히지 않은 따옴표를 확인하세요.");
  if (cell || cells.length || closed) pushRow(text.length);
  return result;
}

/** Literal CSV/TSV import: formulas, HTML and URLs remain ordinary text. */
export function parseInventoryReceiptSheet(text: string): InventoryReceiptPreview {
  boundedRaw(text);
  const rows = sheetRows(text), header = rows.shift();
  if (!header) throw new Error("물품명·수량 등 열 제목과 입고 행을 입력하세요.");
  const columns = header.cells.map(headerColumn), recognized = columns.filter((value): value is Column => value !== undefined);
  if (!columns.includes("name") || !columns.includes("quantity")) throw new Error("물품명과 수량 열 제목을 포함한 표를 입력하세요.");
  if (new Set(recognized).size !== recognized.length) throw new Error("같은 뜻의 열 제목이 중복되었습니다. 사용할 열을 하나만 남기세요.");
  if (!rows.length) throw new Error("열 제목 아래에 입고 품목을 1~100행 입력하세요.");
  const vendors = new Set<string>(), references = new Set<string>();
  const get = (cells: string[], field: Column) => cells[columns.indexOf(field)] || "";
  const lines = rows.map(row => {
    if (row.cells.length !== header.cells.length) throw new Error("열 제목과 품목 행의 열 수가 다릅니다. 쉼표가 포함된 값은 따옴표로 묶으세요.");
    const vendor = get(row.cells, "vendor"), reference = get(row.cells, "reference");
    if (vendor) vendors.add(vendor); if (reference) references.add(reference);
    const location = get(row.cells, "location"), productCode = get(row.cells, "code");
    const unitPrice = numeric(get(row.cells, "unitPrice"), 0, 10_000_000_000, true);
    const evidence: InventoryLineEvidence | undefined = columns.includes("amount") || productCode ? {
      source: { row: row.row }, ...(productCode ? { productCode } : {}),
      lineAmount: numeric(get(row.cells, "amount"), 0, 10_000_000_000, true),
      supplyAmount: null, taxAmount: null, amountBasis: "unspecified",
      unitPriceSource: unitPrice === null ? "missing" : "explicit", warnings: [],
    } : undefined;
    return lineProposal({ name: get(row.cells, "name"), spec: get(row.cells, "spec"), unit: get(row.cells, "unit"),
      ...(location ? { location } : {}), ...(evidence ? { evidence } : {}),
      quantity: numeric(get(row.cells, "quantity"), 1, 1_000_000), invalidQuantity: invalidReceiptQuantity(get(row.cells, "quantity")), unitPrice,
      acquisitionDate: normalizeDate(get(row.cells, "date")), raw: row.raw,
    }, get(row.cells, "category"));
  });
  const dates = new Set(lines.map(line => line.acquisitionDate).filter(Boolean));
  const warnings = warningsFor(lines);
  if (vendors.size > 1) warnings.push("거래처가 다른 행은 거래처별로 나누어 입고하세요.");
  if (references.size > 1) warnings.push("증빙번호가 여러 개입니다. 등록할 증빙을 나누어 확인하세요.");
  return { date: dates.size === 1 ? [...dates][0] : "", vendor: vendors.size === 1 ? [...vendors][0] : "",
    reference: references.size === 1 ? [...references][0] : "", lines, rawText: text, warnings };
}

/** Validate reviewed values without mutating them or inventing missing source values. */
export function validateInventoryReceiptPreview(preview: InventoryReceiptPreview): InventoryReceiptIssue[] {
  const issues: InventoryReceiptIssue[] = [];
  const issue = (row: number | null, field: InventoryReceiptIssue["field"], message: string) => issues.push({ row, field, message });
  const textValid = (value: string, maximum: number, required = false) => typeof value === "string" && value.length <= maximum && !unsafeControl.test(value) && (!required || !!value.trim());
  if (!Array.isArray(preview.lines) || !preview.lines.length || preview.lines.length > inventoryReceiptLimits.rows) {
    issue(null, "lines", "입고할 품목은 1~100행이어야 합니다."); return issues;
  }
  if (!validDate(preview.date)) issue(null, "date", "취득일을 확인해 입력하세요.");
  if (!textValid(preview.vendor, 200)) issue(null, "vendor", "거래처는 200자 이내로 입력하세요.");
  if (!textValid(preview.reference, 160)) issue(null, "reference", "증빙번호는 160자 이내로 입력하세요.");
  preview.lines.forEach((line, row) => {
    if (!textValid(line.category, 80, true)) issue(row, "category", "구분을 80자 이내로 확인해 입력하세요.");
    if (!textValid(line.name, 200, true)) issue(row, "name", "물품명을 200자 이내로 확인해 입력하세요.");
    if (!textValid(line.spec, 200, false)) issue(row, "spec", "규격은 미입력 또는 200자 이내의 일반 텍스트로 입력하세요.");
    if (!textValid(line.location ?? "", 120)) issue(row, "location", "보관 위치는 120자 이내로 확인해 입력하세요.");
    if (!textValid(line.unit, 30, true)) issue(row, "unit", "수량의 단위를 확인해 입력하세요.");
    if (safeNumber(line.quantity, 1, 1_000_000) === null) issue(row, "quantity", "수량은 1~1,000,000의 정수로 확인해 입력하세요.");
    if (line.unitPrice !== null && safeNumber(line.unitPrice, 0, 10_000_000_000) === null) issue(row, "unitPrice", "단가는 미입력 또는 0~10,000,000,000의 정수여야 합니다.");
    const date = line.acquisitionDate || preview.date;
    if (!validDate(date)) issue(row, "date", "품목의 취득일을 확인해 입력하세요.");
    else if (validDate(preview.date) && date !== preview.date) issue(row, "date", "취득일이 다른 행은 날짜별로 나누어 입고하세요.");
  });
  return issues;
}

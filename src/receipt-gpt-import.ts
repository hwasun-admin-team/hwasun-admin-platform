import {
  delimitedEvidenceRows, inventoryEvidenceColumn, isEvidenceFooterLabel, parseInventoryEvidenceTables,
  printedReceiptTotal, type InventoryEvidenceTableRow,
} from "./inventory-evidence-parser";
import { inventoryReceiptLimits, type InventoryReceiptPreview } from "./inventory-receipt";
import { isPosFooter, isReceiptIdentityLine } from "./receipt-pos-sections";
import { assessReceiptPreview } from "./receipt-review-quality";

const headings = ["물품명", "규격", "수량", "단위", "단가", "금액"];
const fields = headings.map(inventoryEvidenceColumn);
const multiple = "한 번에 증빙 한 건의 품목표 하나만 붙여 넣으세요. 다른 표나 중복된 열 제목은 분리하세요.";
const missing = "물품명과 수량 열 제목이 있는 표를 붙여 넣으세요. 열은 탭이나 쉼표 또는 세로줄로 구분하세요.";
const problem = (row: number, hint: string) => new Error("붙여 넣은 표의 " + row + "행을 확인하세요. " + hint);
const blank = /^(?:[-–—?]+|미확인|확인\s*필요|미기재|판독\s*불가|알\s*수\s*없음|n\/a|null)$/iu;
const fence = /^(?:\x60{3,}|~{3,})[\w -]*$/u;
const prose = /^(?:[※＊#>]|참고|설명|주의|비고|출처|확인\s*사항|안내|참조|추가\s*정보)|(?:습니다|입니다|세요|해요|합니다|바랍니다|됩니다)[.!]?$/u;
const reviewNote = /^[-*#>\s]*(?:원본\s*(?:품목|대조|확인)|작성한\s*행|읽지\s*못한|판독\s*불가|확인\s*(?:필요|사항)|\d+\s*행\s*[:：·])/u;
const addressLabel = /^주소\s+(?=라벨|레이블|스티커|견출지)/u;
type Separator = "\t" | "," | "|";

function cellsFor(line: string, separator: Separator, row: number) {
  if (separator === "|") {
    const parts = line.trim().split(/(?<!\\)\|/u);
    if (parts[0] === "") parts.shift();
    if (parts.at(-1) === "") parts.pop();
    return parts.map(cell => cell.trim().replace(/\\\|/gu, "|").replace(/^(\*\*|__|\x60)(.+)\1$/u, "$2").trim());
  }
  if (separator === "\t" && !/(?:^|\t) *"/u.test(line)) return line.split("\t").map(cell => cell.trim());
  try { return delimitedEvidenceRows(line, separator)[0]?.cells ?? []; }
  catch { throw problem(row, "따옴표와 열 구분을 확인하고 각 품목을 한 줄에 입력하세요."); }
}

function headerAt(line: string, row: number) {
  const separator = line.includes("\t") ? "\t" : line.includes("|") ? "|" : ",";
  if (!line.includes(separator)) return;
  if (!/(?:수량|개수|quantity|qty)/iu.test(line.replace(/\s/gu, ""))) return;
  // Explanations can contain quotes and comma-formatted amounts. Require a
  // standalone product heading before treating those commas as CSV syntax.
  if (separator === "," && !line.split(",").some(cell => inventoryEvidenceColumn(cell.trim().replace(/^"|"$/gu, "")) === "name")) return;
  const columns = cellsFor(line, separator, row).map(inventoryEvidenceColumn);
  if (!columns.includes("name") || !columns.includes("quantity")) return;
  if (columns.some(key => !key || !fields.includes(key) && !["ordinal", "code", "date", "reference", "vendor"].includes(key))) {
    throw problem(row, "지원하는 열 제목은 물품명, 규격, 수량, 단위, 단가, 금액입니다.");
  }
  if (new Set(columns).size !== columns.length) throw problem(row, "중복된 열 제목을 하나만 남기세요.");
  return { separator: separator as Separator, columns };
}

function nonItem(label: string) {
  const key = label.normalize("NFKC").trim();
  if (isEvidenceFooterLabel(key) || isPosFooter(key)) return true;
  if (/^(?:소계|총계|세금|카드\s*승인\s*번호|주문\s*번호|증빙\s*번호|문서\s*번호|받는\s*분|배송\s*주소|수취인|이메일)(?:\s|[:：=#]|$)/u.test(key))
    return true;
  // A table and a roll of receipt paper can also be purchased items.
  return !/^(?:테이블|영수증\s*용지)(?:\s|$)/u.test(key) && isReceiptIdentityLine(key);
}

const flaggedColumns = { 수량: "quantity", 단위: "unit", 단가: "unitPrice", 금액: "lineAmount" } as const;
type GptField = typeof flaggedColumns[keyof typeof flaggedColumns];
export type GptNotice = { text: string; row: number | null; fields: GptField[] };
export type GptReview = { notices: GptNotice[]; checkedFor?: string };
export type GptPreview = InventoryReceiptPreview & { gptNotices?: GptNotice[] };

const caution = /불확실|확인\s*(?:이\s*)?필요|확인\s*(?:요망|부탁|바람)|모름|미상|미확인|불명|불분명|불일치|흐리|흐림|흐립|흐릿|희미|애매|모호|의심|누락|추정|판독|읽기\s*어려|(?:정확|확실)하지|(?:안\s*보|보이지\s*않)|근거가?\s*없|경고|주의|재확인|검토|바뀌|확인해|확인하|다시\s*확인|[?？]/u;
const summaryOnly = /^[-*#>\s]*(?:\d+[.)]\s*)?(?:원본과\s*대조할\s*부분|원본\s*품목(?:\s*수)?\s*[:：]?\s*\d+\s*행?[\s,.]*)$/u;
const marked = /^(?:[-*•※]\s*)?확인\s*필요\s*[|｜:：]/u;
const itemNumber = /^(?:(?:표|품목)\s*)?([1-9]\d{0,2})\s*(?:(?:번(?:째)?\s*)?행|번\s*품목)(?:의|에서)?\s*[:：·-]?\s*/u;
const amountNote = (text: string) => /^(?:총합계|총액|합계|소계|총계|결제\s*금액)/u.test(text) && caution.test(text);

const disputedField = /수량|단위|단가|금액|가격/u;
const rowReference = /\d\s*(?:번(?:째)?\s*)?행|\d\s*번\s*품목/u;
export const hasFieldCaution = (text: string) => disputedField.test(text) && (caution.test(text) || rowReference.test(text));
const personalLabel = /(?:카드\s*(?:번호|승인)|연락처|전화(?:번호)?|주소|수령인|담당자|구매자|대표자|주문자|수취인|이메일|사업자)(?:[\s:：=#]|$)/u;
const privacyError = "개인정보와 주의 문구를 구분하기 어렵습니다. 개인정보를 지우고 주의는 별도 줄에 남겨 주세요.";

// Identity and payment lines never become items. If they carry a field
// warning, preserve the review separately without echoing private labels.
function documentNote(text: string) {
  if (!hasFieldCaution(text)) return false;
  if (nonItem(text) && !/^(?:영수증|거래명세서|전표|거래일|발행일|구매일자|합계|총계|소계|총액|총합계|결제\s*금액)/u.test(text))
    throw new Error(privacyError);
  return true;
}

// Commas in a won amount or a row list, and bars around a field name,
// can be prose. Do not accept an arbitrary short CSV row as a warning.
function punctuatedNote(text: string) {
  if (!hasFieldCaution(text)) return false;
  return /^\d{1,3}행\s*\|\s*(?:단가|수량|금액|단위)\s*\|\s*확인\s*필요$/u.test(text) ||
    /^(?:단가|수량|금액|단위)\s*주의\s*[:：]\s*\d{1,3}(?:,\s*\d{1,3})+행[^,|\t]*$/u.test(text) ||
    itemNumber.test(text) && caution.test(text) && /,\s*\d{1,3}행/u.test(text) && !/[,|\t]/u.test(text.replace(/,\s*\d{1,3}행/gu, "")) ||
    itemNumber.test(text) && /\d{1,3}(?:,\d{3})+원/u.test(text) && !/[,|\t]/u.test(text.replace(/\d{1,3}(?:,\d{3})+원/gu, ""));
}

// Only the unique item position in the pasted table can identify a row.
// A page/line coordinate or a product name is not an item position.
function noticeFor(text: string, count: number): GptNotice {
  if (personalLabel.test(text) || /@|0\d{1,2}[- ]?\d{3,4}[- ]?\d{4}|(?:[\d*]{4}[- ]?){3}[\d*]{2,4}/u.test(text))
    throw new Error(privacyError);
  const unknown: GptNotice = { text, row: null, fields: [] };
  const normal = text.normalize("NFKC").replace(/["'“”‘’]/gu, "")
    .replace(/^[-*•※]\s*/u, "").replace(/^(?:확인\s*필요|주의|경고)\s*[:|]\s*/u, "")
    .replace(/^거래일\s*:\s*\d{4}-\d{2}-\d{2}\s*\/\s*/u, "")
    .replace(/^(\d{1,3}행)\s*\|\s*(단가|수량|금액|단위)\s*\|\s*확인\s*필요$/u, "$1 $2 확인 필요");
  const position = itemNumber.exec(normal);
  if (!position || Number(position[1]) > count || !caution.test(text)) return unknown;
  const rest = normal.slice(position[0].length);
  const framed = marked.test(text) && rest.startsWith("|");
  const parts = framed ? rest.split("|") : [];
  const group = framed ? parts[1].trim() : rest;
  const explanation = parts.slice(2).join("|");
  if (framed && (rowReference.test(explanation) && disputedField.test(explanation) ||
      /\d행\s*(?:도|역시)/u.test(explanation) ||
      explanation.match(/수량|단위|단가|금액|가격/gu)?.some(label => !group.includes(label)))) return unknown;
  // Reject mixed clauses and ranges, even when their first item is recognizable.
  if (rowReference.test(group) || /[~–]|(?:지만|반면|제외|확실하나)/u.test(group)) return unknown;
  const list = /^(?:수량|단위|단가|금액)(?:\s*(?:과|와|및|[·,\/ㆍ])\s*(?:수량|단위|단가|금액)){0,3}/u.exec(group);
  if (!list) return unknown;
  const reason = group.slice(list[0].length);
  if (framed ? reason : !caution.test(reason) || /수량|단위|단가|금액/u.test(reason)) return unknown;
  const labels = list[0].match(/수량|단위|단가|금액/gu) as (keyof typeof flaggedColumns)[];
  return { text, row: Number(position[1]), fields: [...new Set(labels.map(label => flaggedColumns[label]))] };
}

// Keep the original caution only in the open review. Withhold disputed values
// before amount reconciliation, category matching, and the draft are built.
function holdNotices(rows: InventoryEvidenceTableRow[], notes: string[], heldPrices: GptNotice[]) {
  const notices = notes.map(text => noticeFor(text, rows.length - 1));
  for (const held of heldPrices) {
    if (!notices.some(note => note.row === held.row && note.fields.includes("unitPrice"))) notices.push(held);
  }
  for (const { row, fields: disputed } of notices) {
    if (row === null) continue;
    const input = rows[row];
    for (const field of disputed) {
      const index = fields.indexOf(field === "lineAmount" ? "amount" : field);
      if (index < 0) continue;
      input.cells[index] = "";
      input.uncertainCells ??= [];
      if (!input.uncertainCells.includes(index)) input.uncertainCells.push(index);
    }
  }
  return notices;
}

/** Convert one pasted response, never a mixture of invoices or unrelated
 * prose. Only physical lines from the pasted table supply source row numbers. */
export function parseGptReceipt(text: string): GptPreview {
  return parseGptReceiptRows(text).preview;
}

/** Keep the distinction between an intentionally absent price and a figure
 * that failed validation. Both become null in the normal evidence preview. */
export function parseGptReceiptRows(text: string) {
  const missingPrices = new Set<number>();
  const heldPrices: GptNotice[] = [];
  if (!text?.trim()) throw new Error(missing);
  if (text.length > inventoryReceiptLimits.bytes || new TextEncoder().encode(text).length > inventoryReceiptLimits.bytes)
    throw new Error("붙여 넣을 표를 512KB 이내로 나누어 주세요.");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text))
    throw new Error("지원하지 않는 제어 문자가 있습니다. 일반 텍스트 표를 붙여 넣으세요.");
  const lines = text.replace(/^\uFEFF/u, "").split(/\r\n?|\n/u);
  if (lines.length > 1000) throw new Error("설명을 포함해 1,000줄 이내로 붙여 넣으세요.");
  const rows: InventoryEvidenceTableRow[] = [];
  const notes: string[] = [];
  const identities = new Map<string, string>();
  const track = (key: string, raw: string) => {
    const value = raw.trim().normalize("NFKC");
    if (!value || blank.test(value)) return;
    if (identities.has(key) && identities.get(key) !== value) throw new Error(multiple);
    identities.set(key, value);
  };
  let table: ReturnType<typeof headerAt>, ended = false;
  for (const [index, line] of lines.entries()) {
    const row = index + 1, trimmed = line.trim();
    if (!trimmed) { if (rows.length > 1) ended = true; continue; }
    if (fence.test(trimmed)) { if (table) ended = true; continue; }
    if (marked.test(trimmed) && !line.includes("\t")) {
      notes.push(trimmed);
      if (rows.length > 1) ended = true;
      continue;
    }
    const header = headerAt(line, row);
    if (header) {
      if (table) throw new Error(multiple);
      table = header;
      rows.push({ row, cells: headings });
      continue;
    }
    const marker = /^(?:#+ *)?(증빙|영수증|전표|거래명세서|주문) *(?:번호 *)?(?:[:：#=]|[\t,])? *([A-Z0-9][\w.-]*)$/iu.exec(trimmed);
    if (marker) { track("reference", marker[2]); continue; }
    if (!table) {
      if ((caution.test(trimmed) || hasFieldCaution(trimmed)) &&
          (!nonItem(trimmed) || documentNote(trimmed) || amountNote(trimmed))) notes.push(trimmed);
      continue;
    }
    const { columns, separator } = table;
    // Keep scanning for another header or receipt ID even after the closing
    // fence. Outside the table, punctuation in review notes is not CSV data.
    const csvNote = separator === "," && itemNumber.test(trimmed) && caution.test(trimmed) && !/,\s*[\d"]/u.test(trimmed);
    if (csvNote || punctuatedNote(trimmed) || !line.includes(separator) && (ended || prose.test(trimmed) || caution.test(trimmed) || hasFieldCaution(trimmed)) ||
        ended && (reviewNote.test(trimmed) || separator === "," && prose.test(trimmed))) {
      if (!summaryOnly.test(trimmed) && (!nonItem(trimmed) || documentNote(trimmed) || amountNote(trimmed) || itemNumber.test(trimmed))) notes.push(trimmed);
      if (rows.length > 1) ended = true;
      continue;
    }
    const cells = cellsFor(line, separator, row);
    if (!cells.some(Boolean)) continue;
    if (separator === "|" && cells.every(cell => /^:?-+:?$/u.test(cell))) {
      if (rows.length !== 1 || cells.length !== columns.length) throw problem(row, "표 구분선의 열 수를 확인하세요.");
      continue;
    }
    const name = cells[columns.indexOf("name")] ?? "";
    const first = cells.find(Boolean) ?? "";
    const label = name || first;
    const key = inventoryEvidenceColumn(first.split(/[:：]/u)[0]);
    if (key && ["date", "vendor", "reference"].includes(key)) {
      if (documentNote(trimmed)) notes.push(trimmed);
      track(key, first.split(/[:：]/u)[1] || cells[cells.indexOf(first) + 1] || "");
      continue;
    }
    if ((!addressLabel.test(label) && nonItem(label)) || printedReceiptTotal(cells)) {
      if (documentNote(trimmed) || amountNote(cells.filter(Boolean).join(" "))) notes.push(trimmed);
      if (/^(?:주소|수령인|연락처|담당자|대표자|구매자)\s+[\p{L}]/u.test(label) &&
          (["quantity", "unitPrice", "amount"] as const).some(field => /^\d[\d,]*$/u.test(cells[columns.indexOf(field)] ?? "")))
        throw problem(row, "개인정보와 물품명을 구분하기 어렵습니다. 개인정보를 지우고 물품명을 명확히 입력하세요.");
      if (rows.length > 1 && /^(?:총합계|총액|합계|총계|총결제금액)(?:[\d:：₩￦]|$)/u.test(label.replace(/\s/gu, ""))) ended = true;
      continue;
    }
    if (ended) throw new Error(multiple);
    if (cells.length !== columns.length) throw problem(row, separator === "\t"
      ? "열 수가 제목과 다릅니다. 탭으로 " + columns.length + "칸을 나누고, 마지막 칸까지 알 수 없는 값은 ‘미확인’으로 입력하세요."
      : "열 수가 제목과 다릅니다. 빈칸의 구분자를 유지하고 CSV의 쉼표가 있는 값은 따옴표로 묶으세요.");
    for (const field of ["reference", "vendor", "date"] as const) track(field, cells[columns.indexOf(field)] ?? "");
    const printed = fields.map(field => cells[columns.indexOf(field)] ?? "");
    const values = printed.map(value => blank.test(value) ? "" : value);
    if (!values[0]) throw problem(row, "물품명을 입력하세요.");
    if (values.some(value => /^[=+@]/u.test(value) || /[\t\r\n]/u.test(value))) throw problem(row, "수식 없이 원문 값만 입력하세요.");
    if (values[0].length > 200 || values[1].length > 200 || values[3].length > 30)
      throw problem(row, "물품명·규격은 각각 200자, 단위는 30자 이내로 입력하세요.");
    // Only an absent column or an explicit absence is evidence for division.
    // An empty cell may be a reader's instruction to withhold an uncertain price.
    const price = printed[4];
    if (!columns.includes("unitPrice") || price === "미기재") {
      if (!/[₩￦원]/u.test(printed[2])) missingPrices.add(row);
    } else if (!price || blank.test(price) || caution.test(price)) {
      const mark = /^(?:미확인(?:\s*\/\s*확인\s*필요)?|확인\s*필요|판독\s*불가)$/u.test(price)
        ? price : price ? "판독 불가" : "빈칸";
      heldPrices.push({ row: rows.length, fields: ["unitPrice"], text: "단가 ‘" + mark + "’ · 계산을 보류했습니다." });
      values[4] = "";
    }
    // A missing unit and an explicitly illegible one require different review.
    const unitHeld = printed[3] && !values[3] && printed[3] !== "미기재";
    rows.push({ row, cells: values, ...(unitHeld ? { uncertainCells: [3] } : {}) });
  }
  if (!table) throw new Error(missing);
  if (rows.length < 2) throw new Error("열 제목 아래에 입고할 품목을 한 행 이상 붙여 넣으세요.");
  // Keep explicit empty price and amount columns even for a two-column table.
  // Receipt mode then never infers a unit price from the extended amount.
  // The shared reader treats “주소 ” as the start of a private address.
  // Join only the recognised stationery term for parsing, then restore it.
  const notices = holdNotices(rows, notes, heldPrices);
  const inputs = rows.map(row => addressLabel.test(row.cells[0])
    ? { ...row, cells: [row.cells[0].replace(addressLabel, "주소"), ...row.cells.slice(1)] } : row);
  const preview: GptPreview = parseInventoryEvidenceTables([{ sheet: "", rows: inputs }], { format: "receipt" });
  if (notices.length) preview.gptNotices = notices;
  if (preview.lines.length !== rows.length - 1) throw new Error("일부 품목을 구분하지 못했습니다. 제목과 합계 행을 제외하고 표를 다시 확인하세요.");
  preview.lines.forEach((line, i) => {
    const source = rows[i + 1];
    if (line.evidence?.source.row !== source.row) throw problem(source.row, "원문 순서를 확인하세요.");
    // The ordinary inventory parser may append a pack size from the spec.
    line.name = source.cells[0];
    if (inputs[i + 1] !== source) line.raw = line.raw.replace(inputs[i + 1].cells[0], () => line.name);
  });
  preview.rawText = preview.lines.map(line => line.raw).join("\n");
  preview.ocrReview = assessReceiptPreview(preview);
  return { preview, missingPrices };
}

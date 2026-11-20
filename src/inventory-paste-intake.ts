import { hasLoosePosColumns, parseInventoryEvidenceTables, parseInventoryEvidenceText, parseNumberedInventoryReceipt, type InventoryEvidenceTableRow } from "./inventory-evidence-parser";
import { inventoryReceiptLimits, type InventoryDocumentEvidence, type InventoryReceiptPreview } from "./inventory-receipt";
import { isPosTaxSummary } from "./receipt-pos-sections";

const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const normalize = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();
const names = new Set(["품명", "상품명", "물품명", "제품명", "품목명", "상품명옵션", "상품명(옵션)", "name", "item", "product", "description"]);
const quantities = new Set(["수량", "주문수량", "구매수량", "개수", "물품개수", "qty", "quantity"]);
const hasHeader = (cells: readonly string[]) => cells.some(value => names.has(normalize(value))) && cells.some(value => quantities.has(normalize(value)));
const metadata = /^(?:합계|총합계|총액|총금액|합계금액|상품합계|상품금액합계|물품금액합계|부가세|부가가치세|세액|배송비|배송료|운임|할인|할인액|할인금액|총수량|합계수량|공급가액합계|거래처|상호|판매자|공급처|공급자|거래일자|거래일|취득일|일자|날짜|증빙번호|영수증번호|전표번호|거래번호|주소|연락처|전화번호|수령인|구매자|배송지|total|subtotal|tax|vat|shipping|discount|vendor|supplier|date|reference)(?:[:：]|$)/iu;

type PasteRow = InventoryEvidenceTableRow;

/** Excel's plain-text clipboard uses the same doubled-quote convention as CSV,
 * including quoted tabs/newlines. No cell formula or HTML is evaluated. */
function delimitedRows(text: string, delimiter: "\t" | ","): PasteRow[] {
  const rows: PasteRow[] = [];
  let cells: string[] = [], cell = "", quoted = false, closed = false, physicalLine = 1, rowStart = 1;
  const addCell = () => {
    if (cell.length > inventoryReceiptLimits.cell) throw new Error("붙여넣은 표의 각 셀은 2,000자 이내로 준비하세요.");
    cells.push(cell.trim()); cell = ""; closed = false;
    if (cells.length > inventoryReceiptLimits.columns) throw new Error("붙여넣은 표는 20열 이내로 준비하세요.");
  };
  const addRow = () => {
    addCell();
    if (cells.some(Boolean)) rows.push({ row: rowStart, cells });
    cells = [];
    if (rows.length > 1000) throw new Error("붙여넣은 표의 원문은 1,000행 이내로 나누어 준비하세요.");
  };
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (character === '"') { quoted = false; closed = true; }
      else { cell += character; if (character === "\n") physicalLine++; }
    } else if (character === '"') {
      if (closed || cell.trim()) throw new Error("붙여넣은 표의 따옴표 위치를 확인하세요.");
      cell = ""; quoted = true;
    } else if (character === delimiter) addCell();
    else if (character === "\n") { addRow(); physicalLine++; rowStart = physicalLine; }
    else {
      if (closed && character.trim()) throw new Error("닫힌 따옴표 뒤의 열 구분을 확인하세요.");
      if (!closed) cell += character;
    }
    if (cell.length > inventoryReceiptLimits.cell) throw new Error("붙여넣은 표의 각 셀은 2,000자 이내로 준비하세요.");
  }
  if (quoted) throw new Error("붙여넣은 표의 닫히지 않은 따옴표를 확인하세요.");
  if (cell || cells.length || closed) addRow();
  let header: PasteRow | undefined;
  for (const row of rows) {
    if (hasHeader(row.cells)) { header = row; continue; }
    if (header && row.cells.length > header.cells.length && !metadata.test(normalize(row.cells.find(Boolean) ?? "")))
      throw new Error("열 제목보다 품목 행의 열 수가 많습니다. 쉼표가 들어간 값은 따옴표로 묶고 원문을 확인하세요.");
  }
  return rows;
}

type Total = "documentAmount" | "itemAmount" | "taxAmount" | "shippingAmount" | "discountAmount";
const totalLabels: Record<Total, readonly string[]> = {
  documentAmount: ["합계", "총합계", "총액", "총금액", "합계금액", "금액", "결제금액", "총결제금액", "실제총결제금액", "청구금액", "total", "grandtotal"],
  itemAmount: ["상품합계", "상품금액합계", "물품금액합계", "subtotal"],
  taxAmount: ["부가세", "부가가치세", "세액", "세액합계", "tax", "vat"],
  shippingAmount: ["배송비", "배송료", "배송비합계", "운임", "shipping", "shippingfee"],
  discountAmount: ["할인", "할인액", "할인금액", "총할인금액", "discount"],
};
const totalKeys = Object.keys(totalLabels) as Total[];
const nonProductTotals = ["총수량", "총수량합계", "합계수량", "공급가액합계"];
function footer(raw: string): { key: Total | null; value: string } | null {
  const match = raw.trim().normalize("NFKC").match(/^(.+?)(?:\s*[:：]\s*|\s+)([-−₩￦]?\s*\d[\d, .%원₩￦-]*)$/u);
  if (!match) return null;
  const label = normalize(match[1]);
  const key = totalKeys.find(value => totalLabels[value].includes(label));
  return key ? { key, value: match[2].trim() } : nonProductTotals.includes(label) ? { key: null, value: "" } : null;
}
function totalMoney(value: string, discount: boolean): number | null {
  let text = value.replace(/^[₩￦]\s*/u, "").replace(/\s*원$/u, "").trim();
  if (discount) text = text.replace(/^[-−]\s*/u, "");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(text)) return null;
  const amount = Number(text.replaceAll(",", ""));
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= 10_000_000_000 ? amount : null;
}

/** One clipboard entry point. It prepares reviewable values only; it never saves
 * stock, merges products, opens external links or guesses absent quantities. */
export function parseInventoryPaste(text: string): InventoryReceiptPreview {
  if (typeof text !== "string" || !text.trim() || controls.test(text) || new TextEncoder().encode(text).byteLength > inventoryReceiptLimits.bytes)
    throw new Error("영수증·명세서 원문이나 Excel 표를 512KB 이내의 일반 텍스트로 붙여 넣으세요.");
  const input = text.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n");
  const numbered = parseNumberedInventoryReceipt(input);
  if (numbered) return numbered;
  const lines = input.split("\n");
  const delimiter = (["\t", ","] as const).find(value => lines.some(line => hasHeader(line.split(value).map(cell => cell.trim().replace(/^"|"$/gu, "")))));
  if (delimiter === "\t" && lines.some(isPosTaxSummary) && hasLoosePosColumns(input)) return parseInventoryEvidenceText(input);
  // Once a table is recognized, malformed rows must remain a table error.
  // Falling back to a looser receipt parser could silently change its quantities.
  if (delimiter) return parseInventoryEvidenceTables([{ sheet: "", rows: delimitedRows(input, delimiter) }]);

  if (hasLoosePosColumns(input)) return parseInventoryEvidenceText(input);

  const totals = Object.fromEntries(totalKeys.map(key => [key, new Set<number>()])) as Record<Total, Set<number>>;
  const seenTotals = new Set<Total>();
  let removed = 0;
  const filtered = lines.map(raw => {
    const summary = footer(raw);
    if (!summary) return raw;
    removed++;
    if (summary.key) { seenTotals.add(summary.key); const amount = totalMoney(summary.value, summary.key === "discountAmount"); if (amount !== null) totals[summary.key].add(amount); }
    return ""; // Keep source line numbers; never turn charges into stock items.
  }).join("\n");
  if (!filtered.trim()) throw new Error("붙여넣은 내용에서 입고할 품목 행을 확인하지 못했습니다. 물품명·수량이 있는 원문을 확인해 주세요.");
  const preview = parseInventoryEvidenceText(filtered);
  if (!removed) return preview;
  const warnings = new Set(preview.warnings);
  warnings.add("합계·배송비·할인·세액 행은 재고 품목에서 제외했습니다. 문서 합계와 단가의 의미는 원본에서 확인하세요.");
  if (Object.values(totals).some(values => values.size > 1)) warnings.add("서로 다른 합계 금액이 있어 자동으로 합치거나 하나를 선택하지 않았습니다.");
  const evidence: InventoryDocumentEvidence = {
    format: "receipt", documentAmount: null, itemAmount: null, taxAmount: null, shippingAmount: null, discountAmount: null,
    ...preview.evidence, reconciliation: "unavailable", warnings: [...warnings],
  };
  for (const key of seenTotals) evidence[key] = totals[key].size === 1 ? [...totals[key]][0] : null;
  return { ...preview, warnings: [...warnings], evidence };
}

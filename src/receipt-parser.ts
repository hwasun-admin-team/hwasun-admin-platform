import type { ReceiptDraft, ReceiptDraftLine } from "./operations-types";
import { isPosFooter } from "./receipt-pos-sections";
import { numberedPosTable } from "./inventory-numbered-pos";
import { inventoryPackageName } from "./inventory-package-name";

export { isPosFooter } from "./receipt-pos-sections";

export const receiptTextLimit = 100_000;
export const receiptLineLimit = 200;
const moneyLimit = 10_000_000_000;
const headerAliases: Record<string, string> = { 품명: "name", 상품명: "name", 제품명: "name", 물품명: "name", 품목명: "name", 규격: "spec", 단위: "unit", 수량: "quantity", 단가: "unitPrice", 금액: "amount", 공급가액: "amount", 합계금액: "amount", name: "name", product: "name", item: "name", description: "name", spec: "spec", specification: "spec", unit: "unit", qty: "quantity", quantity: "quantity", price: "unitPrice", unitprice: "unitPrice", amount: "amount", total: "amount" };
const normalizeHeader = (value: string) => value.replace(/\s/g, "").replace(/^[=_-]+|[=_-]+$/g, "").toLowerCase();
const clean = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
const numeric = (value: string): number | null => {
  const normalized = value.trim().replace(/^[₩￦]/u, "").replace(/원$/u, "").replace(/,/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null;
  const n = Number(normalized); return Number.isSafeInteger(n) && n >= 0 && n <= moneyLimit ? n : null;
};
const quantity = (value: string) => { const n = numeric(value.replace(/\s*(?:개|권|장|세트|박스|봉|대|통|병)$/u, "")); return n !== null && n >= 1 && n <= 1_000_000 ? n : null; };
const tokens = (line: string) => line.includes("\t") ? line.split("\t").map(clean) : line.split(/ {2,}/).map(clean);
function realDate(year: string, month: string, day: string) {
  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return date >= "1900-01-01" && date <= "2200-12-31" && Number.isFinite(Date.parse(date + "T00:00:00Z")) && new Date(date + "T00:00:00Z").toISOString().slice(0, 10) === date ? date : "";
}
function metaLine(line: string) {
  return isPosFooter(line) || /^(?:total|subtotal|tax|vat|payment|cash|card|change|merchant|vendor|supplier|receipt|invoice)(?:\s|[:=]|\d|$)/i.test(line)
    || /^(?:주문|문서|증빙)\s*번호(?:\s|[:：=#]|\d|$)/u.test(line)
    || /^(?:합계(?:\s*금액)?|총액|총\s*합계|총\s*금액|공급가액|공급대가|부가세|부가가치세|과세|면세|세액|결제(?:\s*금액)?|카드(?:\s*승인)?|현금(?:\s*영수증)?|승인(?:\s*번호)?|거스름|받은금액|할인금액|적립|포인트|사업자|등록번호|전화|연락처|주소|대표자|상호|판매자|거래처|거래일|거래일자|발행일|일자|일시|영수증\s*번호|전표\s*번호|거래\s*번호)(?:\s|[:：=]|\d|$)/u.test(line)
    || /^\d{3}-\d{2}-\d{5}(?:\s|$)/.test(line)
    || /^\d{4}[./-]\d{1,2}[./-]\d{1,2}(?:\s|$)/.test(line)
    || /^(?:영수증|거래명세서|견적서|청구서|감사합니다|고객용|가맹점용|재발행|매출전표|거래명세표)\s*$/u.test(line)
    || /^[\s\d.,₩￦원%:=+*#()\/-]+$/u.test(line);
}
function namedParts(value: string) {
  const match = value.match(/^(.*?)(?:\s*[([]([^()[\]]{1,100})[)\]])?$/);
  return { name: clean(match?.[1] || value), spec: clean(match?.[2] || "") };
}

/** Recognition is a draft. Missing or ambiguous quantities/prices are never filled with defaults. */
export function parseReceiptText(raw: string): ReceiptDraft {
  if (typeof raw !== "string" || raw.length > receiptTextLimit) throw new Error("인식 문자가 너무 많습니다. 문서를 나누어 다시 인식하세요.");
  const rawText = clean(raw.replace(/\r\n?/g, "\n"));
  const lines = rawText.split("\n").map(line => clean(line.normalize("NFKC"))).filter(Boolean);
  const warnings = new Set<string>(["자동 인식은 등록 전 제안입니다. 날짜·물품·수량·단가를 원본과 대조한 뒤 저장하세요."]);
  const dateMatch = rawText.match(/\b((?:19|20|21|22)\d{2})\s*[./년-]\s*(\d{1,2})\s*[./월-]\s*(\d{1,2})(?:일|\b)/u);
  const date = dateMatch ? realDate(dateMatch[1], dateMatch[2], dateMatch[3]) : "";
  const vendor = clean(lines.find(line => /^(?:상호|판매자|거래처|merchant|vendor|supplier)\s*[:：]/iu.test(line))?.replace(/^[^:：]*[:：]\s*/u, "") || "").slice(0, 200);
  const reference = clean(lines.find(line => /^(?:영수증|전표|거래)\s*번호\s*[:：]/u.test(line))?.replace(/^[^:：]*[:：]\s*/u, "") || "").slice(0, 200);
  if (!date) warnings.add("거래 날짜를 확인해 입력하세요.");
  if (!vendor) warnings.add("상호를 확인해 입력하세요.");
  const result: ReceiptDraftLine[] = [];
  // The legacy OCR entry point also returns editable receipt lines directly.
  // Use the same title/detail pairs as inventory intake, including missing names.
  const wrapped = numberedPosTable(rawText);
  if (wrapped) {
    const source = rawText.split("\n");
    for (const row of wrapped.itemRows.slice(0, receiptLineLimit)) {
      const [name, spec, qty, price, amount] = row.cells;
      const q = quantity(qty), p = numeric(price), value = numeric(amount);
      const mismatch = q !== null && p !== null && value !== null && q * p !== value;
      if (mismatch) warnings.add("수량×단가와 금액이 다른 행이 있습니다. 할인·세금·단가를 직접 확인하세요.");
      result.push({ name: inventoryPackageName(name, spec), spec, unit: "", quantity: q, unitPrice: mismatch ? null : p, raw: source[row.row - 1] });
    }
    if (wrapped.itemRows.length > receiptLineLimit) warnings.add("최대 200개 품목까지만 제안했습니다. 나머지 행은 원문에서 확인하세요.");
    if (wrapped.unclear || wrapped.unheaded) warnings.add("확인할 품명이나 숫자 열이 있습니다. 원본 전표와 대조하세요.");
    return { date, vendor, reference, lines: result, rawText, warnings: [...warnings] };
  }
  let columns: string[] | null = null;
  for (const line of lines) {
    const cells = tokens(line);
    const headers = cells.map(cell => headerAliases[normalizeHeader(cell)] || "");
    if (headers.includes("name") && (headers.includes("quantity") || headers.includes("unitPrice") || headers.includes("amount"))) { columns = headers; continue; }
    // OCR often collapses table spacing. A recognized single-space header still
    // supplies order for numeric suffixes but never supplies actual values.
    const collapsedHeaders = line.split(/\s+/).map(cell => headerAliases[normalizeHeader(cell)] || "");
    if (collapsedHeaders.includes("name") && collapsedHeaders.includes("quantity") && (collapsedHeaders.includes("unitPrice") || collapsedHeaders.includes("amount"))) { columns = collapsedHeaders; continue; }
    if (metaLine(line) || /^[\-=_*+\s]+$/.test(line)) continue;
    let draft: ReceiptDraftLine | null = null;
    if (columns && cells.length === columns.length && cells.length > 1) {
      const fields = Object.fromEntries(columns.map((key, index) => [key, cells[index]]).filter(([key]) => key));
      const parsedName = namedParts(fields.name || "");
      if (parsedName.name && /[\p{L}]/u.test(parsedName.name)) {
        const q = quantity(fields.quantity || ""), p = numeric(fields.unitPrice || ""), amount = numeric(fields.amount || "");
        let unitPrice = p;
        if (unitPrice === null && q !== null && amount !== null && amount % q === 0) unitPrice = amount / q;
        if (q !== null && unitPrice !== null && amount !== null && q * unitPrice !== amount) { unitPrice = null; warnings.add("수량×단가와 금액이 다른 행이 있습니다. 할인·세금·단가를 직접 확인하세요."); }
        draft = { ...parsedName, spec: fields.spec || parsedName.spec, unit: fields.unit || "", quantity: q, unitPrice, raw: line };
      }
    }
    if (!draft) {
      const suffix = line.match(/^(.*?)\s+([₩￦]?\d[\d,]*(?:\.\d+)?(?:원|개|권|장|세트|박스|봉|대|통|병)?(?:\s+[₩￦]?\d[\d,]*(?:\.\d+)?(?:원|개|권|장|세트|박스|봉|대|통|병)?){0,3})\s*$/u);
      if (!suffix) continue;
      const values = suffix[2].split(/\s+/), parsedName = namedParts(suffix[1].replace(/^\d{1,3}[.)]\s*/, ""));
      if (!parsedName.name || !/[\p{L}]/u.test(parsedName.name)) continue;
      let q: number | null = null, p: number | null = null, unit = "";
      const explicit = values.find(value => /(?:개|권|장|세트|박스|봉|대|통|병)$/u.test(value));
      if (explicit) { q = quantity(explicit); unit = explicit.match(/(?:개|권|장|세트|박스|봉|대|통|병)$/u)?.[0] || ""; }
      const numericHeaders = columns?.filter(key => !["name", "spec", "unit"].includes(key));
      if (numericHeaders && numericHeaders.length === values.length) {
        const fields = Object.fromEntries(numericHeaders.map((key, index) => [key, values[index]]));
        q = quantity(fields.quantity || ""); p = numeric(fields.unitPrice || "");
        const amount = numeric(fields.amount || "");
        if (p === null && q !== null && amount !== null && amount % q === 0) p = amount / q;
        if (q !== null && p !== null && amount !== null && q * p !== amount) { p = null; warnings.add("수량×단가와 금액이 다른 행이 있습니다. 할인·세금·단가를 직접 확인하세요."); }
      } else if (explicit) {
        const others = values.filter(value => value !== explicit).map(numeric);
        if (others.length === 1 && others[0] !== null && q !== null && others[0] % q === 0) p = others[0] / q;
        else if (others.length === 2 && others.every(value => value !== null) && q !== null && q * others[0]! === others[1]) p = others[0];
      }
      draft = { ...parsedName, unit, quantity: q, unitPrice: p, raw: line };
    }
    if (draft.quantity === null || draft.unitPrice === null) warnings.add("수량 또는 단가가 불확실한 행은 비워 두었습니다. 해당 값을 확인해 입력하세요.");
    result.push(draft);
    if (result.length === receiptLineLimit) { warnings.add("최대 200개 품목까지만 제안했습니다. 나머지 행은 원문에서 확인하세요."); break; }
  }
  if (!result.length) warnings.add("품목 행을 분리하지 못했습니다. 품목표 영역을 다시 읽거나 다른 증빙을 확인하세요.");
  return { date, vendor, reference, lines: result, rawText, warnings: [...warnings] };
}

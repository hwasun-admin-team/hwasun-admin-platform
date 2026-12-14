import type { InventoryLineEvidence, InventoryReceiptPreview } from "./inventory-receipt";
import { hasFieldCaution, parseGptReceiptRows, type GptPreview } from "./receipt-gpt-import";
import { assessReceiptPreview } from "./receipt-review-quality";

// Optional figures copied by the reader, never PDF/OCR facts or ledger fields.
export type GptSummary = {
  rows: number;
  original?: number;
  unread?: number;
  items?: number;
  shipping?: number;
  discount?: number;
  payment?: number;
  freightIncluded?: boolean;
  priceHold?: string;
  requestId?: string;
};
const fields = { 원본: "original", 미판독: "unread", 상품합계: "items", 배송비: "shipping", 할인: "discount", 결제: "payment" } as const;
const invalid = "마지막 #대조 줄의 항목과 숫자를 확인하세요. 모르면 미확인으로 적거나 그 줄만 빼고 붙여넣으세요.";
const priceUnclear = "수량 또는 단가 표기가 불명확합니다. 원본에서 확인한 단가를 입력하세요.";
const freightIncluded = "품목 금액에 운임이 포함되어 단가 계산을 보류했습니다. 원본에서 상품 단가를 확인하세요.";
const freightUnknown = "운임 포함 여부가 미확인이어서 단가 계산을 보류했습니다. 원본에서 확인하세요.";
const paymentUnclear = "품목 금액에 배송비나 할인액이 섞였을 수 있어 단가 계산을 보류했습니다. 원본의 상품 금액을 확인하세요.";
const holdReasons = new Set([priceUnclear, freightIncluded, freightUnknown, paymentUnclear]);
const derivedNotice = "단가는 원문 거래액÷수량으로 계산한 제안입니다.";

function exactUnitPrice(quantity: number | null, amount?: number | null) {
  if (quantity == null || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000 ||
      amount == null || !Number.isSafeInteger(amount) || amount <= 0 || amount % quantity !== 0 || amount / quantity > 1e10) return null;
  return amount / quantity;
}

function freightRisk(summary: GptSummary, preview: InventoryReceiptPreview) {
  const { shipping, discount, items, payment } = summary;
  if (summary.freightIncluded) return freightIncluded;
  const sum = preview.evidence?.itemAmount ??
    preview.lines.find(line => line.evidence?.lineAmount === payment)?.evidence?.lineAmount;
  if (sum == null) return;
  // A legacy table may list the paid amount, including freight, as an item.
  // Never subtract a fee or apportion it across items to invent a price.
  const includesFee = shipping != null && shipping > 0 &&
    (sum === payment && discount !== shipping || items != null && sum === items + shipping ||
      items != null && discount != null && sum !== items && sum === items + shipping - discount);
  if (includesFee || sum === payment && items != null && sum !== items) return paymentUnclear;
}

function fillMissingPrices(preview: GptPreview, missingPrices: Set<number>, summary: GptSummary) {
  const notes = new Set<string>();
  for (const [index, line] of preview.lines.entries()) {
    const evidence = line.evidence;
    if (line.unitPrice != null || evidence?.unitPriceSource !== "missing") continue;
    const price = exactUnitPrice(line.quantity, evidence.lineAmount);
    if (price == null) continue;
    const disputed = preview.gptNotices?.some(note => note.row === null || note.row === index + 1);
    const hold = summary.priceHold || ((disputed || !missingPrices.has(evidence.source.row)) && priceUnclear);
    if (hold) {
      evidence.warnings.push(hold);
      notes.add(hold);
      continue;
    }
    line.unitPrice = price;
    evidence.unitPriceSource = "derived";
    evidence.unconfirmedFields = evidence.unconfirmedFields?.filter(field => field !== "unitPrice");
    if (!evidence.unconfirmedFields?.length) delete evidence.unconfirmedFields;
    evidence.warnings = evidence.warnings.filter(note => !note.startsWith("단가가 미확인입니다."));
    evidence.warnings.push(derivedNotice);
    notes.add(derivedNotice);
  }
  if (!notes.size) return;
  const remaining = new Set(preview.lines.flatMap(line => line.evidence?.warnings ?? []));
  preview.warnings = [...preview.warnings.filter(note => !note.startsWith("단가가 미확인입니다.") || remaining.has(note)), ...notes];
  if (preview.evidence) preview.evidence.warnings = [...preview.warnings];
  preview.ocrReview = assessReceiptPreview(preview);
}

export function readGptTable(text: string) {
  if (text.length > 512 * 1024) throw new Error("붙여 넣을 표를 512KB 이내로 나누어 주세요.");
  if (!/(?:수량|개수|quantity|qty)\s*(?:[\t,|]|$)/imu.test(text) &&
      /품목\s*내역\s*없음|카드\s*(?:매출\s*)?전표|대표\s*상품명/u.test(text)) {
    throw new Error("개별 품목을 확인할 수 없습니다. 같은 주문의 거래명세표나 수량이 보이는 주문 상세 화면을 추가해 다시 판독하세요.");
  }
  const summary: GptSummary = { rows: 0 };
  let metadata = false, date = "", vendor = "";
  let seen = false;
  const source = text.replace(/^[ \t]*#증빙(?=\s|$).*$/gmu, line => {
    if (metadata) throw new Error("증빙 정보가 여러 건입니다. 증빙 한 건씩 가져오세요.");
    metadata = true;
    const value = line.trim();
    const split = value.indexOf(" / ");
    const after = split < 0 ? "" : value.slice(split + 3).trim();
    const note = hasFieldCaution(after) ? after : "";
    const meta = note ? value.slice(0, split).trim() : value;
    const match = /^#증빙\s+거래일=(\S+)\s+공급처=(.+)$/u.exec(meta);
    // A mixed suffix cannot introduce a second table or a priced item.
    if (hasFieldCaution(match?.[2] ?? meta) || /[\t|]|,\s*\d/u.test(note))
      throw new Error("증빙 정보와 주의가 섞여 있습니다. 주의는 별도 줄에 남겨 주세요.");
    if (!match) return note;
    const [, day, store] = match;
    if (/^\d{4}-\d{2}-\d{2}$/u.test(day) && Number.isFinite(Date.parse(day)) &&
        new Date(day).toISOString().slice(0, 10) === day) date = day;
    if (store !== "미확인" && store.length <= 200 && !/^[=+@-]|[\t=<>]|\d{3}[- ]?\d{3,4}[- ]?\d{4}|@/u.test(store))
      vendor = store.trim();
    return note;
  }).replace(/^[ \t]*#대조(?=\s|$).*$/gmu, line => {
    if (seen) throw new Error("대조 정보가 여러 건입니다. 증빙 한 건씩 붙여넣으세요.");
    seen = true;
    const pairs = line.trim().slice(3).trim().split(/\s+/u);
    const keys = new Set<string>();
    for (const pair of pairs) {
      const match = /^([가-힣]+)=(\S+)$/u.exec(pair);
      if (!match || keys.has(match[1])) throw new Error(invalid);
      keys.add(match[1]);
      if (match[1] === "요청") {
        if (!/^[0-9a-f]{8,32}$/iu.test(match[2])) throw new Error("요청 번호가 올바르지 않습니다. 복사한 작업요청서의 요청 번호를 확인하세요.");
        summary.requestId = match[2].toLowerCase();
        continue;
      }
      if (match[1] === "운임포함") {
        if (match[2] === "미확인") summary.priceHold = freightUnknown;
        else if (/^(?:예|아니오)$/u.test(match[2])) summary.freightIncluded = match[2] === "예";
        else throw new Error("운임포함은 예, 아니오, 미확인 중 하나로 입력하세요.");
        continue;
      }
      if (!Object.hasOwn(fields, match[1]) || !/^(?:미확인|\d+|\d{1,3}(?:,\d{3})+)$/u.test(match[2])) throw new Error(invalid);
      if (match[2] === "미확인") continue;
      const key = fields[match[1] as keyof typeof fields];
      const value = Number(match[2].replaceAll(",", ""));
      if (!Number.isSafeInteger(value) || value > (key === "original" || key === "unread" ? 10000 : 1e13)) throw new Error(invalid);
      summary[key] = value;
    }
    // Preserve physical line numbers and keep the end-of-table boundary.
    return "";
  });
  const { preview, missingPrices } = parseGptReceiptRows(source);
  if (date) preview.date = date;
  if (vendor) preview.vendor = vendor;
  if (preview.lines.some(line => /(?:\.{3,}|…+)\s*(?:외\s*\d+\s*건)?$/u.test(line.name) && line.quantity == null))
    throw new Error("상품명이 잘리고 수량이 없습니다. 같은 주문의 거래명세표나 주문 상세 화면에서 개별 품목을 확인하세요.");
  summary.rows = preview.lines.length;
  const hold = freightRisk(summary, preview);
  if (hold) summary.priceHold = hold;
  fillMissingPrices(preview, missingPrices, summary);
  return { preview, summary };
}

export function gptChecks(summary: GptSummary, pasted: number | null, currentCount: number) {
  const { rows, original, unread, items, shipping, discount, payment } = summary;
  const messages: string[] = [];
  if (summary.priceHold) messages.push(summary.priceHold);
  if (unread) messages.push(`미판독 ${unread}행을 원본에서 확인하세요.`);
  if (original != null && original !== currentCount)
    messages.push(`GPT가 센 원본 ${original}행 · 검수표 ${currentCount}행`);
  else if (rows !== currentCount) messages.push(`처음 붙여넣은 표 ${rows}행 · 검수표 ${currentCount}행`);
  if (items != null && pasted != null && items !== pasted)
    messages.push("GPT가 읽은 상품합계와 품목별 금액 합이 다릅니다.");
  if (items != null && shipping != null && discount != null && payment != null && items + shipping - discount !== payment)
    messages.push("상품합계에 배송비를 더하고 할인을 뺀 금액이 결제액과 다릅니다. 세금 등 추가 내역을 확인하세요.");
  return messages;
}

type PriceLine = {
  fromGpt?: boolean; gptCaution?: boolean; quantity: string; unitPrice: string; evidence?: InventoryLineEvidence;
  reviewOriginal?: { quantity?: string; unitPrice?: string; amount?: string };
};

/** Only suggest exact whole-won values from unchanged, positive pasted figures. */
export function gptPriceProposal(line: PriceLine) {
  const source = line.reviewOriginal, amount = line.evidence?.lineAmount, quantity = Number(line.quantity);
  if (line.gptCaution || !line.fromGpt || line.unitPrice !== "" || source?.unitPrice !== "" || line.evidence?.unitPriceSource !== "missing" ||
      source.quantity !== line.quantity || source.amount !== String(amount) ||
      line.evidence.warnings.some(note => holdReasons.has(note))) return null;
  return exactUnitPrice(quantity, amount);
}

export function gptDifference(line: PriceLine) {
  const amount = line.evidence?.lineAmount;
  if (!line.fromGpt || amount == null || !line.unitPrice.trim() || !line.quantity.trim()) return false;
  return Number(line.quantity) * Number(line.unitPrice) !== amount;
}

import type { InventoryLineEvidence } from "./inventory-receipt";
import { parseGptReceipt } from "./receipt-gpt-import";

// Optional figures copied by the reader, never PDF/OCR facts or ledger fields.
export type GptSummary = {
  rows: number;
  original?: number;
  unread?: number;
  items?: number;
  shipping?: number;
  discount?: number;
  payment?: number;
};
const fields = { 원본: "original", 미판독: "unread", 상품합계: "items", 배송비: "shipping", 할인: "discount", 결제: "payment" } as const;
const invalid = "마지막 #대조 줄의 항목과 숫자를 확인하세요. 모르면 미확인으로 적거나 그 줄만 빼고 붙여넣으세요.";

export function readGptTable(text: string) {
  if (text.length > 512 * 1024) throw new Error("붙여 넣을 표를 512KB 이내로 나누어 주세요.");
  if (!/(?:수량|개수|quantity|qty)\s*(?:[\t,|]|$)/imu.test(text) &&
      /품목\s*내역\s*없음|카드\s*(?:매출\s*)?전표|대표\s*상품명/u.test(text)) {
    throw new Error("개별 품목을 확인할 수 없습니다. 같은 주문의 거래명세표나 수량이 보이는 주문 상세 화면을 추가해 다시 판독하세요.");
  }
  const summary: GptSummary = { rows: 0 };
  let seen = false;
  const source = text.replace(/^[ \t]*#대조(?=\s|$).*$/gmu, line => {
    if (seen) throw new Error("대조 정보가 여러 건입니다. 증빙 한 건씩 붙여넣으세요.");
    seen = true;
    const pairs = line.trim().slice(3).trim().split(/\s+/u);
    const keys = new Set<string>();
    for (const pair of pairs) {
      const match = /^([가-힣]+)=(미확인|\d+|\d{1,3}(?:,\d{3})+)$/u.exec(pair);
      if (!match || !Object.hasOwn(fields, match[1]) || keys.has(match[1])) throw new Error(invalid);
      keys.add(match[1]);
      if (match[2] === "미확인") continue;
      const key = fields[match[1] as keyof typeof fields];
      const value = Number(match[2].replaceAll(",", ""));
      if (!Number.isSafeInteger(value) || value > (key === "original" || key === "unread" ? 10000 : 1e13)) throw new Error(invalid);
      summary[key] = value;
    }
    // Preserve physical line numbers and keep the end-of-table boundary.
    return "";
  });
  const preview = parseGptReceipt(source);
  if (preview.lines.some(line => /(?:\.{3,}|…+)\s*(?:외\s*\d+\s*건)?$/u.test(line.name) && line.quantity == null))
    throw new Error("상품명이 잘리고 수량이 없습니다. 같은 주문의 거래명세표나 주문 상세 화면에서 개별 품목을 확인하세요.");
  summary.rows = preview.lines.length;
  return { preview, summary };
}

export function gptChecks(summary: GptSummary, pasted: number | null, currentCount: number) {
  const { rows, original, unread, items, shipping, discount, payment } = summary;
  const messages: string[] = [];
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
  fromGpt?: boolean; quantity: string; unitPrice: string; evidence?: InventoryLineEvidence;
  reviewOriginal?: { quantity?: string; unitPrice?: string; amount?: string };
};

/** Only suggest exact whole-won values from unchanged, positive pasted figures. */
export function gptPriceProposal(line: PriceLine) {
  const source = line.reviewOriginal, amount = line.evidence?.lineAmount, quantity = Number(line.quantity);
  if (!line.fromGpt || line.unitPrice !== "" || source?.unitPrice !== "" || line.evidence?.unitPriceSource !== "missing" ||
      source.quantity !== line.quantity || source.amount !== String(amount) || !Number.isSafeInteger(quantity) ||
      quantity < 1 || quantity > 1_000_000 || amount == null || !Number.isSafeInteger(amount) || amount <= 0 ||
      amount % quantity !== 0 || amount / quantity > 1e10) return null;
  return amount / quantity;
}

export function gptDifference(line: PriceLine) {
  const amount = line.evidence?.lineAmount;
  if (!line.fromGpt || amount == null || !line.unitPrice.trim() || !line.quantity.trim()) return false;
  return Number(line.quantity) * Number(line.unitPrice) !== amount;
}

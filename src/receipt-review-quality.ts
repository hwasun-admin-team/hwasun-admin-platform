import { overlappingReceiptWarning } from "./receipt-pos-sections";
import { posReviewWarning } from "./inventory-evidence-parser";
import { inventoryPackageSuffix } from "./inventory-package-name";
import type { InventoryReceiptPreview, InventoryLineEvidence } from "./inventory-receipt";

/** Inspect the title independently of totals and of a package size carried in from the spec. */
function nameReviewReason(value: string, code?: string, warnings: readonly string[] = []) {
  const title = value.normalize("NFKC").trim();
  if (!title) return "읽힌 품명이 없습니다. 원본에서 물품명을 확인하세요.";
  const suffix = inventoryPackageSuffix(title);
  const stem = (suffix && title.endsWith(suffix) ? title.slice(0, -suffix.length).trim() : "") || title;
  const key = (s: string) => s.normalize("NFKC").replace(/^[*＊]|[\s._/-]/gu, "").toUpperCase();
  if (code?.trim() && key(code) === key(stem))
    return "품명과 원본 상품코드가 같습니다. 코드 위나 옆에 인쇄된 상품명을 확인하세요.";
  if (!/\p{L}/u.test(stem) || /^(?=.*(?:\d{4}|[._/-]\d{2}))[A-Z0-9._/-]+$/iu.test(stem))
    return "품명에 숫자나 모델 코드만 읽혔습니다. 상품명과 구분해 확인하세요.";
  if (/\uFFFD|[£€₩￦$]\s*\d|(?:^|\s)[=|~_]\s*[A-Za-z가-힣]|[=|_~]{2,}|\d\s*%\s*\(?[x×*]\s*\d/iu.test(title) ||
      /(?:^|\s)(?:[가-힣]\s+){2}[가-힣]/u.test(stem))
    return "품명에 기호나 분리된 글자가 있습니다. 원본 철자와 포장 규격을 확인하세요.";
  if (warnings.some(message => message.startsWith("품명 글자 확인 필요. 글자 한 칸"))) {
    return "영문 두 글자가 한 글자 폭에 겹쳐 보입니다. 원본을 확인하세요.";
  }
  if (warnings.some(message => message.startsWith("품명 글자 확인 필요. 글자 영역"))) {
    return "희미하게 읽힌 글자의 영역이 겹칩니다. 원본과 철자를 대조하세요.";
  }
  if (warnings.some(message => message.startsWith("품명 글자 확인 필요. 글자 묶음"))) {
    return "품명 중 일부 글자가 붙어서 읽혔습니다. 원본과 철자를 대조하세요.";
  }
  if (warnings.some(message => message.startsWith("품명 글자 확인 필요. 한 글자"))) {
    return "한 글자 품명은 비슷한 글자로 읽힐 수 있습니다. 원본과 대조하세요.";
  }
  if (warnings.some(message => message.startsWith("품명 글자 확인 필요"))) {
    if (/(?:^|\s)[A-Za-z][sSoOlI](?=\s|$)/u.test(stem))
      return "영문과 숫자를 구별하기 어려운 모델 표기입니다. 원본의 같은 행에서 글자를 확인하세요.";
    return "원본에서 품명 글자가 흐리게 읽혔습니다.";
  }
  return null;
}

export function receiptNameNeedsReview(name: string, warnings: readonly string[] = [], code?: string) {
  return nameReviewReason(name, code, warnings) !== null;
}

export function receiptSpecNeedsReview(warnings: readonly string[] = []) {
  return warnings.some(message => message.startsWith("규격 글자 확인 필요"));
}

const unknownNumberOrder = (evidence?: InventoryLineEvidence) =>
  evidence?.warnings.some(note => note.startsWith("수량·단가 열 순서 확인 필요")) === true;

export type ReceiptReviewField = "name" | "spec" | "quantity";
export type ReceiptCellException = {
  field: ReceiptReviewField; label: string; reason: string; requiresEntry: boolean; fingerprint: string;
};
type ReviewLine = {
  name: string; spec: string; quantity: string | number | null; unitPrice: string | number | null;
  evidence?: InventoryLineEvidence; reviewOriginal?: { name: string; spec: string }; itemId?: string; specNotPrinted?: boolean;
};

type ReceiptNumberReferences = { remaining?: number; recentUnitPrice?: number };

function suspiciousNumberOrder(quantity: number, unitPrice: number, refs?: ReceiptNumberReferences) {
  if (!Number.isSafeInteger(quantity) || !Number.isSafeInteger(unitPrice) || unitPrice <= 0) return false;
  // Multiplication cannot detect exchanged columns. These are review signals, never a correction.
  return quantity >= 1000 && unitPrice <= 50 && quantity >= unitPrice * 100 ||
    refs?.remaining != null && quantity > refs.remaining && unitPrice === refs.remaining ||
    refs?.recentUnitPrice === quantity && quantity >= 10 * unitPrice;
}

export function receiptCellReview(line: ReviewLine, refs?: ReceiptNumberReferences): ReceiptCellException[] {
  const exceptions: ReceiptCellException[] = [];
  const evidence = line.evidence;
  // Hand-entered receipts have no OCR or imported cells to review.
  if (!evidence && !line.reviewOriginal) return exceptions;
  function add(field: ReceiptReviewField, label: string, reason: string, requiresEntry: boolean, ...values: unknown[]) {
    exceptions.push({ field, label, reason, requiresEntry, fingerprint: JSON.stringify([reason, ...values]) });
  }
  const nameWarning = !line.reviewOriginal || line.name === line.reviewOriginal.name ? evidence?.warnings : [];
  const nameReason = nameReviewReason(line.name, evidence?.productCode, nameWarning);
  if (nameReason) add("name", "물품명", nameReason, !line.name.trim(), line.name, evidence?.productCode, line.itemId);
  if (!line.specNotPrinted && (!line.reviewOriginal || line.reviewOriginal.spec === line.spec) && receiptSpecNeedsReview(evidence?.warnings)) {
    add("spec", "규격", "규격 글자가 흐리게 읽혔습니다. 원본의 용량·입수와 대조하세요.", false, line.spec);
  }
  const quantity = Number(line.quantity), price = Number(line.unitPrice);
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    add("quantity", "수량", "구매한 포장 단위의 수량을 원본에서 확인해 입력하세요.", true, line.quantity);
  } else if (suspiciousNumberOrder(quantity, price, refs)) {
    let reason = "큰 수량에 낮은 단가가 읽혔습니다.";
    if (quantity === refs?.recentUnitPrice) reason = "수량 칸에 이 물품의 최근 입고 단가와 같은 숫자가 읽혔습니다.";
    else if (price === refs?.remaining) reason = "단가 칸에 남은 발주 수량과 같은 숫자가 읽혔습니다.";
    add("quantity", "수량·단가", reason + " 원본의 수량·단가 열 순서를 대조하세요.",
      false, quantity, price, evidence?.lineAmount, refs?.remaining, refs?.recentUnitPrice);
  } else if (unknownNumberOrder(evidence)) {
    add("quantity", "수량·단가", "열 제목을 읽지 못했습니다. 원본의 수량과 단가가 어느 쪽에 인쇄됐는지 확인하세요.",
      false, quantity, line.unitPrice, evidence?.lineAmount);
  }
  return exceptions;
}

/** Applying a reviewed crop confirms its spelling. A code in the name and
 * uncertainty about the ordering of two numeric columns need separate decisions. */
export function reviewedReceiptSpelling(line: ReviewLine, field: "name" | "spec") {
  if (field === "name" && receiptNameNeedsReview(line.name, [], line.evidence?.productCode)) return undefined;
  return receiptCellReview(line).find(issue => issue.field === field)?.fingerprint;
}

/** Structural checks for OCR proposals. A reconciled amount cannot verify a spelling. */
export function assessReceiptPreview(preview: InventoryReceiptPreview): string[] {
  const reasons: string[] = [];
  if (preview.warnings.includes(overlappingReceiptWarning)) reasons.push(overlappingReceiptWarning);
  if (!preview.lines.length) return [...reasons, "품목 행을 읽지 못했습니다. 품명과 금액 열이 함께 보이게 영역을 선택하세요."];
  const unnamed = preview.lines.filter(line => receiptNameNeedsReview(line.name, line.evidence?.warnings, line.evidence?.productCode));
  if (unnamed.length) reasons.push(`품목 ${unnamed.length}행의 이름을 원본에서 확인하세요.`);
  const uncertainSpecs = preview.lines.filter(line => receiptSpecNeedsReview(line.evidence?.warnings));
  if (uncertainSpecs.length) reasons.push(`품목 ${uncertainSpecs.length}행의 규격을 원본에서 확인하세요.`);
  const reversed = preview.lines.filter(line => unknownNumberOrder(line.evidence) ||
    suspiciousNumberOrder(Number(line.quantity), Number(line.unitPrice)));
  if (reversed.length) reasons.push(`품목 ${reversed.length}행의 수량·단가 순서를 원본에서 확인하세요.`);
  const incomplete = preview.lines.filter(line => !Number.isSafeInteger(line.quantity) || (line.quantity ?? 0) < 1
    || !Number.isSafeInteger(line.unitPrice) || (line.unitPrice ?? -1) < 0 || line.evidence?.lineAmount == null);
  if (incomplete.length) reasons.push(`품목 ${incomplete.length}행의 수량·단가·금액을 모두 대조할 수 없습니다.`);
  const arithmetic = preview.lines.filter(line => line.quantity != null && line.unitPrice != null && line.evidence?.lineAmount != null
    && line.quantity * line.unitPrice !== line.evidence.lineAmount);
  if (arithmetic.length) reasons.push(`품목 ${arithmetic.length}행에서 수량×단가와 기재 금액이 다릅니다.`);
  if (preview.warnings.includes(posReviewWarning)) reasons.push(posReviewWarning);
  if (preview.evidence?.reconciliation === "mismatch") reasons.push("품목 금액과 원문 금액 대조에서 차이가 있습니다. 할인·합계와 누락된 품목을 확인하세요.");
  else if (preview.evidence?.reconciliation !== "matched") reasons.push("문서 합계를 대조할 수 없습니다. 원본에서 합계와 품목 수를 확인하세요.");
  return reasons;
}

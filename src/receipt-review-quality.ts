import { posReviewWarning } from "./inventory-evidence-parser";
import type { InventoryReceiptPreview } from "./inventory-receipt";

/** Structural checks for OCR proposals. A reconciled amount cannot verify a spelling. */
export function assessReceiptPreview(preview: InventoryReceiptPreview): string[] {
  const reasons: string[] = [];
  if (!preview.lines.length) return ["품목 행을 읽지 못했습니다. 품명과 금액 열이 함께 보이게 영역을 선택하세요."];
  const unnamed = preview.lines.filter(line => !/[\p{L}]/u.test(line.name) || /\uFFFD/u.test(line.name));
  if (unnamed.length) reasons.push(`품목 ${unnamed.length}행의 이름을 원본에서 확인하세요.`);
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

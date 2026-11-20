import { describe, expect, it } from "vitest";
import { parseInventoryEvidenceText, posReviewWarning } from "../src/inventory-evidence-parser";
import { parseInventoryPaste } from "../src/inventory-paste-intake";
import { assessReceiptPreview } from "../src/receipt-review-quality";

const header = "품명 단가 수량 금액";
const items = [
  "봄나물국 5,500 3 16,500",
  "보리차 1,400 5 7,000",
  "곡물죽 3,200 2 6,400",
  "두부전 2,850 2 5,700",
];
const fiscalLabels = "주문합계 공급가 부가세";
const totals = [fiscalLabels, "35,470 32,245 3,225", "총할인금액 : 130", "합계 금액 : 35,470"];
const read = (lines: string[]) => parseInventoryEvidenceText(lines.join("\n"), { format: "receipt" });

describe("restaurant POS item, fiscal and payment sections", () => {
  it("retains four menu rows and the printed fiscal amounts, even when the discount percentage is not a percent of all items", () => {
    const lines = [header, ...items, "<<2% D/C>> -130", ...totals, "[신용카드 승인내역]", "거래 승인 1 2 3", "합계 999"];
    const proposals = [read(lines), parseInventoryEvidenceText(lines.join("\n").replace(/ /gu, "\t")), parseInventoryPaste(lines.join("\n").replace(/ /gu, "\t"))];
    for (const result of proposals) {
      expect(result.lines.map(line => [line.name, line.quantity, line.unitPrice, line.evidence?.lineAmount])).toEqual([
        ["봄나물국", 3, 5500, 16500], ["보리차", 5, 1400, 7000], ["곡물죽", 2, 3200, 6400], ["두부전", 2, 2850, 5700],
      ]);
      expect(result.evidence).toMatchObject({ itemAmount: 35600, documentAmount: 35470, orderAmount: 35470, supplyAmount: 32245, taxAmount: 3225, discountAmount: 130, reconciliation: "matched" });
      expect(result.rawText).not.toMatch(/신용카드|거래 승인|999/u);
      expect(assessReceiptPreview(result)).toEqual([]);
    }
  });

  it("keeps reading items after a signed discount and excludes a separate approval block without a preceding subtotal", () => {
    const result = read([header, ...items.slice(0, 2), "할인 -130", ...items.slice(2), ...totals]);
    expect(result.lines).toHaveLength(4);
    expect(result.evidence).toMatchObject({ discountAmount: 130, reconciliation: "matched" });
    const paid = read([header, items[0], "D/C −130", "[매출전표 사본]", "거래 승인 1 2 3"]);
    expect(paid.lines.map(line => line.name)).toEqual(["봄나물국"]);
    expect(paid.evidence).toMatchObject({ discountAmount: 130, documentAmount: null, reconciliation: "unavailable" });
  });

  it("leaves missing fiscal cells unconfirmed and marks contradictory printed amounts for review", () => {
    const incomplete = read([header, ...items, fiscalLabels, "35,470 3,225", ...totals.slice(2)]);
    expect(incomplete.evidence).toMatchObject({ orderAmount: null, supplyAmount: null, taxAmount: null, reconciliation: "unavailable" });
    expect(assessReceiptPreview(incomplete)).toContain(posReviewWarning);
    const inconsistent = read([header, ...items, fiscalLabels, "35,470 32,245 3,265", ...totals.slice(2)]);
    expect(inconsistent.evidence).toMatchObject({ supplyAmount: 32245, taxAmount: 3265, documentAmount: 35470, reconciliation: "mismatch" });
    const unlabeled = read([header, ...items, "-130", "합계 금액 : 35,470"]);
    expect(unlabeled.evidence?.discountAmount).toBeNull();
    const besideAnotherSlip = read([header, ...items, "할인금액    -130   DC.", "결제금액    35,470    XYZ"]);
    expect(besideAnotherSlip.evidence).toMatchObject({ discountAmount: null, documentAmount: null, reconciliation: "unavailable" });
    expect(assessReceiptPreview(besideAnotherSlip)).toContain(posReviewWarning);
  });

  it("does not double inventory for a second receipt footer or merge complete rows from neighbouring slips", () => {
    const first = [header, items[0], "합계 16500", "카드 승인"];
    const result = read([...first, ...first]);
    expect(result.lines.map(line => line.name)).toEqual(["봄나물국"]);
    expect(result.evidence?.reconciliation).toBe("unavailable");
    expect(assessReceiptPreview(result)).toContain(posReviewWarning);
    for (const lines of [[header + "  " + header, items[0] + "  " + items[0]], [header, items[0] + "  " + items[1]]]) {
      expect(() => read(lines)).toThrow(/한 장의 품목 영역/u);
    }
    const twoOrders = read([header, items[0], items[0], "합계 33,000"]);
    expect(twoOrders.lines).toHaveLength(2);
    expect(twoOrders.evidence?.reconciliation).toBe("matched");
  });
});

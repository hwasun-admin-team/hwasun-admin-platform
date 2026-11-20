import { describe, expect, it } from "vitest";
import { parseInventoryEvidenceText } from "../src/inventory-evidence-parser";
import { parseInventoryPaste } from "../src/inventory-paste-intake";
import { validateInventoryReceiptPreview } from "../src/inventory-receipt";
import { assessReceiptPreview } from "../src/receipt-review-quality";

const header = "코드  품명및 규격  수량  단 가  금 액";
const twoItems = [
  "거래일자: 2031-04-09", "구매자: SYNTHETIC_PRIVATE", header, "----------------",
  "1 [합성] 학습 카드280개 x5", "7000000000111 3 12,000 36,000",
  "2 합성 보관팩 50L 10장(x10)", "* 0200000000222 4 1,100 4,400",
  "상 품 합 계 40,400", "과 세 금 액 32,727", "부 가 세 액 3,273", "면 세 금 액 4,400",
  "받 을 금 액: 40,400", "받은금액 50,000", "거스름돈 9,600", "코드앞에 * 표시는 면세상품입니다",
  "90 합성 결제 꼬리말", "03 2 500 1,000",
];
const parse = (text: string) => parseInventoryEvidenceText(text, { format: "receipt", filename: "synthetic.jpg" });

describe("번호가 있는 두 줄 매장 전표", () => {
  it.each([parse, parseInventoryPaste])("상품행과 코드행을 결합하고 포장 규격, 면세 품목, 결제 근거를 따로 보존한다", read => {
    const preview = read(twoItems.join("\n"));
    expect(preview.lines).toHaveLength(2);
    expect(preview.lines[0]).toMatchObject({ name: "[합성] 학습 카드 280개입 x5", spec: "280개 x5", quantity: 3, unitPrice: 12000, evidence: { lineAmount: 36000, productCode: "7000000000111", source: { row: 5 } } });
    expect(preview.lines[1]).toMatchObject({ name: "합성 보관팩 50L 10장(x10)", spec: "50L 10장(x10)", quantity: 4, unitPrice: 1100, evidence: { lineAmount: 4400, productCode: "0200000000222", source: { row: 7 } } });
    expect(preview.evidence).toMatchObject({ itemAmount: 40400, documentAmount: 40400, supplyAmount: 32727, taxAmount: 3273, exemptAmount: 4400, reconciliation: "matched" });
    expect(preview.rawText).not.toMatch(/SYNTHETIC_PRIVATE|거스름돈|꼬리말/);
    expect(assessReceiptPreview(preview)).toEqual([]);
  });

  it("소계가 없는 16행 전표에서 반복되는 짧은 코드와 물품별 수량을 유지한다", () => {
    const items = Array.from({ length: 16 }, (_, i) => [
      (i + 1) + " 합성 연습품 " + (i + 1) + "호", (i < 13 ? "7000000000" + String(100 + i) : "03") + " 2 250 500",
    ]).flat();
    const text = [header, ...items, "과세금액 7,273", "부가세 727", "결제금액 8,000"].join("\n");
    const preview = parse(text);
    expect(preview.lines).toHaveLength(16);
    expect(preview.lines.slice(-3).map(line => [line.name, line.quantity, line.evidence?.productCode])).toEqual([["합성 연습품 14호", 2, "03"], ["합성 연습품 15호", 2, "03"], ["합성 연습품 16호", 2, "03"]]);
    expect(preview.evidence).toMatchObject({ documentAmount: 8000, exemptAmount: null, supplyAmount: 7273, taxAmount: 727, reconciliation: "matched" });
    const crop = parse(items.slice(-6).join("\n"));
    expect(crop.lines).toHaveLength(3);
    expect(crop.evidence?.documentAmount).toBeNull();
  });

  it("읽을 수 없는 이름은 구매 수치를 보존하며 다른 행의 이름이나 수량을 빌리지 않는다", () => {
    const preview = parse([header, "1 이름을 읽은 품목", "03 2 500 1,000", "ER", "03 4 200 800", "3 가격 손상 품목 80개", "03 2 ? 600", "4 숫자줄 누락 품목 40장", "합계 2,400"].join("\n"));
    expect(preview.lines.map(line => [line.name, line.quantity, line.unitPrice, line.evidence?.lineAmount])).toEqual([
      ["이름을 읽은 품목", 2, 500, 1000], ["", 4, 200, 800], ["가격 손상 품목 80개입", 2, null, 600], ["숫자줄 누락 품목 40장", null, null, null],
    ]);
    expect(validateInventoryReceiptPreview(preview)).toContainEqual(expect.objectContaining({ row: 1, field: "name" }));
    expect(assessReceiptPreview(preview).join(" ")).toContain("구분하지 못한 줄");
  });

  it("품목 합계가 일치해도 명시된 세금 소계가 다르면 검토를 요청한다", () => {
    const preview = parse(twoItems.join("\n").replace("32,727", "30,000"));
    expect(preview.evidence).toMatchObject({ supplyAmount: 30000, exemptAmount: 4400, reconciliation: "mismatch" });
    expect(preview.warnings.join(" ")).toContain("과세금액·부가세·면세금액");
  });

  it("묶음 기호가 식별되지 않은 인쇄 규격의 괄호 값은 보이는 대로 두고 재검수를 안내한다", () => {
    const preview = parse([header, "1 합성 봉투 20장(5)", "03 3 500 1500", "받을금액 1500"].join("\n"));
    expect(preview.lines[0]).toMatchObject({ name: "합성 봉투 20장(5)", spec: "20장(5)", quantity: 3 });
    expect(preview.lines[0].evidence?.warnings).toContainEqual(expect.stringContaining("괄호 숫자"));
  });

  it("표제가 명확한 전표는 모든 이름을 놓쳐도 바코드와 금액 줄을 수동 검수용으로 남긴다", () => {
    const preview = parse([header, "손상된 첫 줄", "*7300000000111 3 500 1500", "받을금액 1500"].join("\n"));
    expect(preview.lines).toHaveLength(1);
    expect(preview.lines[0]).toMatchObject({ name: "", quantity: 3, evidence: { productCode: "7300000000111", lineAmount: 1500 } });
    expect(assessReceiptPreview(preview).join(" ")).toContain("이름을 원본에서");
  });

  it("받은금액·거스름돈과 합계 줄의 수량은 결제 총액으로 사용하지 않는다", () => {
    const preview = parse([header, "1 합성 연필", "03 2 500 1000", "합계 2 1000", "상품합계 1000", "받은금액 5000", "거스름돈 4000"].join("\n"));
    expect(preview.evidence).toMatchObject({ itemAmount: 1000, documentAmount: null, reconciliation: "unavailable" });
  });
});

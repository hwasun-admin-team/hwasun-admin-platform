import { describe, expect, it } from "vitest";
import { prepareInventoryIntakePreview, receiptPackageDiffers, receiptSkuKey } from "../src/inventory-intake-proposals";
import type { InventoryReceiptLine, InventoryReceiptPreview } from "../src/inventory-receipt";

const line = (changes: Partial<InventoryReceiptLine> = {}): InventoryReceiptLine => ({
  category: "", categorySource: "missing", categoryReason: "원문 분류 미확인", name: "합성 물품", spec: "", unit: "",
  quantity: null, unitPrice: null, acquisitionDate: "", raw: "합성 원문", ...changes,
});
const preview = (...lines: InventoryReceiptLine[]): InventoryReceiptPreview => ({ date: "", vendor: "합성 공급처", reference: "", lines, rawText: "합성 원문", warnings: [] });

describe("editable intake defaults", () => {
  it("keeps an explicit category and packaging unit ahead of keyword suggestions", () => {
    const input = preview(line({ name: "합성 색연필", category: "기관 지정 분류", categorySource: "explicit", categoryReason: "원문 분류 열", unit: "세트" }));
    expect(prepareInventoryIntakePreview(input).lines[0]).toEqual(input.lines[0]);
  });

  it.each([
    ["합성 볼펜", "문구·사무용품"], ["합성 생수", "식품·급간식"], ["합성 색종이", "교육·미술재료"],
    ["합성 인생수업 1~3권 세트", "도서"], ["합성 인생수업", "기타"], ["합성 생수500ml", "식품·급간식"],
    ["합성 종이컵", "생활·주방용품"], ["합성 공구함", "시설·공구"], ["합성 의자", "비품·가구"],
  ])("proposes a reviewable category for %s", (name, category) => {
    const result = prepareInventoryIntakePreview(preview(line({ name, unit: "묶음" })));
    expect(result.lines[0]).toMatchObject({ category, categorySource: "suggested", unit: "묶음" });
    expect(result.warnings.join(" ")).toContain("수정 가능한 제안");
  });

  it("uses visible fallback defaults without inventing missing quantity, dates, price or specification", () => {
    const input = preview(line());
    input.warnings = ["구분을 확인하지 못한 행은 비워 두었습니다.", "확인되지 않은 단가는 미입력 상태입니다. 0원으로 추정하지 않습니다."];
    const result = prepareInventoryIntakePreview(input);
    expect(result.lines[0]).toMatchObject({ category: "기타", categorySource: "suggested", unit: "개", unitSuggested: true, spec: "", quantity: null, unitPrice: null, acquisitionDate: "" });
    expect(result.date).toBe("");
    expect(result.warnings).not.toContain("구분을 확인하지 못한 행은 비워 두었습니다.");
    expect(result.warnings.join(" ")).toContain("‘기타’로 제안");
    expect(result.warnings.join(" ")).toContain("‘개’를 기본 단위로 제안");
    expect(result.warnings.join(" ")).toContain("0원으로 추정하지 않습니다");
    expect(input.lines[0]).toMatchObject({ category: "", unit: "" });
  });

  it("keeps an unread printed unit blank for the reviewer", () => {
    const parsed = preview(line({ evidence: {
      source: { row: 3 }, lineAmount: null, supplyAmount: null, taxAmount: null,
      amountBasis: "unspecified", unitPriceSource: "missing", unconfirmedFields: ["unit"], warnings: [],
    } }));
    const result = prepareInventoryIntakePreview(parsed);
    expect(result.lines[0].unit).toBe("");
    expect(result.lines[0].unitSuggested).toBeUndefined();
    expect(result.warnings.join(" ")).not.toContain("‘개’를 기본 단위로 제안");
  });

  it("uses a literal source category label before a keyword or fallback", () => {
    const result = prepareInventoryIntakePreview(preview(line({ name: "합성 볼펜", raw: "분류: 교육 교구" })));
    expect(result.lines[0]).toMatchObject({ category: "교육 교구", categorySource: "explicit" });
  });

  it("preserves original facts and isolates nested financial evidence from the editable result", () => {
    const input = preview(line({ quantity: 2, unitPrice: 1500, spec: "12색", evidence: {
      source: { filename: "synthetic.pdf", page: 2, row: 3 }, lineAmount: 3000, supplyAmount: null, taxAmount: null,
      amountBasis: "tax-included", unitPriceSource: "derived", warnings: ["합성 원문 경고"],
    } }));
    input.evidence = { format: "table", documentAmount: 3500, itemAmount: 3000, shippingAmount: 500, discountAmount: 0, taxAmount: null, reconciliation: "matched", warnings: [] };
    const original = structuredClone(input);
    const result = prepareInventoryIntakePreview(input);
    expect(result.rawText).toBe(input.rawText);
    expect(result.lines[0]).toMatchObject({ quantity: 2, unitPrice: 1500, spec: "12색", raw: input.lines[0].raw, evidence: input.lines[0].evidence });
    expect(result.evidence).toEqual(input.evidence);
    result.lines[0].evidence!.warnings.push("편집 시험");
    result.evidence!.shippingAmount = 999;
    expect(input).toEqual(original);
  });
});

describe("receipt package identity", () => {
  const sku = (name: string, spec = "", unit = "개") => ({ name, spec, unit });

  it("keeps the number of purchased packs and its price through review without changing the original", () => {
    const original = preview(line({ name: "합성 커피", spec: "280개", quantity: 3, unitPrice: 4200 }));
    const prepared = prepareInventoryIntakePreview(original);
    expect(prepared.lines[0]).toMatchObject({ name: "합성 커피 280개입", spec: "280개", quantity: 3, unitPrice: 4200 });
    expect(original.lines[0].name).toBe("합성 커피");
    expect(prepareInventoryIntakePreview(prepared).lines).toEqual(prepared.lines);
  });

  it("matches the same printed size in a legacy spec or title and keeps sizes and units distinct", () => {
    const draft = sku("합성 커피 280개입");
    expect(receiptSkuKey(sku("합성 커피", "280개"))).toBe(receiptSkuKey(draft));
    expect(receiptSkuKey(sku("합성 봉투", "50L 10장(x10)"))).toBe(receiptSkuKey(sku("합성 봉투 50L 10장×10")));
    for (const other of [sku("합성 커피"), sku("합성 커피", "28개"), sku("합성 커피", "1280개"), sku("합성 커피", "280개", "통")]) {
      expect(receiptSkuKey(draft)).not.toBe(receiptSkuKey(other));
      expect(receiptPackageDiffers(draft, other)).toBe(true);
    }
    expect(receiptPackageDiffers(draft, sku("합성 커피", "280개"))).toBe(false);
    expect(receiptPackageDiffers(sku(""), draft)).toBe(false);
  });

  it("requires any model, colour or additional specification as well as the package size to match", () => {
    const withModel = sku("합성 봉투", "빨강 AB100 20장");
    expect(receiptSkuKey(withModel)).not.toBe(receiptSkuKey(sku("합성 봉투 20장")));
    expect(receiptSkuKey(withModel)).not.toBe(receiptSkuKey(sku("합성 봉투", "파랑 AB100 20장")));
    expect(receiptSkuKey(sku("합성 봉투", "A4"))).not.toBe(receiptSkuKey(sku("합성 봉투", "A5")));
  });
});

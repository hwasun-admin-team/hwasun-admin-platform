import { describe, expect, it } from "vitest";
import { parseInventoryPaste } from "../src/inventory-paste-intake";
import { inventoryReceiptLimits, validateInventoryReceiptPreview } from "../src/inventory-receipt";

describe("reviewable inventory clipboard intake", () => {
  it.each([",", "\t"])("maps the shared inventory sheet when pasted with %j separators", (delimiter) => {
    const paste = [
      ["연번", "고유번호", "물품명", "규격", "수량", "단가", "금액", "보관위치", "구분 (물품분류)"],
      ["51", "00110051a", "색연필", "12색", "2", "130", "200", "보관실 1", "교육 > 수업 재료"],
    ].map(row => row.join(delimiter)).join("\n");
    const result = parseInventoryPaste(paste);
    expect(result.lines[0]).toMatchObject({ name: "색연필", location: "보관실 1", category: "교육 > 수업 재료", categorySource: "explicit", quantity: 2, unitPrice: 130, evidence: { productCode: "00110051a", lineAmount: 200 } });
    expect(result.lines[0]).not.toHaveProperty("serial");
    expect(result.lines[0]).not.toHaveProperty("productCode");
    expect(result.evidence?.reconciliation).toBe("mismatch");
  });

  it("reads an Excel clipboard table with metadata, quoted tabs/newlines and original physical row references", () => {
    const result = parseInventoryPaste('거래일자\t2031-04-09\n거래처\tSYNTHETIC_VENDOR\n주소\tSYNTHETIC_PRIVATE_ADDRESS\n구분\t품명\t규격\t수량\t단위\t단가\t금액\n교육\t"SYNTHETIC\nITEM"\t"A4\t""투명"""\t2\t개\t3000\t6000\n교육\tSYNTHETIC_SECOND\t\t1\t개\t0\t0\n합계\t6000');
    expect(result).toMatchObject({ date: "2031-04-09", vendor: "SYNTHETIC_VENDOR" });
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({ name: "SYNTHETIC ITEM", spec: 'A4\t"투명"', category: "교육", quantity: 2, unitPrice: 3000, evidence: { source: { row: 5 }, lineAmount: 6000, unitPriceSource: "explicit" } });
    expect(result.lines[1]).toMatchObject({ unitPrice: 0, evidence: { source: { row: 7 } } });
    expect(result.evidence).toMatchObject({ documentAmount: 6000, itemAmount: 6000, reconciliation: "matched" });
    expect(result.rawText).not.toContain("SYNTHETIC_PRIVATE_ADDRESS");
  });

  it("reads POS text pasted from a receipt, retaining the printed price-first order and the amount after discount", () => {
    const result = parseInventoryPaste("품명   단가 수량 =H\n연필     1, 300 3    3, 900\n총 할인 금액 : -100\n결제 금액 : 3, 800");
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ name: "연필", quantity: 3, unitPrice: 1300, evidence: { lineAmount: 3900 } });
    expect(result.evidence).toMatchObject({ itemAmount: 3900, discountAmount: 100, documentAmount: 3800, reconciliation: "matched" });
  });

  it("keeps quoted CSV values literal, treats formulas as unconfirmed values and never merges repeated product names", () => {
    const result = parseInventoryPaste('\uFEFF분류,제품명,규격,개수,단위,단가,취득일\r\n교육,"SYNTHETIC, ITEM",A4,2,개,"1,500",2031.4.9\r\n교육,"SYNTHETIC, ITEM",A3,=1+1,개,=100*2,2031.4.9');
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({ name: "SYNTHETIC, ITEM", quantity: 2, unitPrice: 1500, acquisitionDate: "2031-04-09" });
    expect(result.lines[1]).toMatchObject({ name: "SYNTHETIC, ITEM", spec: "A3", quantity: null, unitPrice: null });
    expect(validateInventoryReceiptPreview(result).some(issue => issue.row === 1 && issue.field === "quantity")).toBe(true);
  });

  it("reuses receipt text recognition while excluding costs, tax, totals and private recipient headers from stock", () => {
    const result = parseInventoryPaste("거래일자: 2031-04-09\n거래처: SYNTHETIC_VENDOR\n수령인: SYNTHETIC_PRIVATE_PERSON\n색연필 2개 6000\n배송비 2,000\n할인금액 500\n부가세 600\n총결제금액 8,100\n금액: 8,100");
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ name: "색연필", quantity: 2, unit: "개", unitPrice: 3000, evidence: { source: { row: 4 }, unitPriceSource: "derived" } });
    expect(result.evidence).toMatchObject({ documentAmount: 8100, shippingAmount: 2000, discountAmount: 500, taxAmount: 600, itemAmount: null, reconciliation: "unavailable" });
    expect(result.rawText).not.toMatch(/SYNTHETIC_PRIVATE_PERSON|배송비|할인금액|부가세|총결제금액/);
    expect(result.warnings.join(" ")).toContain("재고 품목에서 제외");
  });

  it("does not invent dates, units, quantities or source prices when receipt suffixes are ambiguous", () => {
    const result = parseInventoryPaste("SYNTHETIC_PACKAGE 20개입 5000\nSYNTHETIC_PRODUCT 1000\n배송지 라벨 2개 3000");
    expect(result.date).toBe("");
    expect(result.lines[0]).toMatchObject({ name: "SYNTHETIC_PACKAGE 20개입", quantity: null, unit: "", unitPrice: null, acquisitionDate: "" });
    expect(result.lines[1]).toMatchObject({ quantity: null, unitPrice: null });
    expect(result.lines[2]).toMatchObject({ name: "배송지 라벨", quantity: 2, unitPrice: 1500 });
    expect(validateInventoryReceiptPreview(result).map(issue => issue.field)).toEqual(expect.arrayContaining(["date", "quantity", "unit"]));
  });

  it("leaves contradictory receipt totals unresolved and never selects the first amount", () => {
    const result = parseInventoryPaste("SYNTHETIC_ITEM 1개 1000\n합계 1000\n합계 2000\n배송비 1 1000 1000");
    expect(result.lines).toHaveLength(1);
    expect(result.evidence).toMatchObject({ documentAmount: null, shippingAmount: null, reconciliation: "unavailable" });
    expect(result.warnings.join(" ")).toContain("서로 다른 합계");
  });

  it("retains existing source item-amount facts when a spaced PDF table also has excluded charges", () => {
    const result = parseInventoryPaste("품명  수량  단가  금액\nSYNTHETIC_ITEM  2  3000  6000\n배송비  2000\n합계  8000");
    expect(result.lines).toHaveLength(1);
    expect(result.evidence).toMatchObject({ itemAmount: 6000, documentAmount: 8000, shippingAmount: 2000, reconciliation: "unavailable" });
    expect(result.lines[0].evidence).toMatchObject({ source: { row: 2 }, lineAmount: 6000, unitPriceSource: "explicit" });
  });

  it("keeps recognized malformed tables as errors rather than loosely reinterpreting a quantity or truncating extra cells", () => {
    expect(() => parseInventoryPaste("품명,수량\nSYNTHETIC,1,000")).toThrow("열 수");
    expect(() => parseInventoryPaste('품명,수량\n"SYNTHETIC,2')).toThrow("따옴표");
    expect(() => parseInventoryPaste("품명\t수량\t개수\nSYNTHETIC\t1\t2")).toThrow("중복");
    expect(() => parseInventoryPaste('품명,수량\n"SYNTHETIC"뒤,2')).toThrow("따옴표");
    expect(() => parseInventoryPaste("배송비 1000\n합계 1000")).toThrow("품목 행");
  });

  it("bounds clipboard bytes, cells, columns and stock rows without silently truncating", () => {
    expect(() => parseInventoryPaste(" ")).toThrow("일반 텍스트");
    expect(() => parseInventoryPaste("물품\u0000 1개")).toThrow("일반 텍스트");
    expect(() => parseInventoryPaste("x".repeat(inventoryReceiptLimits.bytes + 1))).toThrow("512KB");
    expect(() => parseInventoryPaste("품명\t수량\n" + "가".repeat(2001) + "\t1")).toThrow("2,000자");
    expect(() => parseInventoryPaste(["품명", "수량", ...Array.from({ length: 19 }, (_, i) => `필드${i}`)].join("\t"))).toThrow("20열");
    expect(() => parseInventoryPaste("품명,수량\n" + Array.from({ length: 101 }, (_, i) => `SYNTHETIC_${i},1`).join("\n"))).toThrow("100행");
  });
});

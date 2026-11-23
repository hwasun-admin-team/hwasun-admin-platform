import { describe, expect, it } from "vitest";
import { parseReceiptText, receiptTextLimit } from "../src/receipt-parser";
import { receiptImageSize } from "../src/receipt-ocr";

describe("receipt recognition proposals", () => {
  it("reads explicitly headed rows, preserving names/specs and excluding totals", () => {
    const result = parseReceiptText("영수증\n상호: 검사 문구점\n거래번호: SAMPLE-9\n거래일자: 2026.11.11\n품명\t규격\t수량\t단가\t금액\n볼펜\t0.7mm\t10\t1,000\t10,000\n노트\tA4\t2\t2,500\t5,000\n합계 15,000\n합계금액 15000\n결제금액 15000\n카드승인 15000\n부가세 1,364\n카드 15,000");
    expect(result.date).toBe("2026-11-11"); expect(result.vendor).toBe("검사 문구점"); expect(result.reference).toBe("SAMPLE-9");
    expect(result.lines).toEqual([
      { name: "볼펜", spec: "0.7mm", unit: "", quantity: 10, unitPrice: 1000, raw: "볼펜\t0.7mm\t10\t1,000\t10,000" },
      { name: "노트", spec: "A4", unit: "", quantity: 2, unitPrice: 2500, raw: "노트\tA4\t2\t2,500\t5,000" },
    ]);
  });
  it("reads explicit English table headers without making total/tax rows into items", () => {
    const result = parseReceiptText("Merchant: Synthetic shop\nItem  Quantity  UnitPrice  Amount\nPencils  2  1000  2000\nTotal 2000\nTax 182");
    expect(result.vendor).toBe("Synthetic shop"); expect(result.lines).toHaveLength(1); expect(result.lines[0].quantity).toBe(2); expect(result.lines[0].unitPrice).toBe(1000);
  });
  it("uses the printed product names and pack size in the direct OCR draft", () => {
    const result = parseReceiptText("코드 품명 수량 단가 금액\n1 합성 커피믹스 280개\nALPHA 3 1200 3600\n2 A4 복사용지\n00AA/X 2 500 1000\n합계 4600");
    expect(result.lines.map(line => [line.name, line.quantity, line.unitPrice])).toEqual([
      ["합성 커피믹스 280개입", 3, 1200], ["A4 복사용지", 2, 500],
    ]);
  });
  it("never assumes quantity one or ambiguous numeric suffix order", () => {
    const result = parseReceiptText("볼펜 1000 2 2000\n노트 3500\n스케치북 2.5 1000 2500");
    expect(result.lines).toHaveLength(3);
    expect(result.lines.every(line => line.quantity === null && line.unitPrice === null)).toBe(true);
    expect(result.warnings.join(" ")).toContain("불확실");
  });
  it("uses explicit unit quantities and exact division only", () => {
    const result = parseReceiptText("연필 3개 1500\n파일 3개 1000\n용지 2박스 5000 10000");
    expect(result.lines.map(line => [line.quantity, line.unitPrice, line.unit])).toEqual([[3, 500, "개"], [3, null, "개"], [2, 5000, "박스"]]);
  });
  it("uses collapsed header order and invalidates mismatching total rather than inventing a discount", () => {
    const result = parseReceiptText("품명 수량 단가 금액\n볼펜 10 1000 9500\n노트 2 2000 4000");
    expect(result.lines[0].quantity).toBe(10); expect(result.lines[0].unitPrice).toBeNull();
    expect(result.lines[1].unitPrice).toBe(2000); expect(result.warnings.join(" ")).toContain("수량×단가");
  });
  it("keeps recognized header order when OCR underlines a title and misses a trailing title", () => {
    const result = parseReceiptText("품명  수량 _단가 =A\n볼펜  10 1000 10000");
    expect(result.lines[0].quantity).toBe(10); expect(result.lines[0].unitPrice).toBe(1000);
  });
  it("does not substitute current dates, invalid dates, vendor names or prices", () => {
    const result = parseReceiptText("2026-02-30\n한글 상점 이름\n품명  수량  금액\n노트  3  1000");
    expect(result.date).toBe(""); expect(result.vendor).toBe(""); expect(result.lines[0].unitPrice).toBeNull();
  });
  it("preserves textual HTML and formula-like values without executing or interpreting them", () => {
    const result = parseReceiptText("품명\t수량\t단가\t금액\n<img onerror=alert(1)>\t1\t1000\t1000\n=HYPERLINK(외부주소)\t1\t2000\t2000");
    expect(result.lines[0].name).toBe("<img onerror=alert(1)>"); expect(result.rawText).toContain("=HYPERLINK");
  });
  it("bounds text and item counts and reports a nonempty no-rows warning", () => {
    expect(() => parseReceiptText("a".repeat(receiptTextLimit + 1))).toThrow();
    const bounded = parseReceiptText(Array.from({ length: 205 }, (_, i) => `품목${i} 1개 100`).join("\n"));
    expect(bounded.lines).toHaveLength(200); expect(bounded.warnings.join(" ")).toContain("최대 200");
    expect(parseReceiptText("인식 실패").warnings.join(" ")).toContain("분리하지 못했습니다");
  });
  it("retains the original recognized text when Unicode number forms are normalized for parsing", () => {
    const result = parseReceiptText("품명\t수량\t단가\t금액\n노트\t２\t１０００\t２０００");
    expect(result.lines[0].quantity).toBe(2); expect(result.rawText).toContain("２");
  });
});

describe("bounded image decoding", () => {
  function png(width: number, height: number) { const bytes = new Uint8Array(24); bytes.set([137,80,78,71,13,10,26,10], 0); bytes.set([73,72,68,82],12); const view=new DataView(bytes.buffer); view.setUint32(16,width);view.setUint32(20,height);return bytes; }
  it("checks PNG dimensions before decoding and refuses oversized or zero images", () => {
    expect(receiptImageSize(png(1200,2000))).toEqual({ width:1200,height:2000 });
    expect(() => receiptImageSize(png(20000,20000))).toThrow(); expect(() => receiptImageSize(png(0,100))).toThrow();
  });
  it("rejects disguised SVG, truncated files and unknown image formats", () => {
    expect(() => receiptImageSize(new TextEncoder().encode('<svg width="100" height="100"/>'))).toThrow();
    expect(() => receiptImageSize(new Uint8Array([255,216,255,192]))).toThrow();
  });
});

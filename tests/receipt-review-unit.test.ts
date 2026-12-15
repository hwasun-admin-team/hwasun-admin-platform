import { describe, expect, it } from "vitest";
import type { InventoryReceiptLine } from "../src/inventory-receipt";
import { receiptUnitResolver } from "../src/receipt-review-unit";

const base: InventoryReceiptLine = { name: "합성 공책", spec: "A5", quantity: 2, unitPrice: 3000, category: "",
  categorySource: "missing", categoryReason: "", raw: "", unit: "", acquisitionDate: "" };
describe("review units", () => {
  it("suggests 개 only for genuinely absent units", () => {
    expect(receiptUnitResolver([])(base)).toEqual({ unit: "개", suggested: true });
    for (const unit of ["BOX", "팩", "권"]) {
      expect(receiptUnitResolver([])({ ...base, unit })).toEqual({ unit });
      expect(receiptUnitResolver([{ ...base, unit }])(base)).toEqual({ unit, catalog: true });
    }
    for (const unit of ["6,000", "6,000원", "미확인", "?"])
      expect(receiptUnitResolver([])({ ...base, unit })).toMatchObject({ unit: "", concern: expect.stringContaining("확인") });
    expect(receiptUnitResolver([])({ ...base, raw: "펜 20개/BOX 2 3000" })).toMatchObject({ unit: "", concern: expect.any(String) });
    for (const spec of ["5000매/BOX", "2팩", "6개입", "3권 세트", "1 BOX"])
      expect(receiptUnitResolver([])({ ...base, spec })).toMatchObject({ unit: "", concern: expect.stringContaining("확인") });
  });
  it("keeps an illegible unit or a visible packing clue out of the default path", () => {
    const resolve = receiptUnitResolver([]);
    for (const unit of ["알 수 없음", "N/A", "판독 불가", "확인 필요", "불확실"]) {
      expect(resolve({ ...base, unit }), unit).toMatchObject({ unit: "", concern: expect.stringContaining("확인") });
    }
    expect(resolve({ ...base, unit: "미기재" })).toEqual({ unit: "개", suggested: true });
    expect(resolve({ ...base, raw: "합성 공책\t권\t2\t3000" })).toMatchObject({ unit: "", concern: expect.stringContaining("확인") });
    expect(receiptUnitResolver([{ ...base, unit: "BOX" }])({ ...base, spec: "" }))
      .toMatchObject({ unit: "", concern: expect.stringContaining("BOX") });
    expect(resolve({ ...base, raw: "합성 자개 공책 2 3000" })).toEqual({ unit: "개", suggested: true });
  });
  it("separates a printed pack size from a received count, holding contradictory units", () => {
    const paper = { ...base, name: "합성 복사용지", spec: "5,000매/BOX", unit: "BOX" };
    const choose = receiptUnitResolver([paper]);
    expect(choose({ ...paper, unit: "" })).toEqual({ unit: "BOX", catalog: true });
    const packed = { ...base, spec: "6개입" };
    expect(receiptUnitResolver([{ ...packed, unit: "팩" }])(packed)).toMatchObject({
      unit: "팩", catalog: true, concern: expect.stringContaining("확인 필요"),
    });
    expect(choose(paper)).toEqual({ unit: "BOX" });
    expect(choose({ ...paper, unit: "매" })).toMatchObject({ unit: "매", concern: expect.stringContaining("확인") });
    expect(receiptUnitResolver([{ ...base, unit: "권" }, { ...base, unit: "묶음" }])(base).unit).toBe("");
    expect(receiptUnitResolver([{ ...base, unit: "팩" }])({ ...base, unit: "권" }).concern).toContain("대장");
  });
});

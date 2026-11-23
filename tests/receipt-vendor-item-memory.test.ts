import { describe, expect, it } from "vitest";
import { isDistinctReceiptVendorCode, receiptVendorCanRemember, receiptVendorCandidate, rememberReceiptVendorItem, type ReceiptVendorLine } from "../src/receipt-vendor-item-memory";

const scope = { userId: "reviewer-test", projectId: "org-test" };
const vendor = "연습 상점";
const source = { name: "견본 필기구", spec: "10개", unit: "팩", productCode: "STA-581A" };
const item = { id: "catalog-item-test", data: { name: "기본 펜 10개입", spec: "", unit: "팩", active: true } };
const codes = [source.productCode, "OTHER-051"];
function memory() {
  const values = new Map<string, string>();
  return { values, get length() { return values.size; }, key: (i: number) => Array.from(values.keys())[i] ?? null,
    getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
}

describe("receipt vendor item candidates", () => {
  it("learns solely from an explicit confirmation and persists no document or identity text", () => {
    const local = memory();
    expect(receiptVendorCandidate(scope, vendor, source, codes, [item], local)).toBeNull();
    expect(local.length).toBe(0);
    expect(rememberReceiptVendorItem(scope, vendor, source, codes, item, local)).toBe(true);
    expect(rememberReceiptVendorItem(scope, vendor, source, codes, item, local)).toBe(true);
    expect(receiptVendorCandidate(scope, vendor, { ...source, name: "원문 다시 판독" }, codes, [item], local)).toBe(item.id);
    const dump = JSON.stringify(Array.from(local.values));
    for (const raw of [scope.userId, scope.projectId, vendor, item.id, item.data.name, source.productCode, source.name, source.spec, source.unit]) {
      expect(dump).not.toContain(raw);
    }
    for (const key of local.values.keys()) expect(key).toMatch(/^hwasun\.receipt\.vendor-item\.v1:[a-f0-9]{64}(?::[a-f0-9]{64})?$/u);
    expect(receiptVendorCandidate(null, vendor, source, codes, [item], local)).toBeNull();
    expect(receiptVendorCandidate({ ...scope, userId: "another" }, vendor, source, codes, [item], local)).toBeNull();
    expect(receiptVendorCandidate({ ...scope, projectId: "another" }, vendor, source, codes, [item], local)).toBeNull();
    expect(receiptVendorCandidate(scope, "다른 상점", source, codes, [item], local)).toBeNull();
    expect(receiptVendorCandidate(scope, vendor, source, codes, [item], memory())).toBeNull();
    expect(receiptVendorCandidate(scope, vendor, source, codes, [{ ...item, data: { ...item.data, active: false } }], local)).toBeNull();
    expect(receiptVendorCandidate(scope, vendor, source, codes, [], local)).toBeNull();
  });

  it("proposes a comparison when a seller prints a different product with the same size and code", () => {
    const local = memory();
    expect(receiptVendorCanRemember(scope, vendor, source, codes, item, local)).toBe(true);
    expect(local.length).toBe(0);
    rememberReceiptVendorItem(scope, vendor, source, codes, item, local);
    const nextProduct = { ...source, name: "연습용 지우개" };
    const before = [...local.values];
    // The suggestion exposes only an ID. The source name and catalog stay intact for review.
    expect(receiptVendorCandidate(scope, vendor, nextProduct, codes, [item], local)).toBe(item.id);
    expect(nextProduct.name).toBe("연습용 지우개");
    expect(item.data.name).toBe("기본 펜 10개입");
    expect([...local.values]).toEqual(before);
  });

  it("accepts distinctive merchant references, including letters and a tax-exempt barcode", () => {
    for (const productCode of ["ARTPEN", "ST-178", "*8809000000246", "00000812"]) {
      const local = memory();
      const line = { ...source, productCode };
      expect(rememberReceiptVendorItem(scope, vendor, line, [productCode], item, local)).toBe(true);
      const scanned = { ...line, productCode: productCode.replace(/^\*/u, "") };
      expect(receiptVendorCandidate(scope, vendor, scanned, [scanned.productCode], [item], local)).toBe(item.id);
    }
  });

  it("requires a distinctive original code occurring exactly once and a known vendor and scope", () => {
    const local = memory();
    for (const productCode of ["", "03", "ABC", "A4", "AAAAAA", "00000000", "280개", "이것은 물품", "코드\n123456"]) {
      expect(rememberReceiptVendorItem(scope, vendor, { ...source, productCode }, [productCode], item, local)).toBe(false);
    }
    for (const documentCodes of [[], ["other"], [source.productCode, source.productCode]]) {
      expect(rememberReceiptVendorItem(scope, vendor, source, documentCodes, item, local)).toBe(false);
    }
    for (const unknownVendor of ["", "미상", "거래처 미확인"]) {
      expect(rememberReceiptVendorItem(scope, unknownVendor, source, codes, item, local)).toBe(false);
    }
    expect(rememberReceiptVendorItem(null, vendor, source, codes, item, local)).toBe(false);
    expect(local.length).toBe(0);
    expect(isDistinctReceiptVendorCode("＊8809000000246", ["8809000000246"])).toBe(true);
    expect(isDistinctReceiptVendorCode("8809000000246", ["8809000000246", "*8809000000246"])).toBe(false);
    expect(isDistinctReceiptVendorCode("03", ["03"])).toBe(false);
    rememberReceiptVendorItem(scope, vendor, source, codes, item, local);
    expect(receiptVendorCandidate(scope, vendor, source, [source.productCode, ...codes], [item], local)).toBeNull();
  });

  it("checks both printed and current catalog package, option and purchase unit", () => {
    const local = memory();
    expect(rememberReceiptVendorItem(scope, vendor, source, codes, item, local)).toBe(true);
    for (const changes of [{ spec: "20개입" }, { spec: "" }, { spec: "10개입 적색" }, { unit: "개" },
      { name: "견본 필기구 20개", spec: "10개" }]) {
      const changed: ReceiptVendorLine = { ...source, ...changes };
      expect(receiptVendorCandidate(scope, vendor, changed, codes, [item], local)).toBeNull();
      expect(rememberReceiptVendorItem(scope, vendor, changed, codes, item, local)).toBe(false);
    }
    const repacked = { ...item, data: { ...item.data, name: "기본 펜 20개입" } };
    expect(receiptVendorCandidate(scope, vendor, source, codes, [repacked], local)).toBeNull();
    expect(rememberReceiptVendorItem(scope, vendor, source, codes, repacked, local)).toBe(false);
  });

  it("distinguishes printed paper formats and lengths even when the specification moves into a product name", () => {
    for (const [size, wrongSize] of [["A4", "A3"], ["8×22.5cm", "8×12.5cm"], ["0.7mm", "0.5mm"]]) {
      const local = memory();
      const printed = { ...source, name: "연습 문구", spec: size };
      const catalog = { ...item, data: { ...item.data, name: "물품 " + size } };
      expect(rememberReceiptVendorItem(scope, vendor, printed, codes, catalog, local)).toBe(true);
      expect(receiptVendorCandidate(scope, vendor, { ...printed, spec: "", name: "문구 " + size }, codes, [catalog], local)).toBe(item.id);
      expect(receiptVendorCandidate(scope, vendor, { ...printed, spec: "", name: "문구 " + wrongSize }, codes, [catalog], local)).toBeNull();
    }
  });

  it("disables a shared code even after reload or further approvals of either catalog item", () => {
    const local = memory(), other = { ...item, id: "other-catalog-item" };
    expect(rememberReceiptVendorItem(scope, vendor, source, codes, item, local)).toBe(true);
    expect(receiptVendorCanRemember(scope, vendor, source, codes, other, local)).toBe(true);
    expect(rememberReceiptVendorItem(scope, vendor, source, codes, other, local)).toBe(false);
    expect(receiptVendorCanRemember(scope, vendor, source, codes, item, local)).toBe(false);
    expect(rememberReceiptVendorItem(scope, vendor, source, codes, item, local)).toBe(false);
    expect(receiptVendorCandidate(scope, vendor, source, codes, [item, other], local)).toBeNull();
    expect(receiptVendorCandidate(scope, vendor, source, codes, [other], local)).toBeNull();
  });

  it("fails closed when local storage is unavailable, interrupted or corrupt", () => {
    const local = memory();
    const denied = { ...local, setItem() { throw Error("unavailable"); }, getItem() { throw Error("unavailable"); } };
    expect(rememberReceiptVendorItem(scope, vendor, source, codes, item, denied)).toBe(false);
    expect(receiptVendorCandidate(scope, vendor, source, codes, [item], denied)).toBeNull();
    expect(rememberReceiptVendorItem(scope, vendor, source, codes, item, local)).toBe(true);
    const [claim, index] = [...local.values.keys()];
    local.setItem(claim, "corrupt");
    expect(receiptVendorCandidate(scope, vendor, source, codes, [item], local)).toBeNull();
    local.values.delete(index);
    expect(receiptVendorCandidate(scope, vendor, source, codes, [item], local)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { parseInventoryEvidenceTables, parseInventoryEvidenceText, type InventoryEvidenceTable, type InventoryEvidenceTableRow } from "../src/inventory-evidence-parser";

const row = (n: number, cells: string[], extra: Partial<InventoryEvidenceTableRow> = {}): InventoryEvidenceTableRow => ({ row: n, cells, ...extra });
const header = ["코드", "품명", "규격", "단위", "수량", "단가", "금액", "비고"];
const table = (rows: InventoryEvidenceTableRow[], sheet = "합성 명세서"): InventoryEvidenceTable => ({ sheet, rows });
const context = { filename: "synthetic-statement.xlsx", format: "barozon" as const };

describe("bounded reviewable evidence normalization", () => {
  it("imports inventory CSV headers and preserves missing or zero source amounts distinctly", () => {
    const result = parseInventoryEvidenceText("연번,고유번호,물품명,규격,수량,단가,금액,보관 위치,구분(물품분류)\n12,00110012a,실습 교구,,2,,,교무실,교육 > 특화\n13,,무상 양식,,1,0,0,,", { format: "table", filename: "inventory.csv" });
    expect(result.lines[0]).toMatchObject({ location: "교무실", category: "교육 > 특화", categorySource: "explicit", unitPrice: null,
      evidence: { source: { filename: "inventory.csv", row: 2 }, productCode: "00110012a", lineAmount: null } });
    expect(result.lines[1]).toMatchObject({ unitPrice: 0, evidence: { lineAmount: 0 } });
    expect(result.lines[1].evidence).not.toHaveProperty("productCode");
    expect(result.date).toBe("");
  });

  it("reassembles page tables, preserves VAT-included source totals and deduplicates repeated document summaries", () => {
    const columns = ["거래일시", "상품명", "수량", "거래액(VAT포함 원화)", "비고"];
    const totals = [row(20, ["총 거래액 합계", "20,000"]), row(21, ["배송비 합계", "2,500"]), row(22, ["할인금액", "1,000"]), row(23, ["실제 총 결제 금액", "21,500"])];
    const result = parseInventoryEvidenceTables([
      table([row(1, ["상호", "합성 공급 기업", "상호", "합성 구매 기관"]), row(2, columns), row(3, ["2031 04 09", "합성 교육 카드\n2개묶음", "3", "12,000", "수신인 정보는 반입 대상 아님"], { page: 1 }), ...totals], ""),
      table([row(1, columns), row(2, ["2031-04-09", "합성 정리 함", "2", "8,000", ""], { page: 2 }), ...totals], ""),
    ], { filename: "synthetic-market.pdf", format: "coupang" });
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({ name: "합성 교육 카드 2개묶음", quantity: 3, unitPrice: 4000, unit: "", spec: "", acquisitionDate: "2031-04-09", evidence: { source: { filename: "synthetic-market.pdf", page: 1, row: 3 }, lineAmount: 12000, taxAmount: null, amountBasis: "tax-included", unitPriceSource: "derived" } });
    expect(result.evidence).toMatchObject({ format: "coupang", itemAmount: 20000, documentAmount: 21500, shippingAmount: 2500, discountAmount: 1000, taxAmount: null, reconciliation: "matched" });
    expect(result.vendor).toBe("합성 공급 기업");
    expect(result.reference).toBe("");
    expect(result.rawText).not.toContain("구매 기관");
    expect(result.rawText).not.toContain("수신인 정보");
    expect(result.lines.map(line => line.name)).not.toContain("배송비 합계");
  });

  it("uses explicit supplier/date cells and verifies cached same-row arithmetic without executing formulas", () => {
    const items = Array.from({ length: 12 }, (_, i) => {
      const n = i + 11, q = i + 1, p = 100 + i;
      return row(n, [String(i + 1).padStart(5, "0"), `합성 교구 ${i}`, i % 2 ? "" : "합성 규격", "박스", String(q), String(p), "", ""], { formulaCells: { 6: { expression: `SUM(E${n}*F${n})`, cachedValue: String(q * p) } } });
    });
    const sum = items.reduce((n, item) => n + Number(item.formulaCells![6].cachedValue), 0);
    const result = parseInventoryEvidenceTables([table([
      row(2, ["", "", "공급자"]), row(3, ["일자", "2031-04-09"]), row(4, ["", "", "상호", "합성 공급 기업"]), row(5, ["상호", "합성 수령 기관"]),
      row(6, ["주소", "SYNTHETIC_PRIVATE_ADDRESS"]), row(7, ["연락처", "010-0000-0000"]), row(8, ["등록번호", "SYNTHETIC_PRIVATE_TAXID"]), row(9, ["금액", sum.toLocaleString("en-US") + "원"]), row(10, header), ...items,
      row(23, ["합계", "", "", "", "", "", ""], { formulaCells: { 6: { expression: "SUM(G11:G22)", cachedValue: String(sum) } } }),
    ])], { filename: "renamed-synthetic.xlsx" });
    expect(result.lines).toHaveLength(12);
    expect(result.vendor).toBe("합성 공급 기업");
    expect(result.evidence?.format).toBe("barozon");
    expect(result.date).toBe("2031-04-09");
    expect(result.lines[0]).toMatchObject({ quantity: 1, unitPrice: 100, evidence: { productCode: "00001", lineAmount: 100, unitPriceSource: "explicit", amountBasis: "unspecified", taxAmount: null } });
    expect(result.evidence).toMatchObject({ documentAmount: sum, itemAmount: sum, reconciliation: "matched", taxAmount: null });
    expect(result.warnings.join(" ")).toContain("수식을 실행하지 않고");
    expect(result.rawText).not.toMatch(/SYNTHETIC_PRIVATE|010-0000-0000|수령 기관/);
  });

  it("refuses unknown formula caches and leaves formula quantities and prices unconfirmed", () => {
    const result = parseInventoryEvidenceTables([table([row(1, header),
      row(11, ["1", "합성 제품 가", "", "개", "2", "3000", "", ""], { formulaCells: { 6: { expression: 'WEBSERVICE("https://example.invalid/")', cachedValue: "6000" } } }),
      row(12, ["2", "합성 제품 나", "", "개", "", "", "", ""], { formulaCells: { 4: { expression: "1+1", cachedValue: "2" }, 5: { expression: "3000", cachedValue: "3000" }, 6: { expression: "E12*F12", cachedValue: "6000" } } }),
      row(13, ["3", "합성 제품 다", "", "개", "2", "3000", "", ""], { formulaCells: { 6: { expression: "SUM(E13*F13)", cachedValue: "5000" } } }),
    ])], context);
    expect(result.lines.map(line => line.evidence?.lineAmount)).toEqual([null, null, null]);
    expect(result.lines[1]).toMatchObject({ quantity: null, unitPrice: null });
    expect(result.evidence?.reconciliation).toBe("unavailable");
    expect(result.rawText).not.toContain("WEBSERVICE");
  });

  it("keeps omitted optional columns distinct from unreadable printed numbers", () => {
    const names = parseInventoryEvidenceText("연번,제품명\n01,접는 자\n03,스티커");
    expect(names.lines.map(line => line.evidence?.source.printedNumber)).toEqual(["01", "03"]);
    expect(names.lines.every(line => !line.evidence?.unconfirmedFields?.length)).toBe(true);
    const faded = parseInventoryEvidenceTables([table([
      row(1, ["연번", "제품명", "수량", "단가", "금액"]),
      row(2, ["01", "접는 자", "3", "100", "300"], { uncertainCells: [3] }),
    ])]);
    expect(faded.lines[0]).toMatchObject({ unitPrice: null, evidence: { unconfirmedFields: ["unitPrice"] } });
  });

  it("does not round line amounts into guessed unit prices or turn package contents into quantities", () => {
    const result = parseInventoryEvidenceTables([table([row(1, ["상품명", "수량", "거래액"]), row(2, ["합성 물품 20개입", "3", "10,000"])])], { format: "coupang" });
    expect(result.lines[0]).toMatchObject({ name: "합성 물품 20개입", quantity: 3, unitPrice: null, evidence: { lineAmount: 10000, unitPriceSource: "missing" } });
    expect(result.warnings.join(" ")).toContain("반올림하지");
  });

  it("uses explicit VAT annotations rather than supplier context to classify source amounts", () => {
    const plain = parseInventoryEvidenceTables([table([row(1, ["상품명", "수량", "거래액"]), row(2, ["합성 물품", "2", "6000"]), row(3, ["합계", "6000"])])], { format: "coupang" });
    expect(plain.lines[0]).toMatchObject({ unitPrice: 3000, evidence: { amountBasis: "unspecified", unitPriceSource: "derived" } });
    expect(plain.evidence?.reconciliation).toBe("matched");
    const explicit = parseInventoryEvidenceTables([table([row(1, ["상품명", "수량", "거래액(VAT별도 원화)"]), row(2, ["합성 물품", "2", "6000"]), row(3, ["부가세", "600"]), row(4, ["합계", "6600"])])], { format: "coupang" });
    expect(explicit.lines[0].evidence?.amountBasis).toBe("tax-excluded");
    expect(explicit.evidence).toMatchObject({ itemAmount: 6000, taxAmount: 600, documentAmount: 6600, reconciliation: "matched" });
  });

  it("preserves individual dates and requires grouping when transaction dates differ", () => {
    const result = parseInventoryEvidenceTables([table([row(1, ["거래일시", "상품명", "수량", "단가"]), row(2, ["2031-04-09", "합성 가", "1", "100"]), row(3, ["2031-04-10", "합성 나", "2", "200"])])]);
    expect(result.date).toBe("");
    expect(result.lines.map(line => line.acquisitionDate)).toEqual(["2031-04-09", "2031-04-10"]);
    expect(result.warnings.join(" ")).toContain("날짜별로 나누어");
  });

  it("keeps source prices while flagging inconsistent source arithmetic instead of calling a matching footer reconciled", () => {
    const result = parseInventoryEvidenceTables([table([row(1, ["품명", "수량", "단가", "금액"]), row(2, ["합성 오류 원본", "3", "2000", "5000"]), row(3, ["합계", "5000"])])]);
    expect(result.lines[0].unitPrice).toBe(2000);
    expect(result.lines[0].evidence?.lineAmount).toBe(5000);
    expect(result.evidence?.reconciliation).toBe("mismatch");
  });

  it("classifies an inline English or Korean total as a footer rather than a stock item", () => {
    const result = parseInventoryEvidenceTables([table([row(1, ["name", "spec", "quantity", "unitprice", "amount"]), row(2, ["SYNTHETIC_ITEM", "SYNTHETIC_SPEC", "3", "1200", "3600"]), row(3, ["total: 3600"]), row(4, ["합계: 3600"])])]);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ quantity: 3, unitPrice: 1200 });
    expect(result.evidence).toMatchObject({ documentAmount: 3600, itemAmount: 3600, reconciliation: "matched" });
  });

  it("reads a fee line's amount column rather than its quantity and never makes fees inventory items", () => {
    const result = parseInventoryEvidenceTables([table([row(1, ["품명", "수량", "단가", "금액"]), row(2, ["합성 교구", "2", "3000", "6000"]), row(3, ["배송비", "1", "2000", "2000"]), row(4, ["할인금액", "1", "500", "500"]), row(5, ["합계", "7500"])])]);
    expect(result.lines).toHaveLength(1);
    expect(result.evidence).toMatchObject({ shippingAmount: 2000, discountAmount: 500, itemAmount: 6000, documentAmount: 7500, reconciliation: "matched" });
    const unresolved = parseInventoryEvidenceTables([table([row(1, ["품명", "수량", "단가", "금액"]), row(2, ["합성 교구", "2", "3000", "6000"]), row(3, ["배송비", "1", "2000", ""], { formulaCells: { 3: { expression: "EXTERNAL()", cachedValue: "2000" } } }), row(4, ["합계", "8000"])])]);
    expect(unresolved.evidence).toMatchObject({ shippingAmount: null, itemAmount: 6000, reconciliation: "unavailable" });
  });

  it("treats multiple different page totals as unresolved rather than summing repeated statement totals", () => {
    const result = parseInventoryEvidenceTables([table([row(1, ["품명", "수량", "금액"]), row(2, ["합성 가", "1", "1000"]), row(3, ["합계", "1000"]), row(4, ["합계", "2000"])])]);
    expect(result.evidence?.documentAmount).toBeNull();
    expect(result.evidence?.reconciliation).toBe("unavailable");
    expect(result.warnings.join(" ")).toContain("서로 다른");
  });

  it("imports quoted CSV without executing formulas or leaking header contacts", () => {
    const result = parseInventoryEvidenceText('거래처,합성 공급기업\n주소,PRIVATE_SYNTHETIC_ADDRESS\n분류,품명,규격,수량,단위,단가,금액,취득일\n교육,"합성, 물품","A4 ""투명""",2,개,0,0,2031-04-09\n교육,"=HYPERLINK(""https://example.invalid"")",A4,=1+1,개,100,,2031-04-09');
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({ name: "합성, 물품", spec: 'A4 "투명"', quantity: 2, unitPrice: 0 });
    expect(result.lines[1].quantity).toBeNull();
    expect(result.lines[1].name).toContain("=HYPERLINK");
    expect(result.rawText).not.toContain("PRIVATE_SYNTHETIC_ADDRESS");
  });

  it("excludes declared recipient, buyer and delivery fields from headerless OCR stock proposals and raw summaries", () => {
    const result = parseInventoryEvidenceText("거래일자: 2031-04-09\n거래처: SYNTHETIC_VENDOR\n수령인 SYNTHETIC_PERSON 01012345678\n배송지 SYNTHETIC_STREET 123\n구매자: SYNTHETIC_BUYER 987\n색연필 2개 3000");
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ name: "색연필", quantity: 2, unitPrice: 1500, evidence: { source: { row: 6 } } });
    expect(result.rawText).not.toMatch(/SYNTHETIC_PERSON|SYNTHETIC_STREET|SYNTHETIC_BUYER|01012345678/);
    const counted = parseInventoryEvidenceText("배송지 라벨 2개 3000");
    expect(counted.lines[0]).toMatchObject({ name: "배송지 라벨", quantity: 2 });
  });

  it("rejects excessive item output, ambiguous headers, malformed CSV and unsupported input without truncation", () => {
    expect(() => parseInventoryEvidenceTables([table([row(1, ["품名", "수량"])])])).toThrow("확인하지");
    expect(() => parseInventoryEvidenceTables([table([row(1, ["품명", "수량", "개수"]), row(2, ["합성", "1", "1"])])])).toThrow("중복");
    expect(() => parseInventoryEvidenceText('품명,수량\n"합성,2')).toThrow("따옴표");
    expect(() => parseInventoryEvidenceTables([table([row(1, ["품명", "수량"]), ...Array.from({ length: 101 }, (_, i) => row(i + 2, [`합성 ${i}`, "1"]))])])).toThrow("일부 행만 잘라");
    expect(() => parseInventoryEvidenceText("상호: 합성 기업\n주소: PRIVATE_SYNTHETIC_ADDRESS")).toThrow("품목 행");
  });
});

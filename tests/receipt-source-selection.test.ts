import { describe, expect, it } from "vitest";
import type { InventoryEvidenceTable } from "../src/inventory-evidence-parser";
import {
  canMapReceiptRows, mappedReceiptLines, receiptSourceHeader, receiptSourceMapping, receiptSourceWidth, sourceRowIsProtected, splitReceiptSourceTables, suggestedReceiptRows,
} from "../src/receipt-source-selection";

const table: InventoryEvidenceTable = {
  sheet: "내역",
  rows: [
    ["연습 문구점", "", "", "1"],
    ["상호", "연습 문구점"],
    ["코드", "품명", "규격", "수량", "단 가", "금액(부가세포함)"],
    ["0016", "복사용지", "A4", "2", "1,500", "3,000"],
    ["0001", "봉투", "소", "", "200", ""],
    ["", "합 계", "", "", "", "3,000"],
    ["구매자", "기관"],
  ].map((cells, i) => ({ row: i + 1, page: 2, cells })),
};
const header = receiptSourceHeader(table);
const mapping = receiptSourceMapping(header, receiptSourceWidth(table));

describe("영수증 원문 표에서 선택 적용", () => {
  it("keeps a unique printed sequence in manual review without assigning a purchase quantity", () => {
    const source: InventoryEvidenceTable = { sheet: "원문", rows: [
      { row: 1, cells: ["No.", "제품명"] },
      { row: 2, cells: ["03", "수첩"] },
      { row: 3, cells: ["04", "판독불가"], uncertainCells: [1] },
      { row: 4, cells: ["05", "색연필 12색"], uncertainCells: [0] },
      { row: 5, cells: ["주소", "임의 주소"] },
    ] };
    const header = receiptSourceHeader(source);
    const roles = receiptSourceMapping(header, 2);
    expect(canMapReceiptRows(header, roles)).toBe(true);
    expect(canMapReceiptRows(header, ["code", "name"])).toBe(false);
    expect(canMapReceiptRows({ row: 1, cells: ["상품코드", "품명"] }, roles)).toBe(false);
    expect(canMapReceiptRows({ row: 1, cells: ["순번", "품명", "연번"] }, [undefined, "name", undefined])).toBe(false);
    const selected = suggestedReceiptRows(source, roles);
    expect(selected).toEqual([1, 2]);
    const output = mappedReceiptLines(source, roles, selected, "자료.pdf", "");
    expect(output.map(line => [line.evidence?.source.printedNumber, line.name, line.quantity, line.unitPrice]))
      .toEqual([["03", "수첩", null, null], ["04", "", null, null]]);
    expect(output[1].evidence?.unconfirmedFields).toContain("name");
    expect(output[1].raw).not.toContain("판독불가");
    expect(() => mappedReceiptLines(source, roles, [3], "", "")).toThrow(/연번/u);
    const fixed = structuredClone(source);
    fixed.rows[3].cells[0] = "06";
    expect(mappedReceiptLines(fixed, roles, [3], "", "", source)[0]).toMatchObject({
      name: "색연필 12색", quantity: null, evidence: { source: { printedNumber: "06" } },
    });
  });

  it("chooses plausible body rows and prevents merchant, title, header and footer rows from becoming products", () => {
    expect(mapping).toEqual(["code", "name", "spec", "quantity", "unitPrice", "amount"]);
    expect(suggestedReceiptRows(table, mapping)).toEqual([3]);
    for (const index of [0, 1, 2, 5, 6]) {
      expect(sourceRowIsProtected(table.rows[index], header, mapping)).toBe(true);
      expect(() => mappedReceiptLines(table, mapping, [index], "원본.pdf", "")).toThrow(/품목 행/u);
    }
  });

  it("uses corrected cells and preserves evidence, location, VAT label and printed original without changing source", () => {
    const edited = structuredClone(table);
    edited.rows[3].cells[1] = "복사지";
    edited.rows[3].cells[2] = "A4 80g";
    expect(mappedReceiptLines(edited, mapping, [3], "원본.pdf", "2030-05-01", table)).toMatchObject([{
      name: "복사지", spec: "A4 80g", quantity: 2, unitPrice: 1500, acquisitionDate: "2030-05-01",
      raw: table.rows[3].cells.join("\t"),
      evidence: { productCode: "0016", lineAmount: 3000, amountBasis: "tax-included", source: { filename: "원본.pdf", sheet: "내역", page: 2, row: 4 } },
    }]);
    expect(table.rows[3].cells[2]).toBe("A4");
    expect(mappedReceiptLines(table, mapping, [4], "원본.pdf", "")[0].quantity).toBeNull();
    expect(() => mappedReceiptLines(table, ["code", "name", "name", "quantity"], [3], "", "")).toThrow(/같은 항목/u);
    expect(() => mappedReceiptLines(table, mapping, [3, 3], "", "")).toThrow(/선택/u);
    const withNotes = structuredClone(table);
    withNotes.rows[3].cells.push("배송 연락처 010-0000-0000");
    expect(mappedReceiptLines(withNotes, mapping, [3], "", "")[0].raw).not.toContain("연락처");
  });

  it("supports explicitly splitting a single-column OCR line while retaining its original text", () => {
    const raw: InventoryEvidenceTable = { sheet: "", rows: [{ row: 1, page: 1, cells: ["포장끈 검정 3 200 600"] }] };
    const manual: InventoryEvidenceTable = { sheet: "", rows: [{ ...raw.rows[0], cells: ["포장끈", "검정", "3", "200", "600"] }] };
    const roles = ["name", "spec", "quantity", "unitPrice", "amount"] as const;
    expect(suggestedReceiptRows(raw, roles)).toEqual([]);
    expect(mappedReceiptLines(manual, roles, [0], "원문.png", "", raw)).toMatchObject([{
      name: "포장끈", spec: "검정", quantity: 3, unitPrice: 200, raw: "포장끈 검정 3 200 600",
      evidence: { lineAmount: 600, source: { row: 1, page: 1, filename: "원문.png" } },
    }]);
  });

  it("preserves per-item acquisition dates, declared categories and original supply/tax amounts", () => {
    const sheet: InventoryEvidenceTable = { sheet: "", rows: [
      ["거래일자", "품명", "수량", "구분", "공급가액", "세액"],
      ["2030-04-01", "볼펜", "2", "강의 지원", "1000", "100"],
      ["2030-04-02", "공책", "3", "학생 지원", "600", "60"],
    ].map((cells, i) => ({ row: i + 1, cells })) };
    const fields = receiptSourceMapping(receiptSourceHeader(sheet), 6);
    expect(suggestedReceiptRows(sheet, fields)).toEqual([1, 2]);
    expect(mappedReceiptLines(sheet, fields, [1, 2], "", "2031-01-01")).toMatchObject([
      { acquisitionDate: "2030-04-01", categorySource: "explicit", category: "강의 지원", evidence: { supplyAmount: 1000, taxAmount: 100, lineAmount: 1100 } },
      { acquisitionDate: "2030-04-02", categorySource: "explicit", category: "학생 지원", evidence: { supplyAmount: 600, taxAmount: 60, lineAmount: 660 } },
    ]);
  });

  it("supports unfamiliar supplier headings, leaves duplicate roles unassigned and never evaluates formula text", () => {
    const custom: InventoryEvidenceTable = { sheet: "", rows: [
      { row: 1, cells: ["내역", "수량", "수량", "단가", "금액"] },
      { row: 2, cells: ["테이프", "3", "2", "200", ""], formulaCells: { 4: { expression: "X9+100", cachedValue: "600" } } },
    ] };
    const customHeader = receiptSourceHeader(custom);
    expect(customHeader).toBe(custom.rows[0]);
    expect(receiptSourceMapping(customHeader, 5)).toEqual([undefined, undefined, undefined, "unitPrice", "amount"]);
    expect(mappedReceiptLines(custom, ["name", "quantity", undefined, "unitPrice", "amount"], [1], "복사.xlsx", "")[0].evidence).toMatchObject({
      lineAmount: null, warnings: expect.arrayContaining([expect.stringMatching(/수식/u)]),
    });
  });

  it("maps consecutive tables on one page independently when their quantity and price columns swap", () => {
    const sheet: InventoryEvidenceTable = { sheet: "", rows: [
      ["상호", "문구점"], ["품명", "수량", "단가"], ["봉투", "3", "100"],
      ["품명", "단가", "수량"], ["용지", "500", "2"],
    ].map((cells, i) => ({ row: i + 1, page: 1, cells })) };
    expect(suggestedReceiptRows(sheet, ["name", "quantity", "unitPrice"])).toEqual([2]);
    const parts = splitReceiptSourceTables([sheet]);
    expect(parts.map(part => part.headerRow)).toEqual([2, 4]);
    const fields = receiptSourceMapping(receiptSourceHeader(parts[1]), 3);
    expect(mappedReceiptLines(parts[1], fields, suggestedReceiptRows(parts[1], fields), "복합.pdf", "")[0])
      .toMatchObject({ name: "용지", quantity: 2, unitPrice: 500, evidence: { source: { page: 1, row: 5 } } });
  });
});

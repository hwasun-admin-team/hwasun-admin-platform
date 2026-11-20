import { describe, expect, it } from "vitest";
import type { ReceiptDraft } from "../src/operations-types";
import { parseReceiptText } from "../src/receipt-parser";
import {
  adaptReceiptDraft, inventoryCategorySuggestion, inventoryReceiptLimits,
  parseInventoryReceiptSheet, validateInventoryReceiptPreview,
} from "../src/inventory-receipt";

describe("reviewable inventory receipt proposals", () => {
  it("reads the nine inventory columns without using source identifiers as ledger numbers", () => {
    const header = "연번,고유번호,물품명,규격,수량,단가,금액,보관 위치,구분(물품분류)";
    const preview = parseInventoryReceiptSheet(header + '\n21,00110021a,색연필,"파랑\n노랑",2,300,550,선반 2,교육 > 문구\n22,,서류철,,1,,,,');
    expect(preview.lines[0]).toMatchObject({ name: "색연필", location: "선반 2", category: "교육 > 문구", categorySource: "explicit", quantity: 2, unitPrice: 300, evidence: { productCode: "00110021a", lineAmount: 550, source: { row: 2 } } });
    expect(preview.lines[1]).toMatchObject({ unitPrice: null, evidence: { lineAmount: null, source: { row: 4 } } });
    expect(preview.lines[0]).not.toHaveProperty("serial");
    expect(preview.lines[0]).not.toHaveProperty("productCode");
    expect(preview.lines[1].evidence).not.toHaveProperty("productCode");
    preview.lines[0].location = "가".repeat(121);
    expect(validateInventoryReceiptPreview(preview)).toContainEqual(expect.objectContaining({ row: 0, field: "location" }));
  });

  it("maps the institution's Korean headings without changing literal source fields", () => {
    const text = "구분\t물품명\t물품 규격\t개수\t취득일\t단위\t단가\t거래처\n교육재료\t합성 색연필\t12색\t1,000\t2026년 11월 12일\t세트\t2,500\t합성 공급처";
    const result = parseInventoryReceiptSheet(text);
    expect(result.date).toBe("2026-11-12");
    expect(result.vendor).toBe("합성 공급처");
    expect(result.lines[0]).toMatchObject({ category: "교육재료", categorySource: "explicit", name: "합성 색연필", spec: "12색", quantity: 1000, unit: "세트", unitPrice: 2500, acquisitionDate: "2026-11-12" });
    expect(result.lines[0].raw).toBe(text.split("\n")[1]);
    expect(result.rawText).toBe(text);
    expect(validateInventoryReceiptPreview(result)).toEqual([]);
  });

  it("reads quoted CSV, escaped quotes and an explicit zero price", () => {
    const result = parseInventoryReceiptSheet('\uFEFF카테고리,제품명,규격,수량,구매일,단위,단가\r\n보관함,"합성, 보관 상자","A4 ""투명""",2,2026.11.12,개,0\r\n');
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ name: "합성, 보관 상자", spec: 'A4 "투명"', quantity: 2, unitPrice: 0 });
    expect(result.lines[0].raw).toContain('"A4 ""투명"""');
    expect(validateInventoryReceiptPreview(result)).toEqual([]);
  });

  it("adds an explicit OCR category column while reusing the original receipt parser", () => {
    const raw = "거래일자: 2026-11-12\n구분\t품명\t규격\t수량\t단가\t금액\n수업재료\t합성 색연필\t12색\t2\t2000\t4000";
    const original = parseReceiptText(raw);
    const result = adaptReceiptDraft(original);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ category: "수업재료", categorySource: "explicit", name: "합성 색연필", spec: "12색", quantity: 2, unitPrice: 2000, acquisitionDate: "2026-11-12", unit: "" });
    expect(result.rawText).toBe(original.rawText);
    expect(original.lines[0]).not.toHaveProperty("category");
    const fullwidth = parseReceiptText(raw.replace("합성 색연필", "합성 Ａ４색연필"));
    expect(adaptReceiptDraft(fullwidth).lines[0].category).toBe("수업재료");
  });

  it("distinguishes explicit labels, editable keyword suggestions and missing categories", () => {
    expect(inventoryCategorySuggestion("합성 볼펜", "구분: 교육교구")).toEqual({ value: "교육교구", source: "explicit", reason: "원문의 구분 표기" });
    expect(inventoryCategorySuggestion("합성 볼펜")).toMatchObject({ value: "문구·사무용품", source: "suggested" });
    expect(inventoryCategorySuggestion("합성 볼펜").reason).toContain("직접 확인");
    expect(inventoryCategorySuggestion("합성 미등록 물품")).toMatchObject({ value: "", source: "missing" });
    const draft = parseReceiptText("구분: 수업준비물\n품명\t수량\t단가\t금액\n합성 연필\t2\t100\t200");
    expect(adaptReceiptDraft(draft).lines[0]).toMatchObject({ category: "수업준비물", categorySource: "explicit" });
  });

  it("never substitutes quantity one, today's date, a unit or a zero price for unknown source values", () => {
    const draft: ReceiptDraft = { date: "2026-02-30", vendor: "", reference: "", rawText: "합성 미확인 물품", warnings: [], lines: [{ name: "합성 미확인 물품", spec: "", unit: "", quantity: null, unitPrice: null, raw: "합성 미확인 물품" }] };
    const result = adaptReceiptDraft(draft);
    expect(result.date).toBe("");
    expect(result.lines[0]).toMatchObject({ category: "", acquisitionDate: "", unit: "", quantity: null, unitPrice: null });
    expect(result.warnings.join(" ")).toContain("0원으로 추정하지");
    const issues = validateInventoryReceiptPreview(result);
    expect(issues.map(issue => issue.field)).toEqual(expect.arrayContaining(["date", "category", "unit", "quantity"]));
  });

  it("leaves fractional, negative, oversized and formula quantities unconfirmed", () => {
    const rows = ["1.5", "-2", "1000001", "9007199254740993", "=1+1", '"1,2"', '"1,,000"', "₩10"];
    const text = "구분,품명,규격,수량,취득일,단위,단가\n" + rows.map((value, index) => `합성분류,합성물품${index},A4,${value},2026-02-30,개,-100`).join("\n");
    const result = parseInventoryReceiptSheet(text);
    expect(result.lines.every(line => line.quantity === null && line.unitPrice === null && line.acquisitionDate === "")).toBe(true);
    expect(result.rawText).toContain("=1+1");
    expect(validateInventoryReceiptPreview(result).filter(issue => issue.field === "quantity")).toHaveLength(rows.length);
  });

  it("keeps malicious-looking HTML and spreadsheet formulas literal without executing them", () => {
    const text = '구분,품명,규격,수량,취득일,단위,단가\n합성분류,"=HYPERLINK(""https://example.invalid"",""합성""),<img onerror=alert(1)>",<svg onload=alert(2)>,=1+1,2026-11-12,개,=200*2';
    const result = parseInventoryReceiptSheet(text);
    expect(result.lines[0].name).toBe('=HYPERLINK("https://example.invalid","합성"),<img onerror=alert(1)>');
    expect(result.lines[0].spec).toBe("<svg onload=alert(2)>");
    expect(result.lines[0].quantity).toBeNull();
    expect(result.lines[0].unitPrice).toBeNull();
    expect(result.rawText).toBe(text);
  });

  it("rejects ambiguous columns, broken quotes and mismatched unquoted delimiters", () => {
    expect(() => parseInventoryReceiptSheet("물품명,수량,개수\n합성,1,2")).toThrow("중복");
    expect(() => parseInventoryReceiptSheet('품명,수량\n"합성,1')).toThrow("따옴표");
    expect(() => parseInventoryReceiptSheet("품명,수량\n합성,1,000")).toThrow("열 수");
    expect(() => parseInventoryReceiptSheet('품명,수량\n"합성"뒤문자,1')).toThrow("따옴표");
    expect(() => parseInventoryReceiptSheet("품명,규격\n합성,A4")).toThrow("물품명과 수량");
  });

  it("enforces byte, row, cell and column bounds instead of silently truncating receipt data", () => {
    expect(() => parseInventoryReceiptSheet("품명,수량\n합성\u0000,1")).toThrow("일반 텍스트");
    expect(() => parseInventoryReceiptSheet("가".repeat(Math.ceil(inventoryReceiptLimits.bytes / 3) + 1))).toThrow("512KB");
    expect(() => parseInventoryReceiptSheet("품명,수량\n" + Array.from({ length: 101 }, (_, index) => `합성${index},1`).join("\n"))).toThrow("100행");
    expect(() => parseInventoryReceiptSheet("품명,수량\n" + "가".repeat(2001) + ",1")).toThrow("2,000자");
    expect(() => parseInventoryReceiptSheet(["품명", "수량", ...Array.from({ length: 19 }, (_, index) => `추가${index}`)].join(","))).toThrow("20열");
    const draft = parseReceiptText(Array.from({ length: 101 }, (_, index) => `합성품목${index} 1개 100`).join("\n"));
    expect(() => adaptReceiptDraft(draft)).toThrow("100행");
  });

  it("validates reviewed fields without modifying them and leaves unknown prices nullable", () => {
    const preview = parseInventoryReceiptSheet("구분,품명,규격,수량,취득일,단위\n합성분류,합성품목,A4,2,2026-11-12,개");
    expect(preview.lines[0].unitPrice).toBeNull();
    const before = structuredClone(preview);
    expect(validateInventoryReceiptPreview(preview)).toEqual([]);
    expect(preview).toEqual(before);
    preview.lines[0].unitPrice = Number.NaN;
    expect(validateInventoryReceiptPreview(preview)).toContainEqual(expect.objectContaining({ row: 0, field: "unitPrice" }));
  });

  it("preserves differing acquisition dates and asks the user to split them", () => {
    const result = parseInventoryReceiptSheet("구분,품명,규격,수량,취득일,단위\n합성분류,합성품목1,A4,1,2026-11-12,개\n합성분류,합성품목2,A4,2,2026-11-13,개");
    expect(result.date).toBe("");
    expect(result.lines.map(line => line.acquisitionDate)).toEqual(["2026-11-12", "2026-11-13"]);
    expect(result.warnings.join(" ")).toContain("날짜별로");
    result.date = "2026-11-12";
    expect(validateInventoryReceiptPreview(result)).toContainEqual(expect.objectContaining({ row: 1, field: "date" }));
  });
});

// A source document without a separate specification is still a valid stock intake.
it("keeps absent specifications optional while checking a real quantity and date", () => {
  const preview = parseInventoryReceiptSheet("분류,품명,수량,취득일,단위\n사무용품,합성 봉투,2,2031-04-09,개");
  expect(preview.lines[0].spec).toBe("");
  expect(validateInventoryReceiptPreview(preview)).toEqual([]);
});

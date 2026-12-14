import { describe, expect, it } from "vitest";
import { receiptReviewSheet, type SheetInput, type SheetLine } from "../src/receipt-review-sheet";
import type { ReviewTarget } from "../src/receipt-inspection";

function line(): SheetLine {
  return { name: "색종이", spec: "중형", unit: "봉", quantity: "2", unitPrice: "500", acquisitionDate: "2030-04-02",
    reviewOriginal: { name: "색종이", spec: "중형", unit: "봉", quantity: "2", unitPrice: "500" },
    evidence: {
      source: { page: 2, row: 9, printedNumber: "013", filename: "private-source-name" }, productCode: "B-1",
      lineAmount: 1000, supplyAmount: null, taxAmount: null, amountBasis: "unspecified", unitPriceSource: "explicit",
      warnings: ["private-source-message"],
    },
  };
}
function source(): SheetInput {
  return { fileId: "8b3640fe-dbda-4697-80f3-44138100c6ad", filename: "검수.pdf", date: "2030-04-02",
    vendor: "연습상사", reference: "예시-2", lines: [line()], saved: false, issues: [] };
}
function target(): ReviewTarget {
  return { id: "private-cell", key: "private-key", stamp: "private-stamp", value: "2", fixed: false,
    ambiguous: true, row: 0, field: "quantity", reason: "판독 불가", raw: "private-ocr", held: true };
}

describe("read-only receiving review sheet", () => {
  it("prints calculated and unresolved GPT prices separately without the reader's free text", () => {
    const draft = source();
    const row = { ...line(), fromGpt: true };
    const priced = { ...row, gptCalculated: "3000", unitPrice: "3000",
      evidence: { ...row.evidence!, lineAmount: 6000, unitPriceSource: "derived" as const } };
    const held = { ...row, gptCaution: true, unitPrice: "",
      evidence: { ...row.evidence!, lineAmount: 6000, unitPriceSource: "missing" as const } };
    draft.lines = [priced, held, { ...row, unitPrice: "" }];
    const before = structuredClone(draft);
    const result = receiptReviewSheet(draft);
    expect(result.rows[0]).toMatchObject({ price: "3,000 (계산)", total: "6,000", original: "6,000" });
    expect(result.rows[1]).toMatchObject({ price: "확인 필요", total: "확인 전", original: "6,000", check: ["단가 확인"] });
    expect(result.rows[2].price).toBe("미기재");
    expect(result.flagged).toBe(1);
    expect(JSON.stringify(result)).not.toMatch(/private-source-message|private-source-name/u);
    expect(draft).toEqual(before);
  });

  it("keeps order, original row, printed serial and amount separate from edits without a second read", () => {
    const draft = source();
    draft.lines = [{ ...line(), name: "색종이 묶음", unitPrice: "1100", acquisitionDate: "2030-04-01" }, line()];
    const before = structuredClone(draft);
    const result = receiptReviewSheet(draft);
    expect(draft).toEqual(before);
    expect(result).toMatchObject({ fileRef: "8b3640fe", flagged: 1, changed: 1, held: 0, saved: false });
    expect(result.rows[0]).toMatchObject({ position: 1, name: "색종이 묶음", source: "2쪽 · 원문 9행 · 연번 013",
      date: "2030-04-01", price: "1,100", quantity: "2 봉", total: "2,200", original: "1,000",
      check: ["원문 금액과 차이"], changes: ["물품명 색종이 → 색종이 묶음", "단가 500 → 1100"] });
    expect(result.rows[1]).toMatchObject({ position: 2, date: "", changes: [], check: [], total: "1,000" });
    expect(JSON.stringify(result)).not.toMatch(/private-|44138100c6ad/);
  });

  it("keeps held numbers out of calculations and separates a heading from item counts", () => {
    const draft = source();
    draft.lines = [line(), line()];
    draft.inspection = { notices: ["원문 연번 누락 가능"], targets: [target(), { ...target(), held: false,
      field: "unitPrice", heading: { rows: [0, 1], signature: "private-title" },
      region: { page: 2, x: 0.1, y: 0.1, width: 0.2, height: 0.1 } }] };
    draft.issues = [{ row: 0, field: "quantity", message: "수량 확인" }, { row: 0, field: "lines", message: "보류" }];
    const sheet = receiptReviewSheet(draft);
    expect(sheet.notes).toEqual(["원문 연번 누락 가능", "2쪽 단가 열 제목 확인 필요"]);
    expect(sheet.rows[0]).toMatchObject({ check: ["수량 보류"], total: "확인 전", held: true, original: "1,000" });
    expect(sheet.rows[1]).toMatchObject({ check: [], total: "확인 전", held: false });
    expect(sheet.held).toBe(1);
    expect(sheet.flagged).toBe(1);
    expect(JSON.stringify(sheet)).not.toContain("private-");
  });

  it("never assumes a missing price is free, a suggested unit confirmed or a blank quantity is one", () => {
    const draft = source();
    draft.fileId = "private-id";
    draft.issues = [{ row: null, field: "date", message: "취득일 확인" }, { row: 0, field: "category", message: "구분 확인" }];
    draft.lines = [{ ...line(), quantity: "", unitPrice: "", evidence: undefined, unitSuggested: true },
      { ...line(), unitPrice: "0", evidence: { ...line().evidence!, lineAmount: 0 } }];
    const sheet = receiptReviewSheet(draft);
    expect(sheet.notes).toEqual(["취득일 확인"]);
    expect(sheet.fileRef).toBe("임시");
    expect(sheet.rows[0]).toMatchObject({ quantity: "미기재", price: "미기재", original: "미기재", total: "미기재" });
    expect(sheet.rows[0].check).toEqual(expect.arrayContaining(["구분 확인", "수량 확인", "단위 확인", "원문 위치 없음", "금액 미기재"]));
    expect(sheet.rows[1]).toMatchObject({ price: "0", original: "0", total: "0", check: [] });
  });

  it("does not show unsupported numbers as payable totals", () => {
    const draft = source();
    draft.lines = ["1.2","1e2","0","1000001","-1","0x10"].map(quantity => ({ ...line(), quantity }));
    draft.lines = [...draft.lines, { ...line(), quantity: "1000000", unitPrice: "10000000000" }];
    const sheet = receiptReviewSheet(draft);
    expect(sheet.flagged).toBe(7);
    expect(sheet.rows.slice(0,-1).every(row => row.quantity === "확인 필요" && row.total === "미기재")).toBe(true);
    expect(sheet.rows.at(-1)?.total).toBe("확인 필요");
  });

  it("uses the caller's document only, with distinct saved and draft states", () => {
    const draft = source();
    draft.issues = [{ row: 0, field: "spec", message: "규격 확인" }];
    expect(receiptReviewSheet(draft).flagged).toBe(1);
    const next = receiptReviewSheet({ ...source(), saved: true, filename: "다음 증빙.pdf", lines: [{ ...line(), name: "풀", reviewOriginal: undefined }] });
    expect(next).toMatchObject({ saved: true, filename: "다음 증빙.pdf", flagged: 0, changed: 0 });
    expect(JSON.stringify(next)).not.toContain("색종이");
  });
});

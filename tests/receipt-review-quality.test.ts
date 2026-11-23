import { describe, expect, it } from "vitest";
import { parseInventoryEvidenceText } from "../src/inventory-evidence-parser";
import { assessReceiptPreview, receiptCellReview, receiptNameNeedsReview, reviewedReceiptSpelling } from "../src/receipt-review-quality";

const read = (text: string) => parseInventoryEvidenceText(text, { format: "receipt", filename: "검사.pdf" });

describe("영수증 OCR의 품목별 금액 대조", () => {
  it("읽힌 열 순서를 따르고 분리된 천 단위 쉼표를 복원해 할인·결제 총액과 대조한다", () => {
    const result = read([
      "거래일자: 2026-01-13", "구매자: 비공개 이름", "품명 .  단가 수량 Zo",
      "종이 클립     3, 200      2     6, 400", "색연필  1, 100     5 _ 5, 500",
      "총 할인 금액 : -900", "합계 금액 : 11, 000", "신용카드 결제", "카드 종류 99 99 99",
    ].join("\n"));
    expect(result.lines.map(item => [item.name, item.quantity, item.unitPrice, item.evidence?.lineAmount, item.evidence?.source.row]))
      .toEqual([["종이 클립", 2, 3200, 6400, 4], ["색연필", 5, 1100, 5500, 5]]);
    expect(result.evidence).toMatchObject({ itemAmount: 11900, discountAmount: 900, documentAmount: 11000, reconciliation: "matched" });
    expect(result.rawText).not.toMatch(/비공개|카드/u);
    expect(assessReceiptPreview(result)).toEqual([]);
  });

  it("텍스트 PDF에서도 무너진 열 간격을 복원한다", () => {
    const result = parseInventoryEvidenceText("품명  단가  수량  금액\n보드  4500 4 18000\n합계 18000", { filename: "텍스트.pdf" });
    expect(result.lines[0]).toMatchObject({ name: "보드", quantity: 4, unitPrice: 4500, evidence: { lineAmount: 18000 } });
    expect(result.evidence?.reconciliation).toBe("matched");
  });

  it("품명 제목의 손상된 구두점과 짧은 OCR 조각 뒤에서 실제 단가·수량 순서를 읽는다", () => {
    const products = ["색연필 100 2 200", "가위 1200 3 3600", "볼펜 600 4 2400", "지우개 400 5 2000"];
    const result = read(["품명“xy ab    단가 수량  =N", ...products, "합계 8200"].join("\n"));
    expect(result.lines.map(line => [line.name, line.unitPrice, line.quantity, line.evidence?.lineAmount])).toEqual([
      ["색연필", 100, 2, 200], ["가위", 1200, 3, 3600], ["볼펜", 600, 4, 2400], ["지우개", 400, 5, 2000],
    ]);
    expect(result.evidence?.reconciliation).toBe("matched");

    for (const header of ["품명“spec    단가 수량  =N", "품명“xy 규격   단가 수량  =N"]) {
      const unclear = read([header, products[0]].join("\n"));
      expect(unclear.lines[0]).toMatchObject({ quantity: null, unitPrice: null });
    }
  });

  it("규칙에 맞는 연속된 두 줄만 결합하고 자료의 표기를 유지한다", () => {
    const result = read("품명 수량 단가 금액\n연필 한 상자\n2 1,100 2,200\n합계액 2200");
    expect(result.lines[0]).toMatchObject({ name: "연필 한 상자", quantity: 2, unitPrice: 1100, evidence: { source: { row: 2 }, lineAmount: 2200 } });
    expect(result.evidence?.reconciliation).toBe("matched");
  });

  it("조각난 숫자와 일치하지 않는 값을 알려주며 보이지 않는 가격이나 문서 총액을 채우지 않는다", () => {
    const quote = read("품명 단가 수량 =H\n메모지 1,500 4 1,000\n연필 5, 00 1 500\n<<2% D/C>> -200\n인식깨짐 금액 800");
    expect(quote.lines).toHaveLength(1);
    expect(quote.lines[0].evidence?.lineAmount).toBeNull();
    expect(quote.evidence?.documentAmount).toBeNull();
    expect(quote.evidence?.reconciliation).toBe("unavailable");
    expect(assessReceiptPreview(quote).join(" ")).toMatch(/구분하지 못한 줄/);
    expect(assessReceiptPreview(quote).join(" ")).toMatch(/합계를 대조할 수 없/);
  });

  it("마지막 금액 아래 표시된 할인액을 보존하고 총 할인 금액이 반복돼도 두 번 빼지 않는다", () => {
    const receipt = "거래번호: 검사-A7\n품명 단가 수량 금액\n수첩 8000 2개 16000\n<<3% D/C>> -480\n손상된 표제 공급가 부가세\nX 15520 14109 1411\n";
    for (const ending of ["합계 15520", "총 할인 금액 -480\n합계 15520"]) {
      const result = read(receipt + ending);
      expect(result.lines).toHaveLength(1);
      expect(result.reference).toBe("검사-A7");
      expect(result.lines[0].unit).toBe("개");
      expect(result.evidence).toMatchObject({ discountAmount: 480, documentAmount: 15520, reconciliation: "matched" });
    }
  });

  it("금액 열이 명확할 때도 인식된 수량×단가·합계가 맞지 않으면 재검수를 요청한다", () => {
    const result = read("품명 단가 수량 금액\n보드 2500 3 8500\n합계 8500");
    expect(result.lines[0].evidence?.lineAmount).toBe(8500);
    expect(result.evidence?.reconciliation).toBe("mismatch");
    expect(assessReceiptPreview(result).join(" ")).toMatch(/수량×단가/);
  });

  it("영수증 합계가 일치해도 품명에 깨진 글자가 남으면 원본 확인을 요청한다", () => {
    const result = read("품명 단가 수량 금액\nA4 용지 1000 2 2000\n합계 2000");
    expect(result.evidence?.reconciliation).toBe("matched");
    expect(assessReceiptPreview(result)).toEqual([]);
    const warnings = result.lines[0].evidence!.warnings;
    warnings.push("품명 글자 확인 필요. 원본에서 품명과 규격을 대조하세요.");
    expect(assessReceiptPreview(result)).toEqual(["품목 1행의 이름을 원본에서 확인하세요."]);
    warnings.pop();
    result.lines[0].name = "£8 0.7mm";
    expect(assessReceiptPreview(result)).toEqual(["품목 1행의 이름을 원본에서 확인하세요."]);
  });

  it("단가와 수량의 어느 쪽인지 모르는 숫자를 크기만 보고 구분하지 않는다", () => {
    const result = read("흐릿한 제목\n바인더 3500 3 10500\n총 할인 금액 : 300\n깨진 승인 내역 1 2 3");
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ name: "바인더", quantity: null, unitPrice: null });
    expect(assessReceiptPreview(result).length).toBeGreaterThan(0);
  });
});


describe("증빙 검수의 필수 셀 대조", () => {
  const original = (name: string) => ({
    name, spec: "", quantity: "3", unitPrice: "52600", reviewOriginal: { name, spec: "" },
    evidence: { source: { row: 3 }, lineAmount: 157800, supplyAmount: null, taxAmount: null,
      amountBasis: "unspecified" as const, unitPriceSource: "explicit" as const, warnings: [] as string[] },
  });

  it("숫자와 상품코드, 포장 규격으로 가려진 코드, 기호 오독을 품명에서 확인한다", () => {
    for (const name of ["00345678", "QZ-007", "00987654 280개입", "AMEE 20% (x5)", "검정 =H", "€8 0.7mm"])
      expect(receiptCellReview(original(name)), name).toMatchObject([{ field: "name", requiresEntry: false }]);
    expect(receiptNameNeedsReview("PEN", [], "PEN")).toBe(true);
    expect(receiptCellReview(original(""))).toMatchObject([{ field: "name", requiresEntry: true }]);
    for (const name of ["A4", "A4 복사용지 75g", "3M", "3M 테이프", "비타민 B12", "커피믹스 280개입", "위생봉투 20장(x5)", "70% 알코올"])
      expect(receiptCellReview(original(name)), name).toEqual([]);
  });

  it("곱이 같더라도 수량과 단가의 순서가 의심스러우면 두 칸을 함께 확인한다", () => {
    const line = original("볼펜");
    expect(receiptCellReview(line)).toEqual([]);
    expect(receiptCellReview({ ...line, quantity: "52600", unitPrice: "3" })).toMatchObject([{ field: "quantity", requiresEntry: false }]);
    expect(receiptCellReview({ ...line, quantity: "300", unitPrice: "30" }, { remaining: 30 })).toHaveLength(1);
    expect(receiptCellReview({ ...line, quantity: "150", unitPrice: "4" }, { recentUnitPrice: 150 })).toHaveLength(1);
    expect(receiptCellReview({ ...line, quantity: "", unitPrice: "0" })).toMatchObject([{ field: "quantity", requiresEntry: true }]);
    line.evidence.warnings.push("수량·단가 열 순서 확인 필요. 열 제목이 없습니다.");
    expect(receiptCellReview(line)).toMatchObject([{ field: "quantity" }]);
    const preview = read("품명 단가 수량 금액\n볼펜 1000 3 3000\n합계 3000");
    preview.lines[0].evidence!.warnings = line.evidence.warnings;
    expect(assessReceiptPreview(preview).join(" ")).toContain("수량·단가 순서");
    expect(receiptCellReview({ ...line, unitPrice: "53000" })[0].fingerprint).not.toBe(receiptCellReview(line)[0].fingerprint);
  });

  it("영역을 확인해 반영한 품명·규격은 해당 값만 확인하고 코드·수량 열은 계속 확인한다", () => {
    const line = { ...original("위생봉투 20장(x5)"), quantity: "52600", unitPrice: "3", spec: "20장(x5)" };
    line.reviewOriginal.spec = line.spec;
    line.evidence.warnings.push("품명 글자 확인 필요", "규격 글자 확인 필요");
    const issues = receiptCellReview(line);
    expect(issues.map(issue => issue.field)).toEqual(["name", "spec", "quantity"]);
    expect(reviewedReceiptSpelling(line, "name")).toBe(issues[0].fingerprint);
    expect(reviewedReceiptSpelling(line, "spec")).toBe(issues[1].fingerprint);
    expect(reviewedReceiptSpelling({ ...line, name: "00987654" }, "name")).toBeUndefined();
    expect(reviewedReceiptSpelling({ ...line, name: "" }, "name")).toBeUndefined();
  });

  it("최초 인식 경고는 원본 값에만 적용하고 직접 입력한 일반 행을 재검수하지 않는다", () => {
    const line = original("형광팬");
    line.evidence.warnings.push("품명 글자 확인 필요. 원본과 대조하세요.");
    expect(receiptCellReview(line)).toMatchObject([{ field: "name" }]);
    expect(receiptCellReview({ ...line, name: "형광펜" })).toEqual([]);
    expect(receiptCellReview({ name: "00987654", spec: "", quantity: "2", unitPrice: "" })).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { parseInventoryEvidenceText } from "../src/inventory-evidence-parser";
import { parseInventoryPaste } from "../src/inventory-paste-intake";
import { validateInventoryReceiptPreview } from "../src/inventory-receipt";
import { assessReceiptPreview } from "../src/receipt-review-quality";

const header = "코드  품명및 규격  수량  단 가  금 액";
const twoItems = [
  "거래일자: 2031-04-09", "구매자: SYNTHETIC_PRIVATE", header, "----------------",
  "1 [합성] 학습 카드280개 x5", "7000000000111 3 12,000 36,000",
  "2 합성 보관팩 50L 10장(x10)", "* 0200000000222 4 1,100 4,400",
  "상 품 합 계 40,400", "과 세 금 액 32,727", "부 가 세 액 3,273", "면 세 금 액 4,400",
  "받 을 금 액: 40,400", "받은금액 50,000", "거스름돈 9,600", "코드앞에 * 표시는 면세상품입니다",
  "90 합성 결제 꼬리말", "03 2 500 1,000",
];
const parse = (text: string) => parseInventoryEvidenceText(text, { format: "receipt", filename: "synthetic.jpg" });

describe("번호가 있는 두 줄 매장 전표", () => {
  it.each([parse, parseInventoryPaste])("상품행과 코드행을 결합하고 포장 규격, 면세 품목, 결제 근거를 따로 보존한다", read => {
    const preview = read(twoItems.join("\n"));
    expect(preview.lines).toHaveLength(2);
    expect(preview.lines[0]).toMatchObject({ name: "[합성] 학습 카드 280개입 x5", spec: "280개 x5", quantity: 3, unitPrice: 12000, evidence: { lineAmount: 36000, productCode: "7000000000111", source: { row: 5 } } });
    expect(preview.lines[1]).toMatchObject({ name: "합성 보관팩 50L 10장(x10)", spec: "50L 10장(x10)", quantity: 4, unitPrice: 1100, evidence: { lineAmount: 4400, productCode: "0200000000222", source: { row: 7 } } });
    expect(preview.evidence).toMatchObject({ itemAmount: 40400, documentAmount: 40400, supplyAmount: 32727, taxAmount: 3273, exemptAmount: 4400, reconciliation: "matched" });
    expect(preview.rawText).not.toMatch(/SYNTHETIC_PRIVATE|거스름돈|꼬리말/);
    expect(assessReceiptPreview(preview)).toEqual([]);
  });

  it("소계가 없는 16행 전표에서 반복되는 짧은 코드와 물품별 수량을 유지한다", () => {
    const items = Array.from({ length: 16 }, (_, i) => [
      (i + 1) + " 합성 연습품 " + (i + 1) + "호", (i < 13 ? "7000000000" + String(100 + i) : "03") + " 2 250 500",
    ]).flat();
    const text = [header, ...items, "과세금액 7,273", "부가세 727", "결제금액 8,000"].join("\n");
    const preview = parse(text);
    expect(preview.lines).toHaveLength(16);
    expect(preview.lines.slice(-3).map(line => [line.name, line.quantity, line.evidence?.productCode])).toEqual([["합성 연습품 14호", 2, "03"], ["합성 연습품 15호", 2, "03"], ["합성 연습품 16호", 2, "03"]]);
    expect(preview.evidence).toMatchObject({ documentAmount: 8000, exemptAmount: null, supplyAmount: 7273, taxAmount: 727, reconciliation: "matched" });
    const crop = parse(items.slice(-6).join("\n"));
    expect(crop.lines).toHaveLength(3);
    expect(crop.evidence?.documentAmount).toBeNull();
  });

  it("읽을 수 없는 이름은 구매 수치를 보존하며 다른 행의 이름이나 수량을 빌리지 않는다", () => {
    const preview = parse([header, "1 이름을 읽은 품목", "03 2 500 1,000", "ER", "03 4 200 800", "3 가격 손상 품목 80개", "03 2 ? 600", "4 숫자줄 누락 품목 40장", "합계 2,400"].join("\n"));
    expect(preview.lines.map(line => [line.name, line.quantity, line.unitPrice, line.evidence?.lineAmount])).toEqual([
      ["이름을 읽은 품목", 2, 500, 1000], ["", 4, 200, 800], ["가격 손상 품목 80개입", 2, null, 600], ["숫자줄 누락 품목 40장", null, null, null],
    ]);
    expect(validateInventoryReceiptPreview(preview)).toContainEqual(expect.objectContaining({ row: 1, field: "name" }));
    expect(assessReceiptPreview(preview).join(" ")).toContain("구분하지 못한 줄");
  });

  it("품목 합계가 일치해도 명시된 세금 소계가 다르면 검토를 요청한다", () => {
    const preview = parse(twoItems.join("\n").replace("32,727", "30,000"));
    expect(preview.evidence).toMatchObject({ supplyAmount: 30000, exemptAmount: 4400, reconciliation: "mismatch" });
    expect(preview.warnings.join(" ")).toContain("과세금액·부가세·면세금액");
  });

  it("묶음 기호가 식별되지 않은 인쇄 규격의 괄호 값은 보이는 대로 두고 재검수를 안내한다", () => {
    const preview = parse([header, "1 합성 봉투 20장(5)", "03 3 500 1500", "받을금액 1500"].join("\n"));
    expect(preview.lines[0]).toMatchObject({ name: "합성 봉투 20장(5)", spec: "20장(5)", quantity: 3 });
    expect(preview.lines[0].evidence?.warnings).toContainEqual(expect.stringContaining("괄호 숫자"));
  });

  it("표제가 명확한 전표는 모든 이름을 놓쳐도 바코드와 금액 줄을 수동 검수용으로 남긴다", () => {
    const preview = parse([header, "� �", "*7300000000111 3 500 1500", "받을금액 1500"].join("\n"));
    expect(preview.lines).toHaveLength(1);
    expect(preview.lines[0]).toMatchObject({ name: "", quantity: 3, evidence: { productCode: "7300000000111", lineAmount: 1500 } });
    expect(assessReceiptPreview(preview).join(" ")).toContain("이름을 원본에서");
  });

  it("받은금액·거스름돈과 합계 줄의 수량은 결제 총액으로 사용하지 않는다", () => {
    const preview = parse([header, "1 합성 연필", "03 2 500 1000", "합계 2 1000", "상품합계 1000", "받은금액 5000", "거스름돈 4000"].join("\n"));
    expect(preview.evidence).toMatchObject({ itemAmount: 1000, documentAmount: null, reconciliation: "unavailable" });
  });
});

describe("서로 다른 매장의 상품코드와 품명", () => {
  const readers = [parse, parseInventoryPaste];
  it.each(readers)("마지막 금액 열 제목만 흐린 코드 전표는 명시된 수량과 단가 순서를 유지한다", read => {
    for (const [heading, figures] of [["수량 _ 단가", "3 4,200"], ["단가 수량", "4,200 3"]]) {
      const result = read(["번호 코드 품명 및 규격 " + heading + " 39",
        "01 합성 용품", "A001 " + figures + " 12,600", "02 합성 연필", "A002 " + figures + " 12,400"].join("\n"));
      expect(result.lines.map(line => [line.quantity, line.unitPrice, line.evidence?.lineAmount])).toEqual([
        [3, 4200, 12600], [3, 4200, null],
      ]);
    }
  });
  it.each(readers)("순번이 있는 상품과 없는 상품을 각각 바로 아래 코드·금액과 연결한다", read => {
    const preview = read(["거래일자: 2031-04-09", header, "1 3M 합성 테이프", "ALPHA 3 500 1,500",
      "A4 합성용지", "상품코드: *00aB-1/X.2 2 3000 6000", "3 합성 커피 280개", "SKU: ab/c_d",
      "2 2000 4000", "4 합성 보관함", "03 1 2000 2000", "5 합성 지우개", "03 2 250 500",
      "합계 14,000", "가맹점용사본", "6 결제영역", "TAIL 12 100 1200"].join("\n"));
    expect(preview.lines.map(line => [line.name, line.quantity, line.evidence?.productCode, line.evidence?.source.row])).toEqual([
      ["3M 합성 테이프", 3, "ALPHA", 3], ["A4 합성용지", 2, "00aB-1/X.2", 5], ["합성 커피 280개입", 2, "ab/c_d", 7],
      ["합성 보관함", 1, "03", 10], ["합성 지우개", 2, "03", 12],
    ]);
    expect(preview.evidence).toMatchObject({ documentAmount: 14000, reconciliation: "matched" });
  });

  it.each(readers)("열 제목의 순서를 따르고 같은 주문에서 분리된 코드·한 줄 품목·고아 코드의 순서를 보존한다", read => {
    const preview = read(["품목코드 품명 단가 수량 금액", "합성 펜 500 2 1000", "PEN",
      "미술 공책", "AAA 900 3 2700", "03 700 1 700", "일반 물품 300 4 1200", "결제금액 5600"].join("\n"));
    expect(preview.lines.map(line => [line.name, line.evidence?.productCode, line.quantity, line.unitPrice])).toEqual([
      ["합성 펜", "PEN", 2, 500], ["미술 공책", "AAA", 3, 900], ["", "03", 1, 700], ["일반 물품", undefined, 4, 300],
    ]);
    expect(preview.lines[2].evidence?.lineAmount).toBe(700);
  });

  it.each(readers)("헤더가 잘린 1개 품목도 코드와 이름을 혼동하지 않고 숫자 순서를 확인하도록 한다", read => {
    const result = read("합성 테이프 3M\nSKU-0a/6 2 300 600");
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ name: "합성 테이프 3M", quantity: null, unitPrice: null, evidence: {
      productCode: "SKU-0a/6", lineAmount: 600, unconfirmedFields: ["quantity", "unitPrice"],
      warnings: expect.arrayContaining([expect.stringContaining("열 순서")]),
    } });
  });

  it.each(readers)("숫자 아래에 노출된 날짜, 신원 필드와 코드 에코를 품명으로 복사하지 않는다", read => {
    const result = read([header, "2031-04-09", "API-100 2 200 400",
      "담당자: SYNTHETIC", "TEX 1 250 250", "XYZ", "XYZ 2 300 600", "합계 1250"].join("\n"));
    expect(result.lines.map(line => [line.name, line.evidence?.productCode])).toEqual([["", "API-100"], ["", "TEX"], ["", "XYZ"]]);
    expect(result.rawText).not.toMatch(/SYNTHETIC|2031-04-09/);
  });

  it.each(readers)("코드 열이 없는 혼합 전표에서 한 줄로 인쇄한 짧은 상품명도 검수 대상으로 보존한다", read => {
    const result = read(["품명 수량 단가 금액", "합성 필통", "ARRAY 2 1000 2000", "A4 3 4500 13500", "PEN 1 300 300",
      "합성 지우개", "ER 1 500 500", "합계 16300"].join("\n"));
    const model = result.lines.find(line => line.name === "A4")!;
    expect(model).toMatchObject({ quantity: 3, unitPrice: 4500, evidence: { warnings: expect.arrayContaining([expect.stringContaining("품명 글자")]) } });
    expect(model.evidence?.productCode).toBeUndefined();
    expect(result.lines.map(line => line.name)).toContain("PEN");
  });

  it.each(readers)("영문 모델 번호와 실제 묶음 포장을 구분하고 OCR 밑줄이 붙은 열 제목을 읽는다", read => {
    const result = read(["번호 코드 품명 및 규격 수량 _단가 _ 금액", "01 BRAND X7-30 합성펜 20장(x5)",
      "PEN-X510 3 2,500 7,500", "상품합계 7,500", "결제금액 7,500"].join("\n"));
    expect(result.lines[0]).toMatchObject({ name: "BRAND X7-30 합성펜 20장(x5)", quantity: 3, spec: "20장(x5)",
      evidence: { productCode: "PEN-X510", warnings: [] } });
  });

  it.each(readers)("숫자열 하나가 사라져 어느 값인지 구분할 수 없으면 해당 행만 비운다", read => {
    const result = read([header, "1 영수증 프린터", "A-01 2 1000", "2 합성펜", "abc 3 450 1350"].join("\n"));
    expect(result.lines.map(line => [line.name, line.quantity, line.unitPrice, line.evidence?.lineAmount, line.evidence?.productCode])).toEqual([
      ["영수증 프린터", null, null, null, "A-01"], ["합성펜", 3, 450, 1350, "abc"],
    ]);
  });

  it.each(readers)("코드 열과 이름 열이 분리된 명시적 표에서 코드를 연번으로 치환하지 않는다", read => {
    const result = read("코드\t품명\t수량\t단가\t금액\n003\t3M\t1\t300\t300\nABC\tA4\t2\t500\t1000");
    expect(result.lines.map(line => [line.name, line.evidence?.productCode])).toEqual([["3M", "003"], ["A4", "ABC"]]);
  });

  it.each(readers)("다른 형식의 표제와 첫 번째 영문 품명을 합치지 않는다", read => {
    const result = read("Item\tQuantity\tUnitPrice\tAmount\nPEN\t2\t300\t600\nA4\t2\t500\t1000");
    expect(result.lines.map(line => line.name)).toEqual(["PEN", "A4"]);
  });

  it.each(readers)("명시된 품명열을 쓰는 한 줄 주문의 영문·모델 품명을 그대로 둔다", read => {
    const result = read("품명\t수량\t단가\t금액\nPEN\t1\t300\t300\nA4\t2\t500\t1000\n3M\t3\t1000\t3000");
    expect(result.lines.map(line => line.name)).toEqual(["PEN", "A4", "3M"]);
    expect(result.lines.every(line => !line.evidence?.productCode)).toBe(true);
  });
});

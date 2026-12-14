import { describe, expect, it } from "vitest";
import { parseGptReceipt } from "../src/receipt-gpt-import";
import { receiptCellReview } from "../src/receipt-review-quality";

const header = "물품명\t규격\t수량\t단위\t단가\t금액";
const line = "흰색 복사지\tA4 500매\t2\t박스\t1,200\t2,400";

describe("GPT 품목표 붙여넣기", () => {
  it("keeps the title and pack specification separate and retains only pasted row numbers", () => {
    const text = ["아래와 같습니다.", "\x60\x60\x60tsv", header, line, "합계\t\t\t\t\t2,400", "\x60\x60\x60", "원본을 확인하세요."].join("\r\n");
    const preview = parseGptReceipt(text);
    expect(preview.lines).toHaveLength(1);
    expect(preview.lines[0]).toMatchObject({
      name: "흰색 복사지", spec: "A4 500매", quantity: 2, unit: "박스", unitPrice: 1200,
      evidence: { lineAmount: 2400, unitPriceSource: "explicit" },
    });
    expect(preview.lines[0].evidence!.source).toEqual({ row: 4 });
    expect(preview.lines[0].cellSources).toBeUndefined();
    expect(preview.rawText).not.toMatch(/확인하세요|합계|아래/u);
  });

  it("allows quoted CSV, escaped punctuation, alternate column order and duplicate titles", () => {
    const preview = parseGptReceipt('\uFEFF품명,수량,단가,금액\n"접시, ""흰색""",2,"1,200","2,400"\n"접시, ""흰색""",1,500,500');
    expect(preview.lines.map(line => [line.name, line.quantity, line.unitPrice])).toEqual([
      ['접시, "흰색"', 2, 1200], ['접시, "흰색"', 1, 500],
    ]);
  });

  it("accepts a copied Markdown table and excludes summaries and private rows", () => {
    const preview = parseGptReceipt([
      "주문번호: A12", "물품을 정리했습니다.", "| **제품명** | 수량 | 금액 |", "|:---|---:|---:|",
      "| 색연필 \\| 단색 | 3 | 3,000 |", "| 배송비 | 1 | 900 |", "| **합계** | | 3,900 |",
      "| 수령인 | 김가상 | |", "| 카드번호 | 1234 | |", "※ 원본 확인",
    ].join("\n"));
    expect(preview.lines).toHaveLength(1);
    expect(preview.lines[0]).toMatchObject({ name: "색연필 | 단색", quantity: 3, unitPrice: null, evidence: { lineAmount: 3000 } });
    expect(JSON.stringify(preview)).not.toMatch(/A12|김가상|1234/u);
  });

  it("leaves blank quantities, prices and amounts unknown even when arithmetic could fill them", () => {
    const preview = parseGptReceipt([header, "연필\t12개입\t\t자루\t500\t1000", "붓\t\t2\t개\t미확인\t2000", "물감\t\t3\t개\t500\t"].join("\n"));
    expect(preview.lines.map(line => [line.quantity, line.unitPrice, line.evidence?.lineAmount])).toEqual([
      [null, 500, 1000], [2, null, 2000], [3, 500, null],
    ]);
    expect(receiptCellReview(preview.lines[0])).toContainEqual(expect.objectContaining({ field: "quantity", requiresEntry: true }));
    expect(preview.lines[1].evidence?.unconfirmedFields).toContain("unitPrice");
    expect(preview.lines[2].evidence?.unconfirmedFields).toContain("lineAmount");
    expect(preview.evidence?.itemAmount).toBeNull();
  });

  it("flags a mismatched amount and preserves both printed figures", () => {
    const preview = parseGptReceipt(header + "\n" + line.replace("2,400", "2,300"));
    expect(preview.lines[0]).toMatchObject({ unitPrice: 1200, evidence: { lineAmount: 2300 } });
    expect(preview.evidence?.reconciliation).toBe("mismatch");
    expect(preview.ocrReview?.join()).toContain("수량×단가");
  });

  it("accepts two named columns and an explicitly empty final field", () => {
    expect(parseGptReceipt("물품명\t수량\n종이컵\t").lines[0]).toMatchObject({ name: "종이컵", quantity: null, unitPrice: null });
  });

  it("distinguishes payment details from stationery and ordinary product names", () => {
    const result = parseGptReceipt("품명\t수량\n테이블 접이식\t1\n영수증 용지\t2\n주소라벨\t3\n주소 라벨\t4\n주소: 가상로 75\t\n세금\t300\n카드 승인번호\t123456");
    expect(result.lines.map(line => line.name)).toEqual(["테이블 접이식", "영수증 용지", "주소라벨", "주소 라벨"]);
    expect(result.rawText).toContain("주소 라벨");
    expect(result.rawText).not.toMatch(/가상로|123456/u);
  });

  it("imports one fenced table from a full response without guessing quantity or unit price from its amount", () => {
    const name = "고급 재생지 주소 라벨, 우편 발송용, 사무실 겸용 무광 흰색 24칸 (A4, 100매)";
    const text = ["### 1. 검수표", "영수증 한 건을 정리했습니다.", "\x60\x60\x60tsv", header,
      name + "\t미확인\t미확인\t미확인\t미확인\t12,500", "주소 라벨\tA4\t2\t팩\t1,500\t3,000",
      "\x60\x60\x60", "### 2. 원본과 대조할 부분", "- 원본 품목 수\t2, 작성한 행 수\t2, 읽지 못한 행 수\t0",
      '- 1행: "수량"과 "단가"가 불명확합니다. 합계는 15,500원입니다.'].join("\n");
    const result = parseGptReceipt(text);
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({ name, quantity: null, unitPrice: null, evidence: { lineAmount: 12500, source: { row: 5 } } });
    expect(result.lines[1]).toMatchObject({ name: "주소 라벨", quantity: 2, unitPrice: 1500, evidence: { lineAmount: 3000 } });
    expect(result.rawText).not.toMatch(/원본 품목|불명확/u);
    expect(() => parseGptReceipt(text + "\n\x60\x60\x60csv\n품명,수량\n지우개,3\n\x60\x60\x60")).toThrow(/한 건/u);
  });

  it("asks for a correction when item-like private labels or missing tab separators would lose values", () => {
    expect(() => parseGptReceipt(header + "\n" + line + "\n담당자 수첩\t소형\t2\t개\t1000\t2000")).toThrow(/3행.*개인정보/u);
    expect(() => parseGptReceipt(header + "\n" + line + "\n붓\t3호\t2\t개")).toThrow(/3행.*탭.*6칸.*미확인/u);
    expect(() => parseGptReceipt(header + "\n붓\t3호\t2\t개\t500")).toThrow(/2행.*미확인/u);
  });

  it.each([
    "", "품명\t단가\n풀\t400", "물품명\t수량\t개수\n테이프\t1\t2",
    header + "\n" + line + "\n" + header + "\n" + line,
    header + "\n" + line + "\n품명,수량\n가위,2",
    "품명\t수량\t주문번호\n연필\t1\tA-1\n붓\t1\tA-2",
    "주문번호: A12\n주문번호: B23\n품명\t수량\n연필\t1",
    "품명\t수량\n연필\t1\n합계\t300\n붓\t2", "품명\t수량\n연필\t1\n\n붓\t2",
    header + "\n" + line + "\n규격 누락\t2\t개\t200\t400",
    "품명,수량,단가\n물감,1,2,400", "품명,수량\n\"물감,1",
    "품명\t수량\n붓\t3\n\t5", "품명\t수량\n배송비\t1", "품명\t수량\n=SUM(A1)\t2",
    "품명\t수량\n풀\t=1+2", "품명\t수량\n풀\t2\n지우개", "품명\t수량\n" + "종이컵\t1\n".repeat(101),
    "품명\t수량\n" + "가".repeat(201) + "\t1", "품명\t수량\n제어\u0000문자\t2",
  ])("rejects a damaged or ambiguous table without committing a subset (%#)", text => {
    expect(() => parseGptReceipt(text)).toThrow();
  });
});

describe("물품표 밖 원문 주의", () => {
  const second = "공책\tA5\t4\t권\t1200\t4800";
  const table = [header, line, second];
  const warning = "1행 수량과 단가가 불확실합니다.";

  it.each(["", "\n", "\n\x60\x60\x60"])("holds the disputed numbers before parsing even without a blank line (%#)", gap => {
    const text = ["\x60\x60\x60tsv", ...table].join("\n") + gap + "\n" + warning;
    const preview = parseGptReceipt(text);
    expect(preview.lines[0]).toMatchObject({ quantity: null, unitPrice: null, evidence: {
      lineAmount: 2400, unitPriceSource: "missing", unconfirmedFields: expect.arrayContaining(["quantity", "unitPrice"]),
    } });
    expect(preview.lines[1]).toMatchObject({ quantity: 4, unitPrice: 1200 });
    expect(preview.gptNotices).toEqual([{ text: warning, row: 1, fields: ["quantity", "unitPrice"] }]);
    expect(preview.rawText).not.toContain(warning);
    expect(JSON.stringify(preview.lines)).not.toContain(warning);
    expect(preview.lines[0].raw).not.toContain("1,200");
  });

  it("targets item order, not input line, product identity or OCR numbering", () => {
    const caution = "확인 필요 | 2행 | 단가·금액 | 원본 3쪽 하단이 흐림";
    const preview = parseGptReceipt(["아래 표를 참고하세요.", header, line, line, "", caution].join("\n"));
    expect(preview.lines[0]).toMatchObject({ unitPrice: 1200, evidence: { lineAmount: 2400 } });
    expect(preview.lines[1]).toMatchObject({ quantity: 2, unitPrice: null, evidence: { lineAmount: null, source: { row: 4 } } });
    expect(preview.evidence?.itemAmount).toBeNull();
    expect(preview.gptNotices).toContainEqual({ text: caution, row: 2, fields: ["unitPrice", "lineAmount"] });
  });

  it.each([
    "※ 일부 수량의 확인이 필요합니다.", "확인 필요 | 미상 | 단가 | 사진 오른쪽이 잘렸습니다.",
    "1행 수량이 불확실합니다. 2행 단가도 흐립니다.", "원본 2쪽 1행의 수량은 불확실합니다.",
    "1~2행의 단가를 다시 확인하세요.", "999행 단가 불명", "수량이 보이지 않음", "확인 필요 | 0행 | 수량 | 잘림",
  ])("retains unmapped caution text locally without guessing a line (%#)", text => {
    const preview = parseGptReceipt([...table, "", text].join("\n"));
    expect(preview.gptNotices).toContainEqual({ text, row: null, fields: [] });
    expect(preview.lines.map(item => [item.quantity, item.unitPrice])).toEqual([[2, 1200], [4, 1200]]);
    expect(JSON.stringify([preview.rawText, preview.evidence, preview.lines])).not.toContain(text);
    expect(preview.lines).toHaveLength(2);
  });

  it("keeps a blank uncertain numeric field blank with no reverse calculation", () => {
    const preview = parseGptReceipt([header, line.replace("1,200", ""), "", "확인 필요 | 1행 | 단가 | 1쪽 위, 인쇄 흐림"].join("\n"));
    expect(preview.lines[0]).toMatchObject({ quantity: 2, unitPrice: null, evidence: { unitPriceSource: "missing" } });
    expect(preview.gptNotices?.[0].fields).toEqual(["unitPrice"]);
  });

  it.each([
    "물품명,수량,단가,금액\n공책,4,1200,4800\n1행 수량, 단가 확인 필요",
    "| 수량 | 품명 | 단가 | 금액 |\n|---|---|---|---|\n|4|공책|1200|4800|\n확인 필요 | 1행 | 수량·단가 | 흐림",
    "확인 필요 | 1행 | 수량·단가 | 흐림\n물품명\t수량\t단가\t금액\n공책\t4\t1200\t4800",
  ])("handles warnings with punctuation before or after a supported table (%#)", text => {
    const preview = parseGptReceipt(text);
    expect(preview.lines[0]).toMatchObject({ name: "공책", quantity: null, unitPrice: null, evidence: { lineAmount: 4800 } });
    expect(preview.gptNotices?.[0].fields).toEqual(["quantity", "unitPrice"]);
  });
});

describe("셀 경고와 문서 주의 구별", () => {
  it.each([
    "합계 금액 불일치", "총액이 불확실합니다.", "합계\t\t\t\t\t금액 불일치", "확인 필요 | 미상 | 물품명 | 원본 수량 판독 불가",
  ])("does not discard document warnings as invoice totals (%#)", text => {
    const preview = parseGptReceipt([header, line, "", text].join("\n"));
    expect(preview.gptNotices).toEqual([{ text, row: null, fields: [] }]);
    expect(preview.lines).toHaveLength(1);
    expect(preview.lines[0]).toMatchObject({ quantity: 2, unitPrice: 1200 });
  });

  it.each([
    "※ 주의: 1행 수량과 단가 숫자가 흐립니다.", "1행 수량과 단가는 정확하지 않습니다.",
    "1행에서 수량, 단가가 불확실함", "1행 수량과 단가는 잘 안 보임", "1번 품목의 수량과 단가가 불명확합니다.",
    "확인 필요 | 1행 | 수량·단가 | 2쪽 13행이 번짐",
  ])("allows minor phrasing variations and original-page coordinates in the reason (%#)", text => {
    const preview = parseGptReceipt([header, line, text].join("\n"));
    expect(preview.gptNotices).toEqual([{ text, row: 1, fields: ["quantity", "unitPrice"] }]);
    expect(preview.lines[0]).toMatchObject({ quantity: null, unitPrice: null });
  });

  it("does not revive a disputed unit from the default and does not attach warnings to unrelated quantities", () => {
    const preview = parseGptReceipt([header, line, "", "확인 필요 | 1행 | 단위 | 봉인지 박스인지 불명"].join("\n"));
    expect(preview.lines[0]).toMatchObject({ unit: "", quantity: 2, unitPrice: 1200 });
    expect(preview.lines[0].evidence?.unconfirmedFields).toContain("unit");
    expect(preview.gptNotices?.[0].fields).toEqual(["unit"]);
  });

  it("leaves totals and order identifiers out of a plain table without requesting an extra confirmation", () => {
    const preview = parseGptReceipt(["주문번호: TX50", header, line, "합계\t\t\t\t\t2400", "카드번호\t\t\t\t\t1111"].join("\n"));
    expect(preview.gptNotices).toBeUndefined();
    expect(JSON.stringify(preview)).not.toMatch(/TX50|1111/u);
  });
});

import { describe, expect, it } from "vitest";
import { createInventoryEvidenceReader } from "../src/inventory-evidence-reader";
import { numberedReceiptTitleRegions, positionedReceiptTable, preservesTitleAnchors, receiptDescriptionWords } from "../src/receipt-layout-table";
import { receiptCellReview } from "../src/receipt-review-quality";
import { suggestedReceiptRows } from "../src/receipt-source-selection";
import type { ReceiptLayoutPage, ReceiptLayoutToken } from "../src/operations-types";

const word = (text: string, x: number, y: number, width = 14): ReceiptLayoutToken => ({ text, x, y, width, height: 10 });
function read(pages: ReceiptLayoutPage[]) {
  const reader = createInventoryEvidenceReader({ recognize: async () => ({
    rawText: pages.map(page => page.text ?? page.tokens.map(w => w.text).join(" ")).join("\n").trim(),
    layoutPages: pages, date: "", vendor: "", reference: "", lines: [], warnings: [],
  }) });
  return reader(new File(["pixels"], "receipt.png"), () => {});
}
function separate(): ReceiptLayoutPage {
  const tokens = [
    word("상호명", 5, 20), word("합성문구", 45, 20), word("거래일자", 5, 35), word("2031-04-09", 60, 35),
    word("코드", 5, 55), word("품", 60, 55), word("명", 77, 55), word("규격", 155, 55),
    word("수량", 225, 55), word("단", 280, 55), word("가", 296, 55), word("금", 362, 55), word("액", 380, 55),
    word("00018", 5, 80), word("복", 60, 80, 8), word("사", 72, 80, 8), word("용지", 84, 80),
    word("A4", 155, 80), word("2", 225, 80), word("1,250", 280, 80), word("2,500", 362, 80),
    word("00024", 5, 98), word("지우개", 60, 98), word("1", 225, 98), word("900", 280, 98), word("900", 362, 98),
    word("합계", 5, 124), word("3,400", 362, 124), word("카드번호", 5, 142), word("PRIVATE_ID", 62, 142),
  ];
  const text = ["상호명 합성문구", "거래일자 2031-04-09", "코드 품 명 규격 수량 단 가 금 액", "00018  복사용지 A4 2 1,250 2,500", "00024 지우개 1 900 900", "합계 3,400", "카드번호 PRIVATE_ID"].join("\n");
  return { page: 1, width: 450, height: 190, text, tokens };
}
describe("borderless receipt evidence", () => {
  it("uses printed sequence numbers without a quantity column and keeps weak names blank", async () => {
    const page = { page: 1, width: 390, height: 225, tokens: [
      word("연번", 10, 10), word("물품명", 100, 10),
      word("01", 10, 40), word("필통", 100, 40),
      word("02", 10, 70), { ...word("오독", 100, 70), confidence: 33 },
      word("03", 10, 100), word("연필", 100, 100),
      word("04", 10, 130),
      word("연락처", 10, 160), word("PRIVATE_PHONE", 100, 160),
    ] };
    const preview = await read([page]);
    expect(preview.lines.map(line => [line.evidence?.source.printedNumber, line.name, line.quantity, line.unitPrice]))
      .toEqual([["01", "필통", null, null], ["02", "", null, null], ["03", "연필", null, null]]);
    expect(preview.lines[1].evidence?.unconfirmedFields).toContain("name");
    expect(preview.rawText).not.toMatch(/오독|PRIVATE_PHONE/u);
  });

  it("preserves a missing name in its numbered row when a unit is still visible", async () => {
    const result = await read([{ page: 1, width: 360, height: 180, tokens: [
      word("순번", 10, 10), word("제품명", 100, 10), word("단위", 260, 10),
      word("07", 10, 40), word("가위", 100, 40), word("개", 260, 40),
      word("08", 10, 70), word("묶음", 260, 70),
      word("09", 10, 100), word("색지", 100, 100), word("장", 260, 100),
    ] }]);
    expect(result.lines.map(line => [line.evidence?.source.printedNumber, line.name, line.unit]))
      .toEqual([["07", "가위", "개"], ["08", "", "묶음"], ["09", "색지", "장"]]);
    expect(result.lines[1].evidence?.unconfirmedFields).toContain("name");
  });

  it("separates a merged total, continues after a subtotal and preserves real titles with summary words or amounts", async () => {
    const cells = [
      ["품명", "수량", "단가", "금액"], ["합계 2024", "1", "100", "100"],
      ["소 계 100원"], ["합계표 노트", "2", "150", "300"],
      ["연습장 3,000", "3", "200", "600"], ["합 계 1,000원"],
    ];
    const xs = [10, 250, 340, 420];
    const page = { page: 1, width: 540, height: 200, tokens: cells.flatMap((row, i) =>
      row.map((text, j) => word(text, xs[j], 10 + i * 25, Math.min(140, text.length * 7)))) };
    const preview = await read([page]);
    expect(preview.lines.map(line => [line.name, line.quantity])).toEqual([["합계 2024", 1], ["합계표 노트", 2], ["연습장 3,000", 3]]);
    expect(preview.evidence).toMatchObject({ documentAmount: 1000, itemAmount: 1000, reconciliation: "matched" });
    expect(suggestedReceiptRows(preview.sourceTables![0], ["name", "quantity", "unitPrice", "amount"])).toEqual([1, 3, 4]);
  });

  it("keeps weak model glyphs in the original and a blank name in the editable row", async () => {
    const page = separate();
    const name = page.tokens.find(t => t.x === 60 && t.y === 80)!;
    name.text = "As"; name.confidence = 74;
    const title = page.tokens.find(t => t.x === 84 && t.y === 80)!;
    title.text = "수첩";
    page.tokens = page.tokens.filter(t => t.x !== 72 || t.y !== 80);
    page.text = undefined;
    page.sourceFrame = { x: 0, y: 0, width: 1, height: 1 };
    const preview = await read([page]);
    const line = preview.lines[0];
    expect(line.name).toBe("");
    expect(line.evidence?.unconfirmedFields).toContain("name");
    expect(line.evidence?.source.region?.page).toBe(1);
    expect(receiptCellReview(line).find(issue => issue.field === "name")?.reason).toContain("원본");
    expect(preview.sourceTables?.[0].rows[3].cells[1]).toBe("As 수첩");
    expect(receiptCellReview({ ...line, name: "A5 수첩", reviewOriginal: { name: line.name, spec: line.spec } })).not.toContainEqual(expect.objectContaining({ field: "name" }));
    expect(receiptCellReview(preview.lines[1])).not.toContainEqual(expect.objectContaining({ field: "name" }));
  });

  it("binds Korean title aliases, wrapped names and unconfirmed figures to the printed sequence", async () => {
    const header = [word("연번", 8, 20), word("분류", 40, 20), word("제", 110, 20, 7),
      word("품", 120, 20, 7), word("명", 131, 20, 7), word("수량", 250, 20), word("단가", 340, 20), word("금액", 425, 20)];
    const tokens = [...header,
      word("01", 8, 53), word("문구", 40, 53), word("합성 볼펜", 112, 53, 44), word("세트 청색", 112, 64, 42),
      word("2", 250, 53), word("750", 340, 53), word("1,500", 425, 53),
      word("02", 8, 91), word("교구", 40, 91), { ...word("판독불명", 112, 91), confidence: 45 },
      word("3", 250, 91), { ...word("100", 340, 91), confidence: 55 }, word("300", 425, 91),
      word("03", 8, 120), word("합성 종이", 112, 120, 45),
      { ...word("5", 250, 120), confidence: 50 }, word("400", 340, 120), { ...word("2,000", 425, 120), confidence: 56 },
      word("합계", 8, 155), word("3,800", 425, 155)];
    const result = await read([{ page: 1, width: 500, height: 180, tokens, sourceFrame: { x: 0, y: 0, width: 1, height: 1 } }]);
    expect(result.lines).toHaveLength(3);
    expect(result.lines[0]).toMatchObject({ name: "합성 볼펜 세트 청색", quantity: 2, unitPrice: 750, evidence: {
      lineAmount: 1500, source: { row: 2, printedNumber: "01", continuationRows: [3], region: { page: 1 } },
    } });
    expect(result.lines[1]).toMatchObject({ name: "", quantity: 3, unitPrice: null, evidence: {
      lineAmount: 300, unconfirmedFields: ["name", "unitPrice"], source: { row: 4, printedNumber: "02", region: { page: 1 } },
    } });
    expect(result.lines[2]).toMatchObject({ name: "합성 종이", quantity: null, unitPrice: 400, evidence: {
      lineAmount: null, unconfirmedFields: ["quantity", "lineAmount"], source: { row: 5, printedNumber: "03" },
    } });
    expect(result.lines.every(line => !line.evidence?.productCode)).toBe(true);
    expect(result.rawText).not.toContain("판독불명");
    expect(result.sourceTables?.[0].rows[3].cells).toContain("판독불명");
    expect(result.evidence?.reconciliation).toBe("unavailable");
  });

  it("keeps an ordinal and independent amounts when the original name cell has no visible text", async () => {
    const rows = [["순번", "물품명", "수량", "금액"], ["01", "", "1", "500"], ["02", "합성 손잡이", "3", "1,500"]];
    const tokens = rows.flatMap((cells, i) => cells.flatMap((value, column) =>
      value ? [word(value, 10 + column * 100, 20 + i * 25, 30)] : []));
    const result = await read([{ page: 1, width: 400, height: 110, tokens }]);
    expect(result.lines.map(line => [line.evidence?.source.printedNumber, line.name, line.quantity, line.unitPrice])).toEqual([
      ["01", "", 1, 500], ["02", "합성 손잡이", 3, 500],
    ]);
    expect(result.lines[0].evidence?.unconfirmedFields).toEqual(["name"]);
  });

  it("keeps the complete source grid, aligns missing specifications, and uses only the merchant and date above the table", async () => {
    const result = await read([separate()]);
    expect(result).toMatchObject({ date: "2031-04-09", vendor: "합성문구", evidence: { documentAmount: 3400, reconciliation: "matched" } });
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({ name: "복사용지", spec: "A4", quantity: 2, unitPrice: 1250, evidence: { productCode: "00018", lineAmount: 2500, source: { page: 1, row: 4 } } });
    expect(result.lines[1]).toMatchObject({ name: "지우개", spec: "", quantity: 1, unitPrice: 900 });
    expect(result.sourceTables?.[0].headerRow).toBe(3);
    expect(result.sourceTables?.[0].rows.at(-1)?.cells).toContain("PRIVATE_ID");
    expect(result.rawText).not.toContain("PRIVATE_ID");
  });

  it("splits a clear physical spec in a combined field, preserves the initial OCR reading, and flags the proposed reread", async () => {
    const page = separate();
    page.tokens = page.tokens.filter(w => !(w.y === 55 && [60,77,155].includes(w.x)));
    page.tokens.push(word("품명", 60, 55), word("및", 81, 55), word("규격", 97, 55));
    page.tokens = page.tokens.filter(w => w.y !== 98);
    const target = page.tokens.find(w => w.y === 80 && w.x === 60)!;
    target.text = "£8"; target.confidence = 68; target.reread = "볼펜";
    page.tokens = page.tokens.filter(w => w.y !== 80 || ![72,84,155].includes(w.x));
    page.tokens.push(word("0.7mm", 82, 80));
    expect(receiptDescriptionWords(page).includes(target)).toBe(true);
    expect(receiptDescriptionWords(page).some(w => w.text === "PRIVATE_ID")).toBe(false);
    const result = await read([page]);
    expect(result.lines[0]).toMatchObject({ name: "볼펜", spec: "0.7mm", unitPrice: 1250 });
    expect(result.lines[0].evidence?.warnings.join(" ")).toContain("품명 글자 확인 필요");
    expect(result.sourceTables?.[0].rows[3].cells[1]).toBe("£8 0.7mm");
  });

  it("reads a damaged amount heading only where the printed number independently matches quantity times price", async () => {
    const page = separate();
    page.tokens.find(w => w.text === "금")!.text = "=";
    page.tokens.find(w => w.text === "2,500")!.text = "2,600";
    const result = await read([page]);
    expect(result.sourceTables?.[0].rows[2].cells.at(-1)).toBe("= 액");
    expect(result.lines[0].evidence?.lineAmount).toBeNull();
    expect(result.lines[1].evidence?.lineAmount).toBe(900);
    expect(result.lines[1].evidence?.warnings.join(" ")).toContain("금액 열 제목");
  });

  it("keeps unrecognized pages and marks partial extraction", async () => {
    const extra = { page: 2, width: 420, height: 260, tokens: [], text: "거래 후 메모\n확인이 필요한 내역" };
    const result = await read([separate(), extra]);
    expect(result.sourceTables).toHaveLength(2);
    expect(result.warnings.join(" ")).toContain("일부 쪽");
    expect(result.ocrReview?.join(" ")).toContain("2쪽");
    expect(result.evidence?.reconciliation).toBe("unavailable");
    expect(result.sourceTables?.[1].rows[1].page).toBe(2);
    const manual = await read([extra]);
    expect(manual.lines).toEqual([]);
    expect(manual.sourceTables?.[0].rows[1].cells.join(" ")).toBe("확인이 필요한 내역");
  });

  it("keeps the existing wrapped POS receipt reader when the name and its figures occupy different lines", async () => {
    const text = "품명  수량  단가  금액\n연필 한 상자\n2  1,100  2,200\n합계  2,200";
    const result = await read([{ page: 1, width: 0, height: 0, tokens: [], text }]);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ name: "연필 한 상자", quantity: 2, unitPrice: 1100, evidence: { lineAmount: 2200 } });
    expect(result.sourceTables?.[0].rows).toHaveLength(4);
  });

  it("locates weak POS titles on their own source rows without taking codes or numbers from the next line", async () => {
    const text = [
      "",
      "번호 코드 품명 및 규격 수량 단가 금액",
      "01 BRAND X7-30 =H 20장(x5)",
      "AB12-9 3 1,000 3,000",
      "02 BRAND X7-30 펜",
      "AB12-9 4 1,000 4,000",
      "상품합계 7,000",
    ].join("\n");
    const tokens = text.split("\n").flatMap((line, i) => line.split(" ").map((part, j) => ({
      ...word(part, j * 75, 15 + i * 25, 40), confidence: part === "=H" ? 79 : 96,
    }))).filter(token => token.text);
    const page: ReceiptLayoutPage = { page: 1, width: 500, height: 200, text, tokens };
    const regions = numberedReceiptTitleRegions(page);
    expect(regions).toHaveLength(1);
    expect(regions[0]).toMatchObject({ row: 3, original: "BRAND X7-30 =H 20장(x5)", left: 75, top: 60, height: 10 });
    expect(regions[0].words.map(w => w.text)).toEqual(["BRAND", "X7-30", "=H", "20장(x5)"]);
    const { row, left, top, width, height } = regions[0];
    page.titleReads = [{ row, left, top, width, height, uncertain: true, candidate: "BRAND X7-30 펜 20장(x5)" }];
    const result = await read([page]);
    expect(result.lines.map(line => [line.name, line.quantity, line.unitPrice])).toEqual([
      ["BRAND X7-30 펜 20장(x5)", 3, 1000], ["BRAND X7-30 펜", 4, 1000],
    ]);
    expect(result.lines[0].evidence).toMatchObject({ productCode: "AB12-9", source: { row: 3 }, lineAmount: 3000 });
    expect(result.lines[0].evidence?.source.printedNumber).toBe("01");
    expect(result.lines[0].evidence?.warnings.join(" ")).toContain("품명 글자 확인 필요");
    expect(result.lines[1].evidence?.warnings.join(" ")).not.toContain("품명 글자 확인 필요");
    expect(result.sourceTables?.[0].rows.flatMap(row => row.cells).join(" ")).toContain("=H");
  });

  it("rechecks a possible lost pack multiplier while retaining the original title if the crop is inconclusive", async () => {
    const text = "번호 코드 품명 및 규격 수량 단가 금액\n01 합성묶음 20장(5)\nAB-1 3 1,000 3,000\n결제금액 3,000";
    const tokens = text.split("\n").flatMap((line, y) => line.split(" ").map((part, x) => ({
      ...word(part, x * 60, 15 + y * 25, 42), confidence: 96,
    })));
    const page: ReceiptLayoutPage = { page: 1, width: 500, height: 150, text, tokens };
    const regions = numberedReceiptTitleRegions(page);
    expect(regions).toHaveLength(1);
    const { row, left, top, width, height, checkMultiplier } = regions[0];
    expect(checkMultiplier).toBe(true);
    page.titleReads = [{ row, left, top, width, height, uncertain: false }];
    const result = await read([page]);
    expect(result.lines[0]).toMatchObject({ spec: "20장(5)", quantity: 3, unitPrice: 1000 });
  });

  it("preserves high-confidence model codes, pack counts and units when judging a new reading", () => {
    const words = ["WP-5700", "280", "개", "500매"].map((part, index) => ({
      ...word(part, 5 + index * 30, 30), confidence: 95,
    }));
    expect(preservesTitleAnchors(words, "WP-5700 펜 280개입 500매")).toBe(true);
    for (const changed of ["WP-570 펜 280개 500매", "WP-5700 펜 28개 500매", "WP-5700 펜 280매 500매", "WP-5700 펜 280개 5매"]) {
      expect(preservesTitleAnchors(words, changed)).toBe(false);
    }
  });

  it("excludes the price columns when a till prints amounts on a title line and only a store code below it", () => {
    const text = "코드 품명 수량 단가 금액\n01 펜 =H 2 1,200 2,400\nAB-6\n결제금액 2,400";
    const tokens = text.split("\n").flatMap((line, y) => line.split(" ").map((part, x) => ({
      ...word(part, x * 45, 15 + y * 25), confidence: 55,
    })));
    expect(numberedReceiptTitleRegions({ page: 1, width: 400, height: 150, text, tokens })).toEqual([]);
  });

  it("keeps unknown quoted CSV headers and bounded record contents available for manual review", async () => {
    const reader = createInventoryEvidenceReader({ recognize: async () => { throw new Error("unexpected OCR"); } });
    const source = '열 가,열 나,열 다\n"연습, 물품","투명 ""가""",2\n합계,,3';
    const result = await reader(new File([source], "table.csv"), () => {});
    expect(result.lines).toEqual([]);
    expect(result.sourceTables?.[0].rows[1]).toEqual({ row: 2, cells: ["연습, 물품", '투명 "가"', "2"] });
    await expect(reader(new File(['헤더,이름\n"닫지 않은 값,2'], "bad.csv"), () => {})).rejects.toThrow("따옴표");
    expect(positionedReceiptTable(separate()).rows).toHaveLength(7);
  });
});

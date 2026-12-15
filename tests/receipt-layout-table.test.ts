import { describe, expect, it } from "vitest";
import { createInventoryEvidenceReader } from "../src/inventory-evidence-reader";
import { numberedReceiptTitleRegions, positionedReceiptTable, preservesTitleAnchors, receiptDescriptionWords } from "../src/receipt-layout-table";
import { inspectReceipt, probeChoices, probeText } from "../src/receipt-inspection";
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

  it("keeps a printed initial out of the general name parser and accepts only an anchored, corroborated individual option", async () => {
    const text = "번호 코드 품명 수량 단가 금액\n01 연필\nK1 1 100 100\n02 B\nK2 2 150 300\n03 봇\nK3 3 200 600";
    const tokens = text.split("\n").flatMap((line, y) => line.split(" ").map((part, x) =>
      ({ ...word(part, 10 + x * 56, 15 + y * 24), confidence: part === "봇" ? 89 : 93 })));
    const page: ReceiptLayoutPage = { page: 1, width: 400, height: 190, text, tokens,
      sourceFrame: { x: 0, y: 0, width: 1, height: 1 } };
    const regions = numberedReceiptTitleRegions(page);
    expect(regions.map(r => r.original)).toEqual(["B", "봇"]);
    page.titleReads = regions.map(({ row, left, top, width, height }) => ({ row, left, top, width, height, uncertain: false }));
    const draft = await read([page]);
    expect(draft.lines.map(r => r.name)).toEqual(["연필", "", "봇"]);
    const items = draft.lines.map((line, i) => ({ ...line, key: String(i), itemId: "", quantity: String(line.quantity), unitPrice: String(line.unitPrice) }));
    const issues = items.flatMap((line, row) => receiptCellReview(line).map(issue => ({ issue, row })));
    expect(issues.filter(i => i.issue.field === "name").map(i => i.row)).toEqual([1, 2]);
    expect(issues.find(i => i.row === 2)?.issue.reason).toContain("한 글자");
    const report = inspectReceipt(items, issues);
    const initial = report.targets.find(t => t.row === 1 && t.field === "name")!;
    const syllable = report.targets.find(t => t.row === 2 && t.field === "name")!;
    expect(initial.raw).toBe("B");
    expect(initial.region).toMatchObject({ page: 1 });
    expect(probeText("name", "B")).toBe("");
    const reads = [{ mode: "6" as const, raw: "B", clear: true }, { mode: "7" as const, raw: "B", clear: true }];
    const match = { id: initial.id, reads };
    expect(probeChoices(initial, match)).toMatchObject({ candidates: [{ value: "B" }], unanimous: false });
    expect(probeChoices(initial, { ...match, id: "stale" }).candidates).toEqual([]);
    expect(probeChoices(initial, { ...match, reads: [reads[0], reads[0]] }).candidates).toEqual([]);
    for (const change of [{ originalNumber: "" }, { ambiguous: true }, { region: undefined }, { fixed: true }, { raw: "X" }]) {
      expect(probeChoices({ ...initial, ...change }, match).candidates).toEqual([]);
    }
    const faint = { ...match, reads: reads.map(r => ({ ...r, clear: false })) };
    // Two low-quality readings of a Hangul glyph can both resemble a letter.
    expect(probeChoices(initial, faint).candidates).toEqual([]);
    const raw = (text: string, mode: "7" | "13", scale: 1 | .75 | .5, clear = true) => ({ raw: text, mode, scale, clear });
    const sizes = [raw("못", "13", 1), raw("못", "13", .5)];
    const empty = { ...initial, raw: "", printedInitial: false };
    const noisy = { ...faint, reads: reads.map(r => ({ ...r, raw: "=", clear: false })) };
    expect(probeChoices(empty, { ...noisy, sizes })).toMatchObject({ candidates: [{ value: "못" }], unanimous: false });
    const latin = [raw("B", "13", 1), raw("B", "13", .5), raw("B", "7", .5), raw("B", "7", .75)];
    expect(probeChoices(initial, { ...faint, sizes: latin })).toMatchObject({ candidates: [{ value: "B" }], unanimous: false });
    for (const sizeReads of [latin.slice(1), latin.map(r => ({ ...r, raw: "X" })), latin.map(r => ({ ...r, clear: false }))]) {
      expect(probeChoices(initial, { ...faint, sizes: sizeReads }).candidates).toEqual([]);
    }
    for (const sizeReads of [[sizes[0]], [sizes[0], sizes[0]], [sizes[0], raw("붓", "13", .5)],
      [sizes[0], raw("못", "13", .5, false)], [raw("9", "7", .5), raw("9", "7", .75)],
      [raw("A", "13", .5), raw("A", "13", 1)], [raw("못박기", "7", .5), raw("못박기", "7", .75)]]) {
      expect(probeChoices(empty, { ...noisy, sizes: sizeReads }).candidates).toEqual([]);
    }
    for (const invalid of [{ field: "unit" as const }, { field: "amount" as const }, { field: "quantity" as const },
      { shortTitle: false }, { originalNumber: "" }, { region: undefined }, { badGlyph: true }, { ambiguous: true },
      { fixed: true }, { held: true }]) {
      expect(probeChoices({ ...empty, ...invalid }, { ...noisy, sizes }).candidates).toEqual([]);
    }
    expect(probeChoices(empty, { ...noisy, sizes, id: "other" }).candidates).toEqual([]);
    const untrusted = { ...match, reads: reads.map(r => ({ ...r, raw: "X" })) };
    expect(probeChoices(initial, untrusted).candidates).toEqual([]);
    const same = { id: syllable.id, reads: reads.map(r => ({ ...r, raw: "봇" })) };
    expect(probeChoices(syllable, same)).toMatchObject({ candidates: [{ value: "봇" }], unanimous: false });
    const digital = await read([{ ...page, titleReads: undefined, tokens: tokens.map(({ confidence: _c, ...w }) => w) }]);
    expect(digital.lines.map(l => l.name)).toEqual(["연필", "B", "봇"]);
    expect(digital.lines.some(l => l.evidence?.warnings.some(w => w.includes("한 글자")))).toBe(false);
  });

  it("keeps an overlapping weak title in individual review when the crop agrees at a high score", async () => {
    const text = "번호 코드 품명 수량 단가 금액\n01 봇통\nK1 1 100 100\n02 볼펜\nK2 2 150 300\n03 공책\nK3 3 200 600";
    const tokens = text.split("\n").flatMap((line, y) => {
      if (![1, 3, 5].includes(y)) return line.split(" ").map((s, x) =>
        ({ ...word(s, 10 + 50 * x, y * 24 + 15), confidence: 92 }));
      const [n, title] = line.split(" "), base = y * 24 + 15;
      return [{ ...word(n, 10, base), confidence: 96 },
        { ...word(title[0], 40, base, y === 5 ? 15 : 35), confidence: y === 3 ? 94 : 48 },
        { ...word(title[1], 60, base, 16), confidence: 93 }];
    });
    const page: ReceiptLayoutPage = { page: 1, width: 400, height: 220, text, tokens,
      sourceFrame: { x: 0, y: 0, width: 1, height: 1 } };
    const regions = numberedReceiptTitleRegions(page);
    expect(regions.map(r => [r.original, r.shape])).toEqual([["봇통", "overlap"], ["공책", undefined]]);
    // Simulate the same spelling on a second, confident OCR pass.
    page.titleReads = regions.map(({ row, left, top, width, height, shape }) =>
      ({ row, left, top, width, height, shape, uncertain: false }));
    const draft = await read([page]);
    const lines = draft.lines.map((line, i) => ({ ...line, key: String(i), itemId: "", quantity: String(line.quantity), unitPrice: String(line.unitPrice) }));
    const issues = lines.flatMap((line, row) => receiptCellReview(line).map(issue => ({ issue, row })));
    const items = inspectReceipt(lines, issues).targets.filter(t => t.field === "name");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ row: 0, value: "봇통", region: { page: 1 } });
    expect(items[0].reason).toContain("겹");
    const reads = (["7", "6"] as const).map(mode => ({ mode, raw: "봇통", clear: true }));
    expect(probeChoices(items[0], { id: items[0].id, reads }).unanimous).toBe(false);
  });

  it("compares a compact Latin pair or uneven Hangul grouping even at high scores, never for digital text", async () => {
    const text = "번호 코드 품명 수량 단가 금액\n01 Hl\nK1 1 100 100\n02 연필까이\nK2 2 150 300\n03 AA\nK3 3 200 600\n04 유성펜\nK4 1 600 600";
    const tokens = text.split("\n").flatMap((line, y) => {
      const row = line.split(" ");
      const parts = y === 3 ? [row[0], "연", "필", "까이"] : y === 7 ? [row[0], "유", "성", "펜"] : row;
      return parts.map((part, i) => ({ ...word(part, 10 + i * 26, 15 + y * 24, part === "Hl" ? 9 : part === "AA" ? 18 : 14), confidence: 94 }));
    });
    const page: ReceiptLayoutPage = { page: 1, width: 400, height: 240, text, tokens,
      sourceFrame: { x: 0, y: 0, width: 1, height: 1 } };
    const regions = numberedReceiptTitleRegions(page);
    expect(regions.map(r => [r.original, r.shape])).toEqual([["Hl", "narrowLatin"], ["연필까이", "mixedHangul"]]);
    page.titleReads = regions.map(({ row, left, top, width, height, shape }) => ({ row, left, top, width, height, shape, uncertain: false }));
    const draft = await read([page]);
    const lines = draft.lines.map((line, i) => ({ ...line, key: String(i), itemId: "", quantity: String(line.quantity), unitPrice: String(line.unitPrice) }));
    const issues = lines.flatMap((line, row) => receiptCellReview(line).map(issue => ({ issue, row })));
    expect(issues.filter(i => i.issue.field === "name").map(i => i.row)).toEqual([0, 1]);
    const items = inspectReceipt(lines, issues).targets.filter(t => t.field === "name");
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.region?.page).toBe(1);
      expect(probeChoices(item, { id: item.id, reads: [{ mode: "7", raw: item.value, clear: true },
        { mode: "6", raw: item.value, clear: true }] }).unanimous).toBe(false);
    }
    const digital = { ...page, titleReads: undefined, tokens: tokens.map(({ confidence: _score, ...box }) => box) };
    expect(numberedReceiptTitleRegions(digital)).toEqual([]);
    expect(probeText("name", "ᄃ")).toBe("");
    expect(probeText("name", "ㄷ")).toBe("");
    expect(probeText("name", "연필")).toBe("연필");
  });

  it("routes a lone OCR initial through review even with a strong score or an unmatched box", async () => {
    const text = "번호 코드 품명 수량 단가 금액\n01 연필\nK1 1 100 100\n02 A\nK2 2 150 300\n03 A4\nK3 3 200 600";
    const tokens = text.split("\n").flatMap((line, y) => line.split(" ").map((part, x) =>
      ({ ...word(part, 10 + x * 56, 15 + y * 24), confidence: 93 })));
    const page: ReceiptLayoutPage = { page: 1, width: 400, height: 190, text, tokens,
      sourceFrame: { x: 0, y: 0, width: 1, height: 1 } };
    const regions = numberedReceiptTitleRegions(page);
    expect(regions).toHaveLength(1);
    expect(regions[0]).toMatchObject({ row: 4, original: "A", left: 66, top: 82 });
    const { row, left, top, width, height } = regions[0];
    const result = await read([{ ...page, titleReads: [{ row, left, top, width, height, uncertain: true }] }]);
    expect(result.lines.map(l => l.name)).toEqual(["연필", "", "A4"]);
    expect(result.lines[1]).toMatchObject({ quantity: 2, unitPrice: 150, evidence: { productCode: "K2", source: { printedNumber: "02" } },
      cellSources: { name: { region: { page: 1 }, weak: true } } });
    const partial = await read([{ ...page, tokens: tokens.filter(t => t.text !== "A") }]);
    expect(partial.lines.map(l => l.name)).toEqual(["연필", "", "A4"]);
    const digital = { ...page, tokens: tokens.map(({ confidence: _score, ...box }) => box) };
    expect(numberedReceiptTitleRegions(digital)).toEqual([]);
    expect((await read([digital])).lines.map(l => l.name)).toEqual(["연필", "A", "A4"]);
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

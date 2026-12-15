import { describe, expect, it } from "vitest";
import { distinctGlyph, glyphShape } from "../src/receipt-glyph";
import { comparePdfNames } from "../src/receipt-pdf-check";
import { unprintedUnitRows } from "../src/inventory-intake-flow";
import { createInventoryRegionReader } from "../src/inventory-evidence-reader";
import type { ReceiptLayoutPage, ReceiptLayoutToken } from "../src/operations-types";
import { clearReceiptCell, receiptTablePanels, numberedReceiptFigures, preservesTitleAnchors } from "../src/receipt-layout-table";
import { attachReceiptRowRegions } from "../src/receipt-row-regions";
import { numberedPosTable } from "../src/inventory-numbered-pos";
import { parseNumberedInventoryReceipt } from "../src/inventory-evidence-parser";
import { numberedTableSignal, preferNumberedTable } from "../src/receipt-numbered-contrast";
import { firstBlankTitle, inspectReceipt, probeChoices, probeText, inspectionStamp, type InspectionLine } from "../src/receipt-inspection";
import { receiptMergePlan, mergeReceiptRows, tableReadings } from "../src/receipt-region-merge";

const region = { page: 1, x: .1, y: .15, width: .8, height: .7 };
const word = (text: string, x: number, y: number, confidence = 95): ReceiptLayoutToken =>
  ({ text, x, y, height: 12, width: Math.max(8, 8 * text.length), confidence });

function sheet(two = false): ReceiptLayoutPage {
  const tokens: ReceiptLayoutToken[] = [];
  const headings = ["연번", "물품명", "수량", "단위", "단가", "금액"];
  const x = [12, 80, 222, 280, 344, 414];
  const add = (values: string[], y: number, shift: number) =>
    tokens.push(...values.map((text, i) => word(text, x[i] + shift, y)));
  for (const shift of two ? [0, 500] : [0]) {
    add(headings, 20, shift);
    add([shift ? "3" : "1", shift ? "색연필" : "봉투", "2", "개", "500", "1000"], 55, shift);
    add([shift ? "4" : "2", shift ? "물감" : "풀", "2", "개", "500", "1000"], 90, shift);
  }
  return { tokens, width: two ? 1000 : 500, height: 150, text: tokens.map(w => w.text).join(" "),
    page: 1, sourceFrame: region };
}

async function read(page: ReceiptLayoutPage) {
  const engine = createInventoryRegionReader({ recognizeRegion: async () =>
    ({ date: "", vendor: "", reference: "", lines: [], rawText: page.text ?? "", layoutPages: [page], warnings: [] }) });
  return engine(new File(["x"], "sample.png"), region, () => {});
}

const linesFor = async (layout: ReceiptLayoutPage) => {
  const { lines } = await read(layout);
  return lines.map((line, index): InspectionLine => ({
    ...line, key: "row-" + index, itemId: "", quantity: String(line.quantity ?? ""),
    unitPrice: String(line.unitPrice ?? ""),
  }));
};

describe("numbered store slip evidence", () => {
  it("preserves adjacent Korean title boxes, a model suffix and its pack count", () => {
    const words = ["위", "생", "봉투", "20%", "(x5)"].map((s, i) => word(s, i * 36, 20, [92, 93, 80, 6, 6][i]));
    expect(preservesTitleAnchors(words, "MSE 20장(×5)")).toBe(false);
    expect(preservesTitleAnchors(words, "위생봉투 20장(×5)")).toBe(true);
    expect(preservesTitleAnchors([word("펜", 10, 20, 92)], "3M WX-5700 HI")).toBe(false);
    expect(probeText("name", "x")).toBe("");
  });

  it("does not make a store code out of an ordinal and a damaged one-character name", () => {
    const lines = ["번호 코드 품명 수량 단가 금액", "12 연필", "S12 3 200 600", "13 2", "S13 2 2,400 4,800", "14 가위", "S14 1 500 500"];
    const table = numberedPosTable(lines.join("\n"))!;
    expect(table.itemRows.map(row => [row.printedNumber, row.cells[0], row.cells[5]])).toEqual([
      ["12", "연필", "S12"], ["13", "", "S13"], ["14", "가위", "S14"],
    ]);
    expect(table.itemRows[1]).toMatchObject({ row: 4, numberedValuesRow: 5, unreadableName: true });
    for (const broken of [lines.slice(0, 5), lines.map(s => s.replace("13 2", "19 2")), lines.map(s => s.replace("14 가위", "17 가위"))]) {
      expect(numberedPosTable(broken.join("\n"))!.itemRows.some(r => r.printedNumber === "13" && r.unreadableName)).toBe(false);
    }
  });

  it("keeps a flagged original crop for a corroborated price and rejects changed digits or ambiguous locations", () => {
    const text = "번호 코드 품명 수량 단가 금액\n01 연필\nCODE7 2 4.500 9,000";
    const tokens = text.split("\n").flatMap((line, row) => line.split(" ").map((s, i) =>
      word(s, 15 + i * 69, 15 + row * 30, s === "4.500" ? 59 : 93)));
    const page: ReceiptLayoutPage = { text, tokens, sourceFrame: region, page: 1, width: 500, height: 100 };
    const [figure] = numberedReceiptFigures(page);
    expect(figure).toMatchObject({ row: 2, valuesRow: 3, field: "unitPrice", code: "CODE7", text: "4.500" });
    expect(numberedReceiptFigures({ ...page, tokens: [...tokens, ...tokens.filter(t => t.y === 75).map(t => ({ ...t, y: 95 }))] })).toEqual([]);
    const parsed = (value: string) => {
      const preview = parseNumberedInventoryReceipt(text, {}, [], () => ({ numbers: [1],
        possibleName: false, figures: [{ ...figure, corroborated: value }] }))!;
      return attachReceiptRowRegions(preview, [{ ...page, posFigures: [{ ...figure, corroborated: value }] }]).lines[0];
    };
    expect(parsed("4,900").unitPrice).toBeNull();
    expect(parsed("4,900").cellSources?.unitPrice?.otherReading).toBeUndefined();
    const line = parsed("4,500");
    expect(line.unitPrice).toBe(4500);
    expect(line.cellSources?.unitPrice?.otherReading).toBe("4,500");
    expect(line.cellSources?.unitPrice).toMatchObject({ weak: true, raw: "4.500", region: { page: 1 } });
    expect(line.quantity).toBe(2);
  });
});

describe("same-file table recovery", () => {
  it("keeps two repeated tables in left-to-right panel order, including an obscured quantity", async () => {
    const page = sheet(true);
    const quantity = page.tokens.find(w => w.x === 722 && w.y === 55)!;
    quantity.confidence = 80;
    const lines = await linesFor(page);
    expect(lines.map(l => l.name)).toEqual(["봉투", "풀", "색연필", "물감"]);
    expect(lines.map(l => l.evidence?.source.printedNumber)).toEqual(["1", "2", "3", "4"]);
    expect(lines.map(l => l.quantity)).toEqual(["2", "2", "", "2"]);
    const q = lines[2].cellSources!.quantity!;
    expect(q.region.x).toBeGreaterThan(.6);
    expect(q.region.x + q.region.width).toBeLessThan(.8);
    expect(q.weak).toBe(true);
    const result = inspectReceipt(lines, []);
    expect(result).toMatchObject({ count: 1, needTable: false, targets: [{ row: 2, field: "quantity" }] });
    // A suggested number is never a confirmed quantity or a bulk action.
    expect(probeChoices(result.targets[0]).unanimous).toBe(false);
    expect(lines[2].quantity).toBe("");
  });
  it("rejects untrusted headings, crossing words, and adjacent payment slips", () => {
    for (const mutate of [
      (p: ReceiptLayoutPage) => { p.tokens[0].confidence = 15; },
      (p: ReceiptLayoutPage) => p.tokens.push(word("양쪽 표를 가로지름", 465, 76)),
      (p: ReceiptLayoutPage) => p.tokens.push(word("카드번호", 25, 128)),
      (p: ReceiptLayoutPage) => p.tokens.push(word("합계", 52, 125), word("합계", 515, 125)),
    ]) {
      const layout = sheet(true);
      mutate(layout);
      expect(receiptTablePanels(layout)).toEqual([layout]);
    }
  });
  it("compares the same printed ordinal and withholds a conflicting price", async () => {
    const first = sheet(), recovered = sheet();
    first.tokens.find(w => w.text === "풀")!.confidence = 35;
    const extra = ["3", "종이컵", "2", "개", "500", "1000"];
    for (const table of [first, recovered]) table.tokens.push(...extra.map((v, i) => word(v, [12, 80, 222, 280, 344, 414][i], 125)));
    first.tokens.find(w => w.text === "500")!.text = "550";
    expect(numberedTableSignal(first)?.ready).toBe(false);
    expect(preferNumberedTable(first, recovered)).toBe(true);
    expect(preferNumberedTable(sheet(), sheet())).toBe(false);
    const lines = await linesFor(recovered);
    expect(lines[0].unitPrice).toBe("");
    const item = inspectReceipt(lines, []).targets.find(t => t.field === "unitPrice")!;
    expect(item.otherReading).toBe("550");
    expect(probeChoices(item).candidates.map(x => x.value)).toEqual(["500", "550"]);
  });
  it("reports skipped numbers without renumbering and recommends a second pass for half or more", async () => {
    const lines = await linesFor(sheet());
    lines[1].evidence!.source.printedNumber = "4";
    const report = inspectReceipt(lines, []);
    expect(report.notices.join()).toContain("2–3 누락 가능");
    expect(report.needTable).toBe(true);
    expect(lines[1].evidence?.source.printedNumber).toBe("4");
    expect(inspectReceipt([], []).needTable).toBe(true);
    lines[1].evidence!.source.printedNumber = "1";
    expect(inspectReceipt(lines, []).notices.join()).toContain("중복");
  });
  it("preserves zero-padded ordinals and compares their position across passes", async () => {
    const lines = await linesFor(sheet()), incoming = (await read(sheet())).lines;
    lines[0].evidence!.source.printedNumber = "01";
    lines[1].evidence!.source.printedNumber = "1";
    const duplicate = inspectReceipt(lines, []);
    expect(duplicate.notices.join()).toContain("중복");
    expect(lines[0].evidence?.source.printedNumber).toBe("01");
    expect(receiptMergePlan([lines[0]], [{ ...incoming[0], name: "다른 판독",
      evidence: { ...incoming[0].evidence!, source: { row: 7, printedNumber: "1", page: 1 } } }]).additions).toEqual([]);
    lines[0].evidence!.source.printedNumber = "08";
    expect(inspectReceipt([lines[0]], []).notices.join()).toContain("08번부터");
  });
  it("offers only a same-page, single-match literal candidate without changing the draft", async () => {
    const lines = await linesFor(sheet()), incoming = (await read(sheet())).lines;
    const l = lines[0];
    l.reviewOriginal = { name: l.name, spec: l.spec, quantity: "" };
    l.quantity = "";
    l.cellSources!.quantity!.raw = "";
    const get = () => tableReadings(lines, incoming, receiptMergePlan(lines, incoming));
    const result = get();
    expect(result).toMatchObject([{ row: 0, field: "quantity", reading: { raw: "2" } }]);
    l.tableChoices = { quantity: result[0].reading };
    const [target] = inspectReceipt(lines, []).targets;
    expect(probeChoices(target)).toMatchObject({ candidates: [{ value: "2", methods: ["새 표"] }], unanimous: false });
    expect(l.quantity).toBe("");
    expect(get()).toEqual([]);
    delete l.tableChoices;
    l.quantity = "9";
    expect(get()).toEqual([]);
    l.quantity = "";
    l.checkedCells = { quantity: "reviewed" };
    expect(get()).toEqual([]);
    delete l.checkedCells;
    incoming[0].quantity = 12;
    expect(get()).toEqual([]);
    incoming[0].quantity = 2;
    incoming[0].evidence!.source.page = 2;
    expect(get()).toEqual([]);
  });
  it("never combines an already seen position or overwrites a reviewed name", async () => {
    const lines = await linesFor(sheet(true)), proposed = (await read(sheet(true))).lines;
    const original = [lines[0], lines[2], lines[3]];
    original[0].name = "검수한 이름";
    const plan = receiptMergePlan(original, proposed);
    expect(plan.additions).toEqual([1]);
    expect(plan.overlaps[0].changed).toEqual(["name"]);
    expect(mergeReceiptRows(original, [lines[1]]).map(x => x.name)).toEqual(["검수한 이름", "풀", "색연필", "물감"]);
    expect(original.map(x => x.name)).toEqual(["검수한 이름", "색연필", "물감"]);
    expect(receiptMergePlan([], [proposed[0], proposed[0]]).overlaps[0].repeated).toBe(true);
    const copies = [structuredClone(proposed[0]), structuredClone(proposed[0])];
    copies.forEach((copy, i) => {
      copy.evidence!.source = { page: 1, row: i + 1, sheet: "1쪽" };
    });
    expect(receiptMergePlan([], copies).additions).toEqual([0, 1]);
    expect(receiptMergePlan([], [...copies, copies[1]]).overlaps[0].repeated).toBe(true);
    const another = structuredClone(proposed[0]);
    another.evidence!.source.page = 2;
    expect(receiptMergePlan(original, [another]).additions).toEqual([0]);
  });
});

describe("isolated original-cell comparison", () => {
  it("keeps word order across baseline jitter without joining overlapping columns or separate lines", () => {
    const left = word("자석", 30, 76), right = word("클립", 245, 75.5);
    expect(clearReceiptCell([right, left], "자석 클립")).toBe(true);
    expect(clearReceiptCell([right, left], "클립 자석")).toBe(false);
    expect(clearReceiptCell([{ ...right, y: 90 }, left], "자석 클립")).toBe(false);
    expect(clearReceiptCell([{ ...right, x: 35 }, left], "자석 클립")).toBe(false);
    expect(clearReceiptCell([{ ...right, confidence: 80 }, left], "자석 클립")).toBe(false);
    expect(clearReceiptCell([{ ...right, confidence: undefined }, left], "자석 클립")).toBe(false);
  });
  it("proposes only a damaged PDF separator with matching row anchors and two clear original crops", async () => {
    const preview = await read(sheet());
    const first = preview.lines[0], second = preview.lines[1];
    first.name = first.cellSources!.name!.raw = "검정⺟볼펜";
    second.name = second.cellSources!.name!.raw = "흰색⺟도화지";
    const source = structuredClone(preview.sourceTables), amount = first.evidence!.lineAmount;
    const file = new File(["pdf"], "sample.pdf");
    await comparePdfNames(preview, file, async (original, requests) => {
      expect(original).toBe(file);
      expect(requests.map(r => r.region)).toEqual([first.cellSources!.name!.region, second.cellSources!.name!.region]);
      return requests.map(({ id }, i) => ({ id, reads: [
        { mode: "7", raw: i ? "흰색 도화지" : "검정 볼펜", clear: true },
        { mode: "6", raw: i ? "흰색. 도화지" : "검정 볼펜", clear: true },
      ] }));
    }, () => {});
    expect(preview.sourceTables).toEqual(source);
    expect(first.name).toBe("검정 볼펜");
    expect(first.cellSources!.name!.raw).toBe("검정⺟볼펜");
    expect(first.evidence!.lineAmount).toBe(amount);
    expect(second.name).toBe("흰색⺟도화지");
    const targets = inspectReceipt(preview.lines.map((line, i) => ({ ...line, key: String(i), itemId: "",
      unitPrice: String(line.unitPrice), quantity: String(line.quantity) })), []).targets;
    const eligible = targets.filter(t => probeChoices(t, { id: t.id, reads: t.pdfReads! }).unanimous);
    expect(eligible.map(t => t.value)).toEqual(["검정 볼펜"]);
  });
  it("ignores other names, mixed rows, ambiguous counts, stale and weak PDF comparisons", async () => {
    for (const reason of ["other", "duplicate", "page", "quantity", "weak", "cancel", "id", "same-mode"]) {
      const preview = await read(sheet());
      const [line, other] = preview.lines;
      line.name = line.cellSources!.name!.raw = "검정⺟볼펜";
      if (reason === "duplicate") other.evidence!.source.printedNumber = "01";
      if (reason === "page") line.cellSources!.quantity!.region.page = 4;
      if (reason === "quantity") line.cellSources!.quantity!.raw = "3";
      const controller = new AbortController();
      let calls = 0;
      await comparePdfNames(preview, new File(["pdf"], "sample.pdf"), async (_file, requests) => {
        calls++;
        if (reason === "cancel") controller.abort();
        const raw = reason === "other" ? "검정 색연필" : "검정 볼펜";
        return requests.map(({ id }) => ({ id: reason === "id" ? "not-this-row" : id, reads: [
          { mode: "7", raw, clear: true }, { mode: reason === "same-mode" ? "7" : "6", raw, clear: reason !== "weak" },
        ] }));
      }, () => {}, controller.signal);
      expect(calls).toBe(["duplicate", "page", "quantity"].includes(reason) ? 0 : 1);
      expect(line.name).toBe("검정⺟볼펜");
      expect(line.cellSources!.name!.pdfTitle).toBeUndefined();
    }
  });
  it("offers a weak literal PDF word match beside the original, with no automatic write or group vote", async () => {
    const preview = await read(sheet());
    const line = preview.lines[0];
    line.cellSources!.name!.raw = line.name = "흰색⺟도화지";
    const before = structuredClone(line.evidence);
    const reads = [
      { mode: "7" as const, raw: "흰색 도화지", clear: false },
      { mode: "6" as const, raw: "흰색. 도화지", clear: false },
    ];
    await comparePdfNames(preview, new File(["pdf"], "sample.pdf"), async (_file, requests) =>
      requests.map(({ id }) => ({ id, reads })), () => {});
    const input = { ...line, key: "row", itemId: "", quantity: String(line.quantity), unitPrice: String(line.unitPrice) };
    const [target] = inspectReceipt([input], []).targets;
    const reading = { id: target.id, reads: structuredClone(reads) };
    const options = probeChoices(target, reading);
    expect(options.candidates).toEqual([{ value: "흰색 도화지", methods: ["PDF 글자와 한 줄 일치 · 개별 확인"] }]);
    expect(options.unanimous).toBe(false);
    expect(line.name).toBe("흰색⺟도화지");
    expect(line.cellSources!.name!.pdfTitle).toBeUndefined();
    expect(line.evidence).toEqual(before);
    expect(probeChoices(target, { ...reading, id: "stale" }).candidates).toEqual([]);
    for (const change of [
      { fixed: true }, { ambiguous: true }, { region: undefined }, { pdfReads: undefined },
      { value: "흰색⺟도화즤" }, { value: "흰색⺟⺟도화지" }, { value: "흰색⺟도화지2" },
      { field: "quantity" as const }, { field: "unit" as const },
    ]) expect(probeChoices({ ...target, ...change }, reading).candidates).toEqual([]);
    const changed = inspectReceipt([{ ...input, name: "흰색⺟도화지", cellSources: {
      ...input.cellSources, name: { ...input.cellSources!.name!, raw: "다른⺟도화지" },
    } }], []).targets[0];
    expect(probeChoices(changed, reading).candidates).toEqual([]);
    const other = [reads[0], { ...reads[1], raw: "다른 종이" }];
    expect(probeChoices(target, { ...reading, reads: other }).candidates).toEqual([]);
  });
  it("isolates malformed text-layer glyphs before normalization and offers only corroborated readings", async () => {
    const [line] = await linesFor(sheet());
    line.name = "천연⺟지우개";
    line.cellSources!.name!.raw = line.name;
    const [target] = inspectReceipt([line], []).targets;
    expect(target.badGlyph).toBe(true);
    expect(probeText("name", line.name)).toBe("");
    const r = probeChoices(target, { id: target.id, reads: [
      { mode: "7", raw: "천연 지우개", clear: true }, { mode: "6", raw: "천연 지우개", clear: true },
    ] });
    expect(r.candidates.map(c => c.value)).toEqual(["천연 지우개"]);
    expect(r.unanimous).toBe(false);
  });
  it("excludes handwritten, printed, ambiguous and catalogue units from any common unit choice", async () => {
    const [source] = await linesFor(sheet());
    const candidate = { ...source, newId: "new", unit: "", reviewOriginal: { name: source.name, spec: "", unit: "" }, cellSources: {} };
    const rows = [candidate, { ...candidate, unit: "박스" }, { ...candidate, itemId: "linked" },
      { ...candidate, cellSources: source.cellSources }, { ...candidate, reviewOriginal: { ...candidate.reviewOriginal, unit: "세트" } },
      { ...candidate, spec: "5,000매/BOX" }, { ...candidate, reviewOriginal: { spec: "5,000매/BOX", unit: "" } },
      { ...candidate, evidence: { ...source.evidence!, unconfirmedFields: ["unit" as const] } }];
    expect(unprintedUnitRows(rows)).toEqual([candidate]);
    expect(candidate.unit).toBe("");
  });
  it("groups a weak header by page and position, independently of any suspect number or hold", async () => {
    const page = sheet();
    page.tokens.find(t => t.text === "수량")!.confidence = 75;
    page.tokens.find(t => t.text === "풀")!.height = 7;
    page.tokens.find(t => t.text === "2" && t.x === 222 && t.y === 55)!.confidence = 55;
    const lines = await linesFor(page);
    const report = inspectReceipt(lines, []);
    expect(report.headingCount).toBe(1);
    const title = report.targets.find(t => t.heading)!;
    expect(title.heading!.rows).toEqual([0, 1]);
    expect(probeChoices(title).candidates).toEqual([]);
    for (const row of lines) row.headers = { quantity: { signature: title.heading!.signature, held: false } };
    const after = inspectReceipt(lines, []);
    expect(after.headingCount).toBe(0);
    const q = after.targets.find(t => t.field === "quantity" && t.row === 0)!;
    expect(q.value).toBe("");
    lines[0].inspection = { quantity: { stamp: q.stamp, choice: "hold" } };
    lines[0].unit = "팩";
    expect(inspectReceipt(lines, []).targets.some(t => t.held && t.field === "quantity")).toBe(true);
    lines[0].cellSources!.quantity!.header!.region.page = 2;
    expect(inspectReceipt(lines, []).headingCount).toBe(1);
  });
  it("retains a checked amount when giving stock its absent unit but rechecks printed data and quantities", () => {
    const line: InspectionLine = { key: "money", itemId: "", name: "교육 도구", spec: "", unit: "", quantity: "2",
      unitPrice: "500", reviewOriginal: { name: "교육 도구", spec: "", unit: "" } };
    const stamp = inspectionStamp(line, "amount");
    const unitStamp = inspectionStamp(line, "unit");
    line.unit = "통";
    expect(inspectionStamp(line, "amount")).toBe(stamp);
    expect(inspectionStamp(line, "unit")).not.toBe(unitStamp);
    line.quantity = "3";
    expect(inspectionStamp(line, "amount")).not.toBe(stamp);
    line.quantity = "2";
    line.reviewOriginal!.unit = "개";
    const printed = inspectionStamp(line, "amount");
    line.unit = "개";
    expect(inspectionStamp(line, "amount")).not.toBe(printed);
  });
  it("offers an isolated printed glyph only for its own unresolved numbered name", () => {
    const source = { page: 1, row: 13, printedNumber: "13", region };
    const name = { region, weak: true, raw: "", ambiguous: false };
    const line: InspectionLine = { key: "row-13", itemId: "", name: "", spec: "", unit: "개",
      quantity: "2", unitPrice: "2400", cellSources: { name },
      evidence: { productCode: "8851234500112", source, unconfirmedFields: ["name"], lineAmount: 4800, warnings: [],
        supplyAmount: null, taxAmount: null, amountBasis: "unspecified", unitPriceSource: "explicit" } };
    const get = (input: InspectionLine) => inspectReceipt([input], []).targets.find(t => t.field === "name");
    const target = get(line)!;
    const result = { id: target.id, glyph: "붓",
      reads: [{ mode: "7" as const, raw: "p=", clear: false }, { mode: "6" as const, raw: "=\nx", clear: false }] };
    expect(target.emptyTitle).toBe(true);
    const clear = { targets: [target], notices: [], count: 1, headingCount: 0, needTable: false };
    expect(firstBlankTitle(clear, ["", "색종이", "가위"])).toBe(target.id);
    expect(firstBlankTitle(clear, ["", "", "가위"])).toBeUndefined();
    expect(firstBlankTitle(clear, ["수정한 이름"])).toBeUndefined();
    expect(firstBlankTitle({ ...clear, needTable: true }, [""])).toBeUndefined();
    expect(firstBlankTitle({ ...clear, notices: ["연번 누락"] }, [""])).toBeUndefined();
    expect(firstBlankTitle({ ...clear, targets: [{ ...target, held: true }] }, [""])).toBeUndefined();
    expect(probeChoices(target, result)).toMatchObject({ unanimous: false, candidates: [{ value: "붓" }] });
    for (const other of [
      { ...target, held: true }, { ...target, originalNumber: undefined }, { ...target, fixed: true },
      { ...target, ambiguous: true }, { ...target, field: "quantity" as const }, { ...target, field: "unit" as const },
      { ...target, value: "검수한 품명" }, { ...target, tableReading: "원문 후보" }, { ...target, otherReading: "봇" },
    ]) expect(probeChoices(other, result).candidates.map(c => c.value)).not.toContain("붓");
    for (const raw of ["8", "B", "2매", "2300", "봇", "ABC="]) {
      const reads = [{ ...result.reads[0], raw }, result.reads[1]];
      expect(probeChoices(target, { ...result, reads }).candidates.map(c => c.value)).not.toContain("붓");
    }
    for (const changed of [
      { ...result, id: "different" }, { ...result, reads: [result.reads[0], result.reads[0]] },
      { ...result, reads: [{ ...result.reads[0], clear: true }, result.reads[1]] },
      ...["개입", "8", "B", "₩"].map(glyph => ({ ...result, glyph })),
    ]) expect(probeChoices(target, changed).candidates.map(c => c.value)).not.toContain(changed.glyph);
    const missingCode = { ...line.evidence!, productCode: undefined };
    expect(get({ ...line, evidence: missingCode })?.emptyTitle).not.toBe(true);
    const shifted = { ...name, region: { ...region, x: region.x + .01 } };
    expect(get({ ...line, cellSources: { name: shifted } })?.emptyTitle).not.toBe(true);
    expect(line.name).toBe("");
  });

  it("abstains on blank, clipped, close or competing printed glyphs", () => {
    expect(glyphShape(new Uint8ClampedArray(48 * 48 * 4), 48, 48)).toBeUndefined();
    const paper = new Uint8ClampedArray(48 * 48 * 4).fill(255);
    for (let y = 2; y <= 31; y++) for (let x = 0; x < 30; x += 3) {
      paper.fill(0, 4 * (y * 48 + x), 4 * (y * 48 + x) + 3);
    }
    expect(glyphShape(paper, 48, 48)).toBeUndefined();
    expect(distinctGlyph("붓", .31, .35)).toBe("");
    expect(distinctGlyph("봇", .04, .067)).toBe("");
    expect(distinctGlyph("붓", .01, Infinity)).toBe("");
    expect(distinctGlyph("붓", .05, .132)).toBe("붓");
  });

  it("limits bulk confirmation to unchanged, independently matching descriptions", async () => {
    const page = sheet();
    page.tokens.find(t => t.text === "봉투")!.confidence = 78;
    const lines = await linesFor(page);
    const [target] = inspectReceipt(lines, []).targets;
    expect(target.field).toEqual("name");
    expect(target.reason).toContain("흐리");
    const readings = { id: target.id, reads: [{ mode: "7" as const, raw: "봉투", clear: true }, { mode: "6" as const, raw: "봉투", clear: true }] };
    expect(probeChoices(target, readings).unanimous).toBe(true);
    const short = { ...target, value: "풀", raw: "풀" };
    const shortReads = { id: short.id, reads: readings.reads.map(r => ({ ...r, raw: "풀" })) };
    expect(probeChoices(short, shortReads)).toMatchObject({ candidates: [{ value: "풀" }], unanimous: false });
    // A PDF title and one reading must not count as two independent votes.
    const pdf = { ...target, pdfTitle: target.value };
    const duplicate = { id: target.id, reads: [readings.reads[0], readings.reads[0]] };
    expect(probeChoices(pdf, duplicate).unanimous).toBe(false);
    expect(probeChoices({ ...target, value: "수정한 물품" }, readings).unanimous).toBe(false);
    expect(probeChoices({ ...target, held: true }, readings).unanimous).toBe(false);
    const weakConflict = probeChoices({ ...target, otherReading: "yoy", otherWeak: true }, readings);
    expect(weakConflict.unanimous).toBe(false);
    expect(weakConflict.candidates.map(c => c.value)).toEqual(["봉투"]);
    expect(probeChoices({ ...target, fixed: true }, readings).candidates).toEqual([]);
    expect(probeChoices(target, { ...readings, id: "stale" }).unanimous).toBe(false);
    readings.reads[1].raw = "봉지";
    expect(probeChoices(target, readings).unanimous).toBe(false);
    expect(probeChoices(target, readings).candidates).toHaveLength(2);
    const before = inspectionStamp(lines[0], "name");
    lines[0].name = "다른 봉투";
    expect(inspectionStamp(lines[0], "name")).not.toBe(before);
  });
  it("does not recover a covered quantity from one number, price arithmetic, code or payment labels", async () => {
    const page = sheet();
    page.tokens.find(t => t.text === "2" && t.x === 222)!.text = "-";
    const lines = await linesFor(page);
    const [target] = inspectReceipt(lines, []).targets;
    expect(target.field).toBe("quantity");
    const results = probeChoices(target, { id: target.id, reads: [
      { mode: "7", raw: "64", clear: true }, { mode: "6", raw: "Hn", clear: true },
    ] });
    expect(results).toEqual({ candidates: [], unanimous: false });
    expect(lines[0].quantity).toBe("");
    for (const v of ["2.0", "2개", "-1", "0", "01", "5,00", "1000001", "2 5"]) expect(probeText("quantity", v)).toBe("");
    for (const v of ["카드번호", "승인번호", "부가세 45", "=SUM(A1)", "연락처", "000-0000-0000", "12345"]) expect(probeText("name", v)).toBe("");
    expect(probeText("unit", "2개")).toBe("");
    expect(probeText("unit", "팩")).toBe("팩");
  });
});

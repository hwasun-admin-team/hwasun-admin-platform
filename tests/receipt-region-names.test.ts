import { describe, expect, it } from "vitest";
import { createInventoryRegionReader } from "../src/inventory-evidence-reader";
import { parseInventoryEvidenceTables, type InventoryEvidenceTable } from "../src/inventory-evidence-parser";
import type { ReceiptLayoutToken } from "../src/operations-types";
import { positionedReceiptTable, receiptColumns, receiptItemTable } from "../src/receipt-layout-table";
import { inspectReceipt } from "../src/receipt-inspection";
import { preferNumberedTable } from "../src/receipt-numbered-contrast";
import { selectedPdfLayout } from "../src/receipt-pdf-layout";
import {
  canMapReceiptRows, mappedReceiptLines, receiptSourceHeader, receiptSourceMapping, receiptSourceWidth,
  sourceRowIsProtected, suggestedReceiptRows,
} from "../src/receipt-source-selection";

const crop = { page: 2, x: .1, y: .2, width: .8, height: .6 };
function read(text: string, tokens: ReceiptLayoutToken[] = []) {
  return createInventoryRegionReader({ recognizeRegion: async () => ({
    date: "", vendor: "", reference: "", rawText: text, lines: [], warnings: [],
    layoutPages: [{ page: 2, width: 300, height: 160, text, tokens, sourceFrame: crop }],
  }) })(new File(["synthetic"], "물품.pdf"), crop, () => {});
}
function selection(table: InventoryEvidenceTable) {
  const header = receiptSourceHeader(table);
  const mapping = receiptSourceMapping(header, receiptSourceWidth(table), table);
  const indices = suggestedReceiptRows(table, mapping, header, true);
  return { header, mapping, indices };
}

describe("선택 영역의 물품명 열", () => {
  it.each(["제품명", "품명", "물품명", ""])("keeps all titles with spaces and no guessed quantities, heading '%s'", async label => {
    const names = ["흰색 복사지", "수성 사인펜", "종이 봉투"];
    const preview = await read([label, ...names].join("\n"));
    expect(preview.lines.map(line => line.name)).toEqual(names);
    expect(preview.lines.every(line => line.quantity === null && line.unitPrice === null)).toBe(true);
    expect(preview.lines.map(line => line.evidence?.source.row)).toEqual([2, 3, 4]);
    const source = preview.sourceTables![0];
    const { mapping, header, indices } = selection(source);
    expect(mapping).toEqual(["name"]);
    expect(canMapReceiptRows(header, mapping)).toBe(false);
    expect(canMapReceiptRows(header, mapping, true)).toBe(true);
    expect(() => parseInventoryEvidenceTables([source])).toThrow();
    expect(mappedReceiptLines(source, mapping, indices.slice(1), "물품.pdf", "", source, true)
      .map(line => line.name)).toEqual(names.slice(1));
  });

  it("finds a third-column title when headings are cropped out, without confusing serials or codes with quantities", async () => {
    const preview = await read("주문번호\t123456\n01\tAX-1\t교재 가방\n02\tAX-2\t물감\n합계\t1200\n구매자\t합성자료");
    const table = preview.sourceTables![0], { mapping, header, indices } = selection(table);
    expect(mapping).toEqual([undefined, undefined, "name"]);
    expect(indices).toEqual([1, 2]);
    expect(preview.lines.map(line => [line.name, line.quantity])).toEqual([["교재 가방", null], ["물감", null]]);
    expect(preview.rawText).not.toMatch(/주문번호|123456|합성자료/u);
    for (const index of [0, 3, 4]) {
      expect(sourceRowIsProtected(table.rows[index], header, mapping)).toBe(true);
      expect(() => mappedReceiptLines(table, mapping, [index], "", "", table, true)).toThrow(/품목 행/u);
    }
  });

  it("preserves original coordinates and allows an uncertain name to be corrected without changing printed cells", async () => {
    const tokens = ["동일 제품", "동일 제품", "희미한 글자"].map((text, i) => ({
      text, x: 18, y: 25 + 42 * i, width: 85, height: 13, confidence: i === 2 ? 42 : 96,
    }));
    const preview = await read(tokens.map(w => w.text).join("\n"), tokens);
    expect(preview.lines.map(line => line.name)).toEqual(["동일 제품", "동일 제품", ""]);
    const table = preview.sourceTables![0], { mapping, indices } = selection(table);
    const applied = mappedReceiptLines(table, mapping, indices, "물품.pdf", "", table, true);
    expect(applied[2]).toMatchObject({ name: "희미한 글자", quantity: null, raw: "", evidence: { unconfirmedFields: ["name"] } });
    expect(applied[2].cellSources?.name).toMatchObject({ raw: "희미한 글자", weak: true, region: table.rows[2].region });
    expect(applied[2].evidence!.warnings.join()).toContain("품명 글자 확인");
    const edited = structuredClone(table);
    edited.rows[2].cells[0] = "도화지";
    const lines = mappedReceiptLines(edited, mapping, indices, "물품.pdf", "", table, true);
    expect(lines[2]).toMatchObject({ name: "도화지", quantity: null, raw: "", evidence: { source: { page: 2, row: 3 } } });
    expect(lines.map(line => line.evidence?.source.region)).toEqual(preview.lines.map(line => line.evidence?.source.region));
    expect(lines[1].evidence!.source.region!.y).toBeGreaterThan(lines[0].evidence!.source.region!.y);
    expect(table.rows[2].cells).toEqual(["희미한 글자"]);
  });

  it("requires confirmation of an applied weak name and shows its exact crop without the neighbouring numbers", async () => {
    const tokens = ["1", "흰색", "도화지", "500"].map((text, i) => ({
      text, x: [12, 75, 115, 225][i], y: 50, width: 30, height: 13, confidence: i === 1 ? 40 : 97,
    }));
    const preview = await read("1  흰색 도화지  500", tokens);
    const table = preview.sourceTables![0], { mapping, indices } = selection(table);
    const [applied] = mappedReceiptLines(table, mapping, indices, "물품.pdf", "", table, true);
    expect(applied.name).toBe("흰색 도화지");
    const report = inspectReceipt([{ ...applied, key: "line", itemId: "", quantity: "", unitPrice: "" }], []);
    const name = report.targets.find(t => t.field === "name")!;
    expect(name.raw).toBe("흰색 도화지");
    expect(name.region!.x).toBeGreaterThan(applied.evidence!.source.region!.x);
    expect(name.region!.width).toBeLessThan(applied.evidence!.source.region!.width / 2);
  });

  it("keeps spaced Korean title words together without absorbing a nearby numeric column", async () => {
    const names = ["흰색 복사지", "수성 사인펜", "종이 봉투"];
    const tokens = names.flatMap((name, row) => [...name.split(" "), "2"].map((text, column) => ({
      text, x: [5, 52, 98][column], y: 25 + 42 * row, width: 30, height: 13, confidence: 96,
    })));
    const preview = await read(names.map(name => name + "  2").join("\n"), tokens);
    expect(preview.sourceTables![0].rows.map(row => row.cells)).toEqual(names.map(name => [name, "2"]));
    expect(preview.lines.map(line => line.name)).toEqual(names);
  });

  it("keeps printed spacing on a confirmed title even when OCR split its syllables into distant boxes", () => {
    const word = (text: string, x: number, y = 45, width = 10) =>
      ({ text, x, y, width, height: 10, confidence: 95 });
    const page = { page: 1, width: 300, height: 60, text: "연번 품명 수량 단가 금액\n1 파랑 사인펜 2 500 1000", tokens: [
      ...["연번", "품명", "수량", "단가", "금액"].map((label, i) => word(label, [5, 60, 160, 210, 260][i], 15, 20)),
      word("1", 5), { ...word("파랑", 42, 45, 20), confidence: 50, reread: "파랑" },
      word("사", 70), word("인", 83), word("펜", 96), word("2", 160), word("500", 210), word("1000", 260),
    ] };
    expect(receiptColumns(page)[1].cells[1].raw).toBe("파랑 사인펜");
    const table = positionedReceiptTable(page);
    expect(table.rows[1].rereadCells?.[1]).toBe("파랑 사인펜");
    expect(receiptItemTable(table).rows[1].cells[1]).toBe("파랑 사인펜");
  });

  it("requires matching ordinal and prices for a faded title that was mistaken for numbers", () => {
    function page(last: string[], faded = false) {
      const lines = [["연번", "품명", "수량", "단위", "단가", "금액"],
        ["1", "붓", "2", "개", "500", "1000"], ["2", "물감", "2", "개", "500", "1000"], last];
      const tokens: ReceiptLayoutToken[] = lines.flatMap((row, y) => row.flatMap((text, i) => text ? [{
        text, x: 5 + 48 * i, y: 10 + y * 30, width: 20, height: 10, confidence: faded && y === 3 && i === 1 ? 45 : 95,
      }] : []));
      if (faded) tokens.push({ text: "_", x: 169, y: 40, width: 3, height: 10, confidence: 35 });
      return { page: 1, width: 300, height: 130, text: lines.map(row => row.join(" ")).join("\n"), tokens };
    }
    const first = page(["3", "118", "2", "", "500", "1000"], true);
    const final = ["3", "색연필", "2", "개", "500", "1000"];
    const recovered = page(final);
    expect(preferNumberedTable(first, recovered)).toBe(true);
    expect(recovered.tokens.find(w => w.text === "색연필")?.otherReading).toBe("118");
    expect(recovered.tokens.find(w => w.text === "개")?.otherReading).toBeUndefined();
    for (const [field, wrong] of [[0, "4"], [4, "700"], [5, "700"]] as const) {
      const changed = [...final];
      changed[field] = wrong;
      expect(preferNumberedTable(first, page(changed))).toBe(false);
    }
    expect(preferNumberedTable(page(["3", "118", "2", "", "500", "1000"]), page(final))).toBe(false);
  });

  it("reads a second-column product and its printed detail without requiring a quantity", async () => {
    const preview = await read("상품코드\t상품명\t규격\nAB-01\t종이\tA4\nAB-02\t붓\t중");
    expect(preview.lines.map(line => [line.evidence?.productCode, line.name, line.spec, line.quantity]))
      .toEqual([["AB-01", "종이", "A4", null], ["AB-02", "붓", "중", null]]);
  });

  it("accepts a headerless date column beside the title, never as part of it", async () => {
    const preview = await read("2031-04-09\t색연필 세트\t2\n2031-04-10\t붓\t1\n합계\t15000");
    const { mapping, indices } = selection(preview.sourceTables![0]);
    expect(mapping).toEqual([undefined, "name", undefined]);
    expect(indices).toEqual([0, 1]);
    expect(preview.lines.map(line => line.name)).toEqual(["색연필 세트", "붓"]);
  });

  it.each(["INSIDE", "매장명", "연필"])("keeps a lone unlabelled cell in the source until explicitly selected (%s)", async text => {
    const preview = await read(text);
    expect(preview.lines).toEqual([]);
    const table = preview.sourceTables![0];
    expect(table.rows.map(r => r.cells)).toEqual([[text]]);
    const { mapping } = selection(table);
    if (text === "매장명") {
      expect(() => mappedReceiptLines(table, mapping, [0], "물품.pdf", "", table, true)).toThrow("품명 열을 지정");
      return;
    }
    const [chosen] = mappedReceiptLines(table, mapping, [0], "물품.pdf", "", table, true);
    expect(chosen).toMatchObject({ name: text, quantity: null, unitPrice: null });
  });

  it("retains a single title with an explicit item heading", async () => {
    const preview = await read("물품명\n연필");
    expect(preview.lines).toMatchObject([{ name: "연필", quantity: null, unitPrice: null }]);
  });

  it("leaves payment-only and order-only crops empty", async () => {
    const preview = await read("주문번호 123456\n거래일자 2030-01-01\n합성 카드 매출전표\n승인번호 000000\n결제금액 2200\n승인 구분 국내 카드 일시불");
    expect(preview.lines).toHaveLength(0);
    expect(selection(preview.sourceTables![0]).indices).toEqual([]);
  });

  it("excludes a weak OCR total followed by a number without hiding titles containing the same letters", async () => {
    const titles = ["제품명", "분필", "함계 도장", "함계"];
    const tokens = titles.map((text, i) => ({
      text, x: 10, y: 15 + 40 * i, width: 45, height: 12, confidence: i >= 2 ? 60 : 95,
    }));
    tokens.push({ text: "15,000", x: 160, y: 135, width: 50, height: 12, confidence: 98 });
    const preview = await read(titles.join("\n") + "  15,000", tokens);
    expect(selection(preview.sourceTables![0]).indices).toEqual([1, 2]);
    expect(preview.lines).toHaveLength(2);
  });

  it("takes only full visible PDF words inside the crop, or falls back to OCR", () => {
    const width = 80, height = 60;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const image = { width, height, data } as ImageData;
    const page = { page: 2, width: 100, height: 100, tokens: [
      { text: "제외", x: 25, y: 10, width: 20, height: 8 },
      { text: "붓", x: 24, y: 35, width: 20, height: 8 },
    ] };
    expect(selectedPdfLayout(page, crop, image)).toBeUndefined();
    data[4 * (width * 15 + 15)] = 0;
    expect(selectedPdfLayout(page, crop, image)).toMatchObject({
      text: "붓", tokens: [{ text: "붓", x: 14, y: 15 }], sourceFrame: crop,
    });
    expect(selectedPdfLayout(page, { ...crop, x: .25 }, image)).toBeUndefined();
    expect(selectedPdfLayout(page, { ...crop, page: 1 }, image)).toBeUndefined();
  });

  it.each(["제품명", "주문번호 10302", "거래일자 2030-10-02"])("falls back to OCR for a PDF layer with only %s", text => {
    const width = 80, height = 60;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    data[4 * (width * 15 + 15)] = 0;
    const page = { page: 2, width: 100, height: 100, tokens: [{ text, x: 24, y: 35, width: 45, height: 8 }] };
    expect(selectedPdfLayout(page, crop, { width, height, data } as ImageData)).toBeUndefined();
  });

  it("re-reads scans below a searchable PDF title even when the title resembles a product", () => {
    const width = 80, height = 60;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const image = { width, height, data } as ImageData;
    const page = { page: 2, width: 100, height: 100, tokens: [
      { text: "미술 재료", x: 24, y: 35, width: 45, height: 8 },
    ] };
    data[4 * (width * 15 + 15)] = 0;
    for (let row = 0; row < height; row++) {
      for (const x of [4, 28, 52, 76]) data[4 * (width * row + x)] = 0;
    }
    expect(selectedPdfLayout(page, crop, image)?.text).toBe("미술 재료");
    for (let row = 30; row < 36; row++) {
      for (const x of [15, 18, 26, 28, 36, 45]) data[4 * (width * row + x)] = 0;
    }
    expect(selectedPdfLayout(page, crop, image)).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { parseInventoryEvidenceTables, type InventoryEvidenceTable } from "../src/inventory-evidence-parser";
import { receiptItemTable } from "../src/receipt-layout-table";
import { regionReviewTables } from "../src/receipt-region-source-sheet";
import {
  mappedReceiptLines, receiptSourceHeader, receiptSourceMapping, receiptSourceWidth, suggestedReceiptRows,
} from "../src/receipt-source-selection";

function applied(original: InventoryEvidenceTable, edited = original) {
  const header = receiptSourceHeader(original);
  const mapping = receiptSourceMapping(header, receiptSourceWidth(original), original);
  const selected = suggestedReceiptRows(edited, mapping, header, true);
  return mappedReceiptLines(edited, mapping, selected, "물품.pdf", "", original, true);
}

describe("선택 영역 표시용 원문 표", () => {
  it("selects a wrapped title once, preserving the combined crop through cell edits", () => {
    const raw = { sheet: "1쪽", headerRow: 1, rows: [
      { row: 1, page: 1, cells: ["연번", "제품명", "수량", "단가"] },
      { row: 2, page: 1, cells: ["1", "흰색 고급", "2", "500"], visualLine: { height: 12, baseline: 30 } },
      { row: 3, page: 1, cells: ["", "복사용지", "", ""], visualLine: { height: 12, baseline: 44 } },
      { row: 4, page: 1, cells: ["2", "크레파스", "1", "3000"], visualLine: { height: 12, baseline: 78 } },
      { row: 5, page: 1, cells: ["합계", "4000"] },
    ] };
    const preview = parseInventoryEvidenceTables([receiptItemTable(raw)], { format: "receipt" });
    const region = { page: 1, x: .1, y: .1, width: .8, height: .2 };
    preview.lines[0].evidence!.source.region = region;
    const [table] = regionReviewTables({ ...preview, sourceTables: [raw] });
    expect(table.rows.map(row => row.row)).toEqual([1, 2, 4, 5]);
    expect(applied(table).map(line => [line.name, line.quantity, line.unitPrice])).toEqual([
      ["흰색 고급 복사용지", 2, 500], ["크레파스", 1, 3000],
    ]);
    const edited = structuredClone(table);
    edited.rows[1].cells[1] = "백색 복사용지";
    expect(applied(table, edited)[0]).toMatchObject({ name: "백색 복사용지",
      evidence: { source: { row: 2, continuationRows: [3], region } } });
    expect(raw.rows.map(row => row.cells[1])).toEqual(["제품명", "흰색 고급", "복사용지", "크레파스", "4000"]);
    expect(regionReviewTables({ ...preview, lines: [], sourceTables: [raw] })[0]).toBe(raw);
  });

  it("keeps paired receipt figures when the title and figures used separate text rows", () => {
    const table = { sheet: "1쪽", headerRow: 1, rows: [
      { row: 1, page: 1, cells: ["품명", "수량", "단가", "금액"] },
      { row: 2, page: 1, cells: ["종이컵", "4", "800", "3200"] },
    ] };
    const preview = parseInventoryEvidenceTables([table], { format: "receipt" });
    delete preview.lines[0].evidence!.source.sheet;
    const raw = { sheet: "1쪽", rows: [{ row: 2, cells: ["종이컵"] }, { row: 3, cells: ["800 4 3200"] }] };
    const [sheet, original] = regionReviewTables({ ...preview, sourceTables: [raw] });
    expect(applied(sheet)[0]).toMatchObject({ name: "종이컵", quantity: 4, unitPrice: 800, evidence: { lineAmount: 3200 } });
    expect(original).toBe(raw);
    const more = { ...table, rows: [...table.rows, { row: 3, page: 1, cells: ["종이접시", "", "500", ""] }] };
    const [withGap] = regionReviewTables({ ...preview, sourceTables: [more] });
    expect(applied(withGap).map(line => line.name)).toEqual(["종이컵", "종이접시"]);
  });

  it("keeps 23 distinct item locations across two panels with overlapping row numbers", () => {
    const sourceTables = ["1쪽 왼쪽", "1쪽 오른쪽"].map((sheet, panel) => ({ sheet, headerRow: 1, rows: [
      { row: 1, page: 1, cells: ["연번", "제품명", "수량"] },
      ...Array.from({ length: 12 - panel }, (_, i) => ({ row: i + 2, page: 1, cells: [String(panel * 12 + i + 1), "복사용지", "1"] })),
    ] }));
    const preview = parseInventoryEvidenceTables(sourceTables.map(receiptItemTable), { format: "receipt" });
    preview.lines.forEach((line, i) => {
      line.evidence!.source.region = { page: 1, x: i < 12 ? .1 : .6, y: .1 + i % 12 * .06, width: .3, height: .04 };
    });
    const lines = regionReviewTables({ ...preview, sourceTables }).flatMap(table => applied(table));
    expect(lines).toHaveLength(23);
    expect(lines.map(line => line.evidence?.source)).toEqual(preview.lines.map(line => ({ ...line.evidence?.source, filename: "물품.pdf" })));
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import type { InventoryReceiptPreview } from "../src/inventory-receipt";
import { parseInventoryEvidenceTables, type InventoryEvidenceTable } from "../src/inventory-evidence-parser";
import { recallReceiptLayout, receiptLayoutKey, rememberReceiptLayout, type ReceiptLayoutMapping } from "../src/receipt-layout-memory";
import { applyKnownReceiptLayout } from "../src/receipt-layout-reuse";

const scope = { userId: "staff-A", projectId: "school-1" };
const merchant = "연습 문구점";
const header = ["코드", "내역", "유형", "수 량", "단 가", "금 액"];
const mapping: ReceiptLayoutMapping = ["code", "name", "spec", "quantity", "unitPrice", "amount"];
const makeKey = () => receiptLayoutKey(scope, merchant, header, header.length);
function storage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}
function sourcePreview(table: InventoryEvidenceTable): InventoryReceiptPreview {
  return { date: "2026-11-19", vendor: merchant, reference: "", lines: [], warnings: [], rawText: "", sourceTables: [table] };
}
afterEach(() => vi.unstubAllGlobals());

describe("confirmed receipt layouts", () => {
  it("isolates an exact ordered layout per staff, institution and seller, while tolerating header OCR spacing", () => {
    const key = makeKey(), memory = storage();
    expect(key).toBeTruthy();
    expect(rememberReceiptLayout(key, mapping, memory)).toBe(true);
    expect(recallReceiptLayout(receiptLayoutKey(scope, merchant, header.map(value => value.replace(/ /gu, "")), 6), memory)).toEqual(mapping);
    for (const different of [
      receiptLayoutKey({ ...scope, userId: "staff-B" }, merchant, header, 6),
      receiptLayoutKey({ ...scope, projectId: "school-2" }, merchant, header, 6),
      receiptLayoutKey(scope, "다른 문구점", header, 6),
      receiptLayoutKey(scope, merchant, [...header].reverse(), 6),
      receiptLayoutKey(scope, merchant, header, 7),
    ]) expect(recallReceiptLayout(different, memory)).toBeNull();
    const stored = JSON.stringify([...memory.values]);
    for (const privateText of [scope.userId, scope.projectId, merchant, ...header]) expect(stored).not.toContain(privateText);
  });

  it("ignores missing identity, nonheaders, corrupt maps and unavailable browser storage", () => {
    expect(receiptLayoutKey(null, merchant, header, 6)).toBeNull();
    expect(receiptLayoutKey(scope, "", header, 6)).toBeNull();
    expect(receiptLayoutKey(scope, merchant, ["문구 용품", "2", "700"], 3)).toBeNull();
    const key = makeKey()!, memory = storage();
    memory.setItem(key, '["name","quantity","unitPrice","amount","amount",null]');
    expect(recallReceiptLayout(key, memory)).toBeNull();
    expect(rememberReceiptLayout(key, ["name", "quantity", "unitPrice"], memory)).toBe(false);
    memory.setItem(key, "damaged");
    expect(recallReceiptLayout(key, memory)).toBeNull();
    const disabled = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
    expect(recallReceiptLayout(key, disabled)).toBeNull();
    expect(rememberReceiptLayout(key, mapping, disabled)).toBe(false);
  });

  it("reads fresh rows below a previously confirmed custom header, without carrying over any line data", () => {
    const localStorage = storage();
    vi.stubGlobal("window", { localStorage });
    const rows = [
      { row: 1, cells: ["상호", merchant] }, { row: 4, cells: header },
      { row: 5, cells: ["C09", "검정 펜", "0.5mm", "3", "1,200", "3,600"] },
      { row: 8, cells: ["합계", "", "", "", "", "3,600"] },
    ];
    const preview = sourcePreview({ sheet: "1쪽", rows });
    expect(applyKnownReceiptLayout(preview, scope)).toBe(preview);
    rememberReceiptLayout(makeKey(), mapping);
    const result = applyKnownReceiptLayout(preview, scope, "연습.png");
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ name: "검정 펜", spec: "0.5mm", quantity: 3, unitPrice: 1200,
      acquisitionDate: preview.date, evidence: { lineAmount: 3600, source: { sheet: "1쪽", row: 5 } } });
    expect(preview.lines).toHaveLength(0);
    const partial = sourcePreview({ sheet: "1쪽", rows: [...rows.slice(0, 3), { row: 6, cells: ["C10", "빨강 펜", "0.5mm", "", "1,200", "2,400"] }] });
    expect(applyKnownReceiptLayout(partial, scope)).toBe(partial);
    const anotherSeller = { ...preview, vendor: "별도 문구점" };
    expect(applyKnownReceiptLayout(anotherSeller, scope)).toBe(anotherSeller);
  });

  it("preserves reconciliation when a saved layout corrects the name column, and rejects a mixed-layout upload", () => {
    vi.stubGlobal("window", { localStorage: storage() });
    const headers = ["코드", "품명", "규격", "수량", "단가", "금액"];
    const table: InventoryEvidenceTable = { sheet: "표", rows: [
      { row: 1, cells: ["거래처", merchant] }, { row: 2, cells: headers },
      { row: 3, cells: ["A1", "가는촉", "청색펜", "2", "1,500", "3,000"] },
      { row: 4, cells: ["총결제금액", "3,000"] },
    ] };
    const preview = { ...parseInventoryEvidenceTables([table]), sourceTables: [table] };
    expect(preview.lines[0].name).toBe("가는촉");
    rememberReceiptLayout(receiptLayoutKey(scope, merchant, headers, 6), ["code", "spec", "name", "quantity", "unitPrice", "amount"]);
    const result = applyKnownReceiptLayout(preview, scope);
    expect(result.lines[0]).toMatchObject({ name: "청색펜", spec: "가는촉", quantity: 2, unitPrice: 1500 });
    expect(result.evidence?.reconciliation).toBe("matched");
    expect(result.sourceTables).toBe(preview.sourceTables);
    const mixed = { ...preview, sourceTables: [table, { sheet: "기타", rows: [{ row: 1, cells: ["알 수 없는 양식"] }] }] };
    expect(applyKnownReceiptLayout(mixed, scope)).toBe(mixed);
  });

  it("leaves unread OCR fields blank even when a matching saved layout can read the raw cells", () => {
    vi.stubGlobal("window", { localStorage: storage() });
    const headers = ["코드", "물품명", "규격", "수량", "단가", "금액"];
    const table: InventoryEvidenceTable = { sheet: "품목", rows: [
      { row: 1, cells: ["거래처", merchant] },
      { row: 2, cells: headers },
      { row: 3, cells: ["C09", "잘못 읽힌 품명", "0.5mm", "3", "1200", "3600"], uncertainCells: [1] },
    ] };
    const parsed = parseInventoryEvidenceTables([{ ...table, rows: table.rows.map(({ row, cells }) => ({ row, cells })) }]);
    const line = parsed.lines[0];
    const preview: InventoryReceiptPreview = {
      ...parsed, sourceReading: "ocr", sourceTables: [table],
      lines: [{ ...line, name: "", evidence: { ...line.evidence!, unconfirmedFields: ["name"] } }],
    };
    expect(rememberReceiptLayout(receiptLayoutKey(scope, merchant, headers, 6), mapping)).toBe(true);
    expect(applyKnownReceiptLayout(preview, scope)).toBe(preview);
    const withoutRows = { ...preview, lines: [] };
    expect(applyKnownReceiptLayout(withoutRows, scope)).toBe(withoutRows);
  });

  it("rejects a different second heading on the same sheet even when the price times quantity would match", () => {
    vi.stubGlobal("window", { localStorage: storage() });
    rememberReceiptLayout(makeKey(), mapping);
    const table: InventoryEvidenceTable = { sheet: "품목", rows: [
      { row: 1, cells: header },
      { row: 2, cells: ["C01", "종이", "A4", "2", "1000", "2000"] },
      { row: 3, cells: ["코드", "내역", "유형", "단 가", "수 량", "금 액"] },
      { row: 4, cells: ["C02", "노트", "A5", "1500", "3", "4500"] },
    ] };
    const preview = sourcePreview(table);
    expect(applyKnownReceiptLayout(preview, scope)).toBe(preview);
  });
});

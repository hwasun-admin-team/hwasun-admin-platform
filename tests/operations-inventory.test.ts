import { describe, expect, it } from "vitest";
import { inventoryCSV, parseInventoryQR, parseInventorySheet } from "../src/operations-inventory";
import type { OpsSnapshot } from "../src/operations-types";

describe("inventory spreadsheet intake", () => {
  it("maps literal named spreadsheet columns without deriving a missing quantity or unit price", () => {
    const result = parseInventorySheet("날짜\t거래처\t품명\t규격\t수량\t단가\t단위\n2026-11-11\t시험 공급처\t시험 물품\tA4\t3\t1,200\t개\n2026-11-11\t시험 공급처\t미확인 물품\t\t\t\t개");
    expect(result.date).toBe("2026-11-11");
    expect(result.vendor).toBe("시험 공급처");
    expect(result.lines[0]).toMatchObject({ name: "시험 물품", spec: "A4", quantity: 3, unitPrice: 1200 });
    expect(result.lines[1]).toMatchObject({ name: "미확인 물품", quantity: null, unitPrice: null });
  });
  it("accepts quoted CSV and formula text as literal names", () => {
    const result = parseInventorySheet('품명,규격,수량,단가,단위\n"=SUM(A1),literal","규격 ""A""",2,0,개');
    expect(result.lines[0]).toMatchObject({ name: "=SUM(A1),literal", spec: '규격 "A"', quantity: 2, unitPrice: 0 });
  });
  it("requires separate confirmation when dates/vendors differ instead of picking a source fact", () => {
    const result = parseInventorySheet("날짜\t거래처\t품명\t수량\t단가\n2026-11-11\tA\t시험1\t1\t100\n2026-11-12\tB\t시험2\t2\t101");
    expect(result.date).toBe("");
    expect(result.vendor).toBe("");
    expect(result.warnings).toContain("여러 날짜가 있습니다. 입고 건을 날짜별로 나누어 등록하세요.");
  });
  it("keeps same item lines with different real unit prices separate", () => {
    const result = parseInventorySheet("품명\t규격\t수량\t단가\t단위\n시험물품\tA\t1\t100\t개\n시험물품\tA\t1\t101\t개");
    expect(result.lines.map(row => row.unitPrice)).toEqual([100, 101]);
    expect(result.lines).toHaveLength(2);
  });
  it("bounds imported rows and rejects malformed quotes or unreadable controls", () => {
    expect(() => parseInventorySheet('품명,수량\n"unclosed,1')).toThrow();
    expect(() => parseInventorySheet("품명,수량\nbad\u0000,1")).toThrow();
    expect(() => parseInventorySheet("품명,규격,수량,단가,단위\n" + Array.from({ length: 101 }, () => "시험,A,1,100,개").join("\n"))).toThrow();
  });
});

it("product QR payloads contain an item identifier and never accept an arbitrary URL", () => {
  const id = "81000000-0000-4000-8000-000000000001";
  expect(parseInventoryQR("hwasun:item:" + id)).toBe(id);
  expect(parseInventoryQR(id.toUpperCase())).toBe(id);
  expect(parseInventoryQR("https://example.test/?learner=123")).toBeNull();
  expect(parseInventoryQR("hwasun:learner:" + id)).toBeNull();
});

it("CSV exports exact line prices and neutralizes formula cells without exposing learner data", () => {
  const id = "81000000-0000-4000-8000-000000000001";
  const snapshot: OpsSnapshot = { contractVersion: "operations-ledger-1", role: "operator", projectId: "82000000-0000-4000-8000-000000000001", programs: [], learners: [], enrollments: [], movements: [],
    items: [{ id, revision: 1, updatedAt: "2026-11-11T00:00:00Z", updatedBy: "83000000-0000-4000-8000-000000000001", data: { name: "=FORMULA_LITERAL", spec: 'A "quoted"', unit: "개", kind: "consumable", location: "", minimumQuantity: 0, active: true, notes: "" } }],
    purchases: [{ id: "84000000-0000-4000-8000-000000000001", revision: 1, updatedAt: "2026-11-11T00:00:00Z", updatedBy: "83000000-0000-4000-8000-000000000001", data: { date: "2026-11-11", vendor: " +FORMULA", documentType: "manual", evidenceId: null, reference: "", notes: "", lines: [{ itemId: id, quantity: 1, unitPrice: 100 }, { itemId: id, quantity: 1, unitPrice: 101 }] } }] };
  const csv = inventoryCSV(snapshot);
  expect(csv.startsWith("\uFEFF")).toBe(true);
  expect(csv).toContain("\"'=FORMULA_LITERAL\"");
  expect(csv).toContain("\"' +FORMULA\"");
  expect(csv).toContain('"100","100"');
  expect(csv).toContain('"101","101"');
  expect(csv).not.toContain("learner");
});

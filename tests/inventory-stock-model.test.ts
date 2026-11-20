import { describe, expect, it } from "vitest";
import { categoryForSave, groupStockItems, inventoryStockRows, parseInventoryCategory, sortStockItems } from "../src/inventory-stock-model";
import { stockQuantity } from "../src/operations-model";
import type { OpsMovement, OpsRecord } from "../src/operations-types";
import type { InventorySnapshot } from "../src/smart-inventory-types";
import { actor, at, itemRecord, snapshot } from "./smart-inventory-fixtures";

function stockSnapshot(): InventorySnapshot {
  const s = snapshot();
  for (const [id, name, category] of [
    ["a", "색연필", "교육 > 미술 > 필기구"], ["b", "가위", "교육 > 미술 > 공작"],
    ["c", "종이", "문구·사무용품"], ["d", "솜", ""],
  ]) {
    const item = itemRecord();
    s.operations.items.push({ ...item, id, data: { ...item.data, name } });
    s.itemMetadata.push({ itemId: id, category });
  }
  function receive(id: string, itemId: string, date: string, quantity: number, price: number | null, voided = false) {
    const row: OpsRecord<"purchase"> = {
      id, revision: 1, updatedAt: at, updatedBy: actor,
      data: { lines: [{ itemId, quantity, unitPrice: price ?? 0 }], date, vendor: "합성 거래처", documentType: "manual", evidenceId: null, reference: "", notes: "" },
    };
    s.transactions.push({ entity: "purchase", record: row, voided, priceKnown: [price !== null] });
    if (!voided) s.operations.purchases.push(row);
  }
  function move(id: string, kind: OpsMovement["kind"], quantity: number, voided = false) {
    const row: OpsRecord<"movement"> = {
      id, revision: 1, updatedAt: at, updatedBy: actor,
      data: { itemId: "a", quantity, date: "2026-11-07", kind, learnerId: null, reason: "" },
    };
    s.transactions.push({ entity: "movement", record: row, voided });
    if (!voided) s.operations.movements.push(row);
  }
  receive("p7", "b", "2026-11-04", 1, 200);
  receive("p3", "a", "2026-11-03", 4, 85);
  receive("p5", "a", "2026-11-04", 1, 0);
  receive("p8", "b", "2026-11-06", 1, null);
  receive("p2", "c", "2026-11-01", 6, 125);
  receive("p1", "c", "2026-11-13", 9, 9900, true);
  move("m1", "issue", 3);
  move("m2", "return", 1);
  move("m3", "adjust", -1);
  move("m4", "issue", 1, true);
  return s;
}

describe("inventory stock browser", () => {
  it("keeps flat, partial and unfamiliar category values intact", () => {
    expect(parseInventoryCategory("  문구/사무  ")).toEqual({ gwan: "", hang: "", mok: "문구/사무" });
    expect(parseInventoryCategory("교육  › 미술> 필기구")).toEqual({ gwan: "교육", hang: "미술", mok: "필기구" });
    expect(parseInventoryCategory("교육>미술")).toEqual({ gwan: "교육", hang: "미술", mok: "" });
    expect(parseInventoryCategory("교육 > > 튜브")).toEqual({ gwan: "교육", hang: "", mok: "튜브" });
    expect(parseInventoryCategory(" > 미술 > 튜브")).toEqual({ gwan: "", hang: "미술", mok: "튜브" });
    expect(parseInventoryCategory("교육>수업>미술>기존값")).toEqual({ gwan: "", hang: "", mok: "교육>수업>미술>기존값" });
  });
  it("uses each current purchase and movement once and retains the latest receipt's price status", () => {
    const s = stockSnapshot(), rows = inventoryStockRows(s);
    for (const row of rows) expect(row.stock).toBe(stockQuantity(s.operations, row.item.id));
    expect(rows[0]).toMatchObject({ stock: 2, lastActivity: "2026-11-07", latestPurchase: { unitPrice: 0, date: "2026-11-04" } });
    expect(rows[1].latestPurchase?.unitPrice).toBeNull();
    expect(rows[1].latestPricedPurchase).toMatchObject({ date: "2026-11-04", unitPrice: 200 });
    expect(rows[0].latestPricedPurchase?.unitPrice).toBe(0);
    expect(rows[2].latestPricedPurchase?.unitPrice).toBe(125);
    expect(rows[3].latestPricedPurchase).toBeNull();
    expect(rows[2]).toMatchObject({ stock: 6, lastActivity: "2026-11-01", latestPurchase: { unitPrice: 125 } });
    expect(rows[3]).toMatchObject({ stock: 0, lastActivity: "", latestPurchase: null });
  });
  it("sorts dates, latest prices and stock both ways; missing dates and unpriced items stay last", () => {
    const rows = inventoryStockRows(stockSnapshot());
    const ids = (sorted: typeof rows) => sorted.map(row => row.item.id);
    expect(ids(sortStockItems(rows, "price-asc"))).toEqual(["a", "c", "b", "d"]);
    expect(ids(sortStockItems(rows, "price-desc"))).toEqual(["c", "a", "b", "d"]);
    expect(ids(sortStockItems(rows, "oldest"))).toEqual(["c", "b", "a", "d"]);
    expect(ids(sortStockItems(rows, "recent"))).toEqual(["a", "b", "c", "d"]);
    expect(ids(sortStockItems(rows, "stock-asc"))).toEqual(["d", "b", "a", "c"]);
    expect(ids(sortStockItems(rows, "stock-desc"))).toEqual(["c", "b", "a", "d"]);
  });
  it("uses permanent registration numbers for display order and only known registration dates for older ledgers", () => {
    const s = stockSnapshot();
    s.itemNumbers = [{ itemId: "c", serial: 41, productCode: "26110041" }, { itemId: "a", serial: 42, productCode: "26110042" }];
    s.itemRegistrations = [{ itemId: "d", registeredAt: "2026-11-10T01:00:00Z" }];
    const sorted = sortStockItems(inventoryStockRows(s), "registered");
    expect(sorted.map(row => row.item.id)).toEqual(["c", "a", "d", "b"]);
    expect(sorted[0]).toMatchObject({ serial: 41, productCode: "26110041" });
    expect(sorted[3].registeredAt).toBeUndefined();
  });
  it("shows the most recent actual check across QR checks and quarterly recounts", () => {
    const s = stockSnapshot();
    s.inspections = [{ itemId: "a", lastCheckedAt: "2026-10-01T00:00:00Z" }, { itemId: "b", lastCheckedAt: "2026-11-18T00:00:00Z" }];
    const quarterly = { id: "q", itemId: "a", year: 2026, quarter: 4 as const, bookQuantity: 2, countedQuantity: 2,
      location: "", previousLocation: "", reason: "", actorId: actor, at: "2026-11-01T09:30:00+09:00" };
    s.quarterlyAudits = [quarterly, { ...quarterly, id: "earlier", at: "2026-11-01T00:15:00Z" }, { ...quarterly, id: "b-check", itemId: "b" }];
    const checks = new Map(inventoryStockRows(s).map(row => [row.item.id, row.lastCheckedAt]));
    expect(checks.get("a")).toBe(quarterly.at);
    expect(checks.get("b")).toBe(s.inspections[1].lastCheckedAt);
    expect(checks.get("c")).toBeUndefined();
  });
  it("keeps category levels separate and shows unassigned categories after named groups", () => {
    const rows = inventoryStockRows(stockSnapshot());
    const groups = groupStockItems(rows, "gwan");
    expect(groups.map(([name, members]) => [name, members.length])).toEqual([["교육", 2], ["", 2]]);
    expect(groupStockItems(groups[0][1], "hang").map(([name]) => name)).toEqual(["미술"]);
    expect(groupStockItems(groups[1][1], "mok").map(([name]) => name)).toEqual(["문구·사무용품", ""]);
  });
});

it("round-trips each editable classification level without shifting a partial path", () => {
  for (const gwan of ["운영", ""]) {
    for (const hang of ["사무", ""]) {
      for (const mok of ["문구", ""]) {
        expect(parseInventoryCategory(categoryForSave({ gwan, hang, mok }))).toEqual({ gwan, hang, mok });
      }
    }
  }
  expect(categoryForSave({ gwan: "", hang: "", mok: " 소모품 " })).toBe("소모품");
});

import { describe, expect, it } from "vitest";
import { longOutOfStock, stockArchiveDays } from "../src/inventory-stock-archive";
import { inventoryStockRows } from "../src/inventory-stock-model";
import type { OpsMovement } from "../src/operations-types";
import type { InventorySnapshot } from "../src/smart-inventory-types";
import { actor, at, itemRecord, learnerId, snapshot } from "./smart-inventory-fixtures";

function ledger(...ids: string[]) {
  const s = snapshot();
  s.operations.items = ids.map(id => ({ ...itemRecord(), id }));
  return s;
}
function receive(s: InventorySnapshot, date: string, ...ids: string[]) {
  s.transactions.push({ entity: "purchase", voided: false, priceKnown: ids.map(() => false),
    record: { id: String(s.transactions.length), revision: 1, updatedBy: actor, updatedAt: at,
      data: { date, lines: ids.map(itemId => ({ itemId, quantity: 1, unitPrice: 0 })),
        documentType: "manual", evidenceId: null, vendor: "", reference: "", notes: "" } } });
}
function move(s: InventorySnapshot, itemId: string, date: string, kind: OpsMovement["kind"], quantity: number,
  borrower: string | null = null, voided = false) {
  s.transactions.push({ entity: "movement", voided,
    record: { id: String(s.transactions.length), revision: 1, updatedBy: actor, updatedAt: at,
      data: { itemId, date, kind, quantity, learnerId: borrower, reason: "합성 거래" } } });
}
function archived(s: InventorySnapshot, today = "2026-04-01", orders: string[] = []) {
  return longOutOfStock(inventoryStockRows(s), s, new Set(orders), today);
}

describe("물품대장 장기 0재고", () => {
  it("counts 90 elapsed Seoul calendar days from depletion, ignoring edits and voided transactions", () => {
    const s = ledger("A", "B");
    receive(s, "2025-12-01", "A", "A", "B");
    move(s, "A", "2026-01-01", "issue", 2);
    move(s, "B", "2026-01-02", "adjust", -1);
    move(s, "A", "2026-03-30", "adjust", 3, null, true);
    receive(s, "2026-05-01", "A");
    s.transactions[s.transactions.length - 1].voided = true;
    expect(stockArchiveDays).toBe(90);
    expect(archived(s, "2026-03-31").size).toBe(0);
    expect(archived(s)).toEqual(new Map([["A", "2026-01-01"]]));
    expect(archived(s, "2026-04-02").get("B")).toBe("2026-01-02");
  });

  it("restarts on restocking, including a receipt exhausted on the same day in any input order", () => {
    const s = ledger("A", "B", "C");
    receive(s, "2025-01-01", "A", "B", "C");
    for (const id of ["A", "B", "C"]) move(s, id, "2025-01-02", "issue", 1);
    receive(s, "2026-01-02", "A", "B", "C");
    move(s, "A", "2026-01-02", "issue", 1);
    move(s, "B", "2026-01-03", "adjust", -1);
    expect(archived(s).size).toBe(0);
    s.transactions.reverse();
    expect(archived(s, "2026-04-02")).toEqual(new Map([["A", "2026-01-02"]]));
    expect(archived(s, "2026-04-03")).toEqual(new Map([["A", "2026-01-02"], ["B", "2026-01-03"]]));
  });

  it("uses only a reliable first registration without activity and converts it to the Seoul date", () => {
    const s = ledger("old", "new", "missing", "bad", "unknown-zone", "future");
    s.itemRegistrations = [
      { itemId: "old", registeredAt: "2026-01-01T14:59:59Z" },
      { itemId: "new", registeredAt: "2026-01-01T15:00:00Z" },
      { itemId: "missing", registeredAt: null },
      { itemId: "bad", registeredAt: "2025-02-30T00:00:00Z" },
      { itemId: "unknown-zone", registeredAt: "2025-01-01T00:00:00" },
      { itemId: "future", registeredAt: "2026-10-01T00:00:00+09:00" },
    ];
    expect(archived(s)).toEqual(new Map([["old", "2026-01-01"]]));
    expect(archived(s, "2026-04-02").get("new")).toBe("2026-01-02");
    expect(archived(s, "invalid").size).toBe(0);
  });

  it("keeps outstanding loans visible even when recipient names are unavailable", () => {
    const s = ledger("open", "closed", "different", "anonymous");
    s.permissions.recipients = false;
    for (const item of s.operations.items) {
      item.data.kind = "loan";
      receive(s, "2025-01-01", item.id);
      move(s, item.id, "2025-01-02", "issue", 1, item.id === "anonymous" ? null : learnerId);
    }
    for (const id of ["closed", "different"]) {
      move(s, id, "2025-01-03", "return", 1, id === "closed" ? learnerId : "other");
      move(s, id, "2025-01-04", "adjust", -1);
    }
    expect(archived(s)).toEqual(new Map([["closed", "2025-01-04"]]));
  });

  it("excludes inactive, trashed and on-order items without changing alert exclusions or requiring write access", () => {
    const s = ledger("off", "trash", "ordered", "alert");
    s.permissions.write = false;
    s.operations.items[0].data.active = false;
    s.itemRegistrations = s.operations.items.map(({ id }) => ({ itemId: id, registeredAt: "2025-01-01T00:00:00Z" }));
    s.itemTrash = [{ itemId: "trash", expiresAt: null }];
    s.shortageAlertExclusions = ["alert"];
    expect(archived(s, "2026-04-01", ["ordered"])).toEqual(new Map([["alert", "2025-01-01"]]));
    expect(s.shortageAlertExclusions).toEqual(["alert"]);
    s.permissions = { read: false, write: false, receive: true, recipients: false };
    expect(archived(s).size).toBe(0);
  });

  it("fails closed for a negative daily balance, future or invalid dates, and mismatched history", () => {
    const s = ledger("negative", "future", "invalid", "stale");
    move(s, "negative", "2025-02-01", "issue", 1);
    receive(s, "2025-02-02", "negative");
    for (const [id, date] of [["future", "2026-04-02"], ["invalid", "2025-02-29"], ["stale", "2025-03-01"]]) {
      move(s, id, date, "adjust", 2);
      move(s, id, date, "adjust", -2);
    }
    const rows = inventoryStockRows(s);
    s.transactions.pop();
    expect(longOutOfStock(rows, s, new Set(), "2026-04-01").size).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { inventoryShortageRows } from "../src/inventory-shortage-workspace";
import type { OpsMovement } from "../src/operations-types";
import type { InventorySnapshot } from "../src/smart-inventory-types";
import { actor, at, itemRecord, snapshot } from "./smart-inventory-fixtures";

function addItem(s: InventorySnapshot, id: string, minimum = 3, active = true) {
  const item = itemRecord();
  s.operations.items.push({ ...item, id, data: { ...item.data, active, name: id, minimumQuantity: minimum } });
}
function addMovement(s: InventorySnapshot, itemId: string, date: string, kind: OpsMovement["kind"], quantity: number, voided = false) {
  s.transactions.push({ entity: "movement", voided, record: { id: String(s.transactions.length), revision: 1, updatedAt: at, updatedBy: actor,
    data: { date, itemId, kind, quantity, learnerId: null, reason: "합성 수량" } } });
}

describe("부족 재고의 실제 가동 원장", () => {
  it("sorts by the most recent transition into today's stock band rather than the last small change or a voided record", () => {
    const s = snapshot();
    addItem(s, "A", 5); addItem(s, "B", 6); addItem(s, "C", 0); addItem(s, "D", 2, false);
    s.transactions.push({ entity: "purchase", voided: false, priceKnown: [true, true, true],
      record: { id: "receipt", revision: 1, updatedAt: at, updatedBy: actor, data: { date: "2026-11-01", documentType: "manual", vendor: "", evidenceId: null,
        reference: "", notes: "", lines: [{ itemId: "A", quantity: 7, unitPrice: 1 }, { itemId: "A", quantity: 3, unitPrice: 1 }, { itemId: "B", quantity: 10, unitPrice: 2 }] } } });
    addMovement(s, "B", "2026-11-06", "issue", 5);
    addMovement(s, "A", "2026-11-09", "return", 1);
    addMovement(s, "A", "2026-11-03", "issue", 8);
    addMovement(s, "A", "2026-11-10", "adjust", -3, true);
    const rows = inventoryShortageRows(s);
    expect(rows.map(({ row }) => row.item.id)).toEqual(["B", "A", "C"]);
    expect(rows[0]).toMatchObject({ band: "low", transitionDate: "2026-11-06", lastChange: -5, row: { stock: 5 } });
    expect(rows[1]).toMatchObject({ band: "low", transitionDate: "2026-11-03", lastChange: 1, row: { stock: 3, lastActivity: "2026-11-09" } });
    expect(rows[2]).toMatchObject({ current: true, band: "out", transitionDate: "", row: { stock: 0 } });
  });
  it("keeps the order decision after restocking and preserves previous decisions on archived items", () => {
    const s = snapshot();
    for (const [id, active] of [["replenished", true], ["archived", false], ["enough", true]] as const) addItem(s, id, 3, active);
    s.reorderIntents = ["replenished", "archived"].map(itemId => ({ itemId, status: "ordered", actorId: actor, at, revision: 2, note: "합성 추가 주문" }));
    s.itemNumbers = [{ itemId: "replenished", serial: 1, productCode: "HEDU-000001" }];
    addMovement(s, "replenished", "2026-11-02", "adjust", 2); addMovement(s, "replenished", "2026-11-05", "adjust", 2);
    addMovement(s, "enough", "2026-11-06", "adjust", 3);
    const rows = inventoryShortageRows(s);
    expect(rows).toHaveLength(2);
    expect(rows.find(entry => entry.row.item.id === "replenished")).toMatchObject({ current: false, band: "sufficient", transitionDate: "2026-11-05",
      code: "HEDU-000001", intent: { status: "ordered", revision: 2, note: "합성 추가 주문" } });
    expect(rows.find(entry => entry.row.item.id === "archived")).toMatchObject({ current: false, intent: { status: "ordered" } });
  });
  it("keeps the day-end change independent of the order of same-day transactions", () => {
    const s = snapshot(); addItem(s, "one", 4);
    addMovement(s, "one", "2026-11-02", "adjust", 3); addMovement(s, "one", "2026-11-05", "issue", 3);
    addMovement(s, "one", "2026-11-02", "issue", 1); addMovement(s, "one", "2026-11-02", "return", 1);
    const normal = inventoryShortageRows(s)[0];
    s.transactions.reverse();
    expect(normal).toEqual(inventoryShortageRows(s)[0]);
    expect(normal).toMatchObject({ current: true, band: "out", transitionDate: "2026-11-05", lastChange: -3, row: { stock: 0 } });
  });
});

import { describe, expect, it } from "vitest";
import { seoulToday } from "../src/directory-presentation";
import { inventoryExpiryReminders } from "../src/inventory-expiry-reminders";
import { inventoryStockRows } from "../src/inventory-stock-model";
import type { InventorySnapshot } from "../src/smart-inventory-types";
import { actor, at, itemRecord, snapshot } from "./smart-inventory-fixtures";

function addReceipt(s: InventorySnapshot, id: string, itemId: string, voided = false) {
  s.transactions.push({ entity: "purchase", voided, priceKnown: [true], record: {
    id, revision: 1, updatedAt: at, updatedBy: actor,
    data: { date: "2026-11-01", vendor: "시험 거래처", reference: "", notes: "", documentType: "manual", evidenceId: null,
      lines: [{ itemId, unitPrice: 100, quantity: 2 }] },
  } });
}
function addItem(s: InventorySnapshot, id: string, active = true) {
  const item = itemRecord();
  s.operations.items.push({ ...item, id, data: { ...item.data, name: id, active } });
}

describe("작업 홈 소비기한", () => {
  it("한국 자정 기준으로 경과·당일·30일까지 날짜순으로 묶고 서로 다른 입고 기한을 유지한다", () => {
    const s = snapshot();
    addItem(s, "우유"); addItem(s, "과자");
    addReceipt(s, "a", "우유"); addReceipt(s, "b", "우유"); addReceipt(s, "c", "우유"); addReceipt(s, "d", "과자");
    s.stockExpiries = [
      { itemId: "우유", purchaseId: "a", lineIndex: 0, expiresOn: "2026-12-23" },
      { itemId: "과자", purchaseId: null, lineIndex: null, expiresOn: "2026-12-24" },
      { itemId: "우유", purchaseId: "b", lineIndex: 0, expiresOn: "2026-11-22" },
      { itemId: "과자", purchaseId: "d", lineIndex: 0, expiresOn: "2026-11-23" },
      { itemId: "우유", purchaseId: "c", lineIndex: 0, expiresOn: "2026-12-23" },
    ];
    const rows = inventoryStockRows(s);
    const remindersAt = (instant: string) => inventoryExpiryReminders(s, rows, seoulToday(new Date(instant))).map(({ row, daysLeft }) => [row.item.id, daysLeft]);
    expect(remindersAt("2026-11-22T14:59:59Z")).toEqual([["우유", 0], ["과자", 1]]);
    expect(remindersAt("2026-11-22T15:00:00Z")).toEqual([["우유", -1], ["과자", 0], ["우유", 30]]);
  });
  it("품절·보관 품목과 취소·품목 정정된 입고행을 제외하고 기존 재고에 추가한 기한은 포함한다", () => {
    const s = snapshot();
    addItem(s, "쌀"); addItem(s, "물", false); addItem(s, "두유");
    addReceipt(s, "active", "쌀"); addReceipt(s, "void", "쌀", true); addReceipt(s, "corrected", "물");
    const valid = { itemId: "쌀", purchaseId: null, lineIndex: null, expiresOn: "2026-11-24" };
    expect(inventoryExpiryReminders(s, inventoryStockRows(s), "2026-11-23")).toEqual([]);
    s.stockExpiries = [valid,
      { ...valid, purchaseId: "void", lineIndex: 0, expiresOn: "2026-11-20" },
      { ...valid, purchaseId: "corrected", lineIndex: 0, expiresOn: "2026-11-19" },
      { ...valid, itemId: "물" }, { ...valid, itemId: "두유" },
    ];
    const result = inventoryExpiryReminders(s, inventoryStockRows(s), "2026-11-23");
    expect(result.map(({ row, expiresOn }) => [row.item.id, expiresOn])).toEqual([["쌀", "2026-11-24"]]);
  });
});

import type { OpsPurchase } from "./operations-types";
import type { StockItem } from "./inventory-stock-model";
import type { InventorySnapshot } from "./smart-inventory-types";

export const expiryReminderDays = 30;
export type InventoryExpiryReminder = { row: StockItem; expiresOn: string; daysLeft: number };

export function inventoryExpiryReminders(snapshot: InventorySnapshot, rows: StockItem[], today: string): InventoryExpiryReminder[] {
  if (!snapshot.stockExpiries?.length) return [];
  const stocked = new Map(rows.filter(row => row.item.data.active && row.stock > 0).map(row => [row.item.id, row]));
  const purchases = new Map<string, OpsPurchase["lines"]>();
  for (const tx of snapshot.transactions) {
    if (tx.entity === "purchase" && !tx.voided) purchases.set(tx.record.id, tx.record.data.lines);
  }
  const reminders = new Map<string, InventoryExpiryReminder>();
  const start = Date.parse(today + "T00:00:00Z");
  for (const { itemId, purchaseId, lineIndex, expiresOn } of snapshot.stockExpiries) {
    const row = stocked.get(itemId);
    if (!row) continue;
    if (purchaseId !== null && (lineIndex === null || purchases.get(purchaseId)?.[lineIndex]?.itemId !== itemId)) continue;
    const daysLeft = (Date.parse(expiresOn + "T00:00:00Z") - start) / 86_400_000;
    if (!Number.isInteger(daysLeft) || daysLeft > expiryReminderDays) continue;
    reminders.set(itemId + "/" + expiresOn, { row, expiresOn, daysLeft });
  }
  return [...reminders.values()].sort((a, b) => a.daysLeft - b.daysLeft
    || a.row.displayName.localeCompare(b.row.displayName, "ko", { numeric: true })
    || a.row.item.id.localeCompare(b.row.item.id));
}

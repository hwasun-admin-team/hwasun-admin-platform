import type { InventoryTransaction } from "./smart-inventory-types";

const emptyCounts = () => ({ purchase: 0, issue: 0, return: 0, adjust: 0 });

/** Each current, confirmed voucher counts once on its business date, including multi-line receipts. */
export function inventoryActivityTrend(transactions: readonly InventoryTransaction[], endDate: string) {
  const end = Date.parse(endDate + "T00:00:00Z");
  const days = Array.from({ length: 14 }, (_, index) => ({
    date: new Date(end - (13 - index) * 86_400_000).toISOString().slice(0, 10),
    ...emptyCounts(),
  }));
  const byDate = new Map(days.map(day => [day.date, day]));
  const totals = emptyCounts();
  for (const tx of transactions) {
    if (tx.voided) continue;
    const day = byDate.get(tx.record.data.date);
    if (!day) continue;
    const kind = tx.entity === "purchase" ? "purchase" : tx.record.data.kind;
    day[kind]++;
    totals[kind]++;
  }
  const peak = Math.max(...days.map(day => Math.max(day.purchase, day.issue)));
  return { days, totals, peak };
}

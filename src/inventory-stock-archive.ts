import { seoulToday } from "./directory-presentation";
import type { StockItem } from "./inventory-stock-model";
import { opsDate } from "./operations-model";
import type { InventorySnapshot } from "./smart-inventory-types";

export const stockArchiveDays = 90;

type History = { row: StockItem; days: Map<string, number>; loans: Map<string, number> };

export function longOutOfStock(
  rows: StockItem[], snapshot: InventorySnapshot, openOrders: ReadonlySet<string>, today: string,
): Map<string, string> {
  const result = new Map<string, string>();
  if (!snapshot.permissions.read || !opsDate(today)) return result;
  const cutoff = Date.parse(today) - stockArchiveDays * 86_400_000;
  const trashed = new Set(snapshot.itemTrash?.map(entry => entry.itemId));
  const candidates = new Map<string, History>();
  for (const row of rows) {
    const { id, data } = row.item;
    if (row.stock === 0 && data.active && !trashed.has(id) && !openOrders.has(id)) {
      candidates.set(id, { row, days: new Map(), loans: new Map() });
    }
  }
  if (!candidates.size) return result;

  // Use only effective ledger lines. Audit events can be truncated and a
  // correction changes updatedAt without changing the business date.
  function add(id: string, date: string, quantity: number) {
    const entry = candidates.get(id);
    if (!entry) return;
    if (!opsDate(date) || date > today || !Number.isSafeInteger(quantity) || !quantity) {
      candidates.delete(id);
      return;
    }
    entry.days.set(date, (entry.days.get(date) ?? 0) + quantity);
    return entry;
  }
  for (const tx of snapshot.transactions) {
    if (tx.voided) continue;
    if (tx.entity === "purchase") {
      const { date, lines } = tx.record.data;
      for (const line of lines) add(line.itemId, date, line.quantity);
    } else {
      const { itemId, kind, quantity, date, learnerId } = tx.record.data;
      const delta = kind === "issue" ? -quantity : quantity;
      const entry = add(itemId, date, delta);
      if (entry?.row.item.data.kind === "loan" && kind !== "adjust") {
        if (!learnerId) candidates.delete(itemId);
        else entry.loans.set(learnerId, (entry.loans.get(learnerId) ?? 0) - delta);
      }
    }
  }

  for (const [id, { row, days, loans }] of candidates) {
    if ([...loans.values()].some(balance => balance !== 0)) continue;
    let since: string;
    if (days.size) {
      const dates = [...days.keys()].sort();
      let stock = 0;
      for (const date of dates) {
        stock += days.get(date)!;
        if (stock < 0 || !Number.isSafeInteger(stock)) break;
      }
      if (stock !== 0) continue;
      // Even a day with zero net change can contain a restock and a full
      // issue. The latest effective change restarts the waiting period.
      since = dates[dates.length - 1];
      if (since !== row.lastActivity) continue;
    } else {
      const stamp = row.registeredAt;
      if (row.lastActivity || !stamp || !opsDate(stamp.slice(0, 10)) ||
          !/T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(stamp) || !Number.isFinite(Date.parse(stamp))) continue;
      since = seoulToday(new Date(stamp));
    }
    if (Date.parse(since) <= cutoff) result.set(id, since);
  }
  return result;
}

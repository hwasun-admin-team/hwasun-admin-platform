import { inventoryPackageName } from "./inventory-package-name";
import type { OpsRecord } from "./operations-types";
import type { InventorySnapshot } from "./smart-inventory-types";

export type InventoryCategoryPath = { gwan: string; hang: string; mok: string };

export function parseInventoryCategory(value: string): InventoryCategoryPath {
  const parts = value.split(/[>›]/u).map(part => part.trim());
  if (parts.length === 2 || parts.length === 3) {
    return { gwan: parts[0], hang: parts[1], mok: parts[2] ?? "" };
  }
  // Preserve the original leaf for legacy or unrecognised category formats.
  return { gwan: "", hang: "", mok: value.trim() };
}

export function categoryForSave(parts: InventoryCategoryPath): string {
  const gwan = parts.gwan.trim(), hang = parts.hang.trim(), mok = parts.mok.trim();
  if (!gwan && !hang) return mok;
  // Keep the level of a partially classified item when a middle or leading name is missing.
  return (mok ? [gwan, hang, mok] : [gwan, hang]).join(" > ").trim();
}

type LatestPurchase = {
  date: string;
  updatedAt: number;
  id: string;
  revision: number;
  lineIndex: number;
  quantity: number;
  vendor: string;
  unitPrice: number | null;
};

function isLatestPurchase(date: string, updatedAt: number, id: string, previous: LatestPurchase | null): boolean {
  return !previous || date > previous.date || (date === previous.date &&
    (updatedAt > previous.updatedAt || (updatedAt === previous.updatedAt && id >= previous.id)));
}

export type StockItem = {
  item: OpsRecord<"item">;
  displayName: string;
  purposeId?: string | null;
  purposeName?: string;
  quick?: boolean;
  category: InventoryCategoryPath;
  stock: number;
  lastActivity: string;
  registeredAt?: string | null;
  serial?: number;
  productCode?: string;
  lastCheckedAt?: string;
  latestPurchase: LatestPurchase | null;
  latestPricedPurchase: (LatestPurchase & { unitPrice: number }) | null;
};

export function inventoryStockBand(stock: number, minimum: number): "out" | "low" | "sufficient" {
  if (stock <= 0) return "out";
  return stock < minimum ? "low" : "sufficient";
}

const officeSupplyCategories = new Set(["문구", "문구류", "문구용품", "사무용품"]);

export function isWorkbenchSupplyCategory(category: InventoryCategoryPath): boolean {
  return [category.gwan, category.hang, category.mok].some(level =>
    level.normalize("NFKC").split(/[·ᆞ・/,>&›()]|\s+및\s+/u).some(part => {
      const name = part.replace(/\s+/gu, "");
      if (officeSupplyCategories.has(name) || name === "일회용품") return true;
      return !name.includes("비소모") && /소모(?:품|용품|물품|성용품|성물품|성자재)$/u.test(name);
    }));
}

export function latestInventoryInspections(snapshot: InventorySnapshot): Map<string, string> {
  const inspections = new Map(snapshot.inspections?.map(row => [row.itemId, row.lastCheckedAt]));
  for (const audit of snapshot.quarterlyAudits ?? []) {
    const previous = inspections.get(audit.itemId);
    if (!previous || Date.parse(audit.at) > Date.parse(previous)) inspections.set(audit.itemId, audit.at);
  }
  return inspections;
}

export function inventoryStockRows(snapshot: InventorySnapshot): StockItem[] {
  const categories = new Map(snapshot.itemMetadata.map(row => [row.itemId, row.category]));
  const inspections = latestInventoryInspections(snapshot);
  const registrations = new Map(snapshot.itemRegistrations?.map(entry => [entry.itemId, entry.registeredAt]));
  const numbers = new Map(snapshot.itemNumbers?.map(entry => [entry.itemId, entry]));
  const items = new Map<string, StockItem>();
  // Keep original lines available to the journal while removing deleted items from the working stock.
  const trashed = new Set(snapshot.itemTrash?.map(entry => entry.itemId));
  for (const item of snapshot.operations.items) {
    if (trashed.has(item.id)) continue;
    const number = numbers.get(item.id);
    items.set(item.id, {
      purposeId: null, purposeName: undefined, quick: false,
      registeredAt: registrations.get(item.id), serial: number?.serial, productCode: number?.productCode,
      item, displayName: inventoryPackageName(item.data.name, item.data.spec), category: parseInventoryCategory(categories.get(item.id) ?? ""),
      stock: 0, lastActivity: "", lastCheckedAt: inspections.get(item.id), latestPurchase: null, latestPricedPurchase: null,
    });
  }
  const purposes = new Map(snapshot.purposeGroups?.map(group => [group.id, group.name]));
  for (const origin of snapshot.itemPurposes ?? []) {
    const row = items.get(origin.itemId);
    if (!row) continue;
    row.purposeId = origin.purposeId;
    row.purposeName = origin.purposeId ? purposes.get(origin.purposeId) : undefined;
    row.quick = !!origin.quickPurchaseId && !origin.formalizedAt;
  }
  // Each active transaction contributes once; voided records remain in the audit trail.
  for (const transaction of snapshot.transactions) {
    if (transaction.voided) continue;
    if (transaction.entity === "movement") {
      const move = transaction.record.data;
      const row = items.get(move.itemId);
      if (row) {
        row.stock += move.kind === "issue" ? -move.quantity : move.quantity;
        if (move.date > row.lastActivity) row.lastActivity = move.date;
      }
      continue;
    }
    const { id, updatedAt, data: purchase } = transaction.record;
    const updatedTime = Date.parse(updatedAt);
    purchase.lines.forEach((line, index) => {
      const row = items.get(line.itemId);
      if (!row) return;
      row.stock += line.quantity;
      if (purchase.date > row.lastActivity) row.lastActivity = purchase.date;
      const source = {
        date: purchase.date, id, updatedAt: updatedTime, vendor: purchase.vendor,
        revision: transaction.record.revision, lineIndex: index, quantity: line.quantity,
      };
      const known = transaction.priceKnown[index];
      if (isLatestPurchase(purchase.date, updatedTime, id, row.latestPurchase)) {
        row.latestPurchase = { ...source, unitPrice: known ? line.unitPrice : null };
      }
      if (known && isLatestPurchase(purchase.date, updatedTime, id, row.latestPricedPurchase)) {
        row.latestPricedPurchase = { ...source, unitPrice: line.unitPrice };
      }
    });
  }
  return [...items.values()];
}

export const stockSortOptions = {
  registered: "등록순", newest: "등록 최신순", name: "물품명순", recent: "입출고 최신순", oldest: "입출고 오래된순",
  "price-desc": "단가 높은순", "price-asc": "단가 낮은순",
  "stock-desc": "수량 많은순", "stock-asc": "수량 적은순",
} as const;
export type StockSort = keyof typeof stockSortOptions;
const collator = new Intl.Collator("ko", { numeric: true });

export function compareItemRegistration(
  a: { serial?: number; registeredAt?: string | null },
  b: { serial?: number; registeredAt?: string | null },
) {
  if (a.serial != null || b.serial != null) return (a.serial ?? Infinity) - (b.serial ?? Infinity);
  if (a.registeredAt && b.registeredAt) return Date.parse(a.registeredAt) - Date.parse(b.registeredAt);
  return Number(!!b.registeredAt) - Number(!!a.registeredAt);
}

export function sortStockItems(rows: StockItem[], order: StockSort): StockItem[] {
  return [...rows].sort((a, b) => {
    let difference = 0;
    if (order === "registered") difference = compareItemRegistration(a, b);
    else if (order === "newest") {
      const aTime = Date.parse(a.registeredAt ?? ""), bTime = Date.parse(b.registeredAt ?? "");
      if (Number.isFinite(aTime) !== Number.isFinite(bTime)) return Number.isFinite(aTime) ? -1 : 1;
      difference = (bTime - aTime) || (b.serial ?? 0) - (a.serial ?? 0);
    }
    else if (order === "recent" || order === "oldest") {
      if (!!a.lastActivity !== !!b.lastActivity) return a.lastActivity ? -1 : 1;
      difference = a.lastActivity.localeCompare(b.lastActivity) * (order === "recent" ? -1 : 1);
    } else if (order === "price-desc" || order === "price-asc") {
      const priceA = a.latestPurchase?.unitPrice, priceB = b.latestPurchase?.unitPrice;
      if (priceA == null && priceB != null) return 1;
      if (priceB == null && priceA != null) return -1;
      if (priceA != null && priceB != null) difference = (priceA - priceB) * (order === "price-desc" ? -1 : 1);
    } else if (order === "stock-desc" || order === "stock-asc") {
      difference = (a.stock - b.stock) * (order === "stock-desc" ? -1 : 1);
    }
    return difference || collator.compare(a.displayName, b.displayName) || a.item.id.localeCompare(b.item.id);
  });
}

export function groupStockItems(rows: StockItem[], level: keyof InventoryCategoryPath): [string, StockItem[]][] {
  const groups = new Map<string, StockItem[]>();
  for (const row of rows) {
    const name = row.category[level];
    const existing = groups.get(name);
    if (existing) existing.push(row);
    else groups.set(name, [row]);
  }
  return [...groups].sort(([a], [b]) => Number(!a) - Number(!b) || collator.compare(a, b));
}

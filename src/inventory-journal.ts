import { linkedOrderForPurchase, orderReference } from "./inventory-orders";
import { inventoryPackageName } from "./inventory-package-name";
import type { InventoryAuditEvent, InventorySnapshot } from "./smart-inventory-types";

export const journalKinds = { purchase: "입고", issue: "출고 · 배부·대여", return: "입고 · 반납", adjust: "재고 정정" } as const;
type JournalEntry = ReturnType<typeof inventoryJournal>[number];
export type JournalPeriod = "all" | "fortnight" | "month" | "custom";
export type JournalDates = { from: string; to: string };

export function journalDates(period: JournalPeriod, today: string, custom: JournalDates): JournalDates {
  if (period === "custom") return custom;
  if (period === "all") return { from: "", to: "" };
  const day = new Date(today + "T00:00:00Z");
  if (period === "month") {
    day.setUTCMonth(day.getUTCMonth() + 1, 0);
    return { from: today.slice(0, 8) + "01", to: day.toISOString().slice(0, 10) };
  }
  day.setUTCDate(day.getUTCDate() - 13);
  return { from: day.toISOString().slice(0, 10), to: today };
}

function productTerms(products: { name: string; spec: string; code: string }[]) {
  return products.flatMap(item => [item.name, item.spec, item.code]).join(" ");
}

export function inventoryJournal(snapshot: InventorySnapshot, readRecipients = snapshot.permissions.recipients) {
  const items = new Map(snapshot.operations.items.map(item => [item.id, item.data]));
  const codes = new Map(snapshot.itemNumbers?.map(number => [number.itemId, number.productCode]));
  const recipients = new Map(readRecipients && snapshot.permissions.recipients ? snapshot.recipients.map(row => [row.id, row.name]) : []);
  const edits = new Map<string, InventoryAuditEvent[]>();
  for (const event of snapshot.events) {
    if (event.action !== "correctTransactionLine" && event.action !== "correctQuantity" && event.action !== "cancel") continue;
    const key = event.entity + ":" + event.id;
    const history = edits.get(key);
    if (history) history.push(event);
    else edits.set(key, [event]);
  }
  return snapshot.transactions.map(transaction => {
    const { record } = transaction;
    const lines = transaction.entity === "purchase" ? transaction.record.data.lines.map((row, index) => ({
      itemId: row.itemId, quantity: row.quantity, price: transaction.priceKnown[index] ? row.unitPrice : null,
    })) : [{ itemId: transaction.record.data.itemId, quantity: transaction.record.data.quantity, price: null }];
    const order = transaction.entity === "purchase" ? linkedOrderForPurchase(transaction.record)?.order : undefined;
    const purchaseOrder = order ? orderReference(order) : "";
    const products = lines.map(line => {
      const item = items.get(line.itemId);
      const spec = order?.spec ?? item?.spec ?? "";
      const name = inventoryPackageName(order?.itemName ?? item?.name ?? "물품 확인 필요", spec);
      return { ...line, name, spec, unit: order?.unit ?? item?.unit ?? "단위 미확인", code: codes.get(line.itemId) || "" };
    });
    const party = transaction.entity === "purchase" ? transaction.record.data.vendor || "거래처 미입력"
      : transaction.record.data.learnerId ? recipients.get(transaction.record.data.learnerId) || "수령인 확인 범위 밖" : "공용 재고 처리";
    const reference = transaction.entity === "purchase" ? transaction.record.data.reference : transaction.record.data.reason;
    const kind = transaction.entity === "purchase" ? "purchase" : transaction.record.data.kind;
    const key = transaction.entity + ":" + record.id;
    const history = (edits.get(key) ?? []).sort((a, b) => b.revision - a.revision);
    const corrected = history.some(event => event.action !== "cancel");
    const missingEvidence = transaction.entity === "purchase" && !transaction.voided && !transaction.record.data.evidenceId;
    const documentTerms = [party, reference, purchaseOrder, record.data.date, record.id, ...history.map(event => event.reason)].join(" ").toLocaleLowerCase("ko-KR");
    return { key, transaction, kind, party, reference, purchaseOrder, products, documentTerms, history, corrected, missingEvidence,
      search: documentTerms + " " + productTerms(products).toLocaleLowerCase("ko-KR") } as const;
  }).sort((a, b) => b.transaction.record.data.date.localeCompare(a.transaction.record.data.date)
    || b.transaction.record.updatedAt.localeCompare(a.transaction.record.updatedAt) || a.key.localeCompare(b.key));
}

export function filterInventoryJournal(journal: JournalEntry[], filters: JournalDates & {
  kind: string; search: string; confirmedOnly: boolean; itemId: string | null;
}): JournalEntry[] {
  const query = filters.search.trim().toLocaleLowerCase("ko-KR");
  const result: JournalEntry[] = [];
  for (const entry of journal) {
    const { voided, record } = entry.transaction;
    if ((filters.from && record.data.date < filters.from) || (filters.to && record.data.date > filters.to)) continue;
    if (filters.confirmedOnly && voided) continue;
    if (filters.kind === "voided" && !voided) continue;
    if (filters.kind === "corrected" && !entry.corrected) continue;
    if (filters.kind === "missingEvidence" && !entry.missingEvidence) continue;
    if (!["all", "voided", "corrected", "missingEvidence"].includes(filters.kind) && entry.kind !== filters.kind) continue;
    if (!entry.search.includes(query)) continue;
    if (filters.itemId === null) {
      result.push(entry);
      continue;
    }
    const products = entry.products.filter(product => product.itemId === filters.itemId);
    if (products.length && (!query || (entry.documentTerms + " " + productTerms(products).toLocaleLowerCase("ko-KR")).includes(query))) {
      result.push({ ...entry, products });
    }
  }
  return result;
}

export function journalCsvRows(entries: JournalEntry[]) {
  const rows: (string | number | null)[][] = [[
    "처리일", "구분", "전표 상태", "전표번호", "버전", "고유번호", "물품명", "규격", "수량", "단위", "단가", "금액", "거래처·수령인", "증빙번호·사유", "발주번호",
  ]];
  for (const entry of entries) {
    const { transaction } = entry;
    for (const product of entry.products) {
      const amount = product.price === null ? null : (BigInt(product.quantity) * BigInt(product.price)).toString();
      rows.push([transaction.record.data.date, journalKinds[entry.kind], transaction.voided ? "취소됨" : entry.corrected ? "정정됨" : "확정",
        transaction.record.id, transaction.record.revision, product.code, product.name, product.spec, product.quantity,
        product.unit, product.price, amount, entry.party, entry.reference, entry.purchaseOrder]);
    }
  }
  return rows;
}

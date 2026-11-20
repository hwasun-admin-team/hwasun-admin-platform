import { linkedOrderForPurchase, orderReference } from "./inventory-orders";
import { inventoryPackageName } from "./inventory-package-name";
import type { InventorySnapshot } from "./smart-inventory-types";

export function inventoryJournal(snapshot: InventorySnapshot, readRecipients = snapshot.permissions.recipients) {
  const items = new Map(snapshot.operations.items.map(item => [item.id, item.data]));
  const codes = new Map(snapshot.itemNumbers?.map(number => [number.itemId, number.productCode]));
  const recipients = new Map(readRecipients && snapshot.permissions.recipients ? snapshot.recipients.map(row => [row.id, row.name]) : []);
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
    return { key: transaction.entity + ":" + record.id, transaction, kind, party, reference, purchaseOrder, products,
      search: [party, reference, purchaseOrder, record.data.date, ...products.flatMap(item => [item.name, item.spec, item.code])].join(" ").toLocaleLowerCase("ko-KR") } as const;
  }).sort((a, b) => b.transaction.record.data.date.localeCompare(a.transaction.record.data.date)
    || b.transaction.record.updatedAt.localeCompare(a.transaction.record.updatedAt) || a.key.localeCompare(b.key));
}

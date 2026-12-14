import { inventoryPackageName } from "./inventory-package-name";
import { stockQuantity } from "./operations-model";
import type { InventorySnapshot } from "./smart-inventory-types";

export const maxLedgerDispatchLines = 50;

export type LedgerDispatchLine = { id: string; itemId: string; quantity: string; recipientId: string };
export type LedgerDispatchDraft = {
  step: "entry" | "review" | "posting" | "done";
  assignment: "one" | "separate";
  recipientId: string;
  lines: LedgerDispatchLine[];
  reviewKey?: string;
  scanTarget?: string;
  confirmedMovementIds?: string[];
};

export function ledgerDispatchLine(itemId: string, recipientId = ""): LedgerDispatchLine {
  return { id: crypto.randomUUID(), itemId, quantity: "1", recipientId };
}

export function inspectLedgerDispatch(snapshot: InventorySnapshot, draft: LedgerDispatchDraft) {
  const items = new Map(snapshot.operations.items.filter(item => item.data.active).map(item => [item.id, item]));
  const recipients = new Map(snapshot.recipients.map(recipient => [recipient.id, recipient]));
  const totals = new Map<string, number>();
  const stocks = new Map<string, number>();
  const rows = draft.lines.map(line => {
    const item = items.get(line.itemId);
    const name = item ? inventoryPackageName(item.data.name, item.data.spec) : "현재 확인할 수 없는 물품";
    const recipient = recipients.get(draft.assignment === "one" ? draft.recipientId : line.recipientId);
    const amount = /^\d+$/.test(line.quantity) ? Number(line.quantity) : NaN;
    const quantity = Number.isSafeInteger(amount) && amount >= 1 && amount <= 1000000 ? amount : 0;
    let stock = stocks.get(line.itemId);
    if (stock === undefined) {
      stock = item ? stockQuantity(snapshot.operations, item.id) : 0;
      stocks.set(line.itemId, stock);
    }
    const issue = !item ? "현재 대장에서 물품을 확인할 수 없습니다."
      : !quantity ? "배부 수량을 1 이상의 정수로 입력하세요."
        : !recipient && draft.assignment === "separate" ? "현재 명부에서 수령인을 선택하세요." : "";
    totals.set(line.itemId, (totals.get(line.itemId) ?? 0) + quantity);
    return { id: line.id, item, name, recipient, quantity, stock, issue };
  }).map(row => {
    const total = row.item ? totals.get(row.item.id) ?? 0 : 0;
    return total > row.stock ? { ...row, issue: "이 물품의 배부 수량 합계가 보유 수량보다 많습니다." } : row;
  });
  const limit = snapshot.dispatchBatch ? maxLedgerDispatchLines : 1;
  const ready = rows.length > 0 && rows.length <= limit && rows.every(row => !row.issue && row.recipient);
  // Bind confirmation to what the operator saw, even when a refresh changes just one line.
  const reviewKey = JSON.stringify(rows.map(({ id, item, stock, quantity, recipient }) => [
    id, item?.id, item?.revision, stock, quantity, recipient?.id, recipient?.name, recipient?.institutionNumber,
  ]));
  return { rows, ready, limit, reviewKey };
}

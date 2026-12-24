import { inventoryPackageName } from "./inventory-package-name";
import { categoryForSave, parseInventoryCategory } from "./inventory-stock-model";
import { stockQuantity } from "./operations-model";
import type { InventorySnapshot } from "./smart-inventory-types";

export const maxLedgerDispatchLines = 50;

export type LedgerDispatchLine = { id: string; itemId: string; quantity: string; recipientId: string };
export type LedgerDispatchDraft = {
  step: "entry" | "review" | "posting" | "done";
  assignment: "separate" | "recipients";
  recipientIds: string[];
  activeRecipientId?: string;
  lines: LedgerDispatchLine[];
  reviewKey?: string;
  scanTarget?: string;
  confirmedMovementIds?: string[];
};

export function dispatchRecipientNames(recipients: InventorySnapshot["recipients"]) {
  const groups = new Map<string, string[]>();
  for (const { name, id } of recipients) {
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(id);
  }
  const labels = new Map<string, string>();
  for (const [name, ids] of groups) {
    ids.sort().forEach((id, i) => labels.set(id, ids.length === 1 ? name : `${name} (동명이인 ${i + 1})`));
  }
  return labels;
}

export function ledgerDispatchLine(itemId: string, recipientId = ""): LedgerDispatchLine {
  return { id: crypto.randomUUID(), itemId, quantity: "1", recipientId };
}

// Keep people in the draft independently from their quantities. Only the first
// person inherits items picked before a recipient was chosen.
export function selectLedgerRecipient(draft: LedgerDispatchDraft, id: string) {
  if (!draft.recipientIds.length) {
    for (const line of draft.lines) if (!line.recipientId && line.quantity !== "0") line.recipientId = id;
  }
  if (!draft.recipientIds.includes(id)) draft.recipientIds.push(id);
  draft.activeRecipientId = id;
}

export function removeLedgerRecipient(draft: LedgerDispatchDraft, id: string) {
  draft.recipientIds = draft.recipientIds.filter(person => person !== id);
  if (draft.activeRecipientId === id) draft.activeRecipientId = draft.recipientIds[0];
  const remaining = draft.lines.filter(line => line.recipientId !== id);
  const retained = new Set(remaining.map(line => line.itemId));
  for (const line of draft.lines) {
    if (line.recipientId !== id || retained.has(line.itemId)) continue;
    retained.add(line.itemId);
    remaining.push({ ...line, recipientId: "", quantity: draft.recipientIds.length ? "0" : line.quantity });
  }
  draft.lines = remaining;
}

// Zero keeps the product available for another person without creating a movement.
export function setLedgerQuantity(draft: LedgerDispatchDraft, itemId: string, value: string) {
  const person = draft.activeRecipientId ?? "";
  const current = draft.lines.find(line => line.itemId === itemId && line.recipientId === person);
  const pending = draft.lines.find(line => line.itemId === itemId && !line.recipientId);
  const line = current ?? pending;
  if (/^0+$/.test(value)) {
    if (!line) return;
    if (draft.lines.some(other => other !== line && other.itemId === itemId)) {
      draft.lines = draft.lines.filter(other => other !== line);
    } else {
      line.recipientId = "";
      line.quantity = "0";
    }
  } else if (line) {
    line.recipientId = person;
    line.quantity = value;
  } else draft.lines.push({ ...ledgerDispatchLine(itemId, person), quantity: value });
}

// Reuse an unassigned selection before creating another movement for the same item.
// A second visit to the ledger must not reset earlier quantities or duplicate a pair.
export function addLedgerItems(draft: LedgerDispatchDraft, itemIds: string[]) {
  const lines = [...draft.lines];
  const person = draft.assignment === "recipients" ? draft.activeRecipientId : undefined;
  for (const itemId of new Set(itemIds)) {
    if (lines.some(line => line.itemId === itemId && (!person || line.recipientId === person))) continue;
    const index = lines.findIndex(line => line.itemId === itemId && !line.recipientId);
    if (index >= 0 && person) lines[index] = { ...lines[index], recipientId: person,
      quantity: lines[index].quantity === "0" ? "1" : lines[index].quantity };
    else lines.push(ledgerDispatchLine(itemId, person));
  }
  return lines;
}

export function inspectLedgerDispatch(snapshot: InventorySnapshot, draft: LedgerDispatchDraft) {
  const items = new Map(snapshot.operations.items.filter(item => item.data.active).map(item => [item.id, item]));
  const recipients = new Map(snapshot.recipients.map(recipient => [recipient.id, recipient]));
  const names = dispatchRecipientNames(snapshot.recipients);
  const categories = new Map(snapshot.itemMetadata.map(row => [row.itemId, row.category]));
  const totals = new Map<string, number>();
  const stocks = new Map<string, number>();
  const pairs = new Set<string>();
  const rows = draft.lines.map((line, index) => {
    const item = items.get(line.itemId);
    const name = item ? inventoryPackageName(item.data.name, item.data.spec) : "현재 확인할 수 없는 물품";
    const category = categoryForSave(parseInventoryCategory(categories.get(line.itemId) ?? "")) || "미분류";
    const recipient = recipients.get(line.recipientId);
    const pair = line.itemId + ":" + recipient?.id;
    const duplicate = !!recipient && pairs.has(pair);
    pairs.add(pair);
    const pending = !line.recipientId;
    const excluded = draft.assignment === "recipients" && line.quantity === "0";
    const amount = /^\d+$/.test(line.quantity) ? Number(line.quantity) : NaN;
    const quantity = Number.isSafeInteger(amount) && amount >= 1 && amount <= 1000000 ? amount : 0;
    let stock = stocks.get(line.itemId);
    if (stock === undefined) {
      stock = item ? stockQuantity(snapshot.operations, item.id) : 0;
      stocks.set(line.itemId, stock);
    }
    const issue = !item ? "현재 대장에서 물품을 확인할 수 없습니다."
      : duplicate ? "같은 수령인에게 같은 물품이 중복 배정됐습니다. 수량을 한 행에 합쳐 주세요."
      : excluded ? ""
      : !quantity ? `배부 수량을 ${draft.assignment === "recipients" ? 0 : 1} 이상 1,000,000 이하의 정수로 입력하세요.`
      : !recipient && !(pending && draft.assignment === "recipients") ? "현재 명부에서 수령인을 선택하세요." : "";
    totals.set(line.itemId, (totals.get(line.itemId) ?? 0) + quantity);
    return { id: line.id, index, itemId: line.itemId, item, name, category, recipient, quantity, stock, pending, excluded, issue };
  }).map(row => {
    const total = totals.get(row.itemId) ?? 0;
    const issue = row.item && total > row.stock ? "이 물품의 배부 수량 합계가 보유 수량보다 많습니다." : row.issue;
    return { ...row, total, issue };
  });
  const limit = snapshot.dispatchBatch ? maxLedgerDispatchLines : 1;
  const movements = rows.filter(row => !row.excluded);
  const emptyRecipient = draft.assignment === "recipients" && draft.recipientIds.some(id =>
    !movements.some(row => row.recipient?.id === id && row.quantity > 0));
  const ready = movements.length > 0 && movements.length <= limit && !emptyRecipient &&
    movements.every(row => !row.issue && row.recipient);
  // Bind confirmation to what the operator saw, even when a refresh changes just one line.
  const reviewKey = JSON.stringify(rows.map(({ id, item, name, category, stock, quantity, recipient }) => [
    id, item?.id, item?.revision, name, category, item?.data.unit, stock, quantity, recipient?.id, recipient && names.get(recipient.id), recipient?.institutionNumber,
  ]));
  return { rows, movements, ready, limit, reviewKey, emptyRecipient, names };
}

export type LedgerDispatchRow = ReturnType<typeof inspectLedgerDispatch>["rows"][number];

export function summarizeLedgerDispatch(rows: LedgerDispatchRow[]) {
  const categories = new Map<string, LedgerDispatchRow[]>();
  const people = new Map<string, LedgerDispatchRow[]>();
  const assigned = rows.filter(row => row.item && row.recipient && row.quantity > 0);
  for (const row of assigned) {
    const person = row.recipient!.id;
    if (!categories.has(row.category)) categories.set(row.category, []);
    if (!people.has(person)) people.set(person, []);
    categories.get(row.category)!.push(row);
    people.get(person)!.push(row);
  }
  function count(group: LedgerDispatchRow[]) {
    const units = new Map<string, number>();
    let quantity = 0;
    for (const row of group) {
      const unit = row.item!.data.unit;
      quantity += row.quantity;
      units.set(unit, (units.get(unit) ?? 0) + row.quantity);
    }
    return { kinds: new Set(group.map(row => row.itemId)).size, count: group.length, quantity, units };
  }
  return { total: count(assigned), people, categories: Array.from(categories, ([name, group]) => ({ name, ...count(group) })) };
}

import { officeChecklistItems, officeChecklistMatches } from "./inventory-office-checklist";
import { inventoryPackageName, inventoryPackSpecKey } from "./inventory-package-name";
import type { InventoryClosedOrder, InventoryCommand, InventorySnapshot, InventoryTransaction } from "./smart-inventory-types";

// The shared reorder record is versioned by the server. Copy its immutable order
// terms into each linked receipt so replacing a completed order retains its history.
const marker = "HEDU-PO/1 ";
const sealedMarker = "HEDU-PO!1 ";
const closureMarker = "HEDU-POX1 ";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const validDay = (s: string) => /^\d{4}-\d\d-\d\d$/u.test(s) && Number.isFinite(Date.parse(s)) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;

export const purchaseRequestCategories = ["소모성물품", "사무용품", "비품", "기타"] as const;
export type PurchaseRequestCategory = typeof purchaseRequestCategories[number];
type DraftRequest = {
  id: string; category: PurchaseRequestCategory; requestedOn: string; requester: string; unitPrice: number; remarks: string;
  lineNo?: number; lineCount?: number;
};
export type InventoryPurchaseRequest = DraftRequest & { lineNo: number; lineCount: number; quantity: number; vendor: string };
export type PurchaseOrderDraftLine = {
  orderId: string; itemId: string; revision: number; vendor: string; quantity: number;
  orderedOn?: string; dueOn?: string; memo?: string; checklistNo?: number; request?: DraftRequest;
};
export type PurchaseBatchResult = { savedIds: string[]; error?: string; uncertainIds?: string[] };

export type InventoryOrder = {
  id: string; itemId: string; vendor: string; quantity: number; orderedOn: string; dueOn: string; memo: string;
  itemName?: string; spec?: string; unit?: string; checklistNo?: number; request?: InventoryPurchaseRequest;
};
export type InventoryOrderRow = {
  order: InventoryOrder; itemName: string; spec: string; unit: string; active: boolean; current: boolean; received: number; remaining: number;
  status: "open" | "partial" | "complete" | "over" | "closed" | "archived";
  closure: InventoryClosedOrder | null; closeRevision: number | null;
  nextPart: number; editableRevision: number | null; receipts: { date: string; quantity: number; voided: boolean }[];
};
export type InventoryOrderReceiptTarget = {
  orderId: string; itemId: string; vendor: string; remaining: number; purchaseId: string; orderNote: string; reference: string;
};

export function orderReference(order: InventoryOrder) {
  return "PO-" + order.orderedOn.replaceAll("-", "") + "-" + order.id.slice(0, 8).toUpperCase();
}

function validRequest(request: InventoryPurchaseRequest): boolean {
  return !!request && uuid.test(request.id) && purchaseRequestCategories.includes(request.category) &&
    validDay(request.requestedOn) && typeof request.requester === "string" && !!request.requester.trim() && request.requester.length <= 100 &&
    Number.isSafeInteger(request.unitPrice) && request.unitPrice >= 0 &&
    typeof request.remarks === "string" && request.remarks.length <= 500 &&
    Number.isSafeInteger(request.lineNo) && request.lineNo >= 1 && Number.isSafeInteger(request.lineCount) && request.lineCount >= request.lineNo &&
    Number.isSafeInteger(request.quantity) && request.quantity > 0 && request.quantity <= 1_000_000 &&
    Number.isSafeInteger(request.unitPrice * request.quantity) &&
    typeof request.vendor === "string" && !!request.vendor.trim() && request.vendor.length <= 200;
}

function validOrder(order: InventoryOrder): boolean {
  return (order.request === undefined || validRequest(order.request)) &&
    (order.checklistNo === undefined || Number.isSafeInteger(order.checklistNo) && order.checklistNo >= 1) &&
    uuid.test(order.id) && uuid.test(order.itemId) && typeof order.vendor === "string" &&
    !!order.vendor.trim() && order.vendor.length <= 200 && Number.isSafeInteger(order.quantity) && order.quantity > 0 && order.quantity <= 1_000_000 &&
    validDay(order.orderedOn) && (order.dueOn === "" || validDay(order.dueOn) && order.dueOn >= order.orderedOn) &&
    typeof order.memo === "string" && order.memo.length <= 1000 &&
    (order.itemName === undefined || typeof order.itemName === "string" && order.itemName.length <= 200) &&
    (order.spec === undefined || typeof order.spec === "string" && order.spec.length <= 200) &&
    (order.unit === undefined || typeof order.unit === "string" && order.unit.length <= 30);
}

export function encodeInventoryOrder(order: InventoryOrder): string {
  if (!validOrder(order)) throw Error("물품, 거래처, 발주일, 납품 예정일과 발주 수량을 확인하세요.");
  const encoded = marker + JSON.stringify({ id: order.id, itemId: order.itemId, vendor: order.vendor, quantity: order.quantity,
    orderedOn: order.orderedOn, dueOn: order.dueOn, memo: order.memo, itemName: order.itemName, spec: order.spec, unit: order.unit,
    checklistNo: order.checklistNo, request: order.request });
  if (encoded.length > 1000) throw Error("발주 정보가 공동 원장의 저장 길이를 초과합니다. 거래처명·비고·메모를 줄여 주세요.");
  return encoded;
}

export function readInventoryOrder(note: string): InventoryOrder | null {
  if (!note.startsWith(marker) && !note.startsWith(sealedMarker)) return null;
  const line = note.split("\n", 1)[0];
  if (line.length > 1000) return null;
  try {
    const order = JSON.parse(line.slice(marker.length));
    return order && validOrder(order) ? order : null;
  } catch { return null; }
}

export function orderItemDefaults(snapshot: InventorySnapshot, itemId: string) {
  const intent = snapshot.reorderIntents?.find(entry => entry.itemId === itemId);
  const memo = intent && !readInventoryOrder(intent.note) && !readOrderClosureNote(intent.note) ? intent.note : "";
  return { revision: intent?.revision ?? 0, memo };
}

// Each item has one revisioned reorder slot. Preflight the entire selection before the
// first write; use the same UUID and observed revision when resuming an interrupted batch.
export function preparePurchaseOrders(snapshot: InventorySnapshot, lines: PurchaseOrderDraftLine[], today: string) {
  if (!snapshot.reorderIntents || !snapshot.itemNumbers) throw Error("발주 원장을 다시 불러오세요.");
  if (!lines.length) throw Error("발주할 물품을 선택하세요.");
  if (new Set(lines.map(line => line.itemId)).size !== lines.length || new Set(lines.map(line => line.orderId)).size !== lines.length)
    throw Error("같은 물품은 한 줄에 수량을 합쳐 입력하세요.");
  const rows = inventoryOrderRows(snapshot);
  const existing = new Map(rows.map(row => [row.order.id, row.order]));
  const openItems = new Set(rows.filter(row => row.current && row.remaining > 0).map(row => row.order.itemId));
  const items = new Map(snapshot.operations.items.map(item => [item.id, item]));
  const intents = new Map(snapshot.reorderIntents.map(intent => [intent.itemId, intent]));
  const groupIds = new Set(lines.flatMap(line => line.request ? [line.request.id] : []));
  const groups = new Map<string, { first: InventoryPurchaseRequest; numbers: Set<number>; total: number }>();
  function checkRequest(request: InventoryPurchaseRequest) {
    const group = groups.get(request.id) ?? { first: request, numbers: new Set<number>(), total: 0 };
    const first = group.first;
    if (first.requester !== request.requester || first.category !== request.category ||
        first.requestedOn !== request.requestedOn || first.lineCount !== request.lineCount || group.numbers.has(request.lineNo))
      throw Error("같은 구입신청서의 신청자, 구분, 신청일자와 행 번호를 확인하세요.");
    group.total += request.unitPrice * request.quantity;
    if (!Number.isSafeInteger(group.total)) throw Error("구입신청서의 예상금액 합계를 확인하세요.");
    group.numbers.add(request.lineNo); groups.set(request.id, group);
  }
  for (const { order } of rows) if (order.request && groupIds.has(order.request.id)) checkRequest(order.request);
  return lines.map((line, index) => {
    const saved = existing.get(line.orderId);
    if (saved) {
      if (saved.itemId !== line.itemId) throw Error("발주 번호가 다른 물품에 사용되었습니다. 원장을 다시 확인하세요.");
      return { orderId: line.orderId, command: null };
    }
    const item = items.get(line.itemId);
    if (!item?.data.active) throw Error("등록된 사용 중 물품을 선택하세요.");
    if ((intents.get(item.id)?.revision ?? 0) !== line.revision || openItems.has(item.id))
      throw Error(item.data.name + "의 발주 상태가 변경되었습니다. 최신 발주를 확인하세요.");
    if (line.checklistNo !== undefined) {
      const entry = officeChecklistItems[line.checklistNo - 1];
      if (!entry || !officeChecklistMatches(entry, [item]).length)
        throw Error(item.data.name + "은 선택한 주간 대장의 품목과 일치하지 않습니다. 구입신청서를 작성하세요.");
    } else if (!line.request) throw Error("주간 대장 외 품목은 구입신청서를 작성하세요.");
    const vendor = line.vendor.trim();
    const request = line.request && { ...line.request, requester: line.request.requester.trim(), remarks: line.request.remarks.trim(),
      lineNo: line.request.lineNo ?? index + 1, lineCount: line.request.lineCount ?? lines.length, quantity: line.quantity, vendor };
    if (request) {
      if (!validRequest(request)) throw Error("구입신청서의 구분, 신청일자, 신청자, 수량, 단가와 구입처를 확인하세요.");
      checkRequest(request);
    }
    const note = encodeInventoryOrder({ id: line.orderId, itemId: line.itemId, quantity: line.quantity, vendor,
      orderedOn: line.orderedOn ?? today, dueOn: line.dueOn ?? "", memo: line.memo?.trim() ?? "",
      itemName: item.data.name, spec: item.data.spec, unit: item.data.unit, checklistNo: line.checklistNo, request });
    return { orderId: line.orderId, command: { type: "saveReorderIntent", status: "ordered", id: item.id,
      expectedRevision: line.revision, note } as const };
  });
}

// A receipt slot has one purchase ID for every operator. The existing create-only
// purchase command refuses another receipt at the same ID, even after a retry or
// concurrent confirmation. Voided slots are consumed and never used again.
function partId(id: string, part: number): string {
  const tail = (Number.parseInt(id.slice(-8), 16) ^ part) >>> 0;
  return id.slice(0, -8) + tail.toString(16).padStart(8, "0");
}
function partNumber(orderId: string, purchaseId: string) {
  if (purchaseId.slice(0, -8) !== orderId.slice(0, -8) || !uuid.test(purchaseId)) return 0;
  return (Number.parseInt(orderId.slice(-8), 16) ^ Number.parseInt(purchaseId.slice(-8), 16)) >>> 0;
}

export function linkedOrderForPurchase(record: Extract<InventoryTransaction, { entity: "purchase" }>["record"]) {
  const order = readInventoryOrder(record.data.notes);
  if (!order || !record.data.lines.length || record.data.lines.some(line => line.itemId !== order.itemId)) return null;
  const part = partNumber(order.id, record.id);
  return part ? { order, part } : null;
}

export function inventoryOrderRows(s: InventorySnapshot): InventoryOrderRow[] {
  const items = new Map(s.operations.items.map(item => [item.id, item.data]));
  const rows = new Map<string, InventoryOrderRow>();
  function rowFor(order: InventoryOrder) {
    const known = rows.get(order.id);
    if (known) return known;
    const item = items.get(order.itemId);
    const spec = order.spec ?? item?.spec ?? "";
    const row: InventoryOrderRow = { order, itemName: inventoryPackageName(order.itemName ?? item?.name ?? "물품 확인 필요", spec),
      spec, unit: order.unit ?? item?.unit ?? "", active: !!item?.active, current: false, received: 0, remaining: order.quantity, status: "open", closure: null, closeRevision: null, nextPart: 1, editableRevision: null, receipts: [] };
    rows.set(order.id, row);
    return row;
  }
  for (const intent of s.reorderIntents ?? []) {
    const order = readInventoryOrder(intent.note);
    if (order && order.itemId === intent.itemId) {
      const row = rowFor(order);
      row.current = true;
      if (s.closedOrders) row.closeRevision = intent.revision;
      if (!intent.note.startsWith(sealedMarker)) row.editableRevision = intent.revision;
    }
  }
  for (const closure of s.closedOrders ?? []) {
    const order = readInventoryOrder(closure.orderNote);
    if (order && order.id === closure.orderId && order.itemId === closure.itemId) {
      const row = rowFor(order);
      row.closure = closure;
      row.closeRevision = null;
      row.editableRevision = null;
    }
  }
  for (const t of s.transactions) {
    if (t.entity !== "purchase") continue;
    const linked = linkedOrderForPurchase(t.record);
    if (!linked) continue;
    const { order, part } = linked;
    const data = t.record.data;
    const row = rowFor(order);
    if (row.order.itemId !== order.itemId) continue;
    const quantity = data.lines.reduce((sum, line) => sum + line.quantity, 0);
    row.editableRevision = null;
    if (!t.voided) row.received += quantity;
    row.nextPart = Math.max(row.nextPart, part + 1);
    row.receipts.push({ date: data.date, quantity, voided: t.voided });
  }
  for (const row of rows.values()) {
    row.remaining = row.closure ? 0 : Math.max(0, row.order.quantity - row.received);
    row.status = row.closure ? "closed" : !row.current && row.remaining ? "archived" : row.received > row.order.quantity ? "over" : row.remaining === 0 ? "complete" : row.received ? "partial" : "open";
    row.receipts.sort((a, b) => b.date.localeCompare(a.date));
  }
  return [...rows.values()].sort((a, b) => Number(!(a.current && a.remaining)) - Number(!(b.current && b.remaining)) ||
    b.order.orderedOn.localeCompare(a.order.orderedOn) || a.itemName.localeCompare(b.itemName, "ko") || a.order.id.localeCompare(b.order.id));
}

export function inventoryOrderReceiptTarget(row: InventoryOrderRow): InventoryOrderReceiptTarget | null {
  if (!row.active || !row.current || !row.remaining || row.nextPart > 0xffffffff) return null;
  const order = row.order;
  return { orderId: order.id, itemId: order.itemId, vendor: order.vendor, remaining: row.remaining,
    purchaseId: partId(order.id, row.nextPart), orderNote: encodeInventoryOrder(order), reference: orderReference(order) };
}

export function readOrderClosureNote(note: string): {id: string; reason: string; receivedQuantity: number} | null {
  if (!note.startsWith(closureMarker)) return null;
  try {
    const closure = JSON.parse(note.slice(closureMarker.length));
    return closure && uuid.test(closure.id) && typeof closure.reason === "string" && !!closure.reason.trim() && closure.reason.length <= 500 &&
      Number.isSafeInteger(closure.receivedQuantity) && closure.receivedQuantity >= 0 ? closure : null;
  } catch { return null; }
}

export function closeInventoryOrder(row: InventoryOrderRow, reason: string): Extract<InventoryCommand, {type: "saveReorderIntent"}> {
  const trimmed = reason.trim();
  if (!row.active || row.closure || !row.remaining || row.closeRevision === null) throw Error("최신 발주에서 종결할 잔량을 확인하세요.");
  if (!trimmed || trimmed.length > 500) throw Error("종결 사유를 1~500자로 입력하세요.");
  const note = closureMarker + JSON.stringify({ id: row.order.id, reason: trimmed, receivedQuantity: row.received });
  if (note.length > 1000) throw Error("종결 사유를 줄여 주세요.");
  return { type: "saveReorderIntent", id: row.order.itemId, expectedRevision: row.closeRevision, status: "hold", note };
}

export function composeOrderReceiptNote(target: InventoryOrderReceiptTarget, memo: string) {
  const note = memo.trim() ? target.orderNote + "\n" + memo.trim() : target.orderNote;
  if (note.length > 1000) throw Error("발주 정보와 입고 메모가 너무 깁니다. 입고 메모를 줄여 주세요.");
  return note;
}

function receiptItemTerms(name: string, spec: string, unit: string) {
  const product = inventoryPackageName(name, spec);
  return product + (spec && !product.includes(spec) ? " · " + spec : "") + " · 단위 " + unit;
}

export function validateOrderReceipt(snapshot: InventorySnapshot, target: InventoryOrderReceiptTarget, lines: ReadonlyArray<{itemId: string; quantity: number}>) {
  const row = inventoryOrderRows(snapshot).find(entry => entry.order.id === target.orderId);
  const current = row && inventoryOrderReceiptTarget(row);
  if (!row || !current || current.purchaseId !== target.purchaseId || current.orderNote !== target.orderNote || current.remaining !== target.remaining) {
    return "다른 입고 또는 정정으로 발주 잔량이 바뀌었습니다. 최신 발주를 다시 선택하세요.";
  }
  const item = snapshot.operations.items.find(entry => entry.id === current.itemId)!.data;
  // Legacy orders may predate the original product snapshot.
  const name = row.order.itemName ?? item.name, spec = row.order.spec ?? item.spec, unit = row.order.unit ?? item.unit;
  if (unit.trim() !== item.unit.trim() || inventoryPackSpecKey(name, spec) !== inventoryPackSpecKey(item.name, item.spec)) {
    return "발주 당시 " + receiptItemTerms(name, spec, unit) + " / 현재 등록 " + receiptItemTerms(item.name, item.spec, item.unit) +
      ". 포장 규격 또는 단위가 달라 입고할 수 없습니다. 발주한 규격과 단위로 물품 정보를 확인하거나 발주 상세에서 잔량을 종결하세요.";
  }
  if (!lines.length || lines.some(line => line.itemId !== current.itemId || !Number.isSafeInteger(line.quantity) || line.quantity <= 0)) {
    return "연결한 발주 물품과 실수령 수량을 확인하세요. 다른 물품은 별도 입고로 등록하세요.";
  }
  if (lines.reduce((sum, line) => sum + line.quantity, 0) > current.remaining) return "실수령 수량이 발주 잔량을 초과합니다.";
  return "";
}

// The first actual receipt and edits compete for the same server-side intent CAS.
// A successful seal freezes the ordered terms even if the subsequent receipt is
// interrupted. The handler may then safely resume the existing purchase slot.
export function lockOrderForReceipt(snapshot: InventorySnapshot, target: InventoryOrderReceiptTarget):
  Extract<InventoryCommand, { type: "saveReorderIntent" }> | null {
  const row = inventoryOrderRows(snapshot).find(entry => entry.order.id === target.orderId);
  const current = row && inventoryOrderReceiptTarget(row);
  if (!row || !current || current.purchaseId !== target.purchaseId || current.remaining !== target.remaining ||
      current.orderNote !== target.orderNote) throw Error("발주 기록이 바뀌었습니다. 최신 발주를 다시 선택하세요.");
  if (row.editableRevision === null) return null;
  return { type: "saveReorderIntent", id: row.order.itemId, expectedRevision: row.editableRevision, status: "ordered",
    note: sealedMarker + current.orderNote.slice(marker.length) };
}

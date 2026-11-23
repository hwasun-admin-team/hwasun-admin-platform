import { describe, expect, it } from "vitest";
import { closeInventoryOrder, composeOrderReceiptNote, encodeInventoryOrder, inventoryOrderReceiptTarget, inventoryOrderRows, lockOrderForReceipt, preparePurchaseOrders, readInventoryOrder, readOrderClosureNote,
  validateOrderReceipt, type InventoryOrder, type InventoryOrderReceiptTarget, type PurchaseOrderDraftLine } from "../src/inventory-orders";
import { actor, at, itemId, itemRecord, snapshot } from "./smart-inventory-fixtures";
import type { InventorySnapshot, InventoryTransaction } from "../src/smart-inventory-types";

const makeOrder = (extra: Partial<InventoryOrder> = {}): InventoryOrder => ({
  id: "1590ae55-2766-473c-b112-caf00635720c", itemId, orderedOn: "2026-11-20", dueOn: "2026-11-22",
  vendor: "합성 문구", quantity: 5, memo: "포장 단위 납품", ...extra,
});
function makeSnapshot(order: InventoryOrder) {
  const s = snapshot();
  s.operations.items = [itemRecord()];
  s.reorderIntents = [{ itemId, status: "ordered", revision: 1, at, actorId: actor, note: encodeInventoryOrder(order) }];
  return s;
}
function receive(s: InventorySnapshot, target: InventoryOrderReceiptTarget, quantity: number, voided = false) {
  const t: InventoryTransaction = { entity: "purchase", priceKnown: [false], voided, record: {
    id: target.purchaseId, revision: 1, updatedAt: at, updatedBy: actor, data: {
      date: "2026-11-22", vendor: "합성 문구", reference: "거래처 원본 15", documentType: "receipt", evidenceId: null,
      notes: composeOrderReceiptNote(target, "실물 확인"), lines: [{ itemId, quantity, unitPrice: 0 }],
    },
  } };
  s.transactions.push(t);
  return t;
}

describe("shared purchase order receipt slots", () => {
  it("orders never increase stock and duplicate or concurrent receipt proposals use one purchase ID", () => {
    const s = makeSnapshot(makeOrder());
    const row = inventoryOrderRows(s)[0], target = inventoryOrderReceiptTarget(row)!;
    expect(row).toMatchObject({ received: 0, remaining: 5, status: "open" });
    expect(s.transactions).toEqual([]);
    expect(inventoryOrderReceiptTarget(inventoryOrderRows(structuredClone(s))[0])).toEqual(target);
    expect(validateOrderReceipt(s, target, [{ itemId, quantity: 2 }])).toBe("");
    receive(s, target, 2);
    expect(inventoryOrderRows(s)[0]).toMatchObject({ received: 2, remaining: 3, status: "partial" });
    expect(validateOrderReceipt(s, target, [{ itemId, quantity: 2 }])).toContain("잔량이 바뀌");
  });

  it("retains the original evidence reference, handles partial and voided receipts and never recycles a slot", () => {
    const s = makeSnapshot(makeOrder()), first = inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])!;
    const p1 = receive(s, first, 2);
    const second = inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])!;
    expect(second.purchaseId).not.toBe(first.purchaseId);
    const p2 = receive(s, second, 3);
    expect(inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])).toBeNull();
    expect(p2.record.data.reference).toBe("거래처 원본 15");
    p1.voided = true;
    const row = inventoryOrderRows(s)[0], reopened = inventoryOrderReceiptTarget(row)!;
    expect(row).toMatchObject({ received: 3, remaining: 2, status: "partial" });
    expect([first.purchaseId, second.purchaseId]).not.toContain(reopened.purchaseId);
    expect(validateOrderReceipt(s, second, [{ itemId, quantity: 1 }])).toContain("최신 발주");
    p2.record.data.lines[0].quantity = 4;
    expect(inventoryOrderRows(s)[0].remaining).toBe(1);
    expect(validateOrderReceipt(s, reopened, [{ itemId, quantity: 2 }])).toContain("최신 발주");
    p2.record.data.lines[0].quantity = 7;
    expect(inventoryOrderRows(s)[0]).toMatchObject({ status: "over", remaining: 0, received: 7 });
  });

  it("keeps completed orders after a new order for the same item and ignores independent, unlinked receipts", () => {
    const s = makeSnapshot(makeOrder()), target = inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])!;
    receive(s, target, 5);
    const other = makeOrder({ id: "a222fc31-2222-4fff-8100-bbf01531664e", quantity: 8 });
    s.reorderIntents![0].note = encodeInventoryOrder(other);
    const extra = receive(s, target, 4);
    extra.record.id = crypto.randomUUID();
    expect(inventoryOrderRows(s).map(row => [row.order.id, row.remaining])).toEqual([[other.id, 8], [target.orderId, 0]]);
    s.transactions[0].voided = true;
    const historical = inventoryOrderRows(s).find(row => row.order.id === target.orderId)!;
    expect(historical).toMatchObject({ current: false, remaining: 5, status: "archived" });
    expect(inventoryOrderReceiptTarget(historical)).toBeNull();
    expect(inventoryOrderRows(s).find(row => row.order.id === other.id)).toMatchObject({ current: true, remaining: 8 });
  });

  it("competes with edits through the same revision and freezes the first order terms without altering the receipt slot", () => {
    const s = makeSnapshot(makeOrder()), target = inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])!;
    const lock = lockOrderForReceipt(s, target)!;
    expect(lock).toMatchObject({ type: "saveReorderIntent", expectedRevision: 1, id: itemId, status: "ordered" });
    expect(readInventoryOrder(lock.note)).toEqual(makeOrder());
    expect(lock.note).not.toBe(s.reorderIntents![0].note);
    // Another operator wins an amendment instead: the old receipt cannot proceed.
    const amended = makeSnapshot(makeOrder({ vendor: "합성 변경", quantity: 2 }));
    amended.reorderIntents![0].revision++;
    expect(() => lockOrderForReceipt(amended, target)).toThrow("다시 선택");
    const latest = inventoryOrderReceiptTarget(inventoryOrderRows(amended)[0])!;
    expect(lockOrderForReceipt(amended, latest)?.expectedRevision).toBe(2);
    // Once locked, an uncertain attempt can resume with its exact original target.
    s.reorderIntents![0].note = lock.note;
    s.reorderIntents![0].revision++;
    expect(inventoryOrderRows(s)[0].editableRevision).toBeNull();
    expect(inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])).toEqual(target);
    expect(lockOrderForReceipt(s, target)).toBeNull();
    expect(validateOrderReceipt(s, target, [{ itemId, quantity: 2 }])).toBe("");
    receive(s, target, 2);
    const next = inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])!;
    expect(lockOrderForReceipt(s, next)).toBeNull();
  });

  it("closes the unreceived balance with its observed quantity, then preserves history across a reorder and subsequent corrections", () => {
    const order = makeOrder(), s = makeSnapshot(order);
    expect(() => closeInventoryOrder(inventoryOrderRows(s)[0], "공급 중단")).toThrow("최신 발주");
    s.closedOrders = [];
    const target = inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])!;
    const first = receive(s, target, 2);
    const open = inventoryOrderRows(s)[0], stale = inventoryOrderReceiptTarget(open)!;
    expect(() => closeInventoryOrder(open, " ")).toThrow("종결 사유");
    const close = closeInventoryOrder(open, "공급 중단");
    expect(close).toMatchObject({ expectedRevision: 1, status: "hold", id: itemId });
    expect(readOrderClosureNote(close.note)).toEqual({ id: order.id, reason: "공급 중단", receivedQuantity: 2 });
    s.closedOrders.push({ orderId: order.id, itemId, actorId: actor, closedAt: at, orderNote: target.orderNote,
      receivedQuantity: 2, reason: "공급 중단" });
    s.reorderIntents![0].note = close.note;
    const closed = inventoryOrderRows(s)[0];
    expect(closed).toMatchObject({ status: "closed", received: 2, remaining: 0, closeRevision: null, editableRevision: null });
    expect(inventoryOrderReceiptTarget(closed)).toBeNull();
    expect(validateOrderReceipt(s, stale, [{ itemId, quantity: 1 }])).toContain("최신 발주");
    expect(() => closeInventoryOrder(closed, "중복 시도")).toThrow();
    s.reorderIntents![0].note = encodeInventoryOrder(makeOrder({id: crypto.randomUUID()}));
    first.voided = true;
    const history = inventoryOrderRows(s);
    expect(history).toHaveLength(2);
    expect(history.find(row => row.order.id === order.id)).toMatchObject({ current: false, status: "closed",
      closure: { receivedQuantity: 2 }, received: 0, remaining: 0 });
    expect(history.find(row => row.current)).toMatchObject({ status: "open", remaining: 5 });
  });

  it("keeps original product and pack terms even when the item master changes", () => {
    const s = makeSnapshot(makeOrder({ itemName: "합성 커피", spec: "280개", unit: "상자" }));
    s.operations.items[0].data.name = "신규 명칭";
    expect(inventoryOrderRows(s)[0]).toMatchObject({ itemName: "합성 커피 280개입", spec: "280개", unit: "상자" });
  });

  it("requires the ordered pack, specification and unit at receiving, including after a partial receipt", () => {
    const s = makeSnapshot(makeOrder({ itemName: "합성 커피", spec: "280개", unit: "상자" }));
    const item = s.operations.items[0].data;
    Object.assign(item, { name: "합성 커피 280개입", spec: "", unit: "상자" });
    const lines = [{ itemId, quantity: 1 }];
    const first = inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])!;
    expect(validateOrderReceipt(s, first, lines)).toBe("");
    receive(s, first, 1);
    const next = inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])!;
    Object.assign(item, { name: "합성 커피 100개입", unit: "봉" });
    const issue = validateOrderReceipt(s, next, lines);
    for (const term of ["280개입", "단위 상자", "100개입", "단위 봉", "잔량을 종결"]) expect(issue).toContain(term);
    item.name = "새 표시명 280개입";
    expect(validateOrderReceipt(s, next, lines)).toContain("단위 봉");
    item.unit = "상자";
    expect(validateOrderReceipt(s, next, lines)).toBe("");
    item.spec = "디카페인 280개입";
    expect(validateOrderReceipt(s, next, lines)).toContain("디카페인");
  });

  it("rejects mismatched items, fractional or excessive receipts and overlong notes", () => {
    const s = makeSnapshot(makeOrder()), target = inventoryOrderReceiptTarget(inventoryOrderRows(s)[0])!;
    expect(validateOrderReceipt(s, target, [])).toContain("실수령 수량");
    expect(validateOrderReceipt(s, target, [{ itemId: crypto.randomUUID(), quantity: 1 }])).toContain("발주 물품");
    expect(validateOrderReceipt(s, target, [{ itemId, quantity: 0.5 }])).toContain("실수령 수량");
    expect(validateOrderReceipt(s, target, [{ itemId, quantity: 3 }, { itemId, quantity: 3 }])).toContain("초과");
    expect(() => composeOrderReceiptNote(target, "가".repeat(1000))).toThrow("메모");
  });

  it("preserves ordinary reorder notes, malformed versions, and validates printed order terms", () => {
    for (const text of ["평소에 두 상자 주문", "HEDU-PO/1 broken", 'HEDU-PO/1 {"id":12}']) expect(readInventoryOrder(text)).toBeNull();
    const s = makeSnapshot(makeOrder());
    s.reorderIntents![0].note = "검토 중";
    expect(inventoryOrderRows(s)).toEqual([]);
    const order = makeOrder({ memo: '발주번호\n검수 "보관"' });
    expect(readInventoryOrder(encodeInventoryOrder(order))).toEqual(order);
    for (const extra of [{ quantity: 0 }, { orderedOn: "2026-02-31" }, { dueOn: "2026-01-01" }, { vendor: " " }, { memo: "가".repeat(1000) }]) {
      expect(() => encodeInventoryOrder(makeOrder(extra))).toThrow();
    }
  });
});

describe("office checklist and purchase request orders", () => {
  const today = "2026-11-23";
  function ledger() {
    const source = snapshot();
    source.itemNumbers = []; source.reorderIntents = []; source.operations.items = [itemRecord()];
    return source;
  }
  function draft(extra: Partial<PurchaseOrderDraftLine> = {}): PurchaseOrderDraftLine {
    return { orderId: makeOrder().id, revision: 0, itemId, vendor: "시험 거래처", quantity: 3, ...extra };
  }
  function application(): NonNullable<PurchaseOrderDraftLine["request"]> {
    return { id: crypto.randomUUID(), category: "비품", requester: "시험 신청자", requestedOn: today,
      unitPrice: 1200, remarks: "교체용", lineNo: 1, lineCount: 1 };
  }

  it("requires a requisition for an off-register purchase, including a forged checklist entry", () => {
    const source = ledger();
    expect(() => preparePurchaseOrders(source, [draft()], today)).toThrow("구입신청서");
    expect(() => preparePurchaseOrders(source, [draft({ checklistNo: 1 })], today)).toThrow("구입신청서");
    source.operations.items[0].data.name = "맥심 커피믹스 280개입";
    const command = preparePurchaseOrders(source, [draft({ checklistNo: 1 })], today)[0].command!;
    expect(command).toMatchObject({ type: "saveReorderIntent", expectedRevision: 0, status: "ordered" });
    expect(readInventoryOrder(command.note)).toMatchObject({ checklistNo: 1, quantity: 3, itemName: "맥심 커피믹스 280개입" });
    expect(source.transactions).toEqual([]);
  });

  it("retains the original signed-off request quantity and vendor through subsequent amendments and receipt linkage", () => {
    const source = ledger(), request = application();
    const command = preparePurchaseOrders(source, [draft({ request })], today)[0].command!;
    const original = readInventoryOrder(command.note)!;
    const amended = { ...original, vendor: "발주 거래처", quantity: 2 };
    const snapshotWithOrder = makeSnapshot(amended);
    const target = inventoryOrderReceiptTarget(inventoryOrderRows(snapshotWithOrder)[0])!;
    receive(snapshotWithOrder, target, 2);
    snapshotWithOrder.reorderIntents = [];
    const history = inventoryOrderRows(snapshotWithOrder)[0];
    expect(history.order).toMatchObject({ quantity: 2, vendor: "발주 거래처", request: { ...request, quantity: 3, vendor: "시험 거래처" } });
    expect(readInventoryOrder(target.orderNote)).toEqual(amended);
    expect(command.note.length).toBeLessThanOrEqual(1000);
  });

  it("reconciles a saved line by its original order ID on retry while enforcing item revisions and the original group", () => {
    const source = ledger(), first = draft({ request: { ...application(), lineCount: 2 } });
    const nextItem = { ...itemRecord(), id: crypto.randomUUID() }; source.operations.items.push(nextItem);
    const second = draft({ orderId: crypto.randomUUID(), itemId: nextItem.id, request: { ...first.request!, lineNo: 2 } });
    const planned = preparePurchaseOrders(source, [first, second], today);
    const saved = planned[0].command!;
    source.reorderIntents!.push({ itemId, revision: 1, actorId: actor, at, note: saved.note, status: "ordered" });
    expect(preparePurchaseOrders(source, [first, second], today)).toEqual([{ orderId: first.orderId, command: null }, planned[1]]);
    expect(() => preparePurchaseOrders(source, [{ ...second, request: { ...second.request!, lineNo: 1 } }], today)).toThrow("행 번호");
    expect(() => preparePurchaseOrders(source, [{ ...second, revision: 1 }], today)).toThrow("발주 상태");
    expect(() => preparePurchaseOrders(source, [{ ...first, orderId: crypto.randomUUID(), revision: 1 }], today)).toThrow("발주 상태");
  });

  it("preflights quantities, amounts, original terms and shared storage size before any lines are written", () => {
    const source = ledger(), request = application();
    expect(() => preparePurchaseOrders(source, [draft({ request: { ...request, unitPrice: Number.MAX_SAFE_INTEGER } })], today)).toThrow("단가");
    expect(() => preparePurchaseOrders(source, [draft({ request: { ...request, requester: "   " } })], today)).toThrow("신청자");
    expect(() => preparePurchaseOrders(source, [draft({ request, memo: "글".repeat(950) })], today)).toThrow("저장 길이");
    expect(source.reorderIntents).toEqual([]);
  });
});

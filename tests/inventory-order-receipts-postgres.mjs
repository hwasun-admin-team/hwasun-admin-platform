import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

function receiptSlot(orderId, part) {
  const tail = (Number.parseInt(orderId.slice(-8), 16) ^ part) >>> 0;
  return orderId.slice(0, -8) + tail.toString(16).padStart(8, "0");
}

export async function verifyOrderReceipts({
  item, execute, executeField, race, currentStock, catalog, reject, rejectField, rejectLegacy, otherProjectExecute, otherProjectReject,
}) {
  const itemId = randomUUID(), differentItemId = randomUUID();
  const original = { ...item(), name: "SYNTHETIC BOX", spec: "280개입", unit: "상자" };
  const category = "사무용품";
  const save = (id, expectedRevision, data) => ({ type: "saveItem", id, expectedRevision, data, category });
  await execute(save(itemId, 0, original));
  await execute(save(differentItemId, 0, original));
  await otherProjectExecute(save(itemId, 0, original));
  const order = { id: randomUUID(), itemId, vendor: "SYNTHETIC SUPPLIER", quantity: 10,
    orderedOn: "2026-11-12", dueOn: "", memo: "", itemName: original.name, spec: original.spec, unit: original.unit };
  const terms = JSON.stringify(order);
  const intent = (expectedRevision, status, note) => ({ type: "saveReorderIntent", id: itemId, expectedRevision, status, note });
  let itemRevision = 1;
  const receipt = (part, quantity) => ({
    type: "receive", id: receiptSlot(order.id, part), date: "2026-11-13", vendor: order.vendor,
    documentType: "manual", evidenceId: null, reference: "", notes: "HEDU-PO/1 " + terms + "\nSYNTHETIC CHECK",
    lines: [{ itemId, expectedItemRevision: itemRevision, item: null, category, quantity, unitPrice: 100 }],
  });
  const correction = (record, expectedRevision, quantity) => ({ type: "correctQuantity", entity: "purchase",
    id: record.id, expectedRevision, lineIndex: 0, quantity, reason: "SYNTHETIC COUNT CORRECTION" });
  const cancel = record => ({ type: "cancel", entity: "purchase", id: record.id, expectedRevision: 1,
    reason: "SYNTHETIC RETURN" });

  await executeField(intent(0, "ordered", "HEDU-PO/1 " + terms));
  await reject(receipt(1, 1), "40001");
  await executeField(intent(1, "ordered", "HEDU-PO!1 " + terms));
  // The other project has the same item ID and a legitimate operator, but no matching order.
  await otherProjectReject(receipt(1, 1), "40001");
  const first = receipt(1, 4);
  await reject({ ...first, id: randomUUID() }, "23514");
  await reject({ ...first, notes: "HEDU-PO/1 " + JSON.stringify({ ...order, quantity: 11 }) }, "40001|23514");
  await reject({ ...first, lines: [{ ...first.lines[0], itemId: differentItemId }] }, "23514");
  await reject({ ...first, lines: [first.lines[0], { ...first.lines[0], quantity: 7 }] }, "23514");

  // Use the ordinary item editor to reproduce a catalog change after the purchase order was sealed.
  for (const changed of [{ ...original, spec: "400개입" }, { ...original, unit: "개" }]) {
    await execute(save(itemId, itemRevision++, changed));
    await reject(receipt(1, 1), "23514");
  }
  await execute(save(itemId, itemRevision++, original));
  assert.equal(await currentStock(itemId), 0);

  const partial = receipt(1, 4), sameRequest = randomUUID();
  await race(partial, partial, { requestA: sameRequest, requestB: sameRequest, error: null });
  assert.equal(await currentStock(itemId), 4);
  const saved = (await catalog()).operations.purchases.find(row => row.id === partial.id);
  assert.ok(saved);
  const edit = (record, expectedRevision, changes = {}) => ({
    type: "correctTransactionLine", entity: "purchase", id: record.id, expectedRevision, lineIndex: 0,
    itemId, quantity: 4, unitPrice: 90, reason: "SYNTHETIC RECEIPT REVIEW", ...changes,
  });
  await reject(edit(partial, 1, { itemId: differentItemId }), "23514");
  assert.equal(await currentStock(differentItemId), 0);
  for (const notes of ["SYNTHETIC REPLACEMENT", "HEDU-PO/1 " + JSON.stringify({ ...order, id: randomUUID() })]) {
    await rejectLegacy({ type: "save", entity: "purchase", id: saved.id, expectedRevision: saved.revision,
      data: { ...saved.data, notes } }, "23514");
  }
  const second = receipt(2, 4);
  // Two operators unloading different partial shipments cannot together exceed the ordered amount.
  await race(second, receipt(3, 3), { error: "23514" });
  assert.equal(await currentStock(itemId), 8);
  await reject(correction(partial, 1, 7), "23514");
  await execute(cancel(second));
  const third = receipt(3, 6);
  third.notes = "HEDU-PO/1 " + terms;
  await execute(third);
  assert.equal(await currentStock(itemId), 10);
  await execute(correction(third, 1, 3));
  assert.equal(await currentStock(itemId), 7);

  // Two reviewers editing the same existing receipt must observe one ledger revision.
  await race(edit(third, 2, { quantity: 3 }), edit(third, 2, { quantity: 2 }), { error: "40001" });
  const replayChange = edit(third, 3, { quantity: 3, unitPrice: null });
  const replayRequest = randomUUID();
  await race(replayChange, replayChange, { requestA: replayRequest, requestB: replayRequest, error: null });
  assert.equal(await currentStock(itemId), 7);
  assert.deepEqual((await catalog()).transactions.find(row => row.record.id === third.id).priceKnown, [false]);

  const closure = { id: order.id, reason: "SYNTHETIC END OF DELIVERIES", receivedQuantity: 7 };
  const close = facts => intent(2, "hold", "HEDU-POX1 " + JSON.stringify(facts));
  await rejectField(close({ ...closure, receivedQuantity: 6 }), "40001");
  await executeField(close(closure));
  const closureHistory = (await catalog()).closedOrders.filter(row => row.orderId === order.id);
  assert.equal(closureHistory.length, 1);
  assert.deepEqual({ id: closureHistory[0].orderId, reason: closureHistory[0].reason,
    receivedQuantity: closureHistory[0].receivedQuantity }, closure);
  assert.equal(closureHistory[0].itemId, itemId);
  await rejectField(intent(3, "ordered", "HEDU-PO/1 " + terms), "40001");
  await reject(receipt(4, 1), "40001");
  // Closing the outstanding order prevents new deliveries. Existing receipts remain correctable.
  await execute(correction(partial, 1, 5));
  await reject(correction(partial, 2, 8), "23514");
  assert.equal(await currentStock(itemId), 8);
  const history = (await catalog()).transactions.filter(transaction =>
    transaction.entity === "purchase" && [partial.id, second.id, third.id].includes(transaction.record.id));
  assert.equal(history.length, 3);
  assert.deepEqual(history.filter(transaction => transaction.voided).map(transaction => transaction.record.id), [second.id]);
}

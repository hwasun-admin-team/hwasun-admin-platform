import { expect, it } from "vitest";
import { draftJournalCorrection, inspectCorrection } from "../src/inventory-journal-correction";
import type { InventoryTransaction } from "../src/smart-inventory-types";
import { actor, at, itemId, itemRecord, learnerId, movementId, purchaseId, snapshot } from "./smart-inventory-fixtures";

function ledger() {
  const s = snapshot();
  s.lineCorrections = true;
  s.operations.items.push({ ...itemRecord(), data: { ...itemRecord().data, kind: "loan" } });
  const tx: Extract<InventoryTransaction, { entity: "purchase" }> = { entity: "purchase", voided: false, priceKnown: [false], record: {
    id: purchaseId, revision: 1, updatedBy: actor, updatedAt: at, data: { date: "2026-11-12", vendor: "", documentType: "manual",
      evidenceId: null, reference: "", notes: "", lines: [{ itemId, quantity: 5, unitPrice: 0 }] } } };
  s.transactions.push(tx);
  s.operations.purchases.push(tx.record);
  return { s, tx };
}

it("keeps a missing price separate from an explicit zero and rejects expired, voided or unsupported edits", () => {
  const { s, tx } = ledger();
  const draft = draftJournalCorrection(tx, 0, true)!;
  draft.reason = "합성 정정";
  expect(draft.unitPrice).toBe("");
  expect(inspectCorrection(s, tx, draft, true).command).toBeNull();
  draft.unitPrice = "0";
  expect(inspectCorrection(s, tx, draft, true).command).toMatchObject({ type: "correctTransactionLine", unitPrice: 0 });
  expect(inspectCorrection(s, { ...tx, voided: true }, draft, true).command).toBeNull();
  expect(inspectCorrection(s, { ...tx, record: { ...tx.record, revision: 2 } }, draft, true).command).toBeNull();
  expect(inspectCorrection({ ...s, lineCorrections: undefined }, tx, draft, true).command).toBeNull();
  const over = { ...draft, quantity: "1000000", unitPrice: "10000000000" };
  expect(inspectCorrection(s, tx, over, true).command).toBeNull();
});

it("respects the returned portion of a loan when reassigning an issue or return", () => {
  const { s } = ledger();
  const second = "a5000000-0000-4000-8000-000000000002";
  s.recipients = [learnerId, second].map((id, index) => ({ id, name: "합성 " + index, institutionNumber: "SYN-" + index, qrToken: null, qrRevision: 0 }));
  const issue: Extract<InventoryTransaction, { entity: "movement" }> = { entity: "movement", voided: false, record: {
    id: movementId, revision: 1, updatedBy: actor, updatedAt: at, data: { date: "2026-11-12", itemId, learnerId, kind: "issue", quantity: 3, reason: "" } } };
  const returned: typeof issue = { ...issue, record: { ...issue.record, id: "a8000000-0000-4000-8000-000000000002", data: { ...issue.record.data, kind: "return", quantity: 2 } } };
  s.operations.movements.push(issue.record, returned.record);
  s.transactions.push(issue, returned);
  const original = draftJournalCorrection(issue, null, true)!;
  const edit = { ...original, reason: "합성 대여 대조", learnerId: second };
  expect(inspectCorrection(s, issue, edit, true).problem).toContain("기존 수령인");
  expect(inspectCorrection(s, issue, { ...edit, learnerId, quantity: "2" }, true).command).toMatchObject({ quantity: 2 });
  expect(inspectCorrection(s, returned, { ...edit, id: returned.record.id, quantity: "2" }, true).problem).toContain("미반납 수량");
  expect(inspectCorrection(s, issue, { ...edit, learnerId, quantity: "2" }, false).command).toBeNull();
  expect(inspectCorrection(s, issue, { ...original, learnerId: "", reason: "합성" }, true).command).toBeNull();
});

it("preserves the legacy quantity command and correctly projects negative stock adjustments", () => {
  const { s } = ledger();
  const tx: InventoryTransaction = { entity: "movement", voided: false, record: { id: movementId, revision: 2, updatedBy: actor,
    updatedAt: at, data: { date: "2026-11-12", itemId, learnerId: null, kind: "adjust", quantity: -2, reason: "합성" } } };
  s.operations.movements.push(tx.record);
  s.lineCorrections = undefined;
  const draft = { ...draftJournalCorrection(tx, null, false)!, quantity: "-4", reason: "합성 수량 정정" };
  const result = inspectCorrection(s, tx, draft, false);
  expect(result.stock).toMatchObject([{ before: 3, after: 1 }]);
  expect(result.command).toEqual({ type: "correctQuantity", id: movementId, expectedRevision: 2, entity: "movement", lineIndex: null, quantity: -4, reason: draft.reason });
  expect(inspectCorrection(s, tx, { ...draft, quantity: "-6" }, false).command).toBeNull();
  tx.record.data.learnerId = learnerId;
  expect(inspectCorrection(s, tx, draft, false).command).toBeNull();
});

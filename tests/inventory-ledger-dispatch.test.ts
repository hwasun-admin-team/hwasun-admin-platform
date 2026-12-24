import { expect, it } from "vitest";
import {
  addLedgerItems, dispatchRecipientNames, inspectLedgerDispatch, ledgerDispatchLine, removeLedgerRecipient,
  selectLedgerRecipient, setLedgerQuantity, summarizeLedgerDispatch, type LedgerDispatchDraft,
} from "../src/inventory-ledger-dispatch";
import { actor, at, itemId, itemRecord, learnerId, purchaseId, snapshot } from "./smart-inventory-fixtures";

function fixture() {
  const state = snapshot();
  state.dispatchBatch = true;
  state.operations.items.push(itemRecord());
  state.itemMetadata.push({ itemId, category: "교육 > 교재" });
  state.operations.purchases.push({
    id: purchaseId, revision: 1, updatedBy: actor, updatedAt: at, data: {
      date: "2026-12-14", vendor: "", documentType: "manual", evidenceId: null, reference: "", notes: "",
      lines: [{ itemId, quantity: 4, unitPrice: 100 }],
    },
  });
  for (const id of [learnerId, crypto.randomUUID()]) state.recipients.push({
    id, name: "동명 수령인", institutionNumber: "SYN-" + state.recipients.length, qrRevision: 0, qrToken: null,
  });
  const draft: LedgerDispatchDraft = {
    step: "entry", assignment: "recipients", recipientIds: [], lines: [ledgerDispatchLine(itemId)],
  };
  return { state, draft, second: state.recipients[1].id };
}

it("keeps ledger selections pending until assigned and preserves each distinct recipient's quantity", () => {
  const { state, draft, second } = fixture();
  const pending = inspectLedgerDispatch(state, draft);
  expect(pending.ready).toBe(false);
  expect(summarizeLedgerDispatch(pending.rows).total.count).toBe(0);
  const firstId = draft.lines[0].id;
  selectLedgerRecipient(draft, learnerId);
  expect(draft.lines[0].id).toBe(firstId);
  draft.lines[0].quantity = "3";
  selectLedgerRecipient(draft, second);
  expect(draft.recipientIds).toEqual([learnerId, second]);
  selectLedgerRecipient(draft, learnerId);
  expect(draft.recipientIds).toEqual([learnerId, second]);
  expect(draft.lines).toHaveLength(1);
  expect(inspectLedgerDispatch(state, draft).ready).toBe(false);
  selectLedgerRecipient(draft, second);
  draft.lines = addLedgerItems(draft, [itemId]);
  expect(addLedgerItems(draft, [itemId, itemId])).toEqual(draft.lines);
  const { rows, ready } = inspectLedgerDispatch(state, draft);
  expect(ready).toBe(true);
  const summary = summarizeLedgerDispatch(rows);
  expect(summary.total).toEqual({ kinds: 1, count: 2, quantity: 4, units: new Map([["켤레", 4]]) });
  expect([...summary.people.keys()]).toEqual([learnerId, second]);
  expect(summary.categories).toMatchObject([{ name: "교육 > 교재", kinds: 1, quantity: 4 }]);
  draft.lines[1].quantity = "2";
  expect(inspectLedgerDispatch(state, draft).ready).toBe(false);
  draft.lines[1].quantity = "1";
  draft.assignment = "separate";
  draft.lines[1].recipientId = learnerId;
  expect(inspectLedgerDispatch(state, draft).ready).toBe(false);
});

it("requires another review after changes to stock, classification or recipients", () => {
  const { state, draft } = fixture();
  selectLedgerRecipient(draft, learnerId);
  const inspect = () => inspectLedgerDispatch(state, draft);
  const original = inspect();
  expect(original.ready).toBe(true);
  state.itemMetadata[0].category = "소모품";
  const reclassified = inspect();
  expect(reclassified.reviewKey).not.toBe(original.reviewKey);
  state.operations.purchases[0].data.lines[0].quantity = 3;
  const stockChanged = inspect();
  expect(stockChanged.reviewKey).not.toBe(reclassified.reviewKey);
  state.recipients[0].institutionNumber = "SYN-NEW";
  expect(inspect().reviewKey).not.toBe(stockChanged.reviewKey);
  state.recipients.shift();
  expect(inspect().ready).toBe(false);
});

it("keeps empty recipients through switches, removes only the chosen person and never posts a zero", () => {
  const { state, draft, second } = fixture();
  setLedgerQuantity(draft, itemId, "2");
  selectLedgerRecipient(draft, learnerId);
  expect(draft.lines[0]).toMatchObject({ recipientId: learnerId, quantity: "2" });
  selectLedgerRecipient(draft, second);
  setLedgerQuantity(draft, itemId, "1");
  expect(inspectLedgerDispatch(state, draft).ready).toBe(true);
  setLedgerQuantity(draft, itemId, "0");
  selectLedgerRecipient(draft, learnerId);
  expect(draft.recipientIds).toEqual([learnerId, second]);
  expect(inspectLedgerDispatch(state, draft)).toMatchObject({ ready: false, emptyRecipient: true });
  removeLedgerRecipient(draft, second);
  expect(draft.recipientIds).toEqual([learnerId]);
  expect(inspectLedgerDispatch(state, draft)).toMatchObject({ ready: true, movements: [{ quantity: 2 }] });
  setLedgerQuantity(draft, itemId, "0");
  expect(inspectLedgerDispatch(state, draft)).toMatchObject({ ready: false, movements: [] });
  setLedgerQuantity(draft, itemId, "4");
  expect(inspectLedgerDispatch(state, draft)).toMatchObject({ ready: true, movements: [{ quantity: 4 }] });
});

it("retains selections and checks the combined stock after ledger round trips", () => {
  const { state, draft, second } = fixture();
  const other = crypto.randomUUID();
  state.operations.items.push({ ...itemRecord(), id: other });
  state.operations.purchases[0].data.lines.push({ itemId: other, quantity: 3, unitPrice: 100 });
  draft.lines = addLedgerItems(draft, [other]);
  selectLedgerRecipient(draft, learnerId);
  setLedgerQuantity(draft, itemId, "3");
  setLedgerQuantity(draft, other, "0");
  expect(inspectLedgerDispatch(state, draft)).toMatchObject({ ready: true, movements: [{ quantity: 3 }] });
  selectLedgerRecipient(draft, second);
  draft.lines = addLedgerItems(draft, [other, itemId]);
  expect(inspectLedgerDispatch(state, draft)).toMatchObject({ ready: true, movements: [
    { quantity: 3, itemId }, { quantity: 1, itemId: other }, { quantity: 1, itemId },
  ] });
  for (const bad of ["2", "-1", "1.5", "", "1000001"]) {
    setLedgerQuantity(draft, itemId, bad);
    expect(inspectLedgerDispatch(state, draft).ready).toBe(false);
  }
  setLedgerQuantity(draft, itemId, "0");
  selectLedgerRecipient(draft, learnerId);
  expect(inspectLedgerDispatch(state, draft)).toMatchObject({ ready: true, movements: [
    { quantity: 3, itemId }, { quantity: 1, itemId: other },
  ] });
});

it("distinguishes identical names consistently without displaying internal identifiers", () => {
  const { state } = fixture();
  const labels = dispatchRecipientNames(state.recipients);
  expect([...labels.values()]).toEqual(["동명 수령인 (동명이인 1)", "동명 수령인 (동명이인 2)"]);
  expect(dispatchRecipientNames([...state.recipients].reverse())).toEqual(labels);
  expect(dispatchRecipientNames(state.recipients.slice(0, 1)).get(learnerId)).toBe("동명 수령인");
});

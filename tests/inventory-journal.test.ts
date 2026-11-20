import { expect, it } from "vitest";
import { inventoryJournal } from "../src/inventory-journal";
import { actor, at, itemId, itemRecord, learnerId, movementId, purchaseId, snapshot } from "./smart-inventory-fixtures";

it("keeps the pack name searchable, unknown prices distinct from zero, and correction records in date order", () => {
  const s = snapshot(), item = itemRecord();
  item.data.name = "합성 커피믹스";
  item.data.spec = "280개";
  s.operations.items = [item];
  s.itemNumbers = [{ itemId, serial: 1, productCode: "26110001" }];
  s.transactions = [
    { entity: "purchase", voided: true, priceKnown: [false], record: {
      id: purchaseId, revision: 2, updatedBy: actor, updatedAt: at,
      data: { vendor: "합성 상사", date: "2026-11-11", reference: "REF-1", evidenceId: null, documentType: "manual", notes: "",
        lines: [{ itemId, quantity: 3, unitPrice: 0 }] },
    } },
    { entity: "movement", voided: false, record: {
      id: movementId, revision: 1, updatedBy: actor, updatedAt: at,
      data: { itemId, date: "2026-11-12", kind: "issue", learnerId, quantity: 1, reason: "합성 소모" },
    } },
  ];
  s.permissions.recipients = false;
  s.recipients = [{ id: learnerId, name: "합성 수령인", institutionNumber: "T-1", qrToken: null, qrRevision: 0 }];
  const [issue, purchase] = inventoryJournal(s);
  expect(issue.party).toBe("수령인 확인 범위 밖");
  expect(issue.search).not.toContain("합성 수령인");
  expect(purchase.products[0]).toMatchObject({ name: "합성 커피믹스 280개입", quantity: 3, price: null });
  expect(purchase.search).toContain("ref-1");
  expect(purchase.search).toContain("26110001");
  expect(purchase.transaction.voided).toBe(true);
  s.permissions.recipients = true;
  expect(inventoryJournal(s, false)[0].search).not.toContain("합성 수령인");
  expect(inventoryJournal(s)[0].party).toBe("합성 수령인");
});

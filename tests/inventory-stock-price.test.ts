import { expect, it } from "vitest";
import { inventoryStockRows } from "../src/inventory-stock-model";
import { reviewStockPrice } from "../src/inventory-stock-price";
import type { InventoryTransaction } from "../src/smart-inventory-types";
import { actor, at, itemId, itemRecord, movementId, purchaseId, snapshot } from "./smart-inventory-fixtures";

function ledger(prices: (number | null)[] = [100], issued = 0) {
  const s = snapshot();
  s.lineCorrections = true;
  s.operations.items.push(itemRecord());
  const receipt: Extract<InventoryTransaction, { entity: "purchase" }> = {
    entity: "purchase", voided: false, priceKnown: prices.map(price => price !== null),
    record: { id: purchaseId, revision: 3, updatedBy: actor, updatedAt: at, data: {
      date: "2026-11-12", vendor: "합성 거래처", documentType: "manual", evidenceId: null, reference: "", notes: "",
      lines: prices.map(unitPrice => ({ itemId, quantity: 5, unitPrice: unitPrice ?? 0 })),
    } },
  };
  s.transactions.push(receipt);
  s.operations.purchases.push(receipt.record);
  if (issued) {
    const movement = { id: movementId, revision: 1, updatedBy: actor, updatedAt: at,
      data: { date: "2026-11-12", kind: "issue" as const, quantity: issued, itemId, learnerId: null, reason: "" } };
    s.transactions.push({ entity: "movement", voided: false, record: movement });
    s.operations.movements.push(movement);
  }
  return { snapshot: s, receipt, row: inventoryStockRows(s)[0] };
}

it("uses the price displayed in the ledger and preserves the exact original receipt line and quantity", () => {
  const target = ledger([80, 100, null], 3);
  const { command, unitPrice } = reviewStockPrice(target, { field: "amount", value: "2,400" }, " 합성 정정 ");
  expect(target.row.stock).toBe(12);
  expect(target.row.latestPurchase?.unitPrice).toBeNull();
  expect(unitPrice).toBe("200");
  expect(command).toEqual({ type: "correctTransactionLine", entity: "purchase", id: purchaseId,
    expectedRevision: 3, lineIndex: 1, itemId, quantity: 5, unitPrice: 200, reason: "합성 정정" });
  expect(target.receipt.record.data.lines[1].unitPrice).toBe(100);
});

it("keeps unrecorded prices separate from free items and allows a direct price at zero stock", () => {
  const target = ledger([null], 5);
  expect(reviewStockPrice(target, { field: "amount", value: "100" }, "합성").command).toBeNull();
  expect(reviewStockPrice(target, { field: "unitPrice", value: "" }, "합성").command).toBeNull();
  expect(reviewStockPrice(target, { field: "unitPrice", value: "0" }, "합성")).toMatchObject({
    amount: "0", command: { unitPrice: 0, quantity: 5 },
  });
});

it("rejects rounded, invalid, unchanged or stale prices and unavailable corrections", () => {
  const target = ledger();
  const edit = (value: string, reason = "합성") => reviewStockPrice(target, { field: "amount", value }, reason);
  for (const value of ["501", "5.50", "-5", "1e3", "5,00", "500", "50000000005", "90071992547409921"]) {
    expect(edit(value).command, value).toBeNull();
  }
  expect(edit("250", "   ").command).toBeNull();
  expect(edit("250", "가".repeat(1001)).command).toBeNull();
  target.snapshot.permissions.write = false;
  expect(edit("250").command).toBeNull();
  target.snapshot.permissions.write = true;
  target.snapshot.lineCorrections = undefined;
  expect(edit("250").command).toBeNull();
  target.snapshot.lineCorrections = true;
  target.receipt.voided = true;
  expect(edit("250").command).toBeNull();
  target.receipt.voided = false;
  target.receipt.record.revision++;
  expect(edit("250").command).toBeNull();
});

it("selects the latest priced receipt when a newer receipt has no unit price", () => {
  const target = ledger();
  const later = ledger([null]).receipt;
  later.record.id = "later";
  later.record.data.date = "2026-11-13";
  target.snapshot.transactions.unshift(later);
  target.snapshot.operations.purchases.unshift(later.record);
  target.row = inventoryStockRows(target.snapshot)[0];
  expect(target.row.latestPurchase?.id).toBe("later");
  expect(reviewStockPrice(target, { field: "amount", value: "3000" }, "합성").command)
    .toMatchObject({ id: purchaseId, unitPrice: 300, quantity: 5 });
  expect(reviewStockPrice({ ...target, field: "amount" }, { field: "unitPrice", value: "300" }, "합성").command)
    .toMatchObject({ id: purchaseId, unitPrice: 300, quantity: 5 });
  const latest = { ...target, field: "unitPrice" as const };
  expect(reviewStockPrice(latest, { field: "unitPrice", value: "300" }, "합성"))
    .toMatchObject({ amount: "3000", command: { id: "later", unitPrice: 300, quantity: 5 } });
  expect(reviewStockPrice(latest, { field: "amount", value: "3000" }, "합성").command)
    .toMatchObject({ id: "later", unitPrice: 300, quantity: 5 });
  later.record.revision++;
  expect(reviewStockPrice(latest, { field: "unitPrice", value: "300" }, "합성").command).toBeNull();
});

it("corrects the latest unpriced line in the same receipt without changing the earlier priced line", () => {
  const target = { ...ledger([80, null]), field: "unitPrice" as const };
  const result = reviewStockPrice(target, { field: "unitPrice", value: "0" }, "합성");
  expect(result.command).toMatchObject({ id: purchaseId, lineIndex: 1, unitPrice: 0, expectedRevision: 3 });
  expect(target.receipt.record.data.lines[0].unitPrice).toBe(80);
});

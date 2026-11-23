import { expect, it } from "vitest";
import { seoulToday } from "../src/directory-presentation";
import { inventoryActivityTrend } from "../src/inventory-activity-trend";
import type { InventoryTransaction } from "../src/smart-inventory-types";
import { actor, itemId, movementId, purchaseId } from "./smart-inventory-fixtures";

function transaction(kind: "purchase" | "issue" | "return" | "adjust", date: string, voided = false): InventoryTransaction {
  const metadata = { updatedAt: "2026-02-01T02:00:00Z", updatedBy: actor, revision: 3 };
  if (kind === "purchase") return { entity: "purchase", voided, priceKnown: [true, true],
    record: { ...metadata, id: purchaseId, data: { date, vendor: "", documentType: "manual", reference: "", notes: "", evidenceId: null,
      lines: [{ itemId, quantity: 14, unitPrice: 100 }, { itemId, quantity: 7, unitPrice: 200 }] } } };
  return { entity: "movement", voided, record: { ...metadata, id: movementId, data: { date, itemId, learnerId: null, reason: "", quantity: 50, kind } } };
}

it("counts confirmed vouchers once on their business dates, separating returns and adjustments", () => {
  const transactions = [
    transaction("purchase", "2026-01-01"), transaction("purchase", "2026-01-01", true),
    transaction("issue", "2026-01-03"), transaction("issue", "2026-01-03", true),
    transaction("return", "2026-01-04"), transaction("adjust", "2026-01-04"),
    transaction("purchase", "2025-12-31"), transaction("issue", "2026-01-15"),
    transaction("issue", "2026-01-14"),
  ];
  const { days, totals, peak } = inventoryActivityTrend(transactions, "2026-01-14");
  expect(days).toHaveLength(14);
  expect(days[0]).toEqual({ date: "2026-01-01", purchase: 1, issue: 0, return: 0, adjust: 0 });
  expect(days[1]).toEqual({ date: "2026-01-02", purchase: 0, issue: 0, return: 0, adjust: 0 });
  expect(days[3]).toEqual({ date: "2026-01-04", purchase: 0, issue: 0, return: 1, adjust: 1 });
  expect(days[13]).toMatchObject({ date: "2026-01-14", issue: 1 });
  expect(totals).toEqual({ purchase: 1, issue: 2, return: 1, adjust: 1 });
  expect(peak).toBe(1);
});

it("uses the Seoul business day across a year boundary and handles an empty ledger", () => {
  const end = seoulToday(new Date("2025-12-31T15:00:00Z"));
  const { days, totals, peak } = inventoryActivityTrend([], end);
  expect([days[0].date, days[13].date]).toEqual(["2025-12-19", "2026-01-01"]);
  expect(totals).toEqual({ purchase: 0, issue: 0, return: 0, adjust: 0 });
  expect(peak).toBe(0);
});

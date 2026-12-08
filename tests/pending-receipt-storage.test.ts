import { afterEach, expect, it, vi } from "vitest";
import { firstPendingReceipt, forgetPendingReceipt, receiptStoragePrefix } from "../src/pending-receipt-storage";

afterEach(() => vi.unstubAllGlobals());

it("recovers pre-upgrade dispatch and library receipts independently within the original account and project", async () => {
  const scope = { userId: "10000000-0000-4000-8000-000000000001", projectId: "20000000-0000-4000-8000-000000000002" };
  const fingerprint = "0319f6b520ead0d545c9aa459d6d42132fd901fc7ccf9869f7c37aff25d64df5";
  const movement = "30000000-0000-4000-8000-000000000003";
  const loan = "40000000-0000-4000-8000-000000000004";
  const stored = new Map([
    ["hwasun.dispatch.v1." + fingerprint + "." + movement, "1"],
    ["hwasun.library-circulation.v1." + fingerprint + "." + loan, "1"],
  ]);
  vi.stubGlobal("window", { localStorage: {
    get length() { return stored.size; },
    key: (index: number) => Array.from(stored.keys())[index],
    removeItem: (key: string) => stored.delete(key),
  } });

  const stock = await receiptStoragePrefix("dispatch", scope);
  const library = await receiptStoragePrefix("circulation", scope);
  expect(firstPendingReceipt(stock)).toBe(movement);
  expect(firstPendingReceipt(library)).toBe(loan);
  expect(firstPendingReceipt(await receiptStoragePrefix("dispatch", { ...scope, userId: loan }))).toBeNull();
  expect(firstPendingReceipt(await receiptStoragePrefix("circulation", { ...scope, projectId: movement }))).toBeNull();
  forgetPendingReceipt(library, loan);
  expect(firstPendingReceipt(library)).toBeNull();
  expect(firstPendingReceipt(stock)).toBe(movement);
});

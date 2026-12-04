import { describe, expect, it, vi } from "vitest";
import { lookupStockRegistration } from "../src/inventory-stock-lookup";
import { encodeInventoryItemQR, encodeInventoryRecipientQR } from "../src/smart-inventory-model";
import type { InventoryCodeResolve } from "../src/inventory-field-types";
import { actor, at, itemId, itemRecord, projectId, snapshot, token } from "./smart-inventory-fixtures";

const code = "000123Ab";
function ledger() {
  const source = snapshot();
  source.permissions = { read: true, write: false, recipients: false };
  source.operations.items.push(itemRecord());
  source.labels = [{ id: token, value: code, itemId, active: true, kind: "barcode", revision: 1, updatedAt: at }];
  return source;
}
function registered(value: string): InventoryCodeResolve {
  return {
    contractVersion: "smart-inventory-1", actorId: actor, projectId, code: value,
    kind: "item", item: itemRecord(), category: "소모품", stock: 8,
  };
}

describe("read-only stock registration lookup", () => {
  it.each([code, encodeInventoryItemQR(projectId, itemId), "hwasun:item:" + itemId])(
    "checks a code without changing the ledger or its inspection records (%s)", async value => {
      const source = ledger(), original = structuredClone(source);
      const resolve = vi.fn(async (input: string) => registered(input));
      const result = await lookupStockRegistration(source, "  " + value + "  ", resolve);
      expect(resolve).toHaveBeenCalledExactlyOnceWith(value);
      expect(result).toMatchObject({ state: "registered", code: value, item: itemRecord(), stock: 8, category: "소모품" });
      expect(source).toEqual(original);
    },
  );

  it("distinguishes an unknown code from revoked labels and inactive stock", async () => {
    const source = ledger();
    const resolve = vi.fn(async (input: string): Promise<InventoryCodeResolve> => ({
      kind: "unregistered", contractVersion: "smart-inventory-1", actorId: actor, projectId, code: input,
    }));
    expect(await lookupStockRegistration(source, "000123ab", resolve)).toMatchObject({ state: "unregistered" });
    source.labels![0].active = false;
    expect(await lookupStockRegistration(source, code, resolve)).toMatchObject({ state: "inactive", message: "사용 중지된 라벨" });
    source.operations.items[0].data.active = false;
    expect(await lookupStockRegistration(source, encodeInventoryItemQR(projectId, itemId), resolve))
      .toMatchObject({ state: "inactive", message: "사용 중지된 물품" });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("rejects unrelated QR types and other projects before a lookup", async () => {
    const resolve = vi.fn(async (input: string) => registered(input));
    for (const value of [encodeInventoryRecipientQR(projectId, token), encodeInventoryItemQR(actor, itemId), "hwasun:learner:v1:invalid"]) {
      expect(await lookupStockRegistration(ledger(), value, resolve)).toMatchObject({ state: "error" });
    }
    expect(resolve).not.toHaveBeenCalled();
  });

  it("keeps failed or mismatched replies distinct from unregistered codes", async () => {
    const source = ledger(), valid = registered(code);
    for (const reply of [null, { ...valid, actorId: token }, { ...valid, projectId: token },
      { ...valid, code: "other" }, { ...valid, item: { ...itemRecord(), id: token } }]) {
      expect(await lookupStockRegistration(source, code, async () => reply)).toMatchObject({ state: "error" });
    }
    expect(await lookupStockRegistration(source, code, async () => { throw new Error("offline"); }))
      .toMatchObject({ state: "error" });
  });

  it("keeps verified matches available to older readers without inferring that an absent code is new", async () => {
    const source = ledger();
    expect(await lookupStockRegistration(source, code)).toMatchObject({ state: "registered", stock: 0 });
    delete source.labels;
    expect(await lookupStockRegistration(source, "hwasun:item:" + itemId)).toMatchObject({ state: "registered" });
    expect(await lookupStockRegistration(source, code)).toMatchObject({ state: "error" });
  });
});

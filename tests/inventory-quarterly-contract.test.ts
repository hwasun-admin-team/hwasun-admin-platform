import { describe, expect, it } from "vitest";
import { parseInventoryCommand, parseInventoryFieldSnapshot, parseInventoryReceipt } from "../src/smart-inventory-model";
import type { InventoryCatalogCommand, InventoryQuarterlyAudit } from "../src/smart-inventory-types";
import { actor, at, itemId, itemRecord, purchaseId, receipt, requestId, scope, snapshot } from "./smart-inventory-fixtures";

const create = { type: "createGroup", kind: "category", id: purchaseId, value: "운영 >", expectedInventoryRevision: 0 } as const;
const rename = { ...create, type: "renameGroup", level: "hang", newValue: "운영 > 교재" } as const;
const move = { type: "moveItems", kind: "location", id: purchaseId, value: "", expectedInventoryRevision: 7, items: [{ itemId, expectedItemRevision: 3 }] } as const;
const audit = { type: "quarterAudit", id: purchaseId, itemId, expectedInventoryRevision: 7, expectedItemRevision: 3, year: 2026, quarter: 4,
  bookQuantity: 2, countedQuantity: 0, location: "", reason: "소진 확인" } as const;
const history: InventoryQuarterlyAudit = { id: audit.id, itemId, year: 2026, quarter: 4, bookQuantity: 2, countedQuantity: 0,
  previousLocation: "교실", location: "", reason: audit.reason, actorId: actor, at };

describe("catalog and quarterly audit data contract", () => {
  it("keeps old field snapshots readable, preserves empty groups and repeat checks, and requires all extended collections", () => {
    const legacy = { ...snapshot(), labels: [], inspections: [] };
    legacy.operations.items.push(itemRecord());
    expect(parseInventoryFieldSnapshot(legacy, scope)).toEqual(legacy);
    const data = { ...legacy, groups: [{ id: purchaseId, kind: "category", value: create.value, revision: 2 }], quarterlyAudits: [
      history, { ...history, id: requestId, bookQuantity: 0, countedQuantity: 0, previousLocation: "", reason: "" },
    ], itemRegistrations: [{ itemId, registeredAt: null }] };
    expect(parseInventoryFieldSnapshot(data, scope)).toEqual(data);
    const older = { ...data, itemRegistrations: [{ itemId, registeredAt: "2025-01-01T09:00:00+09:00" }] };
    expect(parseInventoryFieldSnapshot(older, scope).itemRegistrations).toEqual(older.itemRegistrations);
    for (const bad of [{ ...legacy, groups: [] }, { ...data, itemRegistrations: [] }, { ...data, groups: [...data.groups, { ...data.groups[0], id: actor }] },
      { ...data, quarterlyAudits: [{ ...history, itemId: actor }] }, { ...data, quarterlyAudits: [{ ...history, at: "invalid" }] },
      { ...data, quarterlyAudits: [{ ...history, reason: "" }] }, { ...data, itemRegistrations: [{ itemId, registeredAt: "2025" }] },
    ]) expect(() => parseInventoryFieldSnapshot(bad, scope)).toThrow();
  });

  it("binds every new receipt to its original action, project, actor, id, request and revision", () => {
    for (const [raw, entity] of [[create, "group"], [rename, "group"], [move, "bulkMove"], [audit, "quarterlyAudit"]] as const) {
      const checked = parseInventoryCommand(raw);
      expect(checked).toEqual(raw);
      const expected = { ...receipt(), id: purchaseId, entity, revision: 1 };
      expect(parseInventoryReceipt(expected, scope, requestId, checked)).toEqual(expected);
      for (const patch of [{ entity: "item" }, { revision: 2 }, { id: actor }, { requestId: actor }, { actorId: itemId }, { qrToken: actor }]) {
        expect(() => parseInventoryReceipt({ ...expected, ...patch }, scope, requestId, checked)).toThrow();
      }
    }
  });

  it("checks position, bounds, duplicate item revisions and numeric zero without mutating its inputs", () => {
    for (const raw of [{ ...create, value: " " }, { ...create, value: "가".repeat(81) }, { ...move, value: "가".repeat(121) },
      { ...move, items: [] }, { ...move, items: [...move.items, ...move.items] }, { ...move, items: [{ itemId, expectedItemRevision: 0 }] },
      { ...move, items: Array(101).fill(move.items[0]) }, { ...rename, level: null }, { ...rename, newValue: "다른 관 > 교재" },
      { ...audit, quarter: 5 }, { ...audit, year: 20 }, { ...audit, countedQuantity: -1 }, { ...audit, countedQuantity: 1.5 },
      { ...audit, countedQuantity: 1_000_003 }, { ...audit, reason: " " }, { ...audit, actorId: actor }, { ...audit, expectedInventoryRevision: -1 },
    ]) expect(() => parseInventoryCommand(raw)).toThrow();
    const raw = { ...move, items: [{ ...move.items[0], expectedItemRevision: 5 }] };
    const cloned = parseInventoryCommand(raw) as Extract<InventoryCatalogCommand, { type: "moveItems" }>;
    raw.items[0].expectedItemRevision = 99;
    expect(cloned.items[0].expectedItemRevision).toBe(5);
    expect(parseInventoryCommand({ ...audit, reason: "", countedQuantity: 2 })).toMatchObject({ bookQuantity: 2, countedQuantity: 2, reason: "" });
  });
});

it("accepts numbered stock and reorder intent revisions without changing older snapshots or issuing item numbers on the client", () => {
  const old = { ...snapshot(), labels: [], inspections: [], groups: [], quarterlyAudits: [], itemRegistrations: [{ itemId, registeredAt: null }, { itemId: purchaseId, registeredAt: at }] };
  old.operations.items = [itemRecord(), { ...itemRecord(), id: purchaseId }];
  const first = { itemId, serial: 1, productCode: "26110001" };
  const second = { itemId: purchaseId, serial: 2, productCode: "26110001a" };
  const intent = { itemId, status: "planned", note: "다음 달 확인", at, actorId: actor, revision: 2 };
  const data = { ...old, itemNumbers: [first, second], reorderIntents: [intent] };
  expect(parseInventoryFieldSnapshot(old, scope)).not.toHaveProperty("itemNumbers");
  expect(parseInventoryFieldSnapshot(data, scope)).toEqual(data);
  for (const bad of [
    { ...old, reorderIntents: [] }, { ...data, itemNumbers: [first] },
    { ...data, itemNumbers: [first, { ...second, serial: 1 }] }, { ...data, itemNumbers: [first, { ...second, productCode: first.productCode }] },
    { ...data, itemNumbers: [first, { ...second, productCode: "26110000" }] }, { ...data, itemNumbers: [first, { ...second, productCode: "26130001" }] },
    { ...data, itemNumbers: [first, { ...second, itemId: actor }] }, { ...data, itemNumbers: [first, { ...second, serial: 0 }] },
    { ...data, reorderIntents: [intent, intent] }, { ...data, reorderIntents: [{ ...intent, itemId: actor }] },
    { ...data, reorderIntents: [{ ...intent, status: "pending" }] },
  ]) expect(() => parseInventoryFieldSnapshot(bad, scope)).toThrow();
  const save = { type: "saveReorderIntent", id: itemId, expectedRevision: 2, status: "ordered", note: "" } as const;
  const parsed = parseInventoryCommand(save);
  expect(parsed).toEqual(save);
  const result = { ...receipt(), entity: "reorderIntent", id: itemId, revision: 3 };
  expect(parseInventoryReceipt(result, scope, requestId, parsed)).toEqual(result);
  expect(() => parseInventoryReceipt({ ...result, revision: 1 }, scope, requestId, parsed)).toThrow();
  for (const change of [{ status: "deleted" }, { note: "가".repeat(1001) }, { expectedRevision: -1 }, { actorId: actor }]) {
    expect(() => parseInventoryCommand({ ...save, ...change })).toThrow();
  }
});

it("keeps unclassified legacy checks readable and rejects incomplete method or scan evidence", () => {
  const scan = { ...audit, method:"scan", auditScope:"annual", presenceOnly:true, countedQuantity:2, code:"00108" };
  const manual = { ...audit, method:"manual", auditScope:"spot", presenceOnly:false };
  expect(parseInventoryCommand(scan)).toEqual(scan);
  expect(parseInventoryCommand(manual)).toEqual(manual);
  for (const invalid of [
    {...scan, code:""}, {...scan, countedQuantity:1}, {...scan, bookQuantity:0, countedQuantity:0},
    {...manual, code:"00108"}, {...manual, presenceOnly:true}, {...audit, auditScope:"quarter"},
    {...scan, auditScope:"unknown"}, {...scan, method:"guessed"},
  ]) expect(() => parseInventoryCommand(invalid)).toThrow();
  const data = { ...snapshot(), labels:[], inspections:[], groups:[], quarterlyAudits:[history],
    itemRegistrations:[{itemId,registeredAt:null}], auditPolicy:{manualApproval:false} };
  data.operations.items = [itemRecord()];
  expect(parseInventoryFieldSnapshot(data, scope).quarterlyAudits?.[0]).not.toHaveProperty("method");
  const partial = {...history, method:"manual"};
  expect(() => parseInventoryFieldSnapshot({...data,quarterlyAudits:[partial]},scope)).toThrow();
});

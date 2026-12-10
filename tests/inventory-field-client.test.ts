import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { findInventoryDraftCode, parseInventoryCode, parseInventoryScan } from "../src/inventory-field-model";
import { encodeInventoryItemQR, encodeInventoryRecipientQR, parseInventoryCodeResolve, parseInventoryCommand, parseInventoryFieldSnapshot, parseInventoryReceipt, parseInventorySnapshot } from "../src/smart-inventory-model";
import { SupabaseSmartInventoryRepository } from "../src/smart-inventory-repository";
import { SmartInventoryController } from "../src/smart-inventory-controller";
import { InventoryCloudError } from "../src/smart-inventory-repository";
import type { InventoryCommand, InventoryReceipt, InventoryRepository } from "../src/smart-inventory-types";
import type { InventoryCodeResolve, InventoryFieldSnapshot } from "../src/inventory-field-types";
import { actor, at, command, deferred, item, itemId, itemRecord, itemResolution, projectId, purchaseId, requestId, scope, snapshot, token } from "./smart-inventory-fixtures";

const labelId = "aa000000-0000-4000-8000-000000000001";
const code = "0000123456789";
const labelQR = `hwasun:inventory:v1:label:${projectId}:${token}`;
const fieldSnapshot = (): InventoryFieldSnapshot => ({ ...snapshot(), operations: { ...snapshot().operations, items: [itemRecord()] }, itemMetadata: [{ itemId, category: "기타" }], labels: [{ id: labelId, itemId, kind: "barcode", value: code, active: true, revision: 1, updatedAt: at }], inspections: [{ itemId, lastCheckedAt: at }] });
const inspect = (): Extract<InventoryCommand, { type: "inspect" }> => ({ type: "inspect", id: labelId, itemId, expectedItemRevision: 1 });
const saveLabel = (): Extract<InventoryCommand, { type: "saveLabel" }> => ({ type: "saveLabel", id: labelId, itemId, expectedRevision: 0, expectedItemRevision: 1, kind: "qr", value: null });
const unknown = (value = code): InventoryCodeResolve => ({ contractVersion: "smart-inventory-1", projectId, actorId: actor, kind: "unregistered", code: value });
const resolved = (value = code): InventoryCodeResolve => { const row = itemResolution(); if (row.kind !== "item") throw new Error("Synthetic item resolution required"); return { ...row, code: value }; };
const acknowledgement = (value: InventoryCommand, id = requestId): InventoryReceipt => ({ contractVersion: "smart-inventory-1", projectId, actorId: actor, requestId: id, id: "id" in value ? value.id : value.learnerId, revision: "expectedRevision" in value ? value.expectedRevision + 1 : 1, entity: value.type === "saveLabel" || value.type === "revokeLabel" ? "label" : value.type === "inspect" ? "inspection" : value.type === "saveItem" ? "item" : "purchase", qrToken: null });

it("preserves external code identity while distinguishing reserved person and cross-project QR values", () => {
  expect(parseInventoryCode("  0000AbC  ")).toBe("0000AbC");
  expect(parseInventoryCode("é" )).not.toBe(parseInventoryCode("e\u0301"));
  expect(parseInventoryScan("https://fixture.invalid/item?code=0001", projectId, "item")).toMatchObject({ kind: "item", code: true, value: "https://fixture.invalid/item?code=0001" });
  expect(parseInventoryScan(labelQR, projectId, "item")).toMatchObject({ code: true, value: labelQR });
  expect(parseInventoryScan(encodeInventoryItemQR(projectId, itemId), projectId, "item")).toMatchObject({ kind: "item", value: itemId });
  for (const value of [encodeInventoryRecipientQR(projectId, token), `hwasun:learner:v1:${token}`, `hwasun:inventory:v1:label:${actor}:${token}`, "hwasun:unknown", "HWI1-random"]) expect(() => parseInventoryScan(value, projectId, "item")).toThrow();
  for (const value of ["\u00a00001", "0001\u2003", "a\nb", "x".repeat(513)]) expect(() => parseInventoryCode(value)).toThrow();
  expect(() => parseInventoryCode("한글", "barcode")).toThrow();
  expect(() => parseInventoryScan(code, projectId, "recipient")).toThrow();
});

it("selects repeated draft codes without inferring another unit or changing case and leading zeroes", () => {
  const lines = [{ code, quantity: "1" }, { code: "AbC", quantity: "5" }];
  expect(findInventoryDraftCode(lines, "  " + code + " ")).toBe(0);
  expect(findInventoryDraftCode(lines, "123456789")).toBe(-1);
  expect(findInventoryDraftCode(lines, "abc")).toBe(-1);
  expect(lines.map(line => line.quantity)).toEqual(["1", "5"]);
});

it("requires complete field reads and binds label/inspection relationships while retaining the old scoped reader contract", () => {
  expect(parseInventorySnapshot(snapshot(), scope)).toEqual(snapshot());
  expect(() => parseInventoryFieldSnapshot(snapshot(), scope)).toThrow();
  expect(parseInventoryFieldSnapshot(fieldSnapshot(), scope)).toEqual(fieldSnapshot());
  for (const changes of [{ labels: [{ ...fieldSnapshot().labels[0], itemId: actor }] }, { inspections: [{ itemId, lastCheckedAt: "2026-11-13" }] }, { labels: [fieldSnapshot().labels[0], fieldSnapshot().labels[0]] }, { labels: [{ ...fieldSnapshot().labels[0], kind: "qr", value: `hwasun:inventory:v1:label:${actor}:${token}` }] }]) expect(() => parseInventoryFieldSnapshot({ ...fieldSnapshot(), ...changes }, scope)).toThrow();
});

it("validates exact field commands and binds every acknowledgement to its entity, identifier and revision", () => {
  for (const value of [inspect(), saveLabel(), { type: "revokeLabel", id: labelId, expectedRevision: 3 } as const]) {
    expect(parseInventoryCommand(value)).toEqual(value);
    expect(parseInventoryReceipt(acknowledgement(value), scope, requestId, value)).toEqual(acknowledgement(value));
    expect(() => parseInventoryReceipt({ ...acknowledgement(value), entity: "movement" }, scope, requestId, value)).toThrow();
    expect(() => parseInventoryReceipt({ ...acknowledgement(value), revision: 99 }, scope, requestId, value)).toThrow();
    expect(() => parseInventoryCommand({ ...value, canAdminister: true })).toThrow();
  }
  expect(() => parseInventoryCommand({ ...inspect(), expectedItemRevision: 0 })).toThrow();
  expect(() => parseInventoryCommand({ ...saveLabel(), kind: "barcode", value: "한글" })).toThrow();
  const line = { itemId, expectedItemRevision: 0, item: item(), category: "기타", quantity: 1, unitPrice: null, code, kind: "barcode" as const };
  const batch: InventoryCommand = { type: "quickReceive", id: purchaseId, date: "2026-11-13", notes: "사용자가 검수한 합성 자료", lines: [line] };
  expect(parseInventoryCommand(batch)).toEqual(batch);
  for (const name of ["", "\t", code, "미확인 품명", "미확인 품목 · " + code]) {
    expect(() => parseInventoryCommand({ ...batch, lines: [{ ...line, item: { ...line.item, name } }] })).toThrow();
  }
  const known = { ...line, item: null, expectedItemRevision: 4 };
  expect(parseInventoryCommand({ ...batch, lines: [known] })).toMatchObject({ lines: [known] });
  const renamed = { ...known, correctedName: "흰 우유 200mL", expiresOn: "2026-12-01" };
  expect(parseInventoryCommand({ ...batch, lines: [{ ...renamed, correctedName: "  흰 우유 200mL " }] })).toMatchObject({ lines: [renamed] });
  for (const correctedName of ["", "　", code, "미확인 품목 · " + code, "a".repeat(201), null]) {
    expect(() => parseInventoryCommand({ ...batch, lines: [{ ...known, correctedName }] })).toThrow();
  }
  expect(() => parseInventoryCommand({ ...batch, lines: [{ ...line, correctedName: "겹친 이름" }] })).toThrow();
  const named = { ...line, item: { ...line.item, name: "흰 우유 200mL" }, expiresOn: "2026-12-01" };
  expect(parseInventoryCommand({ ...batch, lines: [named] })).toMatchObject({ lines: [named] });
  for (const lines of [[], [line, line], [{ ...line, quantity: 0 }], Array.from({ length: 101 }, (_, i) => ({ ...line, code: String(i) }))]) expect(() => parseInventoryCommand({ ...batch, lines })).toThrow();
});

it("separates explicit unknown codes from retired/error responses and rejects mismatched code echoes or leaked recipients", () => {
  expect(parseInventoryCodeResolve(unknown(), scope, code)).toEqual(unknown());
  expect(parseInventoryCodeResolve(resolved(), scope, code)).toEqual(resolved());
  for (const response of [{ ...unknown(), code: "123456789" }, { ...resolved(), code: "other" }, { ...resolved(), actorId: itemId }, { ...resolved(), kind: "recipient" }, unknown(labelQR), { ...resolved(), privateContact: "forbidden" }]) expect(() => parseInventoryCodeResolve(response, scope, code)).toThrow();
  expect(() => parseInventoryCodeResolve(unknown(labelQR), scope, labelQR)).toThrow();
});

function remote() {
  let active = actor;
  const getUser = vi.fn(async () => ({ data: { user: { id: active } }, error: null }));
  const getSession = vi.fn(async () => ({ data: { session: active ? { user: { id: active } } : null }, error: null }));
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> => {
    if (name === "portal_inventory_item_support_read_v1") return { data: null, error: { code: "PGRST202" } };
    return { data: name === "portal_inventory_field_read_v1" ? fieldSnapshot()
      : name === "portal_inventory_code_resolve_v1" ? unknown(args.p_code as string)
      : acknowledgement(args.p_command as InventoryCommand, args.p_request_id as string), error: null };
  });
  const client = { auth: { getUser, getSession, onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) }, rpc } as unknown as SupabaseClient;
  const repository = new SupabaseSmartInventoryRepository(client);
  return { repository, getUser, getSession, rpc, actor: (value: string) => { active = value; } };
}

it("keeps server identity checks for reads and writes, and makes one network request per scanned code", async () => {
  const f = remote();
  expect(await f.repository.read(scope)).toEqual(fieldSnapshot());
  expect(f.rpc).toHaveBeenCalledWith("portal_inventory_item_support_read_v1", { p_project_id: projectId, p_expected_actor_id: actor });
  expect(f.rpc).toHaveBeenCalledWith("portal_inventory_field_read_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true, p_include_stock_expiries: true, p_include_audit_methods: true, p_include_actor_labels: true, p_include_item_purposes: true });
  await f.repository.command(scope, requestId, inspect());
  expect(f.rpc).toHaveBeenLastCalledWith("portal_inventory_field_command_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_request_id: requestId, p_command: inspect() });
  await f.repository.command(scope, requestId, command());
  expect(f.rpc).toHaveBeenLastCalledWith("portal_inventory_command_v1", expect.any(Object));
  expect(f.getUser).toHaveBeenCalledTimes(6);
  f.getUser.mockClear(); f.rpc.mockClear();
  expect(await f.repository.lookupCode(scope, " " + code + " ")).toEqual(unknown());
  expect(f.rpc).toHaveBeenLastCalledWith("portal_inventory_code_resolve_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_code: code });
  expect(f.getSession).toHaveBeenCalledTimes(2);
  expect(f.getUser).not.toHaveBeenCalled();
  expect(f.rpc).toHaveBeenCalledOnce();
  const canonical = encodeInventoryItemQR(projectId, itemId);
  f.rpc.mockResolvedValueOnce({ data: resolved(canonical), error: null });
  expect(await f.repository.lookupCode(scope, canonical)).toEqual(resolved(canonical));
  expect(f.rpc).toHaveBeenLastCalledWith("portal_inventory_code_resolve_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_code: canonical });
  expect(f.getSession).toHaveBeenCalledTimes(4);
  expect(f.getUser).not.toHaveBeenCalled();
  expect(f.rpc).toHaveBeenCalledTimes(2);
  f.repository.dispose();
});

it("discards code lookups across session or project changes and honors server access revocation", async () => {
  const f = remote();
  f.actor("");
  await expect(f.repository.lookupCode(scope, code)).rejects.toMatchObject({ code: "access" });
  expect(f.rpc).not.toHaveBeenCalled();
  f.actor(actor);
  const gate = deferred<{ data: unknown; error: null }>();
  f.rpc.mockImplementationOnce(() => gate.promise);
  const late = f.repository.lookupCode(scope, code);
  await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledOnce());
  f.actor(itemId);
  gate.resolve({ data: unknown(), error: null });
  await expect(late).rejects.toMatchObject({ code: "access" });

  const g = remote();
  const pending = deferred<{ data: unknown; error: null }>();
  g.rpc.mockImplementationOnce(() => pending.promise);
  const oldScope = g.repository.lookupCode(scope, code);
  await vi.waitFor(() => expect(g.rpc).toHaveBeenCalledOnce());
  g.repository.invalidate();
  pending.resolve({ data: unknown(), error: null });
  await expect(oldScope).rejects.toMatchObject({ code: "access" });
  for (const denied of ["42501", "PGRST301"]) {
    g.rpc.mockResolvedValueOnce({ data: null, error: { code: denied } });
    await expect(g.repository.lookupCode(scope, code)).rejects.toMatchObject({ code: "access" });
  }
  f.repository.dispose();
  g.repository.dispose();
});

it("does not retry a missing field migration as an empty list and rejects reserved foreign codes before sending", async () => {
  const f = remote(); f.rpc.mockResolvedValueOnce({ data: snapshot(), error: null });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "unavailable" });
  const count = f.rpc.mock.calls.length;
  await expect(f.repository.lookupCode(scope, `hwasun:learner:v1:${token}`)).rejects.toMatchObject({ code: "invalid" });
  await expect(f.repository.command(scope, requestId, { ...saveLabel(), value: `hwasun:inventory:v1:label:${actor}:${token}` })).rejects.toMatchObject({ code: "invalid" });
  expect(f.rpc).toHaveBeenCalledTimes(count);
  f.repository.dispose();
});

const controllers: SmartInventoryController[] = [];
afterEach(() => { for (const controller of controllers.splice(0)) controller.disconnect(); });
function controlled() {
  const read = vi.fn(async () => fieldSnapshot());
  const commandRpc = vi.fn(async (_scope, request: string, value: InventoryCommand) => acknowledgement(value, request));
  const lookupCode = vi.fn(async (_scope, value: string) => unknown(value));
  const invalidate = vi.fn(), resolve = vi.fn(async () => itemResolution());
  const repository: InventoryRepository = { read, command: commandRpc, lookupCode, invalidate, resolve };
  const controller = new SmartInventoryController(repository, () => requestId); controllers.push(controller);
  return { controller, read, commandRpc, lookupCode, resolve };
}

it("keeps unregistered lookup usable for review but never turns a lookup error into a new item", async () => {
  const f = controlled(); f.controller.connect(scope); await f.controller.refresh();
  expect(await f.controller.lookupCode(code)).toEqual(unknown());
  expect(f.controller.state().phase).toBe("ready"); expect(f.commandRpc).not.toHaveBeenCalled();
  f.lookupCode.mockRejectedValueOnce(new InventoryCloudError("invalid", "retired code"));
  expect(await f.controller.lookupCode(code)).toBeNull();
  expect(f.controller.state().message).toBe("retired code"); expect(f.commandRpc).not.toHaveBeenCalled();
  expect(await f.controller.resolve(encodeInventoryRecipientQR(projectId, token), "item")).toBeNull();
  expect(f.lookupCode).toHaveBeenCalledTimes(2);
});

it("fences a late lookup and freezes an uncertain inspection with the original immutable retry", async () => {
  const f = controlled(); f.controller.connect(scope); await f.controller.refresh();
  const gate = deferred<InventoryCodeResolve>(); f.lookupCode.mockImplementationOnce(() => gate.promise);
  const lookup = f.controller.lookupCode(code); await vi.waitFor(() => expect(f.lookupCode).toHaveBeenCalledOnce());
  f.controller.connect({ ...scope, projectId: itemId }, false); gate.resolve(unknown()); expect(await lookup).toBeNull();
  f.controller.connect(scope); await f.controller.refresh();
  f.commandRpc.mockRejectedValueOnce(new InventoryCloudError("indeterminate", "lost inspection acknowledgement", true));
  const original = inspect(); expect(await f.controller.command(original)).toBe(false);
  if (original.type === "inspect") original.itemId = actor;
  expect(await f.controller.lookupCode(code)).toBeNull();
  expect(await f.controller.command(original, requestId)).toBe(false);
  expect(await f.controller.retry()).toBe(true);
  expect(f.commandRpc.mock.calls[1]).toEqual([scope, requestId, inspect()]);
  expect(f.controller.state().lastReceipt?.entity).toBe("inspection");
});

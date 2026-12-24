import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { SupabaseSmartInventoryRepository } from "../src/smart-inventory-repository";
import { actor, command, deferred, itemId, itemResolution, projectId, receipt, requestId, scope, snapshot } from "./smart-inventory-fixtures";

function fixture() {
  let active = actor;
  let authCallback: (event: string, session: { user: { id: string } } | null) => void = () => {};
  const unsubscribe = vi.fn();
  const getUser = vi.fn(async () => ({ data: { user: { id: active } }, error: null }));
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> => ({ data: name === "portal_inventory_field_read_v1" ? { ...snapshot(), labels: [], inspections: [] } : name === "portal_inventory_command_v1" ? receipt(args.p_command as ReturnType<typeof command>, args.p_request_id as string) : itemResolution(), error: null }));
  const channel = vi.fn();
  const client = { auth: { getUser, onAuthStateChange: (callback: typeof authCallback) => { authCallback = callback; return { data: { subscription: { unsubscribe } } }; } }, rpc, channel } as unknown as SupabaseClient;
  const repository = new SupabaseSmartInventoryRepository(client);
  return { repository, getUser, rpc, channel, unsubscribe, change: (next: string) => { active = next; authCallback(next ? "SIGNED_IN" : "SIGNED_OUT", next ? { user: { id: next } } : null); } };
}

it("verifies actor before and after scoped RPCs and accepts only their complete contracts", async () => {
  const f = fixture(); expect(await f.repository.read(scope)).toEqual({ ...snapshot(), labels: [], inspections: [] }); expect(f.getUser).toHaveBeenCalledTimes(2);
  expect(f.rpc).toHaveBeenCalledWith("portal_inventory_field_read_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true, p_include_stock_expiries: true, p_include_audit_methods: true, p_include_actor_labels: true, p_include_item_purposes: true, p_include_receiving: true, p_include_receiving_revocations: true, p_include_dispatch_batch: true, p_include_shortage_alerts: true, p_include_item_trash: true, p_include_alert_trash: true });
  expect(await f.repository.command(scope, requestId, command())).toEqual(receipt());
  expect(await f.repository.resolve(scope, "item", itemId)).toEqual(itemResolution());
  expect(f.rpc).toHaveBeenLastCalledWith("portal_inventory_resolve_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_kind: "item", p_value: itemId });
  f.repository.dispose(); expect(f.unsubscribe).toHaveBeenCalledOnce();
});

it("refuses wrong actors and invalid local authority before sending private requests", async () => {
  const f = fixture(); f.change(itemId); await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "access" }); expect(f.rpc).not.toHaveBeenCalled();
  const g = fixture(); await expect(g.repository.command(scope, requestId, { ...command(), canAdminister: true } as unknown as ReturnType<typeof command>)).rejects.toMatchObject({ code: "invalid" });
  expect(g.getUser).not.toHaveBeenCalled(); expect(g.rpc).not.toHaveBeenCalled();
});

it("clones mutation data before authentication and binds the acknowledgement to that frozen command", async () => {
  const f = fixture(), gate = deferred<{ data: { user: { id: string } }; error: null }>(); f.getUser.mockImplementationOnce(() => gate.promise);
  const input = command(), result = f.repository.command(scope, requestId, input);
  if (input.type === "saveItem") input.data.name = "changed after click";
  gate.resolve({ data: { user: { id: actor } }, error: null }); await result;
  expect(f.rpc.mock.calls[0][1].p_command).toMatchObject({ data: { name: "시험용 장갑" } });
});

it("fences late account/project results and rejects a changed actor after a successful RPC", async () => {
  const f = fixture(), gate = deferred<{ data: unknown; error: null }>(); f.rpc.mockImplementationOnce(() => gate.promise);
  const old = f.repository.read(scope).catch(error => error); await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledOnce());
  f.change(itemId); gate.resolve({ data: snapshot(), error: null }); expect(await old).toMatchObject({ code: "access" });
  const g = fixture(); g.getUser.mockResolvedValueOnce({ data: { user: { id: actor } }, error: null }).mockResolvedValueOnce({ data: { user: { id: itemId } }, error: null });
  await expect(g.repository.command(scope, requestId, command())).rejects.toMatchObject({ code: "access", mayHaveCommitted: true });
  const h = fixture(), late = deferred<{ data: unknown; error: null }>(); h.rpc.mockImplementationOnce(() => late.promise);
  const previous = h.repository.read(scope).catch(error => error); await vi.waitFor(() => expect(h.rpc).toHaveBeenCalledOnce());
  h.rpc.mockResolvedValueOnce({ data: { ...snapshot(), labels: [], inspections: [], projectId: itemId, operations: { ...snapshot().operations, projectId: itemId } }, error: null });
  await h.repository.read({ ...scope, projectId: itemId }); late.resolve({ data: snapshot(), error: null }); expect(await previous).toMatchObject({ code: "access" });
});

it("distinguishes known rejection from missing or malformed mutation acknowledgements", async () => {
  const f = fixture(); f.rpc.mockRejectedValueOnce(new Error("connection closed")); await expect(f.repository.command(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
  for (const response of [null, { ...receipt(), revision: 99 }, { ...receipt(), actorId: itemId }]) { f.rpc.mockResolvedValueOnce({ data: response, error: null }); await expect(f.repository.command(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true }); }
  for (const [code, expected] of [["40001", "conflict"], ["23514", "invalid"], ["42501", "access"]]) { f.rpc.mockResolvedValueOnce({ data: null, error: { code, message: "private server detail" } }); await expect(f.repository.command(scope, requestId, command())).rejects.toMatchObject({ code: expected, mayHaveCommitted: false }); }
  f.rpc.mockResolvedValueOnce({ data: { ...snapshot(), privatePayload: [] }, error: null }); await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "unavailable" });
});

it("reads by request without opening a realtime channel and still fences disposed or switched identities", async () => {
  const f = fixture();
  await f.repository.read(scope);
  expect(f.channel).not.toHaveBeenCalled();
  f.change(itemId); await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "access" });
  f.repository.dispose(); await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "access" });
  expect(f.unsubscribe).toHaveBeenCalledOnce();
});

it("uses the old read only when the catalog overload is missing and binds catalog writes to field receipts", async () => {
  const f = fixture();
  for (let version = 0; version < 13; version++) f.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
  expect(await f.repository.read(scope)).not.toHaveProperty("groups");
  expect(f.rpc.mock.calls[0][1]).toHaveProperty("p_include_alert_trash", true);
  expect(f.rpc.mock.calls[1][1]).not.toHaveProperty("p_include_alert_trash");
  expect(f.rpc.mock.calls[1][1]).toHaveProperty("p_include_item_trash", true);
  expect(f.rpc.mock.calls[2][1]).not.toHaveProperty("p_include_item_trash");
  expect(f.rpc.mock.calls[2][1]).toHaveProperty("p_include_shortage_alerts", true);
  expect(f.rpc.mock.calls[3][1]).not.toHaveProperty("p_include_shortage_alerts");
  expect(f.rpc.mock.calls[3][1]).toHaveProperty("p_include_dispatch_batch", true);
  expect(f.rpc.mock.calls[4][1]).not.toHaveProperty("p_include_dispatch_batch");
  expect(f.rpc.mock.calls[4][1]).toHaveProperty("p_include_receiving_revocations", true);
  expect(f.rpc.mock.calls[5][1]).not.toHaveProperty("p_include_receiving_revocations");
  expect(f.rpc.mock.calls[5][1]).toHaveProperty("p_include_receiving", true);
  expect(f.rpc.mock.calls[6][1]).not.toHaveProperty("p_include_receiving");
  expect(f.rpc).toHaveBeenNthCalledWith(11, "portal_inventory_field_read_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true });
  expect(f.rpc).toHaveBeenNthCalledWith(12, "portal_inventory_field_read_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_include_catalog: true, p_include_closed_orders: true });
  expect(f.rpc).toHaveBeenNthCalledWith(13, "portal_inventory_field_read_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_include_catalog: true });
  expect(f.rpc).toHaveBeenNthCalledWith(14, "portal_inventory_field_read_v1", { p_project_id: projectId, p_expected_actor_id: actor });
  f.rpc.mockClear();
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "access" });
  expect(f.rpc).toHaveBeenCalledOnce();
  const create = { type: "createGroup" as const, id: itemId, kind: "location" as const, value: "수납함", expectedInventoryRevision: 0 };
  f.rpc.mockResolvedValueOnce({ data: { ...receipt(), id: itemId, entity: "group" }, error: null });
  expect(await f.repository.command(scope, requestId, create)).toMatchObject({ id: itemId, entity: "group" });
  expect(f.rpc).toHaveBeenLastCalledWith("portal_inventory_field_command_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_request_id: requestId, p_command: create });
  f.repository.dispose();
});

it.each([
  ["23514", "inventory order receipt exceeds ordered quantity", "invalid", "발주 잔량을 초과"],
  ["23514", "inventory order packaging or unit mismatch", "invalid", "포장 규격"],
  ["40001", "inventory order is not current and sealed", "conflict", "발주 상태가 변경"],
  ["40001", "order receipt balance changed", "conflict", "최신 잔량"],
  ["40001", "close the outstanding order first", "conflict", "잔량을 종결한 뒤 새 발주"],
  ["40001", "order no longer current", "conflict", "현재 발주"],
  ["40001", "inventory order receipt exceeds ordered quantity", "conflict", "다른 작업자"],
  ["23514", "inventory order receipt exceeds ordered quantity: PRIVATE", "invalid", "입력값·보유 수량"],
])("renders a safe inventory order message for %s %s", async (code, message, expectedCode, expectedText) => {
  const f = fixture();
  f.rpc.mockResolvedValueOnce({ data: null, error: { code, message } });
  await expect(f.repository.command(scope, requestId, command())).rejects.toMatchObject({
    code: expectedCode, mayHaveCommitted: false, message: expect.stringContaining(expectedText),
  });
});

it("sends dated edits only to the expiry RPC, binds the revision, and never retries an edit as an undated write", async () => {
  const f = fixture();
  const edit = { type: "saveStockExpiry" as const, id: itemId, expectedInventoryRevision: 8, purchaseId: null, lineIndex: null, expiresOn: null };
  f.rpc.mockResolvedValueOnce({ data: { ...receipt(), entity: "item", revision: 9 }, error: null });
  expect(await f.repository.command(scope, requestId, edit)).toMatchObject({ id: itemId, revision: 9 });
  expect(f.rpc).toHaveBeenCalledWith("portal_inventory_expiry_command_v1", { p_project_id: projectId, p_expected_actor_id: actor, p_request_id: requestId, p_command: edit });
  f.rpc.mockClear();
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
  await expect(f.repository.command(scope, requestId, { ...edit, expiresOn: "2027-01-01" })).rejects.toThrow();
  expect(f.rpc).toHaveBeenCalledOnce();
});

it("resolves a dispatch reference only when the response is bound to the current project, actor and request", async () => {
  const f = fixture();
  const response = {projectId, actorId: actor, requestId, movementId: itemId};
  f.rpc.mockResolvedValueOnce({data:response,error:null});
  await expect(f.repository.lookupDispatch(scope, requestId)).resolves.toEqual({requestId,movementId:itemId});
  expect(f.rpc).toHaveBeenLastCalledWith("portal_inventory_dispatch_lookup_v1",{p_project_id:projectId,p_expected_actor_id:actor,p_request_id:requestId});
  for (const mismatch of [{projectId:itemId}, {actorId:itemId}, {requestId:itemId}, {movementId:"invalid"}, {receipt:{}}]) {
    f.rpc.mockResolvedValueOnce({data:{...response,...mismatch},error:null});
    await expect(f.repository.lookupDispatch(scope, requestId)).rejects.toMatchObject({code:"unavailable"});
  }
  f.rpc.mockResolvedValueOnce({data:{...response,movementId:null},error:null});
  await expect(f.repository.lookupDispatch(scope, requestId)).resolves.toEqual({requestId,movementId:null});
});

it("sends purpose operations to their revision-guarded endpoint and never falls back to legacy writes", async () => {
  const f = fixture();
  const id = itemId, expectedInventoryRevision = 8;
  const cases = [
    [{ type: "createPurposeGroup", id, expectedInventoryRevision, name: "공예 활동" }, "group"],
    [{ type: "assignItemPurpose", id, expectedInventoryRevision, purposeId: null, itemIds: [itemId] }, "bulkMove"],
    [{ type: "formalizeQuickItem", id, expectedInventoryRevision }, "item"],
  ] as const;
  for (const [command, entity] of cases) {
    const value = command.type === "assignItemPurpose" ? { ...command, itemIds: [...command.itemIds] } : command;
    f.rpc.mockResolvedValueOnce({ data: { ...receipt(), id, entity, revision: 9 }, error: null });
    await expect(f.repository.command(scope, requestId, value)).resolves.toMatchObject({ id, entity, revision: 9 });
    expect(f.rpc).toHaveBeenLastCalledWith("portal_inventory_purpose_command_v1", {
      p_project_id: projectId, p_expected_actor_id: actor, p_request_id: requestId, p_command: command,
    });
  }
  f.rpc.mockClear();
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
  await expect(f.repository.command(scope, requestId, cases[2][0])).rejects.toThrow();
  expect(f.rpc).toHaveBeenCalledOnce();
});

it("opts in to batch dispatch and verifies the ordered receipt of all movements", async () => {
  const f = fixture();
  f.rpc.mockResolvedValueOnce({ data: { ...snapshot(), labels: [], inspections: [], dispatchBatch: true }, error: null });
  await expect(f.repository.read(scope)).resolves.toMatchObject({ dispatchBatch: true });
  const batch = {
    type: "dispatchBatch" as const, id: itemId, date: "2026-11-12", reason: "물품 대장 시험 배부",
    lines: [
      { id: "a8000000-0000-4000-8000-000000000001", itemId, expectedItemRevision: 1, recipientId: "a5000000-0000-4000-8000-000000000001", quantity: 2 },
      { id: "a8000000-0000-4000-8000-000000000002", itemId, expectedItemRevision: 1, recipientId: "a5000000-0000-4000-8000-000000000002", quantity: 1 },
    ],
  };
  const movementIds = batch.lines.map(line => line.id);
  const acknowledgement = { ...receipt(), entity: "dispatchBatch", id: batch.id, movementIds };
  f.rpc.mockResolvedValueOnce({ data: acknowledgement, error: null });
  await expect(f.repository.command(scope, requestId, batch)).resolves.toEqual(acknowledgement);
  expect(f.rpc).toHaveBeenLastCalledWith("portal_inventory_dispatch_batch_command_v1", {
    p_project_id: projectId, p_expected_actor_id: actor, p_request_id: requestId, p_command: batch,
  });
  f.rpc.mockResolvedValueOnce({ data: { ...acknowledgement, movementIds: [...movementIds].reverse() }, error: null });
  await expect(f.repository.command(scope, requestId, batch)).rejects.toMatchObject({ code: "indeterminate" });
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", details: "inventory dispatch batch line 2" } });
  await expect(f.repository.command(scope, requestId, batch)).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("배부 2번째 행") });
  f.rpc.mockClear();
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
  await expect(f.repository.command(scope, requestId, batch)).rejects.toThrow();
  expect(f.rpc).toHaveBeenCalledOnce();
});

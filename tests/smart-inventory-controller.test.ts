import { afterEach, expect, it, vi } from "vitest";
import { SmartInventoryController } from "../src/smart-inventory-controller";
import { encodeInventoryItemQR, encodeInventoryRecipientQR } from "../src/smart-inventory-model";
import { InventoryCloudError } from "../src/smart-inventory-repository";
import type { InventoryCommand, InventoryRepository, InventorySnapshot } from "../src/smart-inventory-types";
import { actor, command, deferred, dispatch, itemId, itemResolution, learnerId, movementId, projectId, purchaseId, receipt, requestId, scope, snapshot, token, itemRecord } from "./smart-inventory-fixtures";

const controllers: SmartInventoryController[] = [];
afterEach(() => { for (const controller of controllers.splice(0)) controller.disconnect(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function fixture(sensitive = false) {
  const read = vi.fn(async () => snapshot());
  const commandRpc = vi.fn(async (_scope, request: string, value: InventoryCommand) => receipt(value, request));
  const resolve = vi.fn(async () => itemResolution());
  const invalidate = vi.fn();
  const repository: InventoryRepository = { read, command: commandRpc, resolve, invalidate };
  const newId = vi.fn(() => requestId), controller = new SmartInventoryController(repository, newId, () => sensitive); controllers.push(controller);
  return { controller, read, commandRpc, resolve, invalidate, newId };
}
async function ready(f: ReturnType<typeof fixture>) { f.controller.connect(scope); await f.controller.refresh(); expect(f.controller.state().phase).toBe("ready"); }

it("single-flights scoped loads, clones public state and defers reads until the inventory route needs them", async () => {
  const f = fixture(), gate = deferred<InventorySnapshot>(); f.read.mockImplementationOnce(() => gate.promise);
  f.controller.connect(scope, false); expect(f.read).not.toHaveBeenCalled();
  f.controller.connect(scope); const a = f.controller.refresh(), b = f.controller.refresh(); expect(a).toBe(b);
  gate.resolve(snapshot()); expect(await a).toBe(true); expect(f.read).toHaveBeenCalledOnce();
  const value = f.controller.state(); value.snapshot!.permissions.write = false; expect(f.controller.state().snapshot!.permissions.write).toBe(true);
});

it("shares only the owned immutable ledger view until the next verified read", async () => {
  const f = fixture(), response = snapshot();
  f.read.mockResolvedValue(response);
  await ready(f);
  const first = f.controller.readViewState().snapshot!;
  expect(f.controller.readViewState().snapshot).toBe(first);
  expect(first).not.toBe(response);
  expect(Object.isFrozen(first.operations.items)).toBe(true);
  expect(() => { first.permissions.write = false; }).toThrow(TypeError);

  response.permissions.write = false;
  expect(first.permissions.write).toBe(true);
  const editablePublicCopy = f.controller.state();
  editablePublicCopy.snapshot!.permissions.recipients = false;
  expect(f.controller.readViewState().snapshot!.permissions.recipients).toBe(true);
  await f.controller.refresh();
  expect(f.controller.readViewState().snapshot).not.toBe(first);
  expect(f.controller.readViewState().snapshot!.permissions.write).toBe(false);
  expect(first.permissions.write).toBe(true);

  f.read.mockRejectedValueOnce(new InventoryCloudError("access", "denied"));
  await f.controller.refresh();
  expect(f.controller.readViewState()).toMatchObject({ phase: "denied", snapshot: null });
});

it("enforces receipt revocation for a general writer while permitting existing item edits and dispatch", async () => {
  const f = fixture();
  const result = snapshot();
  result.permissions.receive = false;
  f.read.mockResolvedValue(result);
  await ready(f);
  const newItem = command() as Extract<InventoryCommand, { type: "saveItem" }>;
  const receive: InventoryCommand = { type: "receive", id: purchaseId, date: "2026-12-11", vendor: "", documentType: "manual",
    evidenceId: null, reference: "", notes: "", lines: [{ itemId, expectedItemRevision: 0, item: newItem.data, category: "", quantity: 1, unitPrice: null }] };
  expect(await f.controller.command(receive)).toBe(false);
  expect(await f.controller.command(newItem)).toBe(false);
  expect(f.commandRpc).not.toHaveBeenCalled();
  expect(await f.controller.command({ ...newItem, expectedRevision: 1 })).toBe(true);
  expect(await f.controller.command(dispatch())).toBe(true);
  expect(f.commandRpc).toHaveBeenCalledTimes(2);
});

  it("blocks alert changes without shared alert support and refuses to restore expired alerts from a stale tab", async () => {
  const f = fixture(), state = snapshot();
  state.operations.items.push(itemRecord());
  f.read.mockResolvedValue(state);
  await ready(f);
  const remove = { type: "setShortageAlert" as const, id: itemId, excluded: true, expectedInventoryRevision: state.revision };
  expect(await f.controller.command(remove)).toBe(false);
  state.shortageAlertExclusions = [itemId];
  state.shortageAlertTrash = [{ itemId, expiresAt: new Date(Date.now() - 1000).toISOString() }];
  await f.controller.refresh();
  expect(await f.controller.command({ ...remove, excluded: false })).toBe(false);
  expect(f.commandRpc).not.toHaveBeenCalled();
  state.shortageAlertTrash = [{ itemId, expiresAt: new Date(Date.now() + 3600000).toISOString() }];
  await f.controller.refresh();
  expect(await f.controller.command({ ...remove, excluded: false })).toBe(true);
  expect(f.commandRpc).toHaveBeenCalledOnce();
});

it("gates ledger dispatch on server support and recipient access, retrying only the original batch", async () => {
  const f = fixture();
  const batch: InventoryCommand = {
    type: "dispatchBatch", id: purchaseId, date: "2026-12-14", reason: "대장 배부",
    lines: [{ id: movementId, itemId, expectedItemRevision: 1, recipientId: learnerId, quantity: 1 }],
  };
  await ready(f);
  expect(await f.controller.command(batch)).toBe(false);
  const result: InventorySnapshot = { ...snapshot(), dispatchBatch: true };
  result.permissions.recipients = false;
  f.read.mockResolvedValue(result);
  await f.controller.refresh();
  expect(await f.controller.command(batch)).toBe(false);
  expect(f.commandRpc).not.toHaveBeenCalled();
  result.permissions.recipients = true;
  result.permissions.receive = false;
  await f.controller.refresh();
  f.commandRpc.mockRejectedValueOnce(new InventoryCloudError("indeterminate", "uncertain", true));
  f.commandRpc.mockResolvedValueOnce({...receipt(batch),entity:"dispatchBatch",movementIds:[movementId]});
  expect(await f.controller.command(batch,requestId)).toBe(false);
  batch.lines[0].quantity = 2;
  expect(await f.controller.command(batch,requestId)).toBe(false);
  expect(f.commandRpc).toHaveBeenCalledOnce();
  expect(await f.controller.retry()).toBe(true);
  expect(f.commandRpc.mock.calls[1]).toEqual([scope,requestId,{...batch,lines:[{...batch.lines[0],quantity:1}]}]);
  expect(f.controller.state().lastReceipt).toMatchObject({entity:"dispatchBatch",movementIds:[movementId]});
});

it("freezes an uncertain two-scan dispatch and retries the exact request without generating another UUID", async () => {
  const f = fixture(); await ready(f); f.commandRpc.mockRejectedValueOnce(new InventoryCloudError("indeterminate", "uncertain", true));
  const original = dispatch(); expect(await f.controller.command(original)).toBe(false);
  if (original.type === "dispatch") original.quantity = 99;
  expect(f.controller.state()).toMatchObject({ phase: "unavailable", snapshot: null, mutationOutcome: "uncertain", pendingRequestId: requestId });
  expect(await f.controller.command(original, requestId)).toBe(false);
  expect(await f.controller.command({ ...dispatch(), canAdminister: true } as unknown as InventoryCommand, requestId)).toBe(false);
  expect(await f.controller.command(dispatch(), actor)).toBe(false);
  expect(await f.controller.resolve(encodeInventoryItemQR(projectId, itemId))).toBeNull();
  expect(f.commandRpc).toHaveBeenCalledOnce(); expect(f.newId).toHaveBeenCalledOnce();
  expect(await f.controller.retry()).toBe(true);
  expect(f.commandRpc.mock.calls[1]).toEqual([scope, requestId, dispatch()]); expect(f.newId).toHaveBeenCalledOnce();
  expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "saved", pendingRequestId: null, lastReceipt: { requestId } });
  expect(f.controller.hasPendingWork).toBe(false);
});

it("keeps a confirmed mutation saved if the subsequent reload fails and clears pending after known rejection", async () => {
  const f = fixture(); await ready(f); f.read.mockRejectedValueOnce(new InventoryCloudError("unavailable", "offline"));
  expect(await f.controller.command(command(), requestId)).toBe(true);
  expect(f.controller.state()).toMatchObject({ phase: "unavailable", snapshot: null, mutationOutcome: "saved", pendingRequestId: null, lastReceipt: { requestId } });
  expect(f.controller.hasPendingWork).toBe(false);
  await f.controller.refresh(); f.commandRpc.mockRejectedValueOnce(new InventoryCloudError("conflict", "compare revisions"));
  expect(await f.controller.command(command(), requestId)).toBe(false);
  expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "conflict", pendingRequestId: null }); expect(f.controller.hasPendingWork).toBe(false);
});

it("suspends private data without resuming on focus, preserves the frozen request, and reconnects the same verified scope", async () => {
  const windowTarget = new EventTarget(); vi.stubGlobal("window", windowTarget);
  const f = fixture(true); await ready(f); f.commandRpc.mockRejectedValueOnce(new InventoryCloudError("indeterminate", "uncertain", true));
  await f.controller.command(dispatch(), requestId); f.controller.suspend();
  expect(f.controller.state()).toMatchObject({ phase: "loading", snapshot: null, lastReceipt: null, pendingRequestId: requestId });
  const count = f.read.mock.calls.length; windowTarget.dispatchEvent(new Event("focus")); await Promise.resolve(); expect(f.read).toHaveBeenCalledTimes(count);
  f.controller.connect(scope); await f.controller.refresh(); expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "uncertain", pendingRequestId: requestId });
  expect(await f.controller.retry()).toBe(true);
});

it("discards private rows and frozen operations on denial or scope change and fences late responses", async () => {
  const f = fixture(true); await ready(f); f.commandRpc.mockRejectedValueOnce(new InventoryCloudError("access", "denied"));
  await f.controller.command(dispatch(), requestId); expect(f.controller.state()).toMatchObject({ phase: "denied", snapshot: null, lastReceipt: null, pendingRequestId: null }); expect(f.controller.hasPendingWork).toBe(false);
  await ready(f); const gate = deferred<InventorySnapshot>(); f.read.mockImplementationOnce(() => gate.promise);
  const load = f.controller.refresh(); f.controller.disconnect(); gate.resolve(snapshot()); expect(await load).toBe(false); expect(f.controller.state().phase).toBe("disconnected");
  await ready(f); const ack = deferred<ReturnType<typeof receipt>>(); f.commandRpc.mockImplementationOnce(() => ack.promise);
  const save = f.controller.command(dispatch(), requestId); f.controller.connect({ ...scope, projectId: itemId }, false); ack.resolve(receipt(dispatch())); expect(await save).toBe(false);
  expect(f.controller.state()).toMatchObject({ phase: "loading", snapshot: null, pendingRequestId: null, lastReceipt: null });
});

it("requires read/write/recipient authority and correct scan order before calling the repository", async () => {
  const f = fixture(); const restricted = snapshot(); restricted.permissions.write = false; restricted.permissions.recipients = false; f.read.mockResolvedValueOnce(restricted); await ready(f);
  expect(await f.controller.command(dispatch(), requestId)).toBe(false); expect(f.commandRpc).not.toHaveBeenCalled();
  expect(await f.controller.resolve(encodeInventoryRecipientQR(projectId, token), "item")).toBeNull();
  expect(await f.controller.resolve(encodeInventoryRecipientQR(projectId, token), "recipient")).toBeNull(); expect(f.resolve).not.toHaveBeenCalled();
  expect(await f.controller.resolve(encodeInventoryItemQR(projectId, itemId), "item")).toEqual(itemResolution()); expect(f.resolve).toHaveBeenCalledWith(scope, "item", itemId);
});

it("reads once on entry, never polls or subscribes, and rechecks once when returning after fifteen minutes", async () => {
  vi.useFakeTimers();
  const windowTarget = new EventTarget(), documentTarget = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("window", windowTarget); vi.stubGlobal("document", documentTarget);
  const f = fixture(); await ready(f);
  const first = f.controller.state().lastCheckedAt;
  await vi.advanceTimersByTimeAsync(14 * 60_000); windowTarget.dispatchEvent(new Event("focus"));
  expect(f.read).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5 * 60_000); expect(f.read).toHaveBeenCalledTimes(1);
  windowTarget.dispatchEvent(new Event("focus")); documentTarget.dispatchEvent(new Event("visibilitychange"));
  expect(f.read).toHaveBeenCalledTimes(2); await vi.advanceTimersByTimeAsync(0);
  expect(f.controller.state().lastCheckedAt).toBeGreaterThan(first!);
  windowTarget.dispatchEvent(new Event("focus")); expect(f.read).toHaveBeenCalledTimes(2);
  documentTarget.visibilityState = "hidden";
  await vi.advanceTimersByTimeAsync(60 * 60_000); windowTarget.dispatchEvent(new Event("online")); expect(f.read).toHaveBeenCalledTimes(2);
  documentTarget.visibilityState = "visible"; documentTarget.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0); expect(f.read).toHaveBeenCalledTimes(3);
  windowTarget.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(0); expect(f.read).toHaveBeenCalledTimes(4);
  f.controller.pause(); windowTarget.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(f.read).toHaveBeenCalledTimes(4);
  f.controller.resume(); await f.controller.refresh(); expect(f.read).toHaveBeenCalledTimes(5);
});

it("checks sensitive access on return, coalesces focus during a save with the post-commit read and clears on denial", async () => {
  const browser = new EventTarget(); vi.stubGlobal("window", browser);
  const f = fixture(true); await ready(f); const gate = deferred<ReturnType<typeof receipt>>(); f.commandRpc.mockImplementationOnce(() => gate.promise);
  const save = f.controller.command(command(), requestId);
  browser.dispatchEvent(new Event("focus")); browser.dispatchEvent(new Event("focus")); expect(f.read).toHaveBeenCalledTimes(1);
  gate.resolve(receipt()); expect(await save).toBe(true); expect(f.read).toHaveBeenCalledTimes(2);
  f.read.mockRejectedValueOnce(new InventoryCloudError("access", "denied")); browser.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(f.controller.state()).toMatchObject({ phase: "denied", snapshot: null, lastCheckedAt: null }));
  browser.dispatchEvent(new Event("online")); expect(f.read).toHaveBeenCalledTimes(3);
});

it("blocks catalog writes against a legacy snapshot and retries a supported bulk move with the original versions and targets", async () => {
  const f = fixture(), move = { type: "moveItems" as const, id: itemId, kind: "location" as const, value: "수납함", expectedInventoryRevision: 0, items: [{ itemId, expectedItemRevision: 1 }] };
  await ready(f);
  expect(await f.controller.command(move)).toBe(false);
  expect(f.commandRpc).not.toHaveBeenCalled();
  const upgraded = { ...snapshot(), groups: [], quarterlyAudits: [], itemRegistrations: [{ itemId, registeredAt: null }] };
  upgraded.operations.items = [itemRecord()];
  f.read.mockResolvedValue(upgraded);
  await f.controller.refresh();
  expect(await f.controller.command({ type: "quarterAudit", id: itemId, itemId, expectedItemRevision: 1, expectedInventoryRevision: 0,
    year: 2026, quarter: 4, countedQuantity: 0, bookQuantity: 0, location: "", reason: "" })).toBe(false);
  expect(f.commandRpc).not.toHaveBeenCalled();
  f.commandRpc.mockRejectedValueOnce(new InventoryCloudError("indeterminate", "원장 응답 미확인", true));
  const original = structuredClone(move);
  expect(await f.controller.command(move, requestId)).toBe(false);
  move.items[0].expectedItemRevision++;
  expect(await f.controller.command(move, requestId)).toBe(false);
  expect(await f.controller.retry()).toBe(true);
  expect(f.commandRpc.mock.calls).toEqual([[scope, requestId, original], [scope, requestId, original]]);
});

it("requires advertised corrections, the same receipt revision and current recipient access before amending an issue",async()=>{
  const f=fixture();
  const txId="a8000000-0000-4000-8000-000000000001", newRecipient="a5000000-0000-4000-8000-000000000001";
  const view=snapshot();
  const movement={id:txId,revision:1,updatedAt:"2026-11-12T08:00:00Z",updatedBy:actor,
    data:{date:"2026-11-12",itemId,learnerId:newRecipient,kind:"issue" as const,quantity:1,reason:"합성 배부"}};
  view.operations.movements=[movement];
  view.transactions=[{entity:"movement",record:movement,voided:false}];
  f.read.mockImplementation(async()=>structuredClone(view));
  await ready(f);
  const edit: InventoryCommand={type:"correctTransactionLine",entity:"movement",id:txId,itemId,lineIndex:null,learnerId:newRecipient,
    expectedRevision:1,quantity:2,reason:"배부 수량 확인"};
  expect(await f.controller.command(edit)).toBe(false);
  view.lineCorrections=true;
  view.permissions.recipients=false;
  await f.controller.refresh();
  expect(await f.controller.command(edit)).toBe(false);
  view.permissions.recipients=true;
  await f.controller.refresh();
  expect(await f.controller.command({...edit,expectedRevision:2})).toBe(false);
  expect(await f.controller.command({...edit,learnerId:null})).toBe(false);
  expect(f.commandRpc).not.toHaveBeenCalled();
  expect(await f.controller.command(edit)).toBe(true);
  expect(f.commandRpc).toHaveBeenCalledTimes(1);
});

it("blocks purpose writes on legacy projections and preserves the exact selection when retrying", async () => {
  const f = fixture();
  await ready(f);
  const assign = { type: "assignItemPurpose" as const, id: requestId, expectedInventoryRevision: 0, purposeId: null, itemIds: [itemId] };
  expect(await f.controller.command(assign)).toBe(false);
  expect(f.commandRpc).not.toHaveBeenCalled();
  f.read.mockResolvedValue({ ...snapshot(), purposeGroups: [], itemPurposes: [] });
  await f.controller.refresh();
  f.commandRpc.mockRejectedValueOnce(new InventoryCloudError("indeterminate", "응답 미확인", true));
  expect(await f.controller.command(assign, requestId)).toBe(false);
  const original = structuredClone(assign);
  assign.itemIds.length = 0;
  expect(await f.controller.retry()).toBe(true);
  expect(f.commandRpc).toHaveBeenLastCalledWith(scope, requestId, original);
});

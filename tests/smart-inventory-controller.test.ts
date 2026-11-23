import { afterEach, expect, it, vi } from "vitest";
import { SmartInventoryController } from "../src/smart-inventory-controller";
import { encodeInventoryItemQR, encodeInventoryRecipientQR } from "../src/smart-inventory-model";
import { InventoryCloudError } from "../src/smart-inventory-repository";
import type { InventoryLiveStatus } from "../src/smart-inventory-repository";
import type { InventoryCommand, InventoryRepository, InventorySnapshot } from "../src/smart-inventory-types";
import { actor, command, deferred, dispatch, itemId, itemResolution, projectId, receipt, requestId, scope, snapshot, token, itemRecord } from "./smart-inventory-fixtures";

const controllers: SmartInventoryController[] = [];
afterEach(() => { for (const controller of controllers.splice(0)) controller.disconnect(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function fixture(watch = false) {
  let changed: () => void = () => {}, status: (state: InventoryLiveStatus) => void = () => {};
  const read = vi.fn(async () => snapshot());
  const commandRpc = vi.fn(async (_scope, request: string, value: InventoryCommand) => receipt(value, request));
  const resolve = vi.fn(async () => itemResolution());
  const invalidate = vi.fn(), stop = vi.fn();
  const subscribe = vi.fn((_scope, onChange, onStatus) => { changed = onChange; status = onStatus; return stop; });
  const repository: InventoryRepository = { read, command: commandRpc, resolve, invalidate, ...(watch ? { subscribe } : {}) };
  const newId = vi.fn(() => requestId), controller = new SmartInventoryController(repository, newId, { pollIntervalMs: 5000 }); controllers.push(controller);
  return { controller, read, commandRpc, resolve, invalidate, stop, subscribe, changed: () => changed(), status: (next: InventoryLiveStatus) => status(next), newId };
}
async function ready(f: ReturnType<typeof fixture>) { f.controller.connect(scope); await f.controller.refresh(); expect(f.controller.state().phase).toBe("ready"); }

it("single-flights scoped loads, clones public state and defers reads until the inventory route needs them", async () => {
  const f = fixture(), gate = deferred<InventorySnapshot>(); f.read.mockImplementationOnce(() => gate.promise);
  f.controller.connect(scope, false); expect(f.read).not.toHaveBeenCalled();
  f.controller.connect(scope); const a = f.controller.refresh(), b = f.controller.refresh(); expect(a).toBe(b);
  gate.resolve(snapshot()); expect(await a).toBe(true); expect(f.read).toHaveBeenCalledOnce();
  const value = f.controller.state(); value.snapshot!.permissions.write = false; expect(f.controller.state().snapshot!.permissions.write).toBe(true);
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

it("uses realtime only as an invalidation, falls back to bounded polling and cleans up on navigation or visibility", async () => {
  vi.useFakeTimers(); const windowTarget = new EventTarget(), documentTarget = Object.assign(new EventTarget(), { visibilityState: "visible" }); vi.stubGlobal("window", windowTarget); vi.stubGlobal("document", documentTarget);
  const f = fixture(true); await ready(f); expect(f.controller.state().live).toBe("connecting");
  f.status("live"); expect(f.controller.state().live).toBe("live"); f.changed(); await f.controller.refresh(); expect(f.read).toHaveBeenCalledTimes(2);
  f.status("polling"); await vi.advanceTimersByTimeAsync(5000); expect(f.read).toHaveBeenCalledTimes(3); expect(f.controller.state().live).toBe("polling");
  f.controller.pause(); expect(f.stop).toHaveBeenCalledOnce(); const count = f.read.mock.calls.length;
  windowTarget.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(15000); expect(f.read).toHaveBeenCalledTimes(count);
  f.controller.resume(); await f.controller.refresh(); expect(f.subscribe).toHaveBeenCalledTimes(2);
  documentTarget.visibilityState = "hidden"; documentTarget.dispatchEvent(new Event("visibilitychange")); expect(f.stop).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(10000); expect(f.read).toHaveBeenCalledTimes(count + 1);
  documentTarget.visibilityState = "visible"; documentTarget.dispatchEvent(new Event("visibilitychange")); await f.controller.refresh(); expect(f.subscribe).toHaveBeenCalledTimes(3); expect(f.read).toHaveBeenCalledTimes(count + 2);
});

it("coalesces revision events arriving while a mutation is in flight", async () => {
  const f = fixture(true); await ready(f); const gate = deferred<ReturnType<typeof receipt>>(); f.commandRpc.mockImplementationOnce(() => gate.promise);
  const save = f.controller.command(command(), requestId); f.changed(); f.changed(); expect(f.read).toHaveBeenCalledOnce();
  gate.resolve(receipt()); expect(await save).toBe(true); await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(3));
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

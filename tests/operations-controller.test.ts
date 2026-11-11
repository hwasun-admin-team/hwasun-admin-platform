import { expect, it, vi } from "vitest";
import { OperationsController } from "../src/operations-controller";
import { OpsCloudError, type OperationsRepository } from "../src/operations-repository";
import type { OpsCommand, OpsSnapshot } from "../src/operations-types";
const actor = "91000000-0000-4000-8000-000000000001", projectId = "92000000-0000-4000-8000-000000000001", id = "93000000-0000-4000-8000-000000000001", requestId = "94000000-0000-4000-8000-000000000001";
const scope = { userId: actor, projectId };
const snapshot = (): OpsSnapshot => ({ contractVersion: "operations-ledger-1", projectId, role: "operator", programs: [], learners: [], enrollments: [], items: [], purchases: [], movements: [] });
const command = (): OpsCommand => ({ type: "save", entity: "item", id, expectedRevision: 0, data: { name: "합성 시험 물품", spec: "", unit: "개", kind: "consumable", location: "", minimumQuantity: 0, active: true, notes: "" } });
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { resolve, promise }; };
function fixture() {
 const read = vi.fn(async () => snapshot());
 const execute = vi.fn(async (_scope, request, value) => ({ contractVersion: "operations-ledger-1" as const, requestId: request, id: value.id, revision: value.expectedRevision + 1, importedCount: 0 }));
 const invalidate = vi.fn();
 const controller = new OperationsController({ read, execute, invalidate } as OperationsRepository, () => requestId);
 return { controller, read, execute, invalidate };
}
async function ready(f: ReturnType<typeof fixture>) { f.controller.connect(scope); await f.controller.refresh(); expect(f.controller.state().phase).toBe("ready"); }
it("subscribes once and shares a single flight; state snapshots cannot be externally mutated", async () => {
 const f = fixture(), gate = deferred<OpsSnapshot>(); f.read.mockImplementationOnce(() => gate.promise);
 const listener = vi.fn(), unsubscribe = f.controller.subscribe(listener);
 f.controller.connect(scope); const a = f.controller.refresh(), b = f.controller.refresh(); expect(a).toBe(b);
 gate.resolve(snapshot()); expect(await a).toBe(true); expect(f.read).toHaveBeenCalledTimes(1);
 const state = f.controller.state(); state.message = "mutated"; expect(f.controller.state().message).not.toBe("mutated");
 unsubscribe(); const calls = listener.mock.calls.length; f.controller.disconnect(); expect(listener).toHaveBeenCalledTimes(calls);
});
it("stores rows only after server acknowledgement and fresh read, not from optimistic local commands", async () => {
 const f = fixture(); await ready(f);
 expect(await f.controller.execute(command(), requestId)).toBe(true);
 expect(f.execute).toHaveBeenCalledWith(scope, requestId, command()); expect(f.read).toHaveBeenCalledTimes(2);
 expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "saved", snapshot: { items: [] } });
});
it("uncertain retries preserve exact identity and reject both changed and malformed replacement commands", async () => {
 const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new OpsCloudError("indeterminate", "uncertain", true));
 expect(await f.controller.execute(command(), requestId)).toBe(false);
 expect(f.controller.state()).toMatchObject({ mutationOutcome: "uncertain", pendingRequestId: requestId, phase: "unavailable", snapshot: null });
 const changed = command(); if (changed.type === "save" && changed.entity === "item") changed.data.name = "different";
 expect(await f.controller.execute(changed, requestId)).toBe(false);
 expect(await f.controller.execute({ ...changed, extra: true } as unknown as OpsCommand, requestId)).toBe(false);
 expect(f.controller.hasPendingWork).toBe(true); expect(f.execute).toHaveBeenCalledTimes(1);
 expect(await f.controller.execute(command(), requestId)).toBe(true);
 expect(f.execute.mock.calls[1][1]).toBe(requestId); expect(f.controller.hasPendingWork).toBe(false);
});
it("known CAS conflicts preserve the current view and allow explicit review plus a different corrected request", async () => {
 const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new OpsCloudError("conflict", "compare current"));
 expect(await f.controller.execute(command(), requestId)).toBe(false); expect(f.controller.hasPendingWork).toBe(false);
 expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "conflict", snapshot: { items: [] } });
 expect(await f.controller.execute(command(), actor)).toBe(true);
});
it("a successful mutation with failed followup read remains saved without a false empty list", async () => {
 const f = fixture(); await ready(f); f.read.mockRejectedValueOnce(new OpsCloudError("unavailable", "offline"));
 expect(await f.controller.execute(command(), requestId)).toBe(true);
 expect(f.controller.state()).toMatchObject({ phase: "unavailable", mutationOutcome: "saved", snapshot: null }); expect(f.controller.hasPendingWork).toBe(false);
});
it("revoked access clears private state and pending mutations", async () => {
 const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new OpsCloudError("access", "denied"));
 expect(await f.controller.execute(command(), requestId)).toBe(false);
 expect(f.controller.state()).toMatchObject({ phase: "denied", snapshot: null, mutationOutcome: "access" }); expect(f.controller.hasPendingWork).toBe(false);
});
it("late read and mutation callbacks cannot restore a previous account after disconnect", async () => {
 const f = fixture(); await ready(f); const gate = deferred<OpsSnapshot>(); f.read.mockImplementationOnce(() => gate.promise);
 const read = f.controller.refresh(); f.controller.disconnect(); gate.resolve(snapshot()); expect(await read).toBe(false);
 expect(f.controller.state()).toMatchObject({ phase: "disconnected", snapshot: null });
 await ready(f); const saveGate = deferred<Awaited<ReturnType<OperationsRepository["execute"]>>>(); f.execute.mockImplementationOnce(() => saveGate.promise);
 const save = f.controller.execute(command(), requestId); f.controller.disconnect(); saveGate.resolve({ contractVersion: "operations-ledger-1", requestId, id, revision: 1, importedCount: 0 }); expect(await save).toBe(false);
 expect(f.controller.state()).toMatchObject({ phase: "disconnected", snapshot: null });
});
it("defers operational data reads until an operational page requests them", async () => {
 const f = fixture(); f.controller.connect(scope, false); f.controller.connect(scope, false);
 expect(f.read).not.toHaveBeenCalled(); expect(f.controller.selectedScope).toEqual(scope);
 f.controller.connect(scope, true); await f.controller.refresh(); expect(f.read).toHaveBeenCalledTimes(1);
});

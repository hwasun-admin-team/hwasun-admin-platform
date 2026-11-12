import { expect, it, vi } from "vitest";
import { OperatorAccessController } from "../src/operator-access-controller";
import { OperatorAccessError, type OperatorAccessRepository } from "../src/operator-access-repository";
import type { OperatorAdmin, OperatorCommand } from "../src/operator-access-types";
import { actor, command, deferred, otherActor, otherProject, project, receipt, requestId, revoke, scope, snapshot } from "./operator-access-client-fixture";

function fixture(onSaved?: (scope: typeof import("./operator-access-client-fixture").scope, command: OperatorCommand) => void | Promise<void>) {
  const read = vi.fn<OperatorAccessRepository["read"]>(async scope => snapshot(scope.projectId));
  const execute = vi.fn<OperatorAccessRepository["execute"]>(async (scope, id, command) => receipt(command, id, scope.projectId));
  const invalidate = vi.fn(), controller = new OperatorAccessController({ read, execute, invalidate }, onSaved, () => requestId);
  return { read, execute, invalidate, controller };
}
async function ready(f: ReturnType<typeof fixture>) { f.controller.connect(scope, false); expect(await f.controller.refresh()).toBe(true); }

it("defers private reads offroute, shares refresh and returns independent state copies", async () => {
  const f = fixture(), gate = deferred<OperatorAdmin>(); f.controller.connect(scope, false); expect(f.read).not.toHaveBeenCalled(); f.read.mockImplementationOnce(() => gate.promise);
  const first = f.controller.refresh(); expect(f.controller.refresh()).toBe(first); gate.resolve(snapshot()); expect(await first).toBe(true);
  const copy = f.controller.state(); copy.snapshot!.operators.length = 0; expect(f.controller.state().snapshot!.operators).toHaveLength(2);
});
it("rejects new commands from an unverified snapshot and last-operator removal locally", async () => {
  const f = fixture(); f.controller.connect(scope, false); expect(await f.controller.execute(command())).toBe(false); expect(f.execute).not.toHaveBeenCalled();
  const one = snapshot(); one.operators = one.operators.slice(0, 1); f.read.mockResolvedValueOnce(one); await f.controller.refresh();
  expect(await f.controller.execute({ type: "revokeOperator", userId: actor, expectedRevision: 0, reason: "SYNTHETIC_LAST" })).toBe(false); expect(f.execute).not.toHaveBeenCalled();
});
it("appoints a listed legacy member using revision zero without letting a managed account bypass its source revision", async () => {
  const f = fixture(), legacy = snapshot(); legacy.candidates[0] = { ...legacy.candidates[0], source: "legacy", revision: 0, operatorRevision: 0 }; f.read.mockResolvedValueOnce(legacy); await ready(f);
  const input = { ...command(), expectedAccountRevision: 0, expectedOperatorRevision: 0 }; expect(await f.controller.execute(input)).toBe(true); expect(f.execute).toHaveBeenCalledWith(scope, requestId, input);
  const next = fixture(); await ready(next); expect(await next.controller.execute({ ...command(), expectedAccountRevision: 0 })).toBe(false); expect(next.execute).not.toHaveBeenCalled();
});
it("fences old reads after institution changes and clears private/pending data on disconnect", async () => {
  const f = fixture(), gate = deferred<OperatorAdmin>(); f.read.mockImplementationOnce(() => gate.promise); f.controller.connect(scope, false); const stale = f.controller.refresh();
  f.controller.connect({ userId: actor, projectId: otherProject }, false); gate.resolve(snapshot()); expect(await stale).toBe(false); expect(f.controller.state().snapshot).toBeNull();
  f.controller.disconnect(); expect(f.controller.state()).toMatchObject({ phase: "disconnected", scope: null, snapshot: null });
});
it("replays only the exact frozen request even after refresh reflects its committed promotion", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new OperatorAccessError("indeterminate", "SYNTHETIC_ACK_LOSS", true));
  expect(await f.controller.execute(command(), requestId)).toBe(false); expect(f.controller.state()).toMatchObject({ mutationOutcome: "uncertain", pendingRequestId: requestId });
  const promoted = snapshot(); promoted.candidates = []; promoted.operators.push({ userId: command().userId, email: "synthetic-staff@example.invalid", name: "SYNTHETIC_STAFF", revision: 4 }); f.read.mockResolvedValueOnce(promoted); await f.controller.refresh();
  expect(await f.controller.execute({ ...command(), reason: "SYNTHETIC_CHANGED" })).toBe(false); expect(await f.controller.execute(command(), otherProject)).toBe(false); expect(f.execute).toHaveBeenCalledTimes(1);
  expect(await f.controller.execute(command())).toBe(true); expect(f.execute.mock.calls[1]).toEqual([scope, requestId, command()]);
});
it("preserves an uncertain original request after retry cancellation but permits corrected fresh requests after first cancellation", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new OperatorAccessError("indeterminate", "SYNTHETIC_ACK_LOSS", true)); await f.controller.execute(command());
  f.execute.mockRejectedValueOnce(new OperatorAccessError("cancelled", "SYNTHETIC_RETRY_CANCEL")); expect(await f.controller.execute(command())).toBe(false); expect(f.controller.state().mutationOutcome).toBe("uncertain");
  expect(await f.controller.execute(command())).toBe(true);
  const next = fixture(); await ready(next); next.execute.mockRejectedValueOnce(new OperatorAccessError("cancelled", "SYNTHETIC_CANCEL")); await next.controller.execute(command()); expect(next.controller.hasPendingWork).toBe(false);
  expect(await next.controller.execute({ ...command(), reason: "SYNTHETIC_CORRECTION" })).toBe(true);
});
it("does not discard an unknown write because a later read reports a serialization conflict", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new OperatorAccessError("indeterminate", "SYNTHETIC_ACK_LOSS", true)); await f.controller.execute(command());
  f.read.mockRejectedValueOnce(new OperatorAccessError("conflict", "SYNTHETIC_READ_CONFLICT")); expect(await f.controller.refresh()).toBe(false);
  expect(f.controller.state()).toMatchObject({ phase: "unavailable", snapshot: null, mutationOutcome: "uncertain", pendingRequestId: requestId });
  expect(await f.controller.execute(command())).toBe(true); expect(f.execute.mock.calls[1]).toEqual([scope, requestId, command()]);
});
it("reports a confirmed self-revocation as saved and reloads root authority despite denied follow-up read", async () => {
  const saved = vi.fn(), f = fixture(saved); await ready(f);
  f.read.mockRejectedValueOnce(new OperatorAccessError("access", "SYNTHETIC_SELF_REVOKED"));
  const self = { type: "revokeOperator" as const, userId: actor, expectedRevision: 0, reason: "SYNTHETIC_SELF_REVOKE" };
  expect(await f.controller.execute(self)).toBe(true); expect(saved).toHaveBeenCalledWith(scope, self);
  expect(f.controller.state()).toMatchObject({ phase: "denied", snapshot: null, mutationOutcome: "saved" }); expect(f.controller.hasPendingWork).toBe(false);
});
it("never reclassifies known success as an uncertain write when refresh or root callback fails", async () => {
  const f = fixture(async () => { throw new Error("SYNTHETIC_ROOT_REFRESH"); }); await ready(f); f.read.mockRejectedValueOnce(new OperatorAccessError("unavailable", "SYNTHETIC_READ_NETWORK"));
  expect(await f.controller.execute(revoke())).toBe(true); expect(f.controller.state().mutationOutcome).toBe("saved"); expect(f.controller.hasPendingWork).toBe(false);
});
it("wipes privileged state on access denial and discards late write ACK after actor switch", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new OperatorAccessError("access", "SYNTHETIC_REVOKED")); await f.controller.execute(command());
  expect(f.controller.state()).toMatchObject({ phase: "denied", snapshot: null, mutationOutcome: "access" }); expect(f.controller.hasPendingWork).toBe(false);
  const next = fixture(); await ready(next); const gate = deferred<ReturnType<typeof receipt>>(); next.execute.mockImplementationOnce(() => gate.promise);
  const old = next.controller.execute(command()); next.controller.connect({ userId: otherActor, projectId: project }, false); gate.resolve(receipt());
  expect(await old).toBe(false); expect(next.controller.state()).toMatchObject({ phase: "loading", snapshot: null, scope: { userId: otherActor } });
});

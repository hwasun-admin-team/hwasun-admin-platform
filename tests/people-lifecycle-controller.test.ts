import { expect, it, vi } from "vitest";
import { PeopleLifecycleController } from "../src/people-lifecycle-controller";
import { AccountAccessError, type PeopleLifecycleRepository } from "../src/account-access-repository";
import type { LifecycleReceipt, LifecycleSnapshot } from "../src/account-access-types";
import { deferred, lifecycleCommand, lifecycleReceipt, lifecycleSnapshot, otherProject, project, request, scope } from "./account-access-client-fixture";

function fixture(onSaved?: (selected: typeof scope) => void | Promise<void>) {
  const read = vi.fn<PeopleLifecycleRepository["read"]>(async selected => lifecycleSnapshot(selected.projectId));
  const execute = vi.fn<PeopleLifecycleRepository["execute"]>(async (_scope, id, command) => lifecycleReceipt(command, id));
  const invalidate = vi.fn(), controller = new PeopleLifecycleController({ read, execute, invalidate }, onSaved, () => request);
  return { controller, read, execute, invalidate };
}
async function ready(f: ReturnType<typeof fixture>) { f.controller.connect(scope); expect(await f.controller.refresh()).toBe(true); }
it("does not query deletion state until explicitly entering the protected view", async () => {
  const f = fixture(); f.controller.connect(scope, false); expect(f.read).not.toHaveBeenCalled(); expect(await f.controller.refresh()).toBe(true); expect(f.read).toHaveBeenCalledTimes(1);
});
it("returns immutable snapshots and folds duplicate refreshes", async () => {
  const f = fixture(), gate = deferred<LifecycleSnapshot>(); f.read.mockImplementationOnce(() => gate.promise);
  f.controller.connect(scope); const first = f.controller.refresh(), second = f.controller.refresh(); expect(first).toBe(second); gate.resolve(lifecycleSnapshot()); await first;
  const copy = f.controller.state(); copy.snapshot!.projectId = otherProject; expect(f.controller.state().snapshot!.projectId).toBe(project);
});
it("waits for exact delete receipt and refreshed sidecar before refreshing connected ledgers", async () => {
  const onSaved = vi.fn(), f = fixture(onSaved); await ready(f); const gate = deferred<LifecycleReceipt>(); f.execute.mockImplementationOnce(() => gate.promise);
  const pending = f.controller.execute(lifecycleCommand(), request); expect(onSaved).not.toHaveBeenCalled(); gate.resolve(lifecycleReceipt());
  expect(await pending).toBe(true); expect(f.controller.state().mutationOutcome).toBe("saved"); expect(onSaved).toHaveBeenCalledWith(scope); expect(f.controller.hasPendingWork).toBe(false);
});
it("keeps an unknown delete frozen and only replays the same lifecycle/base/person versions", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new AccountAccessError("indeterminate", "합성 ACK 손실", true));
  expect(await f.controller.execute(lifecycleCommand(), request)).toBe(false); await f.controller.refresh();
  expect(await f.controller.execute({ ...lifecycleCommand(), expectedBaseRevision: 2 }, request)).toBe(false); expect(f.execute).toHaveBeenCalledTimes(1);
  expect(await f.controller.execute(lifecycleCommand(), request)).toBe(true); expect(f.execute.mock.calls[1]).toEqual([scope, request, lifecycleCommand()]);
});
it("preserves unknown delete on read cancellation and cancelled retry", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new AccountAccessError("indeterminate", "합성 ACK 손실", true)); await f.controller.execute(lifecycleCommand(), request);
  f.read.mockRejectedValueOnce(new AccountAccessError("unavailable", "합성 조회 취소")); expect(await f.controller.refresh()).toBe(false);
  f.execute.mockRejectedValueOnce(new AccountAccessError("cancelled", "합성 재시도 취소")); expect(await f.controller.execute(lifecycleCommand(), request)).toBe(false);
  expect(f.controller.state()).toMatchObject({ mutationOutcome: "uncertain", pendingRequestId: request }); expect(await f.controller.execute(lifecycleCommand(), request)).toBe(true);
});
it("wipes deletion state and unknown payload on project switch, denial and logout", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new AccountAccessError("indeterminate", "합성 ACK 손실", true)); await f.controller.execute(lifecycleCommand(), request);
  f.controller.connect({ ...scope, projectId: otherProject }, false); expect(f.controller.hasPendingWork).toBe(false); expect(f.controller.state().snapshot).toBeNull();
  f.read.mockRejectedValueOnce(new AccountAccessError("access", "합성 권한 회수")); expect(await f.controller.refresh()).toBe(false); expect(f.controller.state().phase).toBe("denied");
  f.controller.disconnect(); expect(f.controller.selectedScope).toBeNull(); expect(f.controller.state().snapshot).toBeNull();
});
it("discards a late delete acknowledgment after logout without refreshing other ledgers", async () => {
  const onSaved = vi.fn(), f = fixture(onSaved); await ready(f); const gate = deferred<LifecycleReceipt>(); f.execute.mockImplementationOnce(() => gate.promise);
  const pending = f.controller.execute(lifecycleCommand(), request); f.controller.disconnect(); gate.resolve(lifecycleReceipt());
  expect(await pending).toBe(false); expect(onSaved).not.toHaveBeenCalled(); expect(f.read).toHaveBeenCalledTimes(1);
});
it("keeps a confirmed delete successful when follow-up refresh fails", async () => {
  const f = fixture(); await ready(f); f.read.mockRejectedValueOnce(new AccountAccessError("unavailable", "합성 후속 조회 실패"));
  expect(await f.controller.execute(lifecycleCommand(), request)).toBe(true); expect(f.controller.state().mutationOutcome).toBe("saved"); expect(f.controller.hasPendingWork).toBe(false);
});

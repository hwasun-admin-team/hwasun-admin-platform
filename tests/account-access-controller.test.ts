import { expect, it, vi } from "vitest";
import { AccountAccessController } from "../src/account-access-controller";
import { AccountAccessError, type AccountAccessRepository } from "../src/account-access-repository";
import { accessCommand, accessReceipt, actor, admin, deferred, entry, otherActor, otherProject, project, request, teacherPrograms } from "./account-access-client-fixture";
import type { AccessAdmin, AccessCommand, AccessEntry, AccessReceipt, TeacherPrograms } from "../src/account-access-types";

function fixture(onSaved?: (actorId: string, projectId: string | null) => void | Promise<void>) {
  const readEntry = vi.fn<AccountAccessRepository["readEntry"]>(async selected => entry(selected));
  const readAdmin = vi.fn<AccountAccessRepository["readAdmin"]>(async scope => admin(scope.projectId));
  const readPrograms = vi.fn<AccountAccessRepository["readPrograms"]>(async scope => teacherPrograms(scope.projectId));
  const execute = vi.fn<AccountAccessRepository["execute"]>(async (_actor, selected, id, command) => accessReceipt(command, id, selected));
  const invalidate = vi.fn(), controller = new AccountAccessController({ readEntry, readAdmin, readPrograms, execute, invalidate }, onSaved, () => request);
  return { readEntry, readAdmin, readPrograms, execute, invalidate, controller };
}
async function ready(f: ReturnType<typeof fixture>) { f.controller.connectActor(actor); expect(await f.controller.refresh()).toBe(true); }

it("defers private RPCs offroute and allows a membership-free own entry", async () => {
  const f = fixture(); f.readEntry.mockResolvedValueOnce({ ...entry(), projects: [] });
  f.controller.connectActor(actor, false); expect(f.readEntry).not.toHaveBeenCalled();
  expect(await f.controller.refresh()).toBe(true); expect(f.controller.state()).toMatchObject({ phase: "ready", entry: { projects: [] } });
  expect(f.readAdmin).not.toHaveBeenCalled(); expect(f.readPrograms).not.toHaveBeenCalled();
});
it("shares entry refresh and returns immutable private snapshots", async () => {
  const f = fixture(), gate = deferred<AccessEntry>(); f.readEntry.mockImplementationOnce(() => gate.promise);
  f.controller.connectActor(actor); const first = f.controller.refresh(), second = f.controller.refresh(); expect(first).toBe(second);
  expect(f.controller.hasPendingWork).toBe(true);
  expect(f.controller.refreshingEntryOnly).toBe(true);
  gate.resolve(entry()); expect(await first).toBe(true); expect(f.readEntry).toHaveBeenCalledTimes(1);
  expect(f.controller.refreshingEntryOnly).toBe(false);
  const copy = f.controller.state(); copy.entry!.projects[0].permissions.learners.read = false;
  expect(f.controller.state().entry!.projects[0].permissions.learners.read).toBe(true);
});
it("verifies entry again before admin data and denies a teacher's admin view", async () => {
  const f = fixture(); await ready(f); expect(await f.controller.loadAdmin(project)).toBe(true);
  expect(f.readEntry).toHaveBeenCalledTimes(2); expect(f.controller.state().admin?.projectId).toBe(project);
  f.readEntry.mockResolvedValueOnce(entry(actor, project, "instructor"));
  expect(await f.controller.refresh()).toBe(true); expect(f.controller.state().admin).toBeNull(); expect(f.readAdmin).toHaveBeenCalledTimes(1);
});
it("cannot populate an old project admin panel after selection changes", async () => {
  const f = fixture(); await ready(f); const gate = deferred<AccessAdmin>(); f.readAdmin.mockImplementationOnce(() => gate.promise);
  const old = f.controller.loadAdmin(project); await vi.waitFor(() => expect(f.readAdmin).toHaveBeenCalledTimes(1));
  f.controller.selectProject(otherProject); f.readEntry.mockResolvedValueOnce(entry(actor, otherProject));
  expect(await f.controller.loadAdmin(otherProject)).toBe(true); gate.resolve(admin()); expect(await old).toBe(false);
  expect(f.controller.state().admin?.projectId).toBe(otherProject);
});
it("fences another actor and logs out without keeping request drafts or programme data", async () => {
  const f = fixture(); await ready(f); const gate = deferred<AccessAdmin>(); f.readAdmin.mockImplementationOnce(() => gate.promise);
  const old = f.controller.loadAdmin(project); await vi.waitFor(() => expect(f.readAdmin).toHaveBeenCalledTimes(1));
  f.controller.connectActor(otherActor, false); gate.resolve(admin()); expect(await old).toBe(false);
  expect(f.controller.state()).toMatchObject({ actorId: otherActor, entry: null, admin: null, programs: null });
  f.controller.disconnect(); expect(f.controller.selectedActor).toBeNull(); expect(f.controller.hasPendingWork).toBe(false);
});
it("refreshes acknowledged account changes and the selected admin view without optimistic inserts", async () => {
  const onSaved = vi.fn(), f = fixture(onSaved); await ready(f); await f.controller.loadAdmin(project);
  const gate = deferred<AccessReceipt>(); f.execute.mockImplementationOnce(() => gate.promise);
  const pending = f.controller.execute(accessCommand(), project, request); expect(onSaved).not.toHaveBeenCalled();
  expect(f.controller.hasPendingWork).toBe(true);
  expect(f.controller.refreshingEntryOnly).toBe(false);
  gate.resolve(accessReceipt()); expect(await pending).toBe(true);
  expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "saved", admin: { projectId: project } });
  expect(f.readAdmin).toHaveBeenCalledTimes(2); expect(onSaved).toHaveBeenCalledWith(actor, project); expect(f.controller.hasPendingWork).toBe(false);
});
it("retains exact unknown account payload/request across refresh and rejects altered replacements", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new AccountAccessError("indeterminate", "합성 응답 손실", true));
  expect(await f.controller.execute(accessCommand(), project, request)).toBe(false);
  const refresh = f.controller.refresh();
  expect(f.controller.hasPendingWork).toBe(true);
  expect(f.controller.refreshingEntryOnly).toBe(false);
  expect(await refresh).toBe(true);
  const changed = accessCommand(); if (changed.type === "configureInstitution") changed.label = "합성 다른 입력";
  expect(await f.controller.execute(changed, project, request)).toBe(false);
  expect(await f.controller.execute(accessCommand(), otherProject, request)).toBe(false);
  expect(f.execute).toHaveBeenCalledTimes(1);
  expect(await f.controller.execute(accessCommand(), project)).toBe(true); expect(f.execute.mock.calls[1]).toEqual([actor, project, request, accessCommand()]);
});
it("keeps unknown writes uncertain after retry cancellation and read cancellation", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new AccountAccessError("indeterminate", "합성 ACK 손실", true));
  expect(await f.controller.execute(accessCommand(), project, request)).toBe(false);
  f.readEntry.mockRejectedValueOnce(new AccountAccessError("unavailable", "합성 조회 취소")); expect(await f.controller.refresh()).toBe(false);
  expect(f.controller.state()).toMatchObject({ mutationOutcome: "uncertain", pendingRequestId: request });
  f.execute.mockRejectedValueOnce(new AccountAccessError("cancelled", "합성 재확인 취소")); expect(await f.controller.execute(accessCommand(), project, request)).toBe(false);
  expect(f.controller.state()).toMatchObject({ mutationOutcome: "uncertain", pendingRequestId: request });
  expect(await f.controller.execute(accessCommand(), project, request)).toBe(true);
});
it("permits revised inputs after a first explicit cancellation", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new AccountAccessError("cancelled", "합성 취소"));
  expect(await f.controller.execute(accessCommand(), project)).toBe(false); expect(f.controller.hasPendingWork).toBe(false);
  expect(f.controller.state().mutationOutcome).toBe("invalid");
  const changed = accessCommand(); if (changed.type === "configureInstitution") changed.label = "합성 수정 기관";
  expect(await f.controller.execute(changed, project)).toBe(true);
});
it("wipes private panel, entry and pending state on explicit access denial", async () => {
  const f = fixture(); await ready(f); await f.controller.loadAdmin(project);
  f.execute.mockRejectedValueOnce(new AccountAccessError("access", "합성 권한 회수"));
  expect(await f.controller.execute(accessCommand(), project)).toBe(false);
  expect(f.controller.state()).toMatchObject({ phase: "denied", entry: null, admin: null, programs: null, mutationOutcome: "access" }); expect(f.controller.hasPendingWork).toBe(false);
});
it("drops frozen privileged payload after authoritative entry removes its project", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new AccountAccessError("indeterminate", "합성 응답 손실", true));
  await f.controller.execute(accessCommand(), project, request); f.readEntry.mockResolvedValueOnce({ ...entry(), projects: [] });
  expect(await f.controller.refresh()).toBe(true); expect(f.controller.hasPendingWork).toBe(false); expect(f.controller.state().pendingRequestId).toBeUndefined();
});
it("does not convert a confirmed save to unknown when follow-up lookup or callback fails", async () => {
  const f = fixture(async () => { throw new Error("synthetic callback"); }); await ready(f);
  f.readEntry.mockRejectedValueOnce(new AccountAccessError("unavailable", "합성 후속 조회 실패"));
  expect(await f.controller.execute(accessCommand(), project)).toBe(true); expect(f.controller.state().mutationOutcome).toBe("saved"); expect(f.controller.hasPendingWork).toBe(false);
});
it("only reads teacher programmes after confirmed instructor scope and discards a late read on disconnect", async () => {
  const f = fixture(); f.readEntry.mockResolvedValue(entry(actor, project, "instructor")); await ready(f);
  const gate = deferred<TeacherPrograms>(); f.readPrograms.mockImplementationOnce(() => gate.promise);
  const pending = f.controller.loadPrograms(project); await vi.waitFor(() => expect(f.readPrograms).toHaveBeenCalledTimes(1));
  f.controller.disconnect(); gate.resolve(teacherPrograms()); expect(await pending).toBe(false); expect(f.controller.state().programs).toBeNull();
});
it("does not manufacture a fresh request when frozen input becomes malformed", async () => {
  const f = fixture(); await ready(f); f.execute.mockRejectedValueOnce(new AccountAccessError("indeterminate", "합성 응답 손실", true)); await f.controller.execute(accessCommand(), project, request);
  expect(await f.controller.execute({ ...accessCommand(), isAdmin: true } as unknown as AccessCommand, project)).toBe(false);
  expect(f.controller.state()).toMatchObject({ mutationOutcome: "uncertain", pendingRequestId: request }); expect(f.execute).toHaveBeenCalledTimes(1);
});

import { expect, it, vi } from "vitest";
import { AccountAccessError } from "../src/account-access-repository";
import { accessCommand, accessReceipt, actor, admin, deferred, entry, lifecycleCommand, lifecycleReceipt, lifecycleSnapshot, otherActor, otherProject, project, repositoryFixture, request, scope, teacherPrograms } from "./account-access-client-fixture";

it("reads an authenticated own entry without a project membership and verifies identity on both sides", async () => {
  const f = repositoryFixture();
  expect(await f.account.readEntry(actor)).toEqual({ ...entry(), supportsVerifiedSignups: true });
  expect(f.getUser).toHaveBeenCalledTimes(2);
  expect(f.rpc).toHaveBeenCalledWith("portal_account_entry", { p_expected_actor_id: actor, p_include_signups: true, p_include_receiving: true });
});
it("freezes the exact command and nullable scope before awaiting authentication", async () => {
  const f = repositoryFixture(), gate = deferred<Awaited<ReturnType<typeof f.getUser>>>();
  f.getUser.mockImplementationOnce(() => gate.promise);
  const command = accessCommand(), saved = structuredClone(command);
  const pending = f.account.execute(actor, project, request, command);
  if (command.type === "configureInstitution") command.label = "합성 변경 기관";
  gate.resolve({ data: { user: { id: actor } }, error: null });
  await pending;
  expect(f.rpc).toHaveBeenCalledWith("portal_account_command", { p_expected_actor_id: actor, p_project_id: project, p_request_id: request, p_command: saved });
});
it("blocks a wrong verified actor before any private query", async () => {
  const f = repositoryFixture(); f.getUser.mockResolvedValueOnce({ data: { user: { id: otherActor } }, error: null });
  await expect(f.account.readEntry(actor)).rejects.toMatchObject({ code: "access" }); expect(f.rpc).not.toHaveBeenCalled();
});
it("fences an old admin response when a different project is selected", async () => {
  const f = repositoryFixture(), gate = deferred<{ data: unknown; error: null }>(); f.rpc.mockImplementationOnce(() => gate.promise);
  const old = f.account.readAdmin(scope).catch(error => error); await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  expect(await f.account.readAdmin({ userId: actor, projectId: otherProject })).toMatchObject({ projectId: otherProject, supportsVerifiedSignups: true, requests: [{ source: "manual", signupKind: "instructor" }] });
  gate.resolve({ data: admin(), error: null }); expect(await old).toMatchObject({ code: "access" });
});
it.each(["SIGNED_OUT", "SIGNED_IN"])("fences a programme response on %s identity change", async event => {
  const f = repositoryFixture(), gate = deferred<{ data: unknown; error: null }>(); f.rpc.mockImplementationOnce(() => gate.promise);
  const old = f.account.readPrograms(scope).catch(error => error); await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  f.change(event === "SIGNED_OUT" ? "" : otherActor, event); gate.resolve({ data: teacherPrograms(), error: null });
  expect(await old).toMatchObject({ code: "access", mayHaveCommitted: false });
});
it("does not treat a late write ACK after disposal as a safe new write", async () => {
  const f = repositoryFixture(), gate = deferred<{ data: unknown; error: null }>(); f.rpc.mockImplementationOnce(() => gate.promise);
  const old = f.account.execute(actor, project, request, accessCommand()).catch(error => error); await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  f.account.dispose(); gate.resolve({ data: accessReceipt(), error: null });
  expect(await old).toMatchObject({ code: "access", mayHaveCommitted: true }); expect(f.unsubscribe).toHaveBeenCalledTimes(1);
  await expect(f.account.readEntry(actor)).rejects.toMatchObject({ code: "access" }); expect(f.rpc).toHaveBeenCalledTimes(1);
});
it("rechecks actual authentication after save and keeps possible commit on actor mismatch", async () => {
  const f = repositoryFixture(); f.getUser.mockResolvedValueOnce({ data: { user: { id: actor } }, error: null }).mockResolvedValueOnce({ data: { user: { id: otherActor } }, error: null });
  await expect(f.account.execute(actor, project, request, accessCommand())).rejects.toMatchObject({ code: "access", mayHaveCommitted: true });
});
it("separates server cancellation, read cancellation, CAS and lost ACK without leaking server text", async () => {
  const f = repositoryFixture();
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "SYNTHETIC_PRIVATE_DETAIL" } });
  const cancelled = await f.account.execute(actor, project, request, accessCommand()).catch(error => error);
  expect(cancelled).toMatchObject({ code: "cancelled", mayHaveCommitted: false }); expect(cancelled.message).not.toContain("SYNTHETIC_PRIVATE_DETAIL");
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "57014" } }); await expect(f.account.readEntry(actor)).rejects.toMatchObject({ code: "unavailable" });
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "40001" } }); await expect(f.account.execute(actor, project, request, accessCommand())).rejects.toMatchObject({ code: "conflict", mayHaveCommitted: false });
  f.rpc.mockRejectedValueOnce(new Error("synthetic transport")); await expect(f.account.execute(actor, project, request, accessCommand())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
});
it("rejects malformed read/ACK identities and prevents admin commands without a project", async () => {
  const f = repositoryFixture(); f.rpc.mockResolvedValueOnce({ data: entry(otherActor), error: null });
  await expect(f.account.readEntry(actor)).rejects.toMatchObject({ code: "unavailable" });
  f.rpc.mockResolvedValueOnce({ data: { ...accessReceipt(), id: otherProject }, error: null });
  await expect(f.account.execute(actor, project, request, accessCommand())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
  const count = f.rpc.mock.calls.length;
  await expect(f.account.execute(actor, null, request, accessCommand())).rejects.toMatchObject({ code: "invalid" });
  await expect(f.account.execute(actor, project, request, { ...accessCommand(), grantAdmin: true } as never)).rejects.toBeInstanceOf(AccountAccessError);
  expect(f.rpc).toHaveBeenCalledTimes(count);
});
it("carries all lifecycle revisions and consumes a matching receipt only", async () => {
  const f = repositoryFixture(), lifecycle = f.newLifecycle(), command = lifecycleCommand();
  expect(await lifecycle.execute(scope, request, command)).toEqual(lifecycleReceipt());
  expect(f.rpc).toHaveBeenCalledWith("portal_people_lifecycle_command", { p_expected_actor_id: actor, p_project_id: project, p_request_id: request, p_command: command });
  f.rpc.mockResolvedValueOnce({ data: { ...lifecycleReceipt(), revision: 12 }, error: null });
  await expect(lifecycle.execute(scope, request, command)).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
});
it("does not present an inaccessible or malformed lifecycle result as an empty deletion list", async () => {
  const f = repositoryFixture(), lifecycle = f.newLifecycle();
  f.rpc.mockResolvedValueOnce({ data: lifecycleSnapshot(otherProject), error: null });
  await expect(lifecycle.read(scope)).rejects.toMatchObject({ code: "unavailable" });
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  await expect(lifecycle.read(scope)).rejects.toMatchObject({ code: "access" });
});
it("fences lifecycle responses through auth events and refuses cancelled actor use", async () => {
  const f = repositoryFixture(), lifecycle = f.newLifecycle(), gate = deferred<{ data: unknown; error: null }>(); f.rpc.mockImplementationOnce(() => gate.promise);
  const old = lifecycle.read(scope).catch(error => error); await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  f.change("", "SIGNED_OUT"); gate.resolve({ data: lifecycleSnapshot(), error: null });
  expect(await old).toMatchObject({ code: "access" });
});

it("falls back through prior projections only when their opt-in overloads are missing", async () => {
  const f = repositoryFixture();
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
  expect(await f.account.readAdmin(scope)).toMatchObject({ supportsVerifiedSignups: true });
  f.rpc.mockClear();
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
  expect(await f.account.readAdmin(scope)).toEqual(admin());
  expect(f.rpc.mock.calls).toEqual([
    ["portal_account_admin", { p_expected_actor_id: actor, p_project_id: project, p_include_signups: true, p_include_receiving: true, p_include_receiving_defaults: true, p_include_access_alerts: true }],
    ["portal_account_admin", { p_expected_actor_id: actor, p_project_id: project, p_include_signups: true, p_include_receiving: true, p_include_receiving_defaults: true }],
    ["portal_account_admin", { p_expected_actor_id: actor, p_project_id: project, p_include_signups: true, p_include_receiving: true }],
    ["portal_account_admin", { p_expected_actor_id: actor, p_project_id: project, p_include_signups: true }],
    ["portal_account_admin", { p_expected_actor_id: actor, p_project_id: project }],
  ]);
  for (const [code, expected] of [["42501", "access"], ["42883", "unavailable"], ["57014", "unavailable"]]) {
    f.rpc.mockClear(); f.rpc.mockResolvedValueOnce({ data: null, error: { code } });
    await expect(f.account.readAdmin(scope)).rejects.toMatchObject({ code: expected });
    expect(f.rpc).toHaveBeenCalledTimes(1);
  }
  f.rpc.mockClear(); f.rpc.mockResolvedValueOnce({ data: admin(), error: null });
  await expect(f.account.readAdmin(scope)).rejects.toMatchObject({ code: "unavailable" });
  expect(f.rpc).toHaveBeenCalledTimes(1);
});

it("stops a legacy retry if the user signs out while the new read is in flight", async () => {
  const f = repositoryFixture(), gate = deferred<{ data: null; error: { code: string } }>();
  f.rpc.mockImplementationOnce(() => gate.promise);
  const pending = f.account.readEntry(actor);
  await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  f.change("", "SIGNED_OUT"); gate.resolve({ data: null, error: { code: "PGRST202" } });
  await expect(pending).rejects.toMatchObject({ code: "access" });
  expect(f.rpc).toHaveBeenCalledTimes(1);
});

it("allows an unassigned applicant to submit a bounded signup without administrator scope", async () => {
  const f = repositoryFixture();
  const command = { type: "requestSignup", kind: "volunteer", institutionCode: "synthetic-institution", name: "합성 봉사자", phone: "01000000000" } as const;
  expect(await f.account.execute(actor, null, request, command)).toEqual(accessReceipt(command, request, null));
  expect(f.rpc).toHaveBeenCalledWith("portal_account_command", { p_expected_actor_id: actor, p_project_id: null, p_request_id: request, p_command: command });
  await expect(f.account.execute(actor, null, request, { type: "rejectSignup", expectedRevision: 1, requestId: request, reason: "합성" })).rejects.toMatchObject({ code: "invalid" });
  expect(f.rpc).toHaveBeenCalledTimes(1);
});

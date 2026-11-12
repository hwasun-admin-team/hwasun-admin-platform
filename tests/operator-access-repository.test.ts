import { expect, it, vi } from "vitest";
import { actor, command, deferred, otherActor, otherProject, project, receipt, repositoryFixture, requestId, scope, snapshot } from "./operator-access-client-fixture";

it("surrounds the checked current-project admin RPC with fresh actor verification", async () => {
  const f = repositoryFixture(); expect(await f.repository.read(scope)).toEqual(snapshot());
  expect(f.getUser).toHaveBeenCalledTimes(2); expect(f.rpc).toHaveBeenCalledWith("portal_operator_admin", { p_project_id: project, p_expected_actor_id: actor });
});
it("blocks a wrong verified actor and does not leak private server error text", async () => {
  const f = repositoryFixture(); f.getUser.mockResolvedValueOnce({ data: { user: { id: otherActor } }, error: null });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "access" }); expect(f.rpc).not.toHaveBeenCalled();
  const next = repositoryFixture(); next.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "SYNTHETIC_PRIVATE_DETAIL" } });
  const error = await next.repository.read(scope).catch(error => error); expect(error.code).toBe("access"); expect(error.message).not.toContain("SYNTHETIC_PRIVATE_DETAIL");
});
it("freezes the privileged command before awaiting authentication", async () => {
  const f = repositoryFixture(), gate = deferred<Awaited<ReturnType<typeof f.getUser>>>(); f.getUser.mockImplementationOnce(() => gate.promise);
  const input = command(), saved = structuredClone(input), pending = f.repository.execute(scope, requestId, input);
  input.reason = "SYNTHETIC_MUTATED_AFTER_START"; gate.resolve({ data: { user: { id: actor } }, error: null }); await pending;
  expect(f.rpc).toHaveBeenCalledWith("portal_operator_command", { p_project_id: project, p_expected_actor_id: actor, p_request_id: requestId, p_command: saved });
});
it("discards old-project results and write ACKs after actor events or disposal", async () => {
  const f = repositoryFixture(), gate = deferred<{ data: unknown; error: null }>(); f.rpc.mockImplementationOnce(() => gate.promise);
  const stale = f.repository.read(scope).catch(error => error); await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  expect(await f.repository.read({ userId: actor, projectId: otherProject })).toEqual(snapshot(otherProject)); gate.resolve({ data: snapshot(), error: null }); expect(await stale).toMatchObject({ code: "access" });
  const next = repositoryFixture(), writeGate = deferred<{ data: unknown; error: null }>(); next.rpc.mockImplementationOnce(() => writeGate.promise);
  const old = next.repository.execute(scope, requestId, command()).catch(error => error); await vi.waitFor(() => expect(next.rpc).toHaveBeenCalledTimes(1));
  next.repository.dispose(); writeGate.resolve({ data: receipt(), error: null }); expect(await old).toMatchObject({ code: "access", mayHaveCommitted: true }); expect(next.unsubscribe).toHaveBeenCalledTimes(1);
});
it("invalidates an in-flight response on sign-out without accepting a late snapshot", async () => {
  const f = repositoryFixture(), gate = deferred<{ data: unknown; error: null }>(); f.rpc.mockImplementationOnce(() => gate.promise);
  const old = f.repository.read(scope).catch(error => error); await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  f.change("", "SIGNED_OUT"); gate.resolve({ data: snapshot(), error: null }); expect(await old).toMatchObject({ code: "access" });
});
it("separates known server rejection from lost transport or malformed ACK", async () => {
  const f = repositoryFixture();
  for (const [code, expected] of [["23514", "invalid"], ["40001", "conflict"], ["57014", "cancelled"]]) {
    f.rpc.mockResolvedValueOnce({ data: null, error: { code } }); await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: expected, mayHaveCommitted: false });
  }
  f.rpc.mockRejectedValueOnce(new Error("SYNTHETIC_TRANSPORT")); await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
  f.rpc.mockResolvedValueOnce({ data: { ...receipt(), projectId: otherProject }, error: null }); await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
});
it("keeps post-write auth lookup failure indeterminate and does not treat malformed lists as empty", async () => {
  const f = repositoryFixture(); f.getUser.mockResolvedValueOnce({ data: { user: { id: actor } }, error: null }).mockRejectedValueOnce(new Error("SYNTHETIC_AUTH_NETWORK"));
  await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
  const next = repositoryFixture(); next.rpc.mockResolvedValueOnce({ data: snapshot(otherProject), error: null }); await expect(next.repository.read(scope)).rejects.toMatchObject({ code: "unavailable" });
});
it("explains only known signer and last-operator constraints while keeping arbitrary server details private", async () => {
  const f = repositoryFixture();
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "reassign active named approver duties before revoking operator" } });
  const signer = await f.repository.execute(scope, requestId, command()).catch(error => error); expect(signer).toMatchObject({ code: "invalid", mayHaveCommitted: false }); expect(signer.message).toContain("결재 담당");
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "last verified full operator must remain" } });
  const last = await f.repository.execute(scope, requestId, command()).catch(error => error); expect(last.message).toContain("마지막 전체관리자");
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "SYNTHETIC_PRIVATE_DETAIL" } });
  const other = await f.repository.execute(scope, requestId, command()).catch(error => error); expect(other.message).not.toContain("SYNTHETIC_PRIVATE_DETAIL");
});

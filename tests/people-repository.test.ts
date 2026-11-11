import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { emptyPeopleData } from "../src/people-model";
import { PeopleCloudError, SupabasePeopleRepository } from "../src/people-repository";
import type { PeopleCommand, PeopleSnapshot } from "../src/people-types";

const actor = "81000000-0000-4000-8000-000000000001";
const projectId = "82000000-0000-4000-8000-000000000001";
const id = "83000000-0000-4000-8000-000000000001";
const requestId = "84000000-0000-4000-8000-000000000001";
const scope = { userId: actor, projectId };
const snapshot = (): PeopleSnapshot => ({ contractVersion: "people-directory-1", projectId, people: [], fields: [], assignments: [], imports: [] });
const command = (): PeopleCommand => ({ type: "savePerson", id, kind: "instructor", expectedRevision: 0, expectedBaseRevision: null, data: { ...emptyPeopleData("instructor"), name: "합성 시험 강사" } });
const receipt = (request: unknown = requestId) => ({ contractVersion: "people-directory-1", requestId: request, id, revision: 1, imported: 0, skipped: 0, unresolved: 0 });
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { resolve, promise }; };

function fixture() {
  let active = actor;
  let callback: (event: string, session: { user: { id: string } } | null) => void = () => {};
  const unsubscribe = vi.fn();
  const getUser = vi.fn(async (): Promise<{ data: { user: { id: string } | null }; error: { status?: number; name?: string } | null }> => ({ data: { user: { id: active } }, error: null }));
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> => ({ data: name === "portal_people_read" ? snapshot() : receipt(args.p_request_id), error: null }));
  const client = { auth: { getUser, onAuthStateChange: (fn: typeof callback) => { callback = fn; return { data: { subscription: { unsubscribe } } }; } }, rpc } as unknown as SupabaseClient;
  const repository = new SupabasePeopleRepository(client);
  return { repository, getUser, rpc, unsubscribe, change: (next: string, event = "SIGNED_IN") => { active = next; callback(event, next ? { user: { id: next } } : null); } };
}

it("verifies the actor before and after each RPC and binds all calls to the selected project", async () => {
  const f = fixture();
  expect(await f.repository.read(scope)).toEqual(snapshot());
  expect(f.rpc).toHaveBeenNthCalledWith(1, "portal_people_read", { p_project_id: projectId, p_expected_actor_id: actor });
  expect(f.getUser).toHaveBeenCalledTimes(2);
  expect(await f.repository.execute(scope, requestId, command())).toEqual(receipt());
  expect(f.rpc).toHaveBeenNthCalledWith(2, "portal_people_command", { p_project_id: projectId, p_expected_actor_id: actor, p_request_id: requestId, p_command: command() });
  expect(f.getUser).toHaveBeenCalledTimes(4);
  f.repository.dispose(); f.repository.dispose();
  expect(f.unsubscribe).toHaveBeenCalledTimes(1);
});

it("refuses a different verified actor for both reads and writes without reaching RPC", async () => {
  const f = fixture();
  f.getUser.mockResolvedValue({ data: { user: { id } }, error: null });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "access", mayHaveCommitted: false });
  await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "access", mayHaveCommitted: false });
  expect(f.rpc).not.toHaveBeenCalled();
});

it("does not trust session callbacks as a substitute for fresh server authentication", async () => {
  const f = fixture(); f.change(actor);
  f.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "access" });
  expect(f.rpc).not.toHaveBeenCalled();
});

it("clones the command and scope before the first authentication await", async () => {
  const f = fixture(), gate = deferred<Awaited<ReturnType<typeof f.getUser>>>();
  f.getUser.mockImplementationOnce(() => gate.promise);
  const input = command(), selected = { ...scope };
  const pending = f.repository.execute(selected, requestId, input);
  if (input.type === "savePerson") { input.data.name = "합성 수정 이름"; input.data.extraValues[id] = "changed"; }
  selected.projectId = id;
  gate.resolve({ data: { user: { id: actor } }, error: null });
  await pending;
  expect(f.rpc.mock.calls[0][1]).toEqual({ p_project_id: projectId, p_expected_actor_id: actor, p_request_id: requestId, p_command: command() });
});

it("fences a late read when another project is selected", async () => {
  const f = fixture(), gate = deferred<{ data: unknown; error: null }>();
  f.rpc.mockImplementationOnce(() => gate.promise);
  const previous = f.repository.read(scope).catch(error => error);
  await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  f.rpc.mockResolvedValueOnce({ data: { ...snapshot(), projectId: id }, error: null });
  expect(await f.repository.read({ userId: actor, projectId: id })).toMatchObject({ projectId: id });
  gate.resolve({ data: snapshot(), error: null });
  expect(await previous).toMatchObject({ code: "access", mayHaveCommitted: false });
});

it.each(["SIGNED_IN", "SIGNED_OUT"])("fences private responses on an account event %s", async event => {
  const f = fixture(), gate = deferred<{ data: unknown; error: null }>();
  f.rpc.mockImplementationOnce(() => gate.promise);
  const previous = f.repository.read(scope).catch(error => error);
  await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  f.change(event === "SIGNED_OUT" ? "" : id, event);
  gate.resolve({ data: snapshot(), error: null });
  expect(await previous).toMatchObject({ code: "access" });
});

it("marks a late write acknowledgment as possibly committed after disposal and permanently refuses reuse", async () => {
  const f = fixture(), gate = deferred<{ data: unknown; error: null }>();
  f.rpc.mockImplementationOnce(() => gate.promise);
  const previous = f.repository.execute(scope, requestId, command()).catch(error => error);
  await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  f.repository.dispose(); gate.resolve({ data: receipt(), error: null });
  expect(await previous).toMatchObject({ code: "access", mayHaveCommitted: true });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "access" });
  await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "access" });
  expect(f.rpc).toHaveBeenCalledTimes(1);
});

it("rechecks server authentication after a successful mutation response", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce({ data: { user: { id: actor } }, error: null });
  f.getUser.mockResolvedValueOnce({ data: { user: { id } }, error: null });
  await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "access", mayHaveCommitted: true });
  expect(f.rpc).toHaveBeenCalledTimes(1);
});

it("distinguishes lost acknowledgment from explicit CAS and input rejections without exposing server details", async () => {
  const f = fixture(); f.rpc.mockRejectedValueOnce(new Error("synthetic transport failure"));
  await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "40001", message: "synthetic private detail" } });
  const conflict = await f.repository.execute(scope, requestId, command()).catch(error => error);
  expect(conflict).toMatchObject({ code: "conflict", mayHaveCommitted: false });
  expect(conflict.message).not.toContain("synthetic private detail");
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "23514" } });
  await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "invalid", mayHaveCommitted: false });
});

it("treats malformed reads as unavailable and malformed save acknowledgments as uncertain", async () => {
  const f = fixture();
  f.rpc.mockResolvedValueOnce({ data: { ...snapshot(), projectId: id }, error: null });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "unavailable", mayHaveCommitted: false });
  f.rpc.mockResolvedValueOnce({ data: { ...receipt(), revision: 99 }, error: null });
  await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
  f.rpc.mockResolvedValueOnce({ data: { ...receipt(), requestId: id }, error: null });
  await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
});

it("allows a smaller retry after an explicit server cancellation without claiming an unknown commit", async () => {
  const f = fixture();
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "synthetic private SQL detail" } });
  const error = await f.repository.execute(scope, requestId, command()).catch(error => error);
  expect(error).toMatchObject({ code: "cancelled", mayHaveCommitted: false });
  expect(error.message).toContain("취소");
  expect(error.message).not.toContain("synthetic private SQL detail");
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "57014" } });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "unavailable", mayHaveCommitted: false });
});

it("preserves uncertainty if authentication fails to refresh after a write", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce({ data: { user: { id: actor } }, error: null });
  f.getUser.mockRejectedValueOnce(new Error("synthetic auth outage"));
  await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
});

it("rejects unexpected command fields and invalid request IDs before authentication or mutation", async () => {
  const f = fixture();
  await expect(f.repository.execute(scope, requestId, { ...command(), canApprove: true } as unknown as PeopleCommand)).rejects.toBeInstanceOf(PeopleCloudError);
  await expect(f.repository.execute(scope, "invalid", command())).rejects.toMatchObject({ code: "invalid" });
  expect(f.getUser).not.toHaveBeenCalled(); expect(f.rpc).not.toHaveBeenCalled();
});

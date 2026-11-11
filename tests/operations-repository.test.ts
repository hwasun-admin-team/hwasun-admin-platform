import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OpsCommand, OpsSnapshot } from "../src/operations-types";
import { OpsCloudError, SupabaseOperationsRepository } from "../src/operations-repository";
const actor = "81000000-0000-4000-8000-000000000001", projectId = "82000000-0000-4000-8000-000000000001", id = "83000000-0000-4000-8000-000000000001", requestId = "84000000-0000-4000-8000-000000000001";
const scope = { userId: actor, projectId };
const snapshot = (): OpsSnapshot => ({ contractVersion: "operations-ledger-1", projectId, role: "operator", programs: [], learners: [], enrollments: [], items: [], purchases: [], movements: [] });
const command = (): OpsCommand => ({ type: "save", entity: "item", id, expectedRevision: 0, data: { name: "합성 시험 물품", spec: "", unit: "개", kind: "consumable", location: "", minimumQuantity: 0, active: true, notes: "" } });
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { resolve, promise }; };
function fixture() {
 let active = actor; let callback: (event: string, session: { user: { id: string } } | null) => void = () => {};
 const unsubscribe = vi.fn();
 const getUser = vi.fn(async () => ({ data: { user: { id: active } }, error: null }));
 const rpc = vi.fn(async (name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> => ({ data: name === "portal_operations_read" ? snapshot() : { contractVersion: "operations-ledger-1", requestId: args.p_request_id, id, revision: 1, importedCount: 0 }, error: null }));
 const client = { auth: { getUser, onAuthStateChange: (fn: typeof callback) => { callback = fn; return { data: { subscription: { unsubscribe } } }; } }, rpc } as unknown as SupabaseClient;
 const repository = new SupabaseOperationsRepository(client);
 return { repository, getUser, rpc, unsubscribe, change: (next: string, event = "SIGNED_IN") => { active = next; callback(event, next ? { user: { id: next } } : null); } };
}
it("binds every RPC to verified actor and project and validates complete response contracts", async () => {
 const f = fixture(); expect(await f.repository.read(scope)).toEqual(snapshot());
 expect(f.rpc).toHaveBeenCalledWith("portal_operations_read", { p_project_id: projectId, p_expected_actor_id: actor });
 expect(f.getUser).toHaveBeenCalledTimes(2);
 expect(await f.repository.execute(scope, requestId, command())).toMatchObject({ requestId, id, revision: 1 });
 f.repository.dispose(); expect(f.unsubscribe).toHaveBeenCalledTimes(1);
});
it("refuses an unverified actor before reading or writing", async () => {
 const f = fixture(); f.change(id);
 await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "access" }); expect(f.rpc).not.toHaveBeenCalled();
});
it("clones mutations before the first authentication await", async () => {
 const f = fixture(), gate = deferred<{ data: { user: { id: string } }; error: null }>();
 f.getUser.mockImplementationOnce(() => gate.promise);
 const input = command(); const pending = f.repository.execute(scope, requestId, input);
 if (input.type === "save" && input.entity === "item") input.data.name = "changed after click";
 gate.resolve({ data: { user: { id: actor } }, error: null }); await pending;
 expect(f.rpc.mock.calls[0][1].p_command).toMatchObject({ data: { name: "합성 시험 물품" } });
});
it("cannot return an old project's late read after scope selection changes", async () => {
 const f = fixture(), gate = deferred<{ data: unknown; error: null }>();
 f.rpc.mockImplementationOnce(() => gate.promise);
 const old = f.repository.read(scope); const oldError = old.catch(e => e);
 await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
 const nextProject = id; f.rpc.mockResolvedValueOnce({ data: { ...snapshot(), projectId: nextProject }, error: null });
 expect(await f.repository.read({ userId: actor, projectId: nextProject })).toMatchObject({ projectId: nextProject });
 gate.resolve({ data: snapshot(), error: null }); expect(await oldError).toMatchObject({ code: "access" });
});
it("account callbacks fence late private responses and disposal permanently ends requests", async () => {
 const f = fixture(), gate = deferred<{ data: unknown; error: null }>(); f.rpc.mockImplementationOnce(() => gate.promise);
 const pending = f.repository.read(scope); const error = pending.catch(e => e);
 await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1)); f.change(id);
 gate.resolve({ data: snapshot(), error: null }); expect(await error).toMatchObject({ code: "access" });
 f.repository.dispose(); await expect(f.repository.read({ userId: id, projectId })).rejects.toMatchObject({ code: "access" });
});
it("keeps transport uncertainty distinct from known CAS and input rejection", async () => {
 const f = fixture(); f.rpc.mockRejectedValueOnce(new Error("offline"));
 await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
 f.rpc.mockResolvedValueOnce({ data: null, error: { code: "40001", message: "server details must stay hidden" } });
 await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "conflict", mayHaveCommitted: false });
 f.rpc.mockResolvedValueOnce({ data: null, error: { code: "23514" } });
 await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "invalid" });
});
it("malformed acknowledgements stay uncertain and malformed reads never become empty success", async () => {
 const f = fixture(); f.rpc.mockResolvedValueOnce({ data: { ...snapshot(), projectId: id }, error: null });
 await expect(f.repository.read(scope)).rejects.toMatchObject({ code: "unavailable" });
 f.rpc.mockResolvedValueOnce({ data: { contractVersion: "operations-ledger-1", requestId, id, revision: 99, importedCount: 0 }, error: null });
 await expect(f.repository.execute(scope, requestId, command())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
});
it("invalid local data never reaches a remote mutation", async () => {
 const f = fixture(); await expect(f.repository.execute(scope, requestId, { ...command(), canApprove: true } as unknown as OpsCommand)).rejects.toBeInstanceOf(OpsCloudError);
 expect(f.rpc).not.toHaveBeenCalled(); expect(f.getUser).not.toHaveBeenCalled();
});

import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SupabaseDocumentCloudRepository, DocumentCloudError, documentMime, documentMaxBytes,
  parseDocumentRecord, type DocumentRecord, type DocumentVersion,
} from "../src/document-cloud-repository";
const project = "10000000-0000-4000-8000-000000000001", actor = "20000000-0000-4000-8000-000000000001", otherActor = "20000000-0000-4000-8000-000000000002";
const doc = "30000000-0000-4000-8000-000000000001", version = "40000000-0000-4000-8000-000000000001", nextVersion = "40000000-0000-4000-8000-000000000002";
const scope = { userId: actor, projectId: project }, at = "2026-11-06T00:00:00Z", bytes = new TextEncoder().encode("%PDF-1.7\nsoftware-test-only"), mime = "application/pdf";
function record(): DocumentRecord { return { id: doc, projectId: project, filename: "test.pdf", mime, size: bytes.length, revision: 1, originalVersionId: version, currentVersionId: version, createdAt: at, updatedAt: at, createdBy: actor }; }
const path = (v = version) => `${project}/${actor}/${doc}/${v}`;
async function hash(data = bytes) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(data).buffer))].map(b => b.toString(16).padStart(2, "0")).join(""); }
async function ver(): Promise<DocumentVersion> { return { id: version, documentId: doc, version: 1, filename: "test.pdf", mime, size: bytes.length, sha256: await hash(), path: path(), createdAt: at, createdBy: actor }; }
type Result = { data: unknown; error: { code?: string; statusCode?: number } | null };
type AuthCallback = Parameters<SupabaseClient["auth"]["onAuthStateChange"]>[0];
function deferred<T>() { let resolve!: (v: T) => void;const promise = new Promise<T>(yes => { resolve = yes; });return { promise, resolve }; }
function transport(ids = [doc, version]) {
  let callback: AuthCallback = async () => {};let user = actor;let prepared: Record<string, unknown> | null = null;
  const getUser = vi.fn(async () => ({ data: { user: { id: user } }, error: null }));
  const unsubscribe = vi.fn();
  const upload = vi.fn(async () => ({ data: { path: path() }, error: null }));
  const download = vi.fn(async () => ({ data: new Blob([bytes]), error: null }));
  const remove = vi.fn(async () => ({ data: [], error: null }));
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>): Promise<Result> => {
    if (name === "portal_document_read") return { data: { contractVersion: "document-library-1", projectId: project, role: "developer", documents: [], versions: [] }, error: null };
    const command = args.p_command as Record<string, unknown>;
    if (command.type === "prepare") { prepared = command;return { data: { uploadId: args.p_upload_id, path: `${project}/${actor}/${command.documentId}/${args.p_upload_id}` }, error: null }; }
    if (command.type === "cancel") return { data: { cancelled: true }, error: null };
    return { data: { ...record(), revision: Number(prepared!.expectedRevision) + 1, currentVersionId: args.p_upload_id, size: prepared!.size, filename: prepared!.filename, mime: prepared!.mime }, error: null };
  });
  const client = { auth: { getUser, onAuthStateChange: (cb: AuthCallback) => { callback = cb;return { data: { subscription: { unsubscribe } } }; } }, rpc, storage: { from: vi.fn(() => ({ upload, download, remove })) } } as unknown as SupabaseClient;
  const repository = new SupabaseDocumentCloudRepository(client, () => ids.shift()!);
  return { repository, rpc, getUser, upload, download, remove, unsubscribe, setUser: (id: string) => { user = id; }, emit: (id: string | null) => callback(id ? "SIGNED_IN" : "SIGNED_OUT", id ? { user: { id } } as Parameters<AuthCallback>[1] : null) };
}
function file() { return new File([bytes], "test.pdf", { type: mime }); }
async function readResponse() { return { data: { contractVersion: "document-library-1", projectId: project, role: "reviewer", documents: [record()], versions: [await ver()] }, error: null }; }

describe("actual document transport", () => {
  it("accepts only supported real-file names and validates response identity", () => {
    expect(documentMime("교육.hwpx")).toBe("application/vnd.hancom.hwpx");expect(documentMime("원본.HWP")).toBe("application/x-hwp");
    for (const name of ["../x.pdf", "x\\x.hwp", "x.html", "x\n.pdf", ""]) expect(() => documentMime(name)).toThrow(DocumentCloudError);
    expect(parseDocumentRecord(record())).toEqual(record());
    for (const value of [{ ...record(), projectId: "local" }, { ...record(), revision: 0 }, { ...record(), mime: "text/html" }, { ...record(), admin: true }, { ...record(), size: documentMaxBytes + 1 }]) expect(() => parseDocumentRecord(value)).toThrow(DocumentCloudError);
  });
  it("starts empty and reads only the explicitly verified actor/project scope", async () => {
    const t = transport();expect(await t.repository.list(scope)).toEqual([]);
    expect(t.rpc).toHaveBeenCalledWith("portal_document_read", { p_project_id: project, p_expected_actor_id: actor, p_document_id: null });
    t.setUser(otherActor);await expect(t.repository.list(scope)).rejects.toMatchObject({ code: "access" });expect(t.rpc).toHaveBeenCalledTimes(1);
  });
  it("uploads once to a private reserved immutable path with upsert false, then commits", async () => {
    const t = transport();const result = await t.repository.upload(scope, file());expect(result).toEqual(record());
    expect(t.upload).toHaveBeenCalledTimes(1);const call = t.upload.mock.calls[0] as unknown as [string, Blob, { upsert: boolean; contentType: string; cacheControl: string }];
    expect(call[0]).toBe(path());expect(call[2]).toEqual({ upsert: false, contentType: mime, cacheControl: "0" });expect(new Uint8Array(await call[1].arrayBuffer())).toEqual(bytes);
    expect(t.rpc.mock.calls.map(c => (c[1].p_command as { type: string }).type)).toEqual(["prepare", "commit"]);
    expect(t.remove).not.toHaveBeenCalled();
  });
  it("copies edited bytes before authentication/network awaits and sends CAS expected revision", async () => {
    const t = transport([nextVersion]), pending = deferred<Awaited<ReturnType<typeof t.getUser>>>();t.getUser.mockImplementationOnce(() => pending.promise);
    const edited = new Uint8Array(bytes), saving = t.repository.save(scope, doc, 1, edited, "test.pdf", mime);edited.fill(0);pending.resolve({ data: { user: { id: actor } }, error: null });
    expect((await saving).revision).toBe(2);const prepare = t.rpc.mock.calls[0][1].p_command as Record<string, unknown>;
    expect(prepare.expectedRevision).toBe(1);expect(prepare.sha256).toBe(await hash());expect(t.upload).toHaveBeenCalledTimes(1);
  });
  it("loads authenticated private bytes, checks size and hash, never creates public/signed URLs", async () => {
    const t = transport();t.rpc.mockResolvedValueOnce(await readResponse());const loaded = await t.repository.load(scope, doc);
    expect(loaded.bytes).toEqual(bytes);expect(loaded.version.id).toBe(version);expect(t.download).toHaveBeenCalledWith(path());
    t.rpc.mockResolvedValueOnce(await readResponse());t.download.mockResolvedValueOnce({ data: new Blob([new Uint8Array(bytes.length)]), error: null });
    await expect(t.repository.load(scope, doc)).rejects.toMatchObject({ code: "contract" });
  });
  it("rejects a substituted download path before requesting any bytes", async () => {
    const t = transport(), response = await readResponse();response.data.versions[0].path = `${project}/${otherActor}/${doc}/${version}`;t.rpc.mockResolvedValueOnce(response);
    await expect(t.repository.load(scope, doc)).rejects.toMatchObject({ code: "contract" });expect(t.download).not.toHaveBeenCalled();
  });
  it("cancels a known losing CAS before cleanup; never deletes an uncertain committed upload", async () => {
    const t = transport();const originalRpc = t.rpc.getMockImplementation()!;
    t.rpc.mockImplementation(async (name, args) => (args.p_command as { type: string }).type === "commit" ? { data: null, error: { code: "40001" } } : originalRpc(name, args));
    await expect(t.repository.upload(scope, file())).rejects.toMatchObject({ code: "conflict", mayHaveCommitted: false });
    expect(t.rpc.mock.calls.map(c => (c[1].p_command as { type: string }).type)).toEqual(["prepare", "commit", "cancel"]);expect(t.remove).toHaveBeenCalledWith([path()]);
    const uncertain = transport(), uncertainRpc = uncertain.rpc.getMockImplementation()!;
    uncertain.rpc.mockImplementation(async (name, args) => { if ((args.p_command as { type: string }).type === "commit") throw new Error("fabricated connection drop");return uncertainRpc(name, args); });
    await expect(uncertain.repository.upload(scope, file())).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });expect(uncertain.remove).not.toHaveBeenCalled();expect(uncertain.rpc).toHaveBeenCalledTimes(2);
  });
  it("does not clean up when cancellation outcome is unknown or already committed", async () => {
    const t = transport(), originalRpc = t.rpc.getMockImplementation()!;
    t.rpc.mockImplementation(async (name, args) => { const op = (args.p_command as { type: string }).type;if (op === "commit") return { data: null, error: { code: "40001" } };if (op === "cancel") return { data: { cancelled: false }, error: null };return originalRpc(name, args); });
    await expect(t.repository.upload(scope, file())).rejects.toMatchObject({ code: "conflict" });expect(t.remove).not.toHaveBeenCalled();
  });
  it("discards late downloads and RPC replies after account or explicit project invalidation", async () => {
    const t = transport(), pending = deferred<{ data: Blob; error: null }>();t.rpc.mockResolvedValueOnce(await readResponse());t.download.mockImplementationOnce(() => pending.promise);
    const loading = t.repository.load(scope, doc);await vi.waitFor(() => expect(t.download).toHaveBeenCalled());t.emit(otherActor);pending.resolve({ data: new Blob([bytes]), error: null });
    await expect(loading).rejects.toMatchObject({ code: "access" });
    const next = transport(), delayed = deferred<Result>();next.rpc.mockImplementationOnce(() => delayed.promise);const listing = next.repository.list(scope);await vi.waitFor(() => expect(next.rpc).toHaveBeenCalled());next.repository.invalidate();delayed.resolve({ data: { contractVersion: "document-library-1", projectId: project, role: "developer", documents: [], versions: [] }, error: null });await expect(listing).rejects.toMatchObject({ code: "access" });
  });
  it("rejects extension/signature/size mismatch before creating an upload reservation", async () => {
    const t = transport();await expect(t.repository.upload(scope, new File(["not-a-pdf"], "test.pdf"))).rejects.toMatchObject({ code: "contract" });
    await expect(t.repository.upload(scope, new File([], "empty.pdf"))).rejects.toMatchObject({ code: "contract" });
    await expect(t.repository.save(scope, doc, 1, bytes, "test.hwpx", mime)).rejects.toMatchObject({ code: "contract" });expect(t.rpc).not.toHaveBeenCalled();
    t.repository.dispose();expect(t.unsubscribe).toHaveBeenCalledOnce();await expect(t.repository.list(scope)).rejects.toMatchObject({ code: "access" });
  });
});

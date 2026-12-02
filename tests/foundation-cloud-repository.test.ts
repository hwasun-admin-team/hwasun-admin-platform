import { expect, test, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseFoundationRepository, FoundationCloudError, parseFoundationMetadata, type FoundationMetadata, type FoundationItem, type FoundationVersion } from "../src/foundation-cloud-repository";
const project = "a1000000-0000-4000-8000-000000000001", actor = "a2000000-0000-4000-8000-000000000001", other = "a2000000-0000-4000-8000-000000000002";
const operation = "a3000000-0000-4000-8000-000000000001", operation2 = "a3000000-0000-4000-8000-000000000002";
const scope = { userId: actor, projectId: project }, at = "2026-11-11T00:00:00Z";
const bytes = new TextEncoder().encode("column,value\nsynthetic,1\n");
const metadata: FoundationMetadata = { bundleId: "programs", programId: "synthetic-program", title: "검증용 자료", documentKind: "schedule", visibility: "operators", reviewNote: "첫 줄\n둘째 줄\t확인" };
const file = () => new File([bytes], "synthetic.csv", { type: "text/csv" });
type Result = { data: unknown; error: { code?: string; statusCode?: string } | null };
type Callback = Parameters<SupabaseClient["auth"]["onAuthStateChange"]>[0];
function fixture() {
  let user = actor, denied = false, initialized = true, lostCommit = false, revokeOnDownload = false, switchOnCommit = false;
  let item: FoundationItem | null = null; const versions: FoundationVersion[] = [], receipts = new Map<string, FoundationItem>();
  const reservations = new Map<string, Record<string, unknown>>(), objects = new Map<string, Blob>(), callbacks = new Set<Callback>();
  const getUser = vi.fn(async () => ({ data: { user: { id: user } }, error: null }));
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>): Promise<Result> => {
    if (denied) return { data: null, error: { code: "42501" } };
    if (name === "portal_foundation_read") {
      if (!initialized) return { data: null, error: { code: "P0002" } };
      return { data: { contractVersion: "foundation-library-1", projectId: project, role: "operator", canApprove: true, items: item ? [item] : [], versions: args.p_item_id ? versions : [], operators: [{ userId: actor, canApprove: true, grantedBy: actor, createdAt: at }] }, error: null };
    }
    const command = args.p_command as Record<string, unknown>, request = args.p_request_id as string;
    if (command.type === "bootstrap") { initialized = true; return { data: { operator: true, canApprove: true }, error: null }; }
    if (command.type === "prepare") {
      reservations.set(request, command);
      return { data: { uploadId: request, path: `${project}/${actor}/${command.itemId}/${request}`, committed: receipts.has(request) }, error: null };
    }
    if (command.type === "commit") {
      if (!receipts.has(request)) {
        const p = reservations.get(request)!;
        item = { id: p.itemId as string, projectId: project, filename: p.filename as string, mime: p.mime as string, size: p.size as number, revision: (p.expectedRevision as number) + 1, originalVersionId: item?.originalVersionId ?? request, currentVersionId: request, metadata: p.metadata as FoundationMetadata, reviewState: "draft", submittedBy: null, approvedBy: null, approvedRevision: null, createdBy: actor, createdAt: at, updatedAt: at };
        versions.push({ id: request, itemId: item.id, version: item.revision, filename: item.filename, mime: item.mime, size: item.size, sha256: p.sha256 as string, path: `${project}/${actor}/${item.id}/${request}`, metadata: item.metadata, createdBy: actor, createdAt: at });
        receipts.set(request, structuredClone(item));
      }
      if (switchOnCommit) { user = other; for (const callback of callbacks) callback("SIGNED_IN", { user: { id: other } } as never); }
      if (lostCommit) { lostCommit = false; throw new Error("synthetic lost response"); }
      return { data: receipts.get(request), error: null };
    }
    if (command.type === "submit" || command.type === "approve") {
      if (!item) return { data: null, error: { code: "42501" } };
      item = { ...item, reviewState: command.type === "submit" ? "submitted" : "approved", submittedBy: actor, approvedBy: command.type === "approve" ? actor : null, approvedRevision: command.type === "approve" ? item.revision : null };
      return { data: item, error: null };
    }
    return { data: { granted: true }, error: null };
  });
  const upload = vi.fn(async (path: string, value: Blob, options: { upsert: boolean }) => { expect(options.upsert).toBe(false); objects.set(path, value); return { data: { path }, error: null }; });
  const download = vi.fn(async (path: string) => { const result = { data: objects.get(path) ?? null, error: null }; if (revokeOnDownload) denied = true; return result; });
  const client = { auth: { getUser, onAuthStateChange: (callback: Callback) => { callbacks.add(callback); return { data: { subscription: { unsubscribe: () => callbacks.delete(callback) } } }; } }, rpc, storage: { from: vi.fn((bucket: string) => { expect(bucket).toBe("hwasun-foundation"); return { upload, download }; }) } } as unknown as SupabaseClient;
  return { client, rpc, getUser, upload, download, versions, objects, loseCommit: () => { lostCommit = true; }, revokeOnDownload: () => { revokeOnDownload = true; }, switchOnCommit: () => { switchOnCommit = true; }, notInitialized: () => { initialized = false; }, deny: () => { denied = true; } };
}

test("metadata permits multiline review notes but cannot claim approval or teach finance", () => {
  expect(parseFoundationMetadata(metadata).reviewNote).toContain("\n");
  expect(() => parseFoundationMetadata({ ...metadata, approvedBy: actor })).toThrow(FoundationCloudError);
  expect(() => parseFoundationMetadata({ ...metadata, visibility: "teaching", bundleId: "contracts" })).toThrow(FoundationCloudError);
  expect(() => parseFoundationMetadata({ ...metadata, appliesFrom: "2026-02-30" })).toThrow(FoundationCloudError);
});

test("private original and next revision use immutable uploads and verified downloads", async () => {
  const api = fixture(), repo = new SupabaseFoundationRepository(api.client);
  const first = await repo.uploadNew(scope, file(), metadata, operation);
  const second = await repo.uploadRevision(scope, first.id, first.revision, file(), { ...metadata, title: "검증 개정본" }, operation2);
  expect(first.originalVersionId).toBe(operation);
  expect(second).toMatchObject({ revision: 2, originalVersionId: operation, currentVersionId: operation2 });
  expect(api.upload).toHaveBeenCalledTimes(2);
  expect((await repo.history(scope, first.id))).toHaveLength(2);
  const original = await repo.download(scope, first.id, operation);
  expect(original.bytes).toEqual(bytes);
  expect(original.version.version).toBe(1);
  expect(api.rpc.mock.calls.filter(([name]) => name === "portal_foundation_read").length).toBeGreaterThanOrEqual(3);
  repo.dispose();
});

test("uncertain commit retries the same receipt across a fresh client without another upload", async () => {
  const api = fixture(); api.loseCommit();
  const firstClient = new SupabaseFoundationRepository(api.client);
  await expect(firstClient.uploadNew(scope, file(), metadata, operation)).rejects.toMatchObject({ code: "indeterminate", mayHaveCommitted: true });
  firstClient.dispose();
  const retryClient = new SupabaseFoundationRepository(api.client);
  const saved = await retryClient.uploadNew(scope, file(), metadata, operation);
  expect(saved).toMatchObject({ id: operation, revision: 1, currentVersionId: operation });
  expect(api.versions).toHaveLength(1);
  expect(api.upload).toHaveBeenCalledTimes(1);
  retryClient.dispose();
});

test("new item identity can be independent of an immutable upload request", async () => {
  const api = fixture(), repo = new SupabaseFoundationRepository(api.client);
  const itemId = "a4000000-0000-4000-8000-000000000001";
  const saved = await repo.uploadNew(scope, file(), metadata, operation, itemId);
  expect(saved).toMatchObject({ id: itemId, revision: 1, currentVersionId: operation });
  expect(api.rpc).toHaveBeenCalledWith("portal_foundation_command", expect.objectContaining({
    p_request_id: operation,
    p_command: expect.objectContaining({ type: "prepare", itemId, expectedRevision: 0 }),
  }));
  expect(api.objects.has(`${project}/${actor}/${itemId}/${operation}`)).toBe(true);
  expect((await repo.download(scope, itemId)).bytes).toEqual(bytes);
  repo.dispose();
});

test("post-download authorization recheck rejects bytes after permission revocation", async () => {
  const api = fixture(), repo = new SupabaseFoundationRepository(api.client);
  const saved = await repo.uploadNew(scope, file(), metadata, operation); api.revokeOnDownload();
  await expect(repo.download(scope, saved.id)).rejects.toMatchObject({ code: "access", reason: "denied" });
  repo.dispose();
});

test("digest mismatch never returns a stored original", async () => {
  const api = fixture(), repo = new SupabaseFoundationRepository(api.client);
  const saved = await repo.uploadNew(scope, file(), metadata, operation);
  const path = `${project}/${actor}/${saved.id}/${operation}`;
  api.objects.set(path, new Blob([new Uint8Array(bytes.length)]));
  await expect(repo.download(scope, saved.id)).rejects.toMatchObject({ code: "contract" });
  repo.dispose();
});

test("auth changes invalidate a late commit response without exposing another account data", async () => {
  const api = fixture(), repo = new SupabaseFoundationRepository(api.client); api.switchOnCommit();
  await expect(repo.uploadNew(scope, file(), metadata, operation)).rejects.toMatchObject({ code: "access", mayHaveCommitted: true });
  expect(api.versions).toHaveLength(1);
  repo.dispose();
});

test("uninitialized project differs from denied access and can bootstrap explicitly", async () => {
  const api = fixture(), repo = new SupabaseFoundationRepository(api.client); api.notInitialized();
  await expect(repo.list(scope)).rejects.toMatchObject({ code: "access", reason: "not_initialized" });
  expect((await repo.bootstrap(scope))).toMatchObject({ role: "operator", canApprove: true, items: [] });
  api.deny(); await expect(repo.list(scope)).rejects.toMatchObject({ code: "access", reason: "denied" });
  repo.dispose();
});

test("submission and approval are separate confirmed actions on the expected revision", async () => {
  const api = fixture(), repo = new SupabaseFoundationRepository(api.client);
  const saved = await repo.uploadNew(scope, file(), metadata, operation);
  expect((await repo.submit(scope, saved.id, 1)).reviewState).toBe("submitted");
  expect((await repo.approve(scope, saved.id, 1))).toMatchObject({ reviewState: "approved", approvedRevision: 1, approvedBy: actor });
  repo.dispose();
});

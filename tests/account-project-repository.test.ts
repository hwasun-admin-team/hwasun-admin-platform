import { it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseRepository, AccessUnavailable } from "../src/supabase-repository";
import { emptyAccessPermissions } from "../src/account-access-model";
import type { AccessEntry, AccessProject } from "../src/account-access-types";

const actor = "95000000-0000-4000-8000-000000000001", other = "95000000-0000-4000-8000-000000000002", project = "96000000-0000-4000-8000-000000000001";
function entry(mode: "staff" | "instructor" = "staff"): AccessEntry {
  const permissions = emptyAccessPermissions(); permissions.programs.read = true;
  const scope: AccessProject = { id: project, label: "합성 기관", code: "synthetic", mode, canManage: false, accountRevision: 1, instructorId: mode === "instructor" ? other : null, permissions };
  return { contractVersion: "account-access-1", actorId: actor, institutions: [], projects: [scope], requests: [] };
}
function fixture(data = entry()) {
  const tables: string[] = [], getUser = vi.fn(async () => ({ data: { user: { id: actor, email: "synthetic@example.invalid", app_metadata: {}, user_metadata: { role: "coordinator" } } }, error: null }));
  const rpc = vi.fn(async () => ({ data: structuredClone(data), error: null }));
  const client = { auth: { getUser }, rpc, from: (table: string) => {
    tables.push(table); if (table !== "portal_memberships") throw new Error("Forbidden collaboration read in managed account path");
    const result = { data: [], error: null }; const chain = { select: () => chain, eq: () => chain, then: (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve) }; return chain;
  } } as unknown as SupabaseClient;
  return { repository: new SupabaseRepository(client), tables, rpc, getUser };
}
it.each(["staff", "instructor"] as const)("loads an approved %s project without membership or collaboration data", async mode => {
  const f = fixture(entry(mode)); expect(await f.repository.load()).toEqual({ schemaVersion: 1, tasks: [], feedback: [], decisions: [] });
  expect(f.tables).toEqual(["portal_memberships"]); expect(f.rpc).toHaveBeenCalledWith("portal_account_entry", { p_expected_actor_id: actor });
  expect(f.repository.accountAccess?.mode).toBe(mode); expect(f.repository.role).toBe(mode); expect(f.repository.projectId).toBe(project);
  expect(f.repository.businessAccess?.role).toBe(mode === "staff" ? "staff" : "instructor");
});
it("keeps unlinked applicants out of internal data despite self-declared administrator metadata", async () => {
  const data = entry(); data.projects = []; const f = fixture(data);
  await expect(f.repository.load()).rejects.toBeInstanceOf(AccessUnavailable);
  expect(f.tables).toEqual(["portal_memberships"]); expect(f.repository.accountAccess).toBeNull(); expect(f.repository.projectId).toBe("");
});
it("rejects mismatched entry identity before adopting its project", async () => {
  const data = entry(); data.actorId = other; const f = fixture(data);
  await expect(f.repository.load()).rejects.toThrow("응답"); expect(f.repository.accountAccess).toBeNull(); expect(f.tables).toEqual(["portal_memberships"]);
});
it("does not adopt an approved scope when the authenticated actor changes after the RPC", async () => {
  const f = fixture(); f.getUser.mockResolvedValueOnce({ data: { user: { id: actor, email: "synthetic@example.invalid", app_metadata: {}, user_metadata: { role: "coordinator" } } }, error: null });
  f.getUser.mockResolvedValueOnce({ data: { user: { id: other, email: "other@example.invalid", app_metadata: {}, user_metadata: { role: "coordinator" } } }, error: null });
  await expect(f.repository.load()).rejects.toBeInstanceOf(AccessUnavailable); expect(f.repository.accountAccess).toBeNull(); expect(f.repository.projectId).toBe("");
});
it("discards a late account entry after global invalidation", async () => {
  const f = fixture(); let release!: (v: { data: AccessEntry; error: null }) => void;
  f.rpc.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const pending = f.repository.load().catch(error => error); await vi.waitFor(() => expect(f.rpc).toHaveBeenCalledTimes(1));
  f.repository.invalidate(); release({ data: entry(), error: null }); expect(await pending).toBeInstanceOf(Error);
  expect(f.repository.accountAccess).toBeNull(); expect(f.repository.userId).toBe("");
});
it("sanitizes a failed identity refresh after the approved account RPC", async () => {
  const f = fixture(); f.getUser.mockResolvedValueOnce({ data: { user: { id: actor, email: "synthetic@example.invalid", app_metadata: {}, user_metadata: { role: "coordinator" } } }, error: null });
  f.getUser.mockRejectedValueOnce(new Error("synthetic private identity transport detail"));
  const error = await f.repository.load().catch(error => error);
  expect(error.message).toContain("다시 확인하지 못했습니다"); expect(error.message).not.toContain("synthetic private");
  expect(f.repository.accountAccess).toBeNull(); expect(f.repository.projectId).toBe("");
});

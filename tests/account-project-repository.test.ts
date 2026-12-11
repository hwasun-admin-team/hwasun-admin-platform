import { it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseRepository, AccessUnavailable } from "../src/supabase-repository";
import { emptyAccessPermissions } from "../src/account-access-model";
import type { AccessEntry, AccessProject } from "../src/account-access-types";
import { signupKinds, signupProfileMetadata, type SignupKind } from "../src/signup-profile";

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
function signupUser(id = actor, kind: SignupKind = "staff", name = "합성 신청인") {
  return { data: { user: { id, email: "synthetic@example.invalid", app_metadata: {}, user_metadata: { role: "operator", approved: true, permissions: { read: true }, ...signupProfileMetadata({ name, phone: "01000000000", kind }) } } }, error: null };
}
it.each(["staff", "instructor"] as const)("loads an approved %s project without membership or collaboration data", async mode => {
  const f = fixture(entry(mode)); expect(await f.repository.load()).toEqual({ schemaVersion: 1, tasks: [], feedback: [], decisions: [] });
  expect(f.tables).toEqual(["portal_memberships"]); expect(f.rpc).toHaveBeenCalledWith("portal_account_entry", { p_expected_actor_id: actor, p_include_signups: true, p_include_receiving: true });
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
  expect(f.repository.signupProfile).toBeNull(); expect(f.repository.userId).toBe(""); expect(f.repository.userEmail).toBe("");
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

it.each(signupKinds)("keeps the self-declared %s profile display separate from authorization", async kind => {
  const data = entry(); data.projects = []; const f = fixture(data);
  f.getUser.mockResolvedValue(signupUser(actor, kind));
  await expect(f.repository.load()).rejects.toBeInstanceOf(AccessUnavailable);
  expect(f.repository.signupProfile).toEqual({ name: "합성 신청인", phone: "01000000000", kind });
  expect(f.repository.accountAccess).toBeNull(); expect(f.repository.businessAccess).toBeNull(); expect(f.repository.role).toBe(""); expect(f.repository.projectId).toBe("");
  expect(f.tables).toEqual(["portal_memberships"]);
  expect(f.rpc).toHaveBeenCalledTimes(1); expect(f.rpc).toHaveBeenCalledWith("portal_account_entry", { p_expected_actor_id: actor, p_include_signups: true, p_include_receiving: true });
  f.repository.invalidate(); expect(f.repository.signupProfile).toBeNull();
});

it("uses the fresh verified actor's contact details after the managed account check", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce(signupUser(actor, "instructor", "이전 합성 이름"));
  f.getUser.mockResolvedValueOnce(signupUser(actor, "volunteer", "최신 합성 이름"));
  await f.repository.load();
  expect(f.repository.signupProfile).toEqual({ name: "최신 합성 이름", phone: "01000000000", kind: "volunteer" });
  expect(f.repository.accountAccess?.mode).toBe("staff");
});

it("clears contact details while the fresh identity check is pending and after a failed recheck", async () => {
  const f = fixture();
  let reject!: (error: Error) => void;
  f.getUser.mockResolvedValueOnce(signupUser());
  f.getUser.mockImplementationOnce(() => new Promise((_resolve, no) => { reject = no; }));
  const pending = f.repository.load().catch(error => error);
  await vi.waitFor(() => expect(f.getUser).toHaveBeenCalledTimes(2));
  expect(f.repository.signupProfile).toBeNull();
  reject(new Error("synthetic private transport detail"));
  expect((await pending).message).not.toContain("synthetic private");
  expect(f.repository.signupProfile).toBeNull();
});

it("does not restore a previous actor's contact details from a late initial identity response", async () => {
  const f = fixture(); let release!: (value: ReturnType<typeof signupUser>) => void;
  f.repository.signupProfile = { name: "이전 합성 이름", phone: "01000000000", kind: "staff" };
  f.getUser.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const pending = f.repository.load().catch(error => error);
  expect(f.repository.signupProfile).toBeNull();
  f.repository.invalidate(); release(signupUser());
  expect(await pending).toBeInstanceOf(Error); expect(f.repository.signupProfile).toBeNull();
  expect(f.rpc).not.toHaveBeenCalled();
});

it("preserves the current actor's profile when an older managed recheck resolves late", async () => {
  const first = entry(); first.projects = []; const f = fixture(first);
  const second = entry(); second.actorId = other; second.projects = [];
  let release!: (value: ReturnType<typeof signupUser>) => void;
  f.getUser.mockResolvedValueOnce(signupUser(actor));
  f.getUser.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  f.getUser.mockResolvedValueOnce(signupUser(other, "volunteer", "현재 합성 이름"));
  f.getUser.mockResolvedValueOnce(signupUser(other, "volunteer", "현재 합성 이름"));
  f.rpc.mockResolvedValueOnce({ data: first, error: null }).mockResolvedValueOnce({ data: second, error: null });
  const pending = f.repository.load().catch(error => error);
  await vi.waitFor(() => expect(f.getUser).toHaveBeenCalledTimes(2));
  f.repository.invalidate();
  await expect(f.repository.load()).rejects.toBeInstanceOf(AccessUnavailable);
  release(signupUser(actor)); expect(await pending).toBeInstanceOf(Error);
  expect(f.repository.userId).toBe(other);
  expect(f.repository.signupProfile).toEqual({ name: "현재 합성 이름", phone: "01000000000", kind: "volunteer" });
});

it("stops before membership and account reads when Auth explicitly returns an unconfirmed email account", async () => {
  const f = fixture();
  const user = { id: actor, email: "synthetic@example.invalid", app_metadata: { provider: "email" }, user_metadata: { role: "coordinator" }, email_confirmed_at: null };
  f.getUser.mockResolvedValueOnce({ data: { user }, error: null });
  await expect(f.repository.load()).rejects.toThrow("이메일 확인이 필요합니다");
  expect(f.tables).toEqual([]); expect(f.rpc).not.toHaveBeenCalled();
  expect(f.repository.userId).toBe(""); expect(f.repository.applicationState).toBe("unverified");
});

it("labels a volunteer only for a current program-read scope and the same project's own approval", async () => {
  const data = entry();
  const approval = { id: other, projectId: project, name: "합성 신청인", phone: "01000000000",
    status: "approved", revision: 2, createdAt: "2026-11-18T00:00:00Z", signupKind: "volunteer", source: "verified_signup" } as const;
  data.requests = [approval];
  const f = fixture(data);
  await f.repository.load();
  expect(f.repository.approvedVolunteer).toBe(true);
  data.requests = [{ ...approval, projectId: other }];
  await f.repository.load();
  expect(f.repository.approvedVolunteer).toBe(false);
  data.requests = [{ ...approval, status: "pending" }];
  await f.repository.load();
  expect(f.repository.approvedVolunteer).toBe(false);
  data.requests = [approval];
  data.projects[0].permissions.learners.read = true;
  await f.repository.load();
  expect(f.repository.approvedVolunteer).toBe(false);
});

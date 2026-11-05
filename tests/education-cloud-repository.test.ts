import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  educationCloudContractVersion,
  EducationCloudError,
  parseEducationCloudCommand,
  parseEducationCloudReceipt,
  parseEducationCloudSnapshot,
  SupabaseEducationCloudRepository,
  type EducationCloudCommand,
  type EducationCloudReceipt,
  type EducationCloudSnapshot,
} from "../src/education-cloud-repository";

const project = "10000000-0000-4000-8000-000000000001";
const otherProject = "10000000-0000-4000-8000-000000000002";
const actor = "20000000-0000-4000-8000-000000000001";
const otherActor = "20000000-0000-4000-8000-000000000002";
const session = "30000000-0000-4000-8000-000000000001";
const requestId = "40000000-0000-4000-8000-000000000001";
const at = "2026-11-05T08:00:00.123456+00:00";
const input = { program: "가상 교육", academicYear: "2026", date: "2026-11-05", periodLabel: "오전 1교시", instructorAlias: "가상 강사", status: "planned" as const };
const command: EducationCloudCommand = { type: "saveJournal", sessionId: session, expectedSessionRevision: 1, expectedJournalRevision: null, content: { activity: "가상 활동", nextPlan: "가상 다음 계획", actualMinutes: 40 } };
function receipt(): EducationCloudReceipt {
  return { contractVersion: educationCloudContractVersion, requestId, projectId: project, actorId: actor, operation: "saveJournal", sessionId: session, sessionRevision: 1, journalRevision: 1, contentVersion: 1, createdAt: at };
}
function snapshot(): EducationCloudSnapshot {
  return { contractVersion: educationCloudContractVersion, projectId: project, role: "coordinator", sessions: [{ ...input, id: session, revision: 1, createdBy: actor, createdAt: at }], journals: [{ sessionId: session, revision: 1, status: "draft", submittedVersion: null, finalizedVersion: null, versions: [{ version: 1, templateVersion: "education-dev-1", activity: "가상 활동", nextPlan: "가상 다음 계획", actualMinutes: 40, createdBy: actor, createdAt: at }], events: [{ sequence: 1, action: "save", version: 1, reason: "", actorId: actor, createdAt: at }] }] };
}
type Result = { data: unknown; error: { code?: string; message?: string } | null };
type AuthCallback = Parameters<SupabaseClient["auth"]["onAuthStateChange"]>[0];
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function transport(responses: (Result | Error | (() => Promise<Result>))[] = []) {
  let authCallback: AuthCallback = async () => {};
  const unsubscribe = vi.fn();
  const getUser = vi.fn(async () => ({ data: { user: { id: actor } }, error: null }));
  const rpc = vi.fn(async (_name: string, _args: unknown): Promise<Result> => {
    const next = responses.shift();
    if (next instanceof Error) throw next;
    if (typeof next === "function") return next();
    if (!next) throw new Error("Missing fabricated response");
    return next;
  });
  const client = { auth: { getUser, onAuthStateChange: (callback: AuthCallback) => { authCallback = callback; return { data: { subscription: { unsubscribe } } }; } }, rpc } as unknown as SupabaseClient;
  const repository = new SupabaseEducationCloudRepository(client);
  repository.selectProject(project);
  const emit = (event: Parameters<AuthCallback>[0], userId: string | null) => authCallback(event, userId ? { user: { id: userId } } as Parameters<AuthCallback>[1] : null);
  return { repository, rpc, getUser, emit, unsubscribe };
}

describe("education shared DEV contract", () => {
  it("replays version history and rejects a contradictory status, dangling session or metadata", () => {
    expect(parseEducationCloudSnapshot(snapshot())).toEqual(snapshot());
    for (const mutate of [
      (s: EducationCloudSnapshot) => { s.journals[0].status = "finalized"; },
      (s: EducationCloudSnapshot) => { s.journals[0].events[0].sequence = 9; },
      (s: EducationCloudSnapshot) => { s.sessions = []; },
      (s: EducationCloudSnapshot) => { s.journals[0].versions[0].createdBy = "local-author"; },
      (s: EducationCloudSnapshot) => { s.sessions[0].createdAt = "2026-02-31T08:00:00Z"; },
      (s: EducationCloudSnapshot) => { (s as unknown as { schemaVersion: number }).schemaVersion = 1; },
    ]) {
      const value = snapshot(); mutate(value);
      expect(() => parseEducationCloudSnapshot(value)).toThrow(EducationCloudError);
    }
    expect(parseEducationCloudSnapshot({ ...snapshot(), sessions: [], journals: [] }).sessions).toEqual([]);
  });
  it("rejects local IDs, role/actor spoofing, unknown fields, invalid dates and fractional minutes", () => {
    const valid = { type: "createSession", input };
    expect(parseEducationCloudCommand(valid)).toEqual(valid);
    for (const value of [
      { ...command, sessionId: "SESSION-A" }, { ...command, actorId: actor }, { ...command, role: "coordinator" },
      { ...valid, input: { ...input, id: session } }, { ...valid, input: { ...input, date: "2026-02-31" } },
      { ...command, content: { ...command.content, actualMinutes: 1.5 } },
      { ...command, content: { ...command.content, activity: "x".repeat(1501) } },
      { type: "submitJournal", sessionId: session, expectedSessionRevision: 1, expectedJournalRevision: 1, expectedContentVersion: 1, reason: "" },
      { type: "returnJournal", sessionId: session, expectedSessionRevision: 1, expectedJournalRevision: 2, expectedContentVersion: 1, reason: " " },
    ]) expect(() => parseEducationCloudCommand(value)).toThrow(EducationCloudError);
  });
  it("does not accept receipt identities or counts from a browser demo", () => {
    expect(parseEducationCloudReceipt(receipt())).toEqual(receipt());
    expect(() => parseEducationCloudReceipt({ ...receipt(), actorId: "작성자 체험" })).toThrow();
    expect(() => parseEducationCloudReceipt({ ...receipt(), journalRevision: null })).toThrow();
    expect(() => parseEducationCloudReceipt({ ...receipt(), contractVersion: "old" })).toThrow();
  });
  it("uses server UUID identity rather than local locale casing to validate a shared snapshot", () => {
    const value = snapshot();
    value.sessions[0].program = "ΟΣ";
    value.sessions.push({ ...value.sessions[0], id: "30000000-0000-4000-8000-000000000002", program: "ος" });
    // JS normalizes both program labels alike, while PostgreSQL collation may distinguish them.
    expect(parseEducationCloudSnapshot(value).sessions).toHaveLength(2);
    value.sessions[1].id = session;
    expect(() => parseEducationCloudSnapshot(value)).toThrow(EducationCloudError);
  });
});

describe("education shared transport", () => {
  it("authenticates and reads a coherent project through one RPC without table access or local fallback", async () => {
    const { repository, rpc, getUser } = transport([{ data: snapshot(), error: null }]);
    expect(await repository.load()).toEqual(snapshot());
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls).toEqual([["portal_education_read", { p_project_id: project, p_expected_actor_id: actor }]]);
  });
  it("sends only the explicit command and stable request UUID; actor and time come from server", async () => {
    const { repository, rpc } = transport([{ data: receipt(), error: null }]);
    expect(await repository.execute(requestId, command)).toEqual(receipt());
    expect(rpc.mock.calls).toEqual([["portal_education_command", { p_project_id: project, p_request_id: requestId, p_expected_actor_id: actor, p_command: command }]]);
  });
  it("keeps an ambiguous timeout retry on the same UUID and payload instead of claiming success", async () => {
    const { repository, rpc } = transport([new Error("network"), { data: receipt(), error: null }]);
    await expect(repository.execute(requestId, command)).rejects.toMatchObject({ code: "indeterminate", requestId, mayHaveCommitted: true });
    expect(await repository.execute(requestId, command)).toEqual(receipt());
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  });
  it.each(["40001", "23505", "P0002"])("reports %s as a conflict and never a successful write", async code => {
    const { repository } = transport([{ data: null, error: { code, message: "untrusted backend detail" } }]);
    await expect(repository.execute(requestId, command)).rejects.toMatchObject({ code: "conflict", requestId, mayHaveCommitted: false });
  });
  it("revoked membership invalidates project selection and never returns a sample", async () => {
    const { repository, rpc } = transport([{ data: null, error: { code: "42501" } }]);
    await expect(repository.load()).rejects.toMatchObject({ code: "access" });
    await expect(repository.execute(requestId, command)).rejects.toMatchObject({ code: "access" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("rejects receipts for another project, actor, request, operation or session even after a possible commit", async () => {
    for (const changes of [{ projectId: otherProject }, { actorId: otherActor }, { requestId: otherProject }, { operation: "returnJournal" }, { sessionId: otherProject }]) {
      const { repository } = transport([{ data: { ...receipt(), ...changes }, error: null }]);
      await expect(repository.execute(requestId, command)).rejects.toMatchObject({ code: "contract", requestId, mayHaveCommitted: true });
    }
  });
  it("rejects a mismatched or corrupt snapshot without returning fabricated state", async () => {
    for (const value of [{ ...snapshot(), projectId: otherProject }, { ...snapshot(), journals: [{}] }]) {
      const { repository } = transport([{ data: value, error: null }]);
      await expect(repository.load()).rejects.toMatchObject({ code: "contract" });
    }
  });
  it("discards a late response after a project switch", async () => {
    const pending = deferred<Result>();
    const { repository, rpc } = transport([() => pending.promise]);
    const loading = repository.load();
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    const rejection = expect(loading).rejects.toMatchObject({ code: "access" });
    repository.selectProject(otherProject);
    pending.resolve({ data: snapshot(), error: null });
    await rejection;
  });
  it("clears selection on account change and rejects a late write while preserving its uncertain result", async () => {
    const pending = deferred<Result>();
    const { repository, rpc, emit } = transport([() => pending.promise]);
    emit("INITIAL_SESSION", actor);
    const saving = repository.execute(requestId, command);
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    const rejection = expect(saving).rejects.toMatchObject({ code: "access", requestId, mayHaveCommitted: true });
    emit("SIGNED_IN", otherActor);
    pending.resolve({ data: receipt(), error: null });
    await rejection;
    await expect(repository.load()).rejects.toMatchObject({ code: "access" });
  });
  it("rejects a stale getUser response when auth changes before the first RPC", async () => {
    const pending = deferred<{ data: { user: { id: string } }; error: null }>();
    const { repository, rpc, getUser, emit } = transport();
    getUser.mockReturnValueOnce(pending.promise);
    const saving = repository.execute(requestId, command);
    const rejection = expect(saving).rejects.toMatchObject({ code: "access" });
    emit("INITIAL_SESSION", otherActor);
    pending.resolve({ data: { user: { id: actor } }, error: null });
    await rejection;
    expect(rpc).not.toHaveBeenCalled();
  });
  it("blocks the microtask gap between a verified account and the RPC caller continuation", async () => {
    const pending = deferred<{ data: { user: { id: string } }; error: null }>();
    const { repository, rpc, getUser, emit } = transport();
    getUser.mockReturnValueOnce(pending.promise);
    const saving = repository.execute(requestId, command);
    const rejection = expect(saving).rejects.toMatchObject({ code: "access", requestId, mayHaveCommitted: false });
    // context()'s await is already queued; this callback then changes auth before execute() resumes.
    const switched = pending.promise.then(() => emit("SIGNED_IN", otherActor));
    pending.resolve({ data: { user: { id: actor } }, error: null });
    await switched;
    await rejection;
    expect(rpc).not.toHaveBeenCalled();
  });
  it("uses the server actor precondition when SDK token acquisition changes accounts before auth events arrive", async () => {
    const entered = deferred<void>(), tokenGate = deferred<void>();
    const { repository, rpc } = transport();
    const commits: unknown[] = [];
    let tokenActor = actor;
    rpc.mockImplementationOnce(async (_name, args) => {
      entered.resolve();
      await tokenGate.promise;
      if ((args as { p_expected_actor_id: string }).p_expected_actor_id !== tokenActor)
        return { data: null, error: { code: "42501" } };
      commits.push(args);
      return { data: receipt(), error: null };
    });
    const saving = repository.execute(requestId, command);
    const rejection = expect(saving).rejects.toMatchObject({ code: "access", requestId, mayHaveCommitted: false });
    await entered.promise;
    tokenActor = otherActor; // Deliberately no auth event: the server condition must independently protect this gap.
    tokenGate.resolve();
    await rejection;
    expect(commits).toEqual([]);
    expect((rpc.mock.calls[0][1] as { p_expected_actor_id: string }).p_expected_actor_id).toBe(actor);
  });
  it("same-account token refresh retains selection, but signout and disposal stop further requests", async () => {
    const { repository, emit, unsubscribe } = transport([{ data: snapshot(), error: null }, { data: snapshot(), error: null }]);
    emit("INITIAL_SESSION", actor);
    await repository.load();
    emit("TOKEN_REFRESHED", actor);
    await repository.load();
    emit("SIGNED_OUT", null);
    await expect(repository.load()).rejects.toMatchObject({ code: "access" });
    repository.dispose();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    await expect(repository.load()).rejects.toMatchObject({ code: "access" });
  });
  it("clones the command before awaiting authentication so later form edits cannot change the submitted request", async () => {
    const pending = deferred<{ data: { user: { id: string } }; error: null }>();
    const { repository, rpc, getUser } = transport([{ data: receipt(), error: null }]);
    getUser.mockReturnValueOnce(pending.promise);
    const editable = structuredClone(command);
    const saving = repository.execute(requestId, editable);
    editable.content.activity = "사용자의 이후 편집";
    pending.resolve({ data: { user: { id: actor } }, error: null });
    await saving;
    expect((rpc.mock.calls[0][1] as { p_command: typeof command }).p_command.content.activity).toBe("가상 활동");
  });
  it("authentication transport failure sends no write and keeps validation errors before any request", async () => {
    const { repository, rpc, getUser } = transport();
    getUser.mockRejectedValueOnce(new Error("connection"));
    await expect(repository.execute(requestId, command)).rejects.toMatchObject({ code: "unavailable", mayHaveCommitted: false });
    await expect(repository.execute("local-request", command)).rejects.toMatchObject({ code: "contract" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

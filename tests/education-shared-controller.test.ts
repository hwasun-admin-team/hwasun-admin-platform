import { describe, expect, it, vi } from "vitest";
import { EducationSharedController } from "../src/education-shared-controller";
import {
  EducationCloudError, educationCloudContractVersion,
  type EducationCloudCommand, type EducationCloudReceipt, type EducationCloudRepository,
  type EducationCloudRole, type EducationCloudSnapshot,
} from "../src/education-cloud-repository";

const project = "10000000-0000-4000-8000-000000000001";
const otherProject = "10000000-0000-4000-8000-000000000002";
const actor = "20000000-0000-4000-8000-000000000001";
const otherActor = "20000000-0000-4000-8000-000000000002";
const session = "30000000-0000-4000-8000-000000000001";
const requestId = "40000000-0000-4000-8000-000000000001";
const at = "2026-11-05T08:00:00.000Z";
const scope = { userId: actor, projectId: project };
const input = { program: "가상 공동 교육", academicYear: "2026", date: "2026-11-05", periodLabel: "오전 1교시", instructorAlias: "가상 강사", status: "planned" as const };
const values = { activity: "가상 초안 활동", nextPlan: "가상 다음 준비", actualMinutes: "40" };
const clone = <T>(value: T): T => structuredClone(value);

function snapshot(role: EducationCloudRole = "coordinator", revisions = 1): EducationCloudSnapshot {
  return {
    contractVersion: educationCloudContractVersion, projectId: project, role,
    sessions: [{ ...input, id: session, revision: revisions, createdBy: actor, createdAt: at }],
    journals: [{ sessionId: session, revision: revisions, status: "draft", submittedVersion: null, finalizedVersion: null,
      versions: Array.from({ length: revisions }, (_, i) => ({ version: i + 1, templateVersion: "education-dev-1" as const, activity: `가상 저장 활동 ${i + 1}`, nextPlan: "가상 준비", actualMinutes: 40, createdBy: actor, createdAt: at })),
      events: Array.from({ length: revisions }, (_, i) => ({ sequence: i + 1, action: "save" as const, version: i + 1, reason: "", actorId: actor, createdAt: at })),
    }],
  };
}
function submitted(role: EducationCloudRole = "coordinator", contentVersion = 1): EducationCloudSnapshot {
  const value = snapshot(role, contentVersion), journal = value.journals[0];
  journal.events = [{ sequence: 1, action: "save", version: 1, reason: "", actorId: actor, createdAt: at }, { sequence: 2, action: "submit", version: 1, reason: "", actorId: actor, createdAt: at }];
  if (contentVersion === 2) journal.events.push(
    { sequence: 3, action: "return", version: 1, reason: "가상 보완", actorId: actor, createdAt: at },
    { sequence: 4, action: "save", version: 2, reason: "", actorId: actor, createdAt: at },
    { sequence: 5, action: "submit", version: 2, reason: "", actorId: actor, createdAt: at },
  );
  journal.revision = journal.events.length; journal.status = "submitted"; journal.submittedVersion = contentVersion;
  return value;
}
function receipt(command: EducationCloudCommand, id = requestId): EducationCloudReceipt {
  return { contractVersion: educationCloudContractVersion, requestId: id, projectId: project, actorId: actor,
    operation: command.type, sessionId: session, sessionRevision: command.type === "createSession" ? 1 : command.expectedSessionRevision,
    journalRevision: command.type === "createSession" ? null : command.type === "saveJournal" ? (command.expectedJournalRevision ?? 0) + 1 : 2,
    contentVersion: command.type === "createSession" ? null : command.type === "saveJournal" ? (command.expectedJournalRevision ?? 0) + 1 : 1, createdAt: at };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
type Load = () => Promise<EducationCloudSnapshot>;
type Execute = (id: string, command: EducationCloudCommand) => Promise<EducationCloudReceipt>;
class FakeRepository implements EducationCloudRepository {
  data = snapshot();
  reads: Load[] = [];
  writes: Execute[] = [];
  selectProject = vi.fn((_projectId: string) => {});
  invalidate = vi.fn(() => {});
  dispose = vi.fn(() => {});
  load = vi.fn(async (): Promise<EducationCloudSnapshot> => this.reads.length ? this.reads.shift()!() : clone(this.data));
  execute = vi.fn(async (id: string, command: EducationCloudCommand): Promise<EducationCloudReceipt> => {
    if (!this.writes.length) throw new EducationCloudError("conflict", "가상 서버에서 처리하지 않은 요청입니다.");
    return this.writes.shift()!(id, clone(command));
  });
}
async function ready(data = snapshot()) {
  const repository = new FakeRepository(); repository.data = clone(data);
  const changed = vi.fn(), lost = vi.fn(), ids = vi.fn(() => requestId);
  const controller = new EducationSharedController(repository, changed, lost, ids);
  controller.connect(scope); await controller.refresh();
  return { controller, repository, changed, lost, ids };
}

describe("education shared UI controller", () => {
  it("never reads or writes without a verified scope, including malformed identities", async () => {
    const repository = new FakeRepository(), controller = new EducationSharedController(repository);
    await controller.refresh(); controller.editNewSession(input); await controller.createSession();
    await controller.saveJournal(session); await controller.retryPending();
    controller.connect({ userId: "체험 작성자", projectId: project }); await controller.refresh();
    expect(repository.selectProject).not.toHaveBeenCalled();
    expect(repository.load).not.toHaveBeenCalled(); expect(repository.execute).not.toHaveBeenCalled();
    expect(controller.model.snapshot).toBeNull(); expect(controller.model.drafts).toEqual([]);
  });

  it("allows developer authoring but never promotes its actual role to a reviewer", async () => {
    const { controller, repository } = await ready(snapshot("developer"));
    controller.editNewSession(input); await controller.createSession();
    controller.editJournal(session, values); await controller.saveJournal(session);
    controller.discardJournal(session); await controller.submitJournal(session);
    await controller.setSessionStatus(session, "cancelled");
    expect(repository.execute.mock.calls.map(([, command]) => command.type)).toEqual(["createSession", "saveJournal", "submitJournal", "setSessionStatus"]);
    repository.data = submitted("developer"); await controller.refresh();
    controller.editReview(session, "가상 검토 의견"); await controller.reviewJournal(session, "finalizeJournal");
    expect(controller.model.reviews).toEqual([]); expect(repository.execute).toHaveBeenCalledTimes(4);
  });

  it.each(["reviewer", "coordinator"] as const)("uses %s review capability from the server rather than a synthetic role selector", async role => {
    const { controller, repository } = await ready(submitted(role));
    controller.editReview(session, "가상 반려 근거"); await controller.reviewJournal(session, "returnJournal");
    expect(repository.execute.mock.calls[0][1]).toMatchObject({ type: "returnJournal", expectedContentVersion: 1, reason: "가상 반려 근거" });
    repository.data = snapshot(role); await controller.refresh();
    controller.editJournal(session, values); await controller.saveJournal(session);
    expect(repository.execute).toHaveBeenCalledTimes(role === "reviewer" ? 1 : 2);
    expect(controller.model.drafts).toHaveLength(role === "reviewer" ? 0 : 1);
  });

  it("preserves draft values and their original revisions across refresh until an explicit rebase", async () => {
    const { controller, repository } = await ready();
    const edited = clone(values); controller.editJournal(session, edited); edited.activity = "호출자 변조";
    repository.data = snapshot("coordinator", 2); await controller.refresh();
    expect(controller.model.drafts[0]).toMatchObject({ values, sessionRevision: 1, journalRevision: 1 });
    const exposed = controller.model; exposed.drafts[0].values.activity = "조회 결과 변조";
    await controller.saveJournal(session); expect(repository.execute).not.toHaveBeenCalled();
    controller.rebaseJournal(session); await controller.saveJournal(session);
    expect(repository.execute.mock.calls[0][1]).toMatchObject({ type: "saveJournal", expectedSessionRevision: 2, expectedJournalRevision: 2, content: { ...values, actualMinutes: 40 } });
    expect(controller.model.drafts[0].values.activity).toBe(values.activity);
  });

  it("requires explicit review rebase when a different submitted version arrives", async () => {
    const { controller, repository } = await ready(submitted("reviewer"));
    controller.editReview(session, "가상 검토 초안");
    repository.data = submitted("reviewer", 2); await controller.refresh();
    await controller.reviewJournal(session, "returnJournal"); expect(repository.execute).not.toHaveBeenCalled();
    expect(controller.model.reviews[0]).toMatchObject({ reason: "가상 검토 초안", journalRevision: 2, contentVersion: 1 });
    controller.rebaseReview(session); await controller.reviewJournal(session, "returnJournal");
    expect(repository.execute.mock.calls[0][1]).toMatchObject({ type: "returnJournal", expectedSessionRevision: 2, expectedJournalRevision: 5, expectedContentVersion: 2, reason: "가상 검토 초안" });
  });

  it("discards a late load after switching the verified account and project", async () => {
    const { controller, repository, lost } = await ready();
    const old = deferred<EducationCloudSnapshot>(); repository.reads.push(() => old.promise);
    const reading = controller.refresh();
    controller.connect({ userId: otherActor, projectId: otherProject });
    repository.data = { ...snapshot(), projectId: otherProject, sessions: [], journals: [] };
    await controller.refresh(); old.resolve(snapshot()); await reading;
    expect(controller.model.scope).toEqual({ userId: otherActor, projectId: otherProject });
    expect(controller.model.snapshot?.sessions).toEqual([]); expect(lost).not.toHaveBeenCalled();
  });

  it("discards a late write receipt after a scope switch without reloading or exposing the previous data", async () => {
    const { controller, repository } = await ready();
    const old = deferred<EducationCloudReceipt>(); repository.writes.push(() => old.promise);
    controller.editJournal(session, values); const saving = controller.saveJournal(session);
    const sent = clone(repository.execute.mock.calls[0][1]);
    controller.connect({ userId: otherActor, projectId: otherProject });
    repository.data = { ...snapshot(), projectId: otherProject, sessions: [], journals: [] };
    await controller.refresh(); const readCount = repository.load.mock.calls.length;
    old.resolve(receipt(sent)); await saving;
    expect(repository.load).toHaveBeenCalledTimes(readCount);
    expect(controller.model.lastReceipt).toBeNull(); expect(controller.model.pending).toBeNull();
    expect(controller.model.drafts).toEqual([]); expect(controller.model.snapshot?.projectId).toBe(otherProject);
  });

  it("clears private data and held input on a definite access failure", async () => {
    const { controller, repository, lost } = await ready();
    controller.editJournal(session, values); controller.editNewSession(input);
    repository.reads.push(async () => { throw new EducationCloudError("access", "프로젝트 권한이 회수됐습니다."); });
    await controller.refresh();
    expect(controller.model).toMatchObject({ phase: "access", snapshot: null, scope: null, drafts: [], reviews: [], newSession: null, pending: null, lastReceipt: null, heldInput: false });
    expect(controller.hasPendingWork).toBe(false); expect(lost).toHaveBeenCalledTimes(1);
    const readCount = repository.load.mock.calls.length; await controller.refresh();
    expect(repository.load).toHaveBeenCalledTimes(readCount);
  });

  it("hides network-failed input, restores it only in the same verified scope, and clears it on another scope", async () => {
    const { controller, repository } = await ready();
    controller.editJournal(session, values);
    repository.reads.push(async () => { throw new EducationCloudError("unavailable", "가상 연결 실패"); });
    await controller.refresh();
    expect(controller.model).toMatchObject({ phase: "unavailable", snapshot: null, drafts: [], heldInput: true });
    controller.suspend(); const calls = repository.load.mock.calls.length; await controller.refresh();
    expect(repository.load).toHaveBeenCalledTimes(calls);
    controller.connect(scope); await controller.refresh();
    expect(controller.model.drafts[0].values).toEqual(values);
    controller.suspend(); controller.connect({ userId: otherActor, projectId: project }); await controller.refresh();
    expect(controller.model.drafts).toEqual([]); expect(controller.hasPendingWork).toBe(false);
  });

  it("retries an ambiguous committed save with one immutable request ID and payload, never a duplicate receipt", async () => {
    const { controller, repository, ids } = await ready();
    const receipts = new Map<string, EducationCloudReceipt>(); let commits = 0;
    repository.writes.push(async (id, command) => {
      commits++; repository.data = snapshot("coordinator", 2); receipts.set(id, receipt(command, id));
      throw new EducationCloudError("indeterminate", "가상 응답 유실", id, true);
    }, async id => receipts.get(id)!);
    controller.editJournal(session, values); await controller.saveJournal(session);
    expect(controller.model.pending).toMatchObject({ requestId, stage: "indeterminate" });
    await controller.refresh();
    controller.editJournal(session, { ...values, activity: "재시도 중 변조 시도" }); controller.discardJournal(session);
    await controller.retryPending();
    expect(repository.execute.mock.calls[0]).toEqual(repository.execute.mock.calls[1]);
    expect(ids).toHaveBeenCalledTimes(1); expect(commits).toBe(1); expect(receipts.size).toBe(1);
    expect(controller.model.pending).toBeNull(); expect(controller.model.lastReceipt?.requestId).toBe(requestId);
    expect(controller.model.drafts).toEqual([]);
  });

  it("distinguishes a successful receipt from a failed reload and retries only the read", async () => {
    const { controller, repository } = await ready();
    repository.writes.push(async (id, command) => { repository.data = snapshot("coordinator", 2); return receipt(command, id); });
    repository.reads.push(async () => { throw new EducationCloudError("unavailable", "가상 조회 실패"); });
    controller.editJournal(session, values); await controller.saveJournal(session);
    expect(controller.model).toMatchObject({ phase: "unavailable", snapshot: null, pending: { stage: "acknowledged" }, lastReceipt: { requestId } });
    expect(controller.model.message).toContain("영수증은 확인");
    await controller.retryPending(); expect(repository.execute).toHaveBeenCalledTimes(1);
    await controller.refresh();
    expect(controller.model.phase).toBe("ready"); expect(controller.model.pending).toBeNull(); expect(repository.execute).toHaveBeenCalledTimes(1);
  });

  it("blocks other writes and draft discard while an immutable request is still sending", async () => {
    const { controller, repository, ids } = await ready();
    const pending = deferred<EducationCloudReceipt>(); repository.writes.push(() => pending.promise);
    controller.editJournal(session, values); const saving = controller.saveJournal(session);
    expect(controller.model.busy).toBe(true);
    controller.editJournal(session, { ...values, activity: "다른 입력" }); controller.discardJournal(session);
    await controller.saveJournal(session); await controller.setSessionStatus(session, "cancelled");
    expect(repository.execute).toHaveBeenCalledTimes(1); expect(ids).toHaveBeenCalledTimes(1);
    expect(controller.model.drafts[0].values).toEqual(values);
    repository.data = snapshot("coordinator", 2); pending.resolve(receipt(repository.execute.mock.calls[0][1])); await saving;
    expect(controller.model.busy).toBe(false); expect(controller.model.pending).toBeNull();
  });

  it("does not execute malformed content, dates, or review reasons", async () => {
    const { controller, repository, ids } = await ready();
    for (const invalid of [{ ...values, actualMinutes: "1.5" }, { ...values, actualMinutes: "NaN" }, { ...values, activity: "x".repeat(1501) }]) {
      controller.editJournal(session, invalid); await controller.saveJournal(session);
    }
    controller.editNewSession({ ...input, date: "2026-02-31" }); await controller.createSession();
    repository.data = submitted(); await controller.refresh();
    controller.editReview(session, "x".repeat(501)); await controller.reviewJournal(session, "returnJournal");
    expect(repository.execute).not.toHaveBeenCalled(); expect(ids).not.toHaveBeenCalled();
    expect(controller.model.pending).toBeNull();
  });
});

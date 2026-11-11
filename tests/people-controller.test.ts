import { expect, it, vi } from "vitest";
import { PeopleController } from "../src/people-controller";
import { emptyPeopleData } from "../src/people-model";
import { PeopleCloudError, type PeopleRepository } from "../src/people-repository";
import type { PeopleCommand, PeopleReceipt, PeopleScope, PeopleSnapshot } from "../src/people-types";

const actor = "91000000-0000-4000-8000-000000000001";
const projectId = "92000000-0000-4000-8000-000000000001";
const id = "93000000-0000-4000-8000-000000000001";
const requestId = "94000000-0000-4000-8000-000000000001";
const scope = { userId: actor, projectId };
const snapshot = (selected = projectId): PeopleSnapshot => ({ contractVersion: "people-directory-1", projectId: selected, people: [], fields: [], assignments: [], imports: [] });
const command = (): PeopleCommand => ({ type: "savePerson", id, kind: "instructor", expectedRevision: 0, expectedBaseRevision: null, data: { ...emptyPeopleData("instructor"), name: "합성 시험 강사" } });
const receipt = (request = requestId, value = command()): PeopleReceipt => ({ contractVersion: "people-directory-1", requestId: request, id: value.type === "importPeople" ? null : value.type === "assignInstructor" ? value.programId : value.id, revision: value.type === "importPeople" ? null : value.expectedRevision + 1, imported: value.type === "importPeople" ? value.payload.people.length : 0, skipped: 0, unresolved: 0 });
const deferred = <T>() => { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { resolve, reject, promise }; };

function fixture(onSaved?: (selected: PeopleScope) => void | Promise<void>) {
  const read = vi.fn<PeopleRepository["read"]>(async selected => snapshot(selected.projectId));
  const execute = vi.fn<PeopleRepository["execute"]>(async (_selected, request, value) => receipt(request, value));
  const invalidate = vi.fn();
  const controller = new PeopleController({ read, execute, invalidate }, onSaved, () => requestId);
  return { controller, read, execute, invalidate };
}
async function ready(f: ReturnType<typeof fixture>) { f.controller.connect(scope); await f.controller.refresh(); expect(f.controller.state().phase).toBe("ready"); }

it("defers all private reads while offroute and starts one read on first directory entry", async () => {
  const f = fixture(); f.controller.connect(scope, false); f.controller.connect(scope, false);
  expect(f.read).not.toHaveBeenCalled(); expect(f.controller.selectedScope).toEqual(scope);
  f.controller.connect(scope, true); await f.controller.refresh();
  expect(f.read).toHaveBeenCalledTimes(1); expect(f.controller.state().phase).toBe("ready");
});

it("shares refreshes and exposes immutable copies of private data and scope", async () => {
  const f = fixture(), gate = deferred<PeopleSnapshot>();
  f.read.mockImplementationOnce(() => gate.promise);
  const listener = vi.fn(), unsubscribe = f.controller.subscribe(listener);
  f.controller.connect(scope); const a = f.controller.refresh(), b = f.controller.refresh(); expect(a).toBe(b);
  gate.resolve(snapshot()); expect(await a).toBe(true); expect(f.read).toHaveBeenCalledTimes(1);
  const state = f.controller.state(); state.snapshot!.imports.push({ requestId, sourceRevision: 1, importedAt: "2026-11-11T00:00:00Z", instructors: 1, learners: 0, skipped: 0, assignments: 0, enrollments: 0, unresolved: 0 });
  const selected = f.controller.selectedScope!; selected.projectId = id;
  expect(f.controller.state().snapshot!.imports).toHaveLength(0); expect(f.controller.selectedScope).toEqual(scope);
  unsubscribe(); const calls = listener.mock.calls.length; f.controller.disconnect(); expect(listener).toHaveBeenCalledTimes(calls);
});

it("does not create optimistic person rows and refreshes after a server-acknowledged save", async () => {
  const f = fixture(); await ready(f);
  expect(await f.controller.execute(command())).toBe(true);
  expect(f.execute).toHaveBeenCalledWith(scope, requestId, command()); expect(f.read).toHaveBeenCalledTimes(2);
  expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "saved", snapshot: { people: [] } });
  expect(f.controller.hasPendingWork).toBe(false);
});

it("retains the exact unknown write request across refresh and rejects changed or malformed replacements", async () => {
  const f = fixture(); await ready(f);
  f.execute.mockRejectedValueOnce(new PeopleCloudError("indeterminate", "synthetic unknown acknowledgment", true));
  expect(await f.controller.execute(command(), requestId)).toBe(false);
  expect(f.controller.state()).toMatchObject({ phase: "unavailable", snapshot: null, mutationOutcome: "uncertain", pendingRequestId: requestId });
  expect(await f.controller.refresh()).toBe(true);
  expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "uncertain", pendingRequestId: requestId });
  const changed = command(); if (changed.type === "savePerson") changed.data.name = "합성 변경 강사";
  expect(await f.controller.execute(changed, requestId)).toBe(false);
  expect(await f.controller.execute(command(), id)).toBe(false);
  expect(await f.controller.execute({ ...command(), unexpected: true } as unknown as PeopleCommand, requestId)).toBe(false);
  expect(f.execute).toHaveBeenCalledTimes(1); expect(f.controller.hasPendingWork).toBe(true);
  expect(await f.controller.execute(command())).toBe(true);
  expect(f.execute.mock.calls[1]).toEqual([scope, requestId, command()]);
  expect(f.controller.hasPendingWork).toBe(false);
});

it("lets a first cancelled request be revised, while keeping a previously unknown request frozen on retry cancellation", async () => {
  const f = fixture(); await ready(f);
  f.execute.mockRejectedValueOnce(new PeopleCloudError("cancelled", "합성 요청 취소"));
  expect(await f.controller.execute(command())).toBe(false);
  expect(f.controller.state().mutationOutcome).toBe("invalid");
  expect(f.controller.hasPendingWork).toBe(false);
  f.execute.mockRejectedValueOnce(new PeopleCloudError("indeterminate", "합성 응답 손실", true));
  expect(await f.controller.execute(command(), requestId)).toBe(false);
  f.execute.mockRejectedValueOnce(new PeopleCloudError("cancelled", "합성 재확인 취소"));
  expect(await f.controller.execute(command(), requestId)).toBe(false);
  expect(f.controller.state()).toMatchObject({ mutationOutcome: "uncertain", pendingRequestId: requestId });
  const changed = command(); if (changed.type === "savePerson") changed.data.name = "합성 변경 요청";
  expect(await f.controller.execute(changed, id)).toBe(false);
  expect(f.execute).toHaveBeenCalledTimes(3);
  expect(await f.controller.execute(command(), requestId)).toBe(true);
  expect(f.controller.hasPendingWork).toBe(false);
});

it("keeps an unknown write frozen when a later directory refresh is cancelled", async () => {
  const f = fixture(); await ready(f);
  f.execute.mockRejectedValueOnce(new PeopleCloudError("indeterminate", "합성 응답 손실", true));
  expect(await f.controller.execute(command(), requestId)).toBe(false);
  f.read.mockRejectedValueOnce(new PeopleCloudError("unavailable", "합성 명부 조회 취소"));
  expect(await f.controller.refresh()).toBe(false);
  expect(f.controller.state()).toMatchObject({ phase: "unavailable", mutationOutcome: "uncertain", pendingRequestId: requestId });
  const changed = command(); if (changed.type === "savePerson") changed.data.name = "합성 변경 요청";
  expect(await f.controller.execute(changed, id)).toBe(false);
  expect(f.execute).toHaveBeenCalledTimes(1);
  expect(await f.controller.execute(command(), requestId)).toBe(true);
  expect(f.execute.mock.calls[1]).toEqual([scope, requestId, command()]);
});

it("replays an uncertain projected import with the same request ID and frozen original payload", async () => {
  const f = fixture(); await ready(f);
  const input: PeopleCommand = { type: "importPeople", payload: { system: "hamkke-baeum-platform", sourceRevision: 1, extractedAt: "2026-11-11T00:00:00Z", people: [{ sourceId: "synthetic-source", kind: "instructor", data: { ...emptyPeopleData(), name: "합성 가져오기 강사" }, maskedPhone: "" }], assignments: [], enrollments: [] } };
  const original = structuredClone(input);
  f.execute.mockRejectedValueOnce(new PeopleCloudError("indeterminate", "synthetic import acknowledgment lost", true));
  expect(await f.controller.execute(input)).toBe(false);
  input.payload.people[0].data.name = "합성 변경 이름";
  expect(await f.controller.execute(input)).toBe(false);
  expect(await f.controller.execute(original)).toBe(true);
  expect(f.execute.mock.calls).toEqual([[scope, requestId, original], [scope, requestId, original]]);
});

it("unlocks a known CAS conflict for a corrected revision and a new request", async () => {
  const f = fixture(); await ready(f);
  f.execute.mockRejectedValueOnce(new PeopleCloudError("conflict", "synthetic CAS conflict"));
  expect(await f.controller.execute(command(), requestId)).toBe(false);
  expect(f.controller.hasPendingWork).toBe(false);
  expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "conflict", snapshot: { people: [] } });
  const corrected = command(); if (corrected.type === "savePerson") corrected.expectedRevision = 2;
  expect(await f.controller.execute(corrected, id)).toBe(true);
  expect(f.execute.mock.calls[1]).toEqual([scope, id, corrected]);
});

it("keeps a known committed write saved when its followup read fails", async () => {
  const onSaved = vi.fn(); const f = fixture(onSaved); await ready(f);
  f.read.mockRejectedValueOnce(new PeopleCloudError("unavailable", "synthetic read outage"));
  expect(await f.controller.execute(command())).toBe(true);
  expect(f.controller.state()).toMatchObject({ phase: "unavailable", mutationOutcome: "saved", snapshot: null });
  expect(f.controller.hasPendingWork).toBe(false); expect(onSaved).toHaveBeenCalledOnce();
});

it("clears private rows and uncertain pending writes when access is revoked", async () => {
  const onSaved = vi.fn(); const f = fixture(onSaved); await ready(f);
  f.execute.mockRejectedValueOnce(new PeopleCloudError("access", "synthetic access revocation"));
  expect(await f.controller.execute(command())).toBe(false);
  expect(f.controller.state()).toMatchObject({ phase: "denied", snapshot: null, mutationOutcome: "access" });
  expect(f.controller.hasPendingWork).toBe(false); expect(onSaved).not.toHaveBeenCalled();
});

it.each(["account", "project"])("does not restore a previous %s's late read", async kind => {
  const f = fixture(); await ready(f); const gate = deferred<PeopleSnapshot>();
  f.read.mockImplementationOnce(() => gate.promise);
  const previous = f.controller.refresh();
  const next = { userId: kind === "account" ? id : actor, projectId: kind === "project" ? id : projectId };
  f.controller.connect(next, false); gate.resolve(snapshot()); expect(await previous).toBe(false);
  expect(f.controller.state()).toMatchObject({ snapshot: null, phase: "loading", busy: false });
  expect(f.controller.selectedScope).toEqual(next); expect(f.read).toHaveBeenCalledTimes(2);
});

it("logout wipes pending private state and ignores a late mutation acknowledgment", async () => {
  const onSaved = vi.fn(); const f = fixture(onSaved); await ready(f);
  const gate = deferred<PeopleReceipt>(); f.execute.mockImplementationOnce(() => gate.promise);
  const previous = f.controller.execute(command()); expect(f.controller.hasPendingWork).toBe(true);
  f.controller.disconnect(); gate.resolve(receipt()); expect(await previous).toBe(false);
  expect(f.controller.state()).toMatchObject({ phase: "disconnected", snapshot: null, busy: false, mutationOutcome: "none" });
  expect(f.controller.selectedScope).toBeNull(); expect(f.controller.hasPendingWork).toBe(false);
  expect(f.read).toHaveBeenCalledTimes(1); expect(onSaved).not.toHaveBeenCalled();
});

it("calls connected-ledger refresh only after acknowledged save and directory reload", async () => {
  const onSaved = vi.fn(); const f = fixture(onSaved); await ready(f);
  const saveGate = deferred<PeopleReceipt>(), readGate = deferred<PeopleSnapshot>();
  f.execute.mockImplementationOnce(() => saveGate.promise); f.read.mockImplementationOnce(() => readGate.promise);
  const pending = f.controller.execute(command()); expect(onSaved).not.toHaveBeenCalled();
  saveGate.resolve(receipt()); await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(2));
  expect(onSaved).not.toHaveBeenCalled(); readGate.resolve(snapshot());
  expect(await pending).toBe(true); expect(onSaved).toHaveBeenCalledWith(scope);
});

it("does not relabel a committed write as uncertain when a connected-ledger refresh fails", async () => {
  const onSaved = vi.fn(async () => { throw new Error("synthetic connected refresh failure"); });
  const f = fixture(onSaved); await ready(f);
  expect(await f.controller.execute(command())).toBe(true);
  expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "saved", busy: false });
  expect(f.controller.state().pendingRequestId).toBeUndefined(); expect(f.controller.hasPendingWork).toBe(false);
});

it.each(["instructor", "import"] as const)("keeps an acknowledged %s save successful while identifying its unresolved review work", async kind => {
  const onSaved = vi.fn(); const f = fixture(onSaved); await ready(f);
  const input: PeopleCommand = kind === "instructor" ? command() : { type: "importPeople", payload: { system: "hamkke-baeum-platform", sourceRevision: 1, extractedAt: "2026-11-11T00:00:00Z", people: [{ sourceId: "synthetic-source", kind: "instructor", data: { ...emptyPeopleData(), name: "합성 가져오기 강사" }, maskedPhone: "" }], assignments: [], enrollments: [] } };
  f.execute.mockResolvedValueOnce({ ...receipt(requestId, input), unresolved: 2 });
  expect(await f.controller.execute(input)).toBe(true);
  expect(f.controller.state()).toMatchObject({ phase: "ready", mutationOutcome: "saved", busy: false });
  expect(f.controller.state().message).toContain(kind === "instructor" ? "별도로 수정된 프로그램 강사 표시 2건" : "연결하지 못한 강사·수강배정 2건");
  expect(f.controller.state().pendingRequestId).toBeUndefined(); expect(f.controller.hasPendingWork).toBe(false);
  expect(onSaved).toHaveBeenCalledExactlyOnceWith(scope);
});

it("skips the saved callback if scope changes before the acknowledged directory reload finishes", async () => {
  const onSaved = vi.fn(); const f = fixture(onSaved); await ready(f);
  const gate = deferred<PeopleSnapshot>(); f.read.mockImplementationOnce(() => gate.promise);
  const previous = f.controller.execute(command()); await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(2));
  f.controller.connect({ userId: actor, projectId: id }, false); gate.resolve(snapshot());
  expect(await previous).toBe(false); expect(onSaved).not.toHaveBeenCalled();
  expect(f.controller.state()).toMatchObject({ phase: "loading", snapshot: null, mutationOutcome: "none" });
});

it("fences callback completion and failure after an account change", async () => {
  const gate = deferred<void>(), onSaved = vi.fn(() => gate.promise); const f = fixture(onSaved); await ready(f);
  const previous = f.controller.execute(command()); await vi.waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(onSaved).toHaveBeenCalledWith(scope);
  f.controller.connect({ userId: id, projectId }, false); gate.reject(new Error("synthetic old-account callback failure"));
  expect(await previous).toBe(false);
  expect(f.controller.state()).toMatchObject({ phase: "loading", snapshot: null, busy: false, mutationOutcome: "none" });
  expect(f.controller.state().message).not.toContain("연결 업무");
});

it("suspends private rows without discarding the identity of an uncertain in-flight write", async () => {
  const f = fixture(); await ready(f); const gate = deferred<PeopleReceipt>();
  f.execute.mockImplementationOnce(() => gate.promise);
  const previous = f.controller.execute(command()); f.controller.suspend();
  expect(f.controller.state()).toMatchObject({ snapshot: null, mutationOutcome: "uncertain", pendingRequestId: requestId });
  gate.resolve(receipt()); expect(await previous).toBe(false);
  expect(await f.controller.execute(command())).toBe(true);
  expect(f.execute.mock.calls[1][1]).toBe(requestId);
});

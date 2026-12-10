import { afterEach, expect, it, vi } from "vitest";
import { reserveScopedDutyRequest, reserveSharedDutyRequest } from "../src/shared-duty-request-key";
import type { SharedDutyCommand } from "../src/shared-staff-duty-api";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";

const scope = { projectId: "example-org", userId: "example-staff" };
const create = {
  op: "create", title: "시험 회의 자료 준비", dueOn: "2099-12-20",
  assigneeId: "example-assignee", visibility: "private",
} as const satisfies SharedDutyCommand;

function useSession(values = new Map<string, string>()) {
  vi.stubGlobal("window", { sessionStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  return values;
}

afterEach(() => vi.unstubAllGlobals());

it("retrieves the unresolved request after the same tab reloads without saving entered fields", async () => {
  const values = useSession();
  const first = await reserveSharedDutyRequest(scope, create);
  useSession(values);
  const retry = await reserveSharedDutyRequest({ ...scope }, { ...create });
  expect(retry.id).toBe(first.id);
  const [[key, value]] = values;
  expect(key).toMatch(/^hwasun\.shared-duty-request\.v1\.[0-9a-f]{64}$/);
  expect(value).toBe(first.id);

  retry.release();
  const next = await reserveSharedDutyRequest(scope, create);
  expect(next.id).not.toBe(first.id);
  first.release();
  expect((await reserveSharedDutyRequest(scope, create)).id).toBe(next.id);
});

it("keeps independent identities, institutions, and edited commands from reusing the old request", async () => {
  useSession();
  const reservations = await Promise.all([
    reserveSharedDutyRequest(scope, create),
    reserveSharedDutyRequest({ ...scope, projectId: "other-org" }, create),
    reserveSharedDutyRequest({ ...scope, userId: "other-staff" }, create),
    reserveSharedDutyRequest(scope, { ...create, title: "수정된 업무" }),
    reserveSharedDutyRequest(scope, { ...create, assigneeId: "other-assignee" }),
    reserveSharedDutyRequest(scope, { ...create, dueOn: null }),
    reserveSharedDutyRequest(scope, { ...create, visibility: "team" }),
    reserveSharedDutyRequest(scope, { op: "complete", id: create.assigneeId }),
  ]);
  expect(new Set(reservations.map(({ id }) => id)).size).toBe(reservations.length);
});

it("retains a retry only for the same category and ordered checklist", async () => {
  const values = useSession();
  const structure = {
    section: "교육운영", workType: "primary",
    checklist: [{ title: "자료 준비", workType: "primary" }, { title: "장비 확인", workType: "secondary" }],
  } as const;
  const structured = { ...create, structure: { ...structure, checklist: [...structure.checklist] } };
  const original = await reserveSharedDutyRequest(scope, structured);
  useSession(values);
  const same = await reserveSharedDutyRequest(scope, {
    ...structured, structure: { ...structured.structure, checklist: structured.structure.checklist.map(child => ({ ...child })) },
  });
  expect(same.id).toBe(original.id);
  const alternatives: SharedDutyCommand[] = [
    create,
    { ...create, structure: { ...structured.structure, section: "시설·안전" } },
    { ...create, structure: { ...structured.structure, workType: "secondary" } },
    { ...create, structure: { ...structured.structure, checklist: [...structure.checklist].reverse() } },
    { ...create, structure: { ...structured.structure, checklist: [{ ...structure.checklist[0], workType: null }, structure.checklist[1]] } },
  ];
  const changed = await Promise.all(alternatives.map(command => reserveSharedDutyRequest(scope, command)));
  expect(new Set([original.id, ...changed.map(({ id }) => id)]).size).toBe(1 + changed.length);
});

it("can still reserve an in-page request when saved state is malformed or storage is blocked", async () => {
  const values = useSession();
  const before = await reserveSharedDutyRequest(scope, create);
  values.set([...values.keys()][0], "not a request number");
  const recovered = await reserveSharedDutyRequest(scope, create);
  expect(recovered.id).not.toBe(before.id);
  expect([...values.values()]).toEqual([recovered.id]);

  vi.stubGlobal("window", { get sessionStorage() { throw new Error("storage disabled"); } });
  const fallback = await reserveSharedDutyRequest(scope, create);
  expect(fallback.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(() => fallback.release()).not.toThrow();
});

it("keeps a linked registration replayable while distinguishing the selected stage, shape and source fields", async () => {
  useSession();
  const target = {caseId: "target", stepKey: "prepare", expectedRevision: 1, kind: "band"} as const;
  const linked = {...create, linkToStage: target};
  const initial = await reserveSharedDutyRequest(scope, linked);
  expect((await reserveSharedDutyRequest(scope, {...linked})).id).toBe(initial.id);
  const others: SharedDutyCommand[] = [
    create, {...linked, linkToStage: {...target, stepKey: "run"}},
    {...linked, linkToStage: {...target, kind: "dot"}}, {...linked, linkToStage: {...target, expectedRevision: 2}},
  ];
  for (const other of others) expect((await reserveSharedDutyRequest(scope, other)).id).not.toBe(initial.id);
});

it("reserves the original reopening request across reloads without confusing another child or completion", async () => {
  const session = useSession();
  const reopen = {op:"reopen",id:create.assigneeId,childIndex:null,expectedRevision:3,expectedCompletedAt:"2026-12-07T09:00:00.000003Z"} as const;
  const pending = await reserveSharedDutyRequest(scope,reopen);
  useSession(session);
  expect((await reserveSharedDutyRequest(scope,{...reopen})).id).toBe(pending.id);
  for (const fields of [{childIndex:0},{expectedRevision:4},{expectedCompletedAt:"2026-12-07T09:00:00.000004Z"}]) {
    expect((await reserveSharedDutyRequest(scope,{...reopen,...fields})).id).not.toBe(pending.id);
  }
});

it("reconciles a hide only for the same duty, child, date, visibility and revision", async () => {
  const session = useSession();
  const hide = { op: "setDatePresence", id: create.assigneeId, childIndex: null, expectedRevision: 3,
    date: "2099-12-20", visible: false } as const satisfies SharedDutyCommand;
  const old = await reserveScopedDutyRequest(scope, "hwasun.shared-duty-request.v1.", [hide.op, hide.id]);
  const pending = await reserveSharedDutyRequest(scope, hide);
  useSession(session);
  expect(pending.id).not.toBe(old.id);
  expect((await reserveSharedDutyRequest(scope, { ...hide })).id).toBe(pending.id);

  const alternatives = [
    { ...hide, id: "another-duty" }, { ...hide, childIndex: 0 }, { ...hide, date: "2099-12-21" },
    { ...hide, visible: true }, { ...hide, expectedRevision: 4 },
  ];
  const distinct = await Promise.all(alternatives.map(command => reserveSharedDutyRequest(scope, command)));
  expect(new Set([old.id, pending.id, ...distinct.map(request => request.id)]).size).toBe(2 + alternatives.length);
});

it("distinguishes parent and checklist deletions and their expected revisions", async () => {
  const session = useSession();
  const remove = { op: "delete", id: create.assigneeId, childIndex: null, expectedRevision: 3 } as const satisfies SharedDutyCommand;
  const old = await reserveScopedDutyRequest(scope, "hwasun.shared-duty-request.v1.", [remove.op, remove.id]);
  const pending = await reserveSharedDutyRequest(scope, remove);
  useSession(session);
  expect((await reserveSharedDutyRequest(scope, { ...remove })).id).toBe(pending.id);

  const child = await reserveSharedDutyRequest(scope, { ...remove, childIndex: 0 });
  const revised = await reserveSharedDutyRequest(scope, { ...remove, expectedRevision: 4 });
  const confirmed = await reserveSharedDutyRequest(scope, { ...remove, unlinkCollaboration: true });
  expect((await reserveSharedDutyRequest(scope, { ...remove, unlinkCollaboration: true })).id).toBe(confirmed.id);
  expect(new Set([old.id, pending.id, child.id, revised.id, confirmed.id]).size).toBe(5);
});

it("preserves the exact plan on a retry and separates edits to its team, budget, memo and schedule", async () => {
  const values = useSession();
  const metadata = {...emptyDutyMetadata, expenditure:true, amount:20000, leadTeam:"교육팀"} as const;
  const initial = await reserveSharedDutyRequest(scope, {...create,metadata});
  useSession(values);
  expect((await reserveSharedDutyRequest(scope,{...create,metadata:{...metadata}})).id).toBe(initial.id);
  for (const field of [{leadTeam:"행정팀"} as const,{amount:0},{memo:"시험 메모"}]) {
    expect((await reserveSharedDutyRequest(scope,{...create,metadata:{...metadata,...field}})).id).not.toBe(initial.id);
  }
  const edit = {op:"editDetails",id:create.assigneeId,childIndex:0,expectedRevision:3,
    schedule:{startOn:"2099-12-18",dueOn:null,recurring:true,repeat:"daily"}} as const;
  const previous = await reserveSharedDutyRequest(scope,edit);
  expect((await reserveSharedDutyRequest(scope,{...edit,schedule:{...edit.schedule,repeat:"weekly"}})).id).not.toBe(previous.id);
  expect([...values.values()].every(id => /^[0-9a-f-]{36}$/.test(id))).toBe(true);
});

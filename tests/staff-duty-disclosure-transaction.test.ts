import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { decideRequest, pendingInbox, revokeRequest, submitRequest, type RequestState } from "../src/staff-duty-disclosure-requests.server";
import { serveScopedAttachment, type DownloadPorts } from "../src/staff-duty-disclosure-download.server";
import { mayReadSharedItem } from "../src/staff-duty-disclosure-policy";

// Disposable SQL fixture only; neither a production schema nor a public API.
// One PGlite connection queues transactions: this checks durable idempotency
// and rollback, not multi-connection isolation on hosted Postgres.
const db = new PGlite();
const aggregate: RequestState = {
  projectId: "center-a", revision: 0, requests: [], duty: {
    id: "duty", mode: "scoped", creatorId: "creator", representativeId: "lead",
    stages: [{ id: "stage", title: "준비", status: "진행 중" }],
    items: [{ id: "f", stageId: "stage", kind: "file", title: "가상.pdf" }],
    shares: [{ recipientId: "worker", stageIds: ["stage"], itemIds: [] }], grants: [],
  },
};
const scope = { dutyId: "duty", requestId: "req", revision: 0 };
const request = { ...scope, stepId: "stage", note: "자료 요청" };
const approval = { ...scope, revision: 1, key: "a", choice: "selection" as const, itemIds: ["f"] };
const endpointTime = 1_000;
type Operation = (state: RequestState, ctx: Parameters<typeof submitRequest>[1]) => RequestState;
type Auth = { actorId: string; projectId: string };
const sender = { actorId: "worker", projectId: "center-a" };
const rep = { actorId: "lead", projectId: "center-a" };

beforeAll(async () => {
  await db.exec(`
    create table duty_fixture (project text, id text, revision integer not null, state jsonb not null, primary key(project, id));
    create table member_fixture (project text, id text, active boolean not null, primary key(project, id));
  `);
});
beforeEach(async () => {
  await db.exec(`truncate duty_fixture,member_fixture;
    insert into member_fixture values
    ('center-a','worker',true), ('center-a','lead',true), ('center-a','peer',true),
    ('center-b','worker',true), ('center-b','lead',true);`);
  await db.query("insert into duty_fixture values ($1,$2,$3,$4)", ["center-a", "duty", 0, JSON.stringify(aggregate)]);
});
afterAll(async () => { await db.close(); });

async function write(auth: Auth, run: Operation, failAfterWrite = false) {
  return db.transaction(async tx => {
    const { rows: [row] } = await tx.query<{ state: RequestState; revision: number }>(
      "select revision,state from duty_fixture where project=$1 and id=$2 for update", [auth.projectId, "duty"],
    );
    if (!row) throw Error("업무 없음");
    const { rows } = await tx.query<{ id: string }>("select id from member_fixture where project=$1 and active", [auth.projectId]);
    const active = new Set(rows.map(x => x.id));
    const next = run(row.state, { ...auth, now: endpointTime, activeMember: id => active.has(id), canDisclose: id => id === "f" });
    if (next === row.state) return { revision: row.revision }; // a replay is not a write.
    const result = await tx.query("update duty_fixture set revision=$1, state=$2 where project=$3 and id=$4 and revision=$5 returning revision",
      [next.revision, JSON.stringify(next), auth.projectId, "duty", row.revision]);
    if (result.rows.length !== 1) throw Error("다시 확인해 주세요.");
    if (failAfterWrite) throw Error("의도한 저장 실패");
    return { revision: next.revision }; // do not return raw aggregate through an API.
  });
}
const submit = () => write(sender, (s, c) => submitRequest(s, c, request));
const approve = () => write(rep, (s, c) => decideRequest(s, c, approval));
const persisted = async () => (await db.query<{ state: RequestState }>("select state from duty_fixture where project='center-a'")).rows[0].state;
const read = (s: RequestState, actorId: string, now: number) =>
  mayReadSharedItem(s.duty, actorId, "f", now, { activeMember: () => true, canReleaseItem: () => true });

describe("local database command boundary", () => {
  it("durably applies repeat submissions and approvals only once", async () => {
    expect(await Promise.all([submit(), submit()])).toEqual([{ revision: 1 }, { revision: 1 }]);
    expect(await Promise.all([approve(), approve()])).toEqual([{ revision: 2 }, { revision: 2 }]);
    const s = await persisted();
    expect(s.requests).toHaveLength(1);
    expect(s.duty.grants).toHaveLength(1);
    expect(s.duty.shares).toEqual(aggregate.duty.shares);
  });
  it("rolls back the request and grant together when commit cannot proceed", async () => {
    await submit();
    await expect(write(rep, (s, c) => decideRequest(s, c, approval), true)).rejects.toThrow("저장 실패");
    const s = await persisted();
    expect(s.revision).toBe(1);
    expect(s.requests[0].state).toBe("pending");
    expect(s.duty.grants).toEqual([]);
    expect(await approve()).toEqual({ revision: 2 });
  });
  it("rejects another institution, a non-representative and newly inactive membership", async () => {
    await submit();
    await expect(write({ ...rep, projectId: "center-b" }, (s, c) => decideRequest(s, c, approval))).rejects.toThrow();
    await expect(write({ ...rep, actorId: "peer" }, (s, c) => decideRequest(s, c, approval))).rejects.toThrow();
    await db.query("update member_fixture set active=false where project=$1 and id=$2", ["center-a", "worker"]);
    await expect(approve()).rejects.toThrow();
    const s = await persisted();
    expect(pendingInbox(s, { ...rep, now: endpointTime, activeMember: id => id === "lead", canDisclose: () => true }, "duty")).toEqual([]);
    expect(s.duty.grants).toEqual([]);
  });
  it("revokes only the matching request grant and never reopens it on retry", async () => {
    await submit();
    await approve();
    const approved = await persisted();
    expect(read(approved, "worker", endpointTime)).toBe(true);
    expect(read(approved, "peer", endpointTime)).toBe(false);
    expect(read(approved, "worker", endpointTime + 604_800_000)).toBe(false);
    const revoke = (s: RequestState, c: Parameters<typeof revokeRequest>[1]) => revokeRequest(s, c, { ...scope, revision: 2, key: "revoke" });
    await expect(write({ ...rep, actorId: "peer" }, revoke)).rejects.toThrow();
    expect(await write(rep, revoke)).toEqual({ revision: 3 });
    expect(await write(rep, revoke)).toEqual({ revision: 3 });
    expect(await approve()).toEqual({ revision: 3 });
    const revoked = await persisted();
    expect(revoked.duty.grants).toHaveLength(1);
    expect(revoked.duty.grants[0]).toMatchObject({ requestId: "req", revokedAt: endpointTime });
    expect(read(revoked, "worker", endpointTime)).toBe(false);
  });
  it("revoking one approval preserves a distinct grant for the same file", async () => {
    await submit();
    await approve();
    const another = { ...request, requestId: "second", revision: 2 };
    await write(sender, (s, c) => submitRequest(s, c, another));
    await write(rep, (s, c) => decideRequest(s, c, { ...approval, requestId: "second", revision: 3, key: "b" }));
    await write(rep, (s, c) => revokeRequest(s, c, { ...scope, revision: 4, key: "revoke" }));
    const s = await persisted();
    expect(s.duty.grants.map(g => [g.requestId, g.revokedAt ?? null])).toEqual([["req", endpointTime], ["second", null]]);
    expect(read(s, "worker", endpointTime)).toBe(true);
  });

  it("carries one persisted approval to an attachment response for only the requester", async () => {
    const target = { projectId: "center-a", dutyId: "duty", itemId: "f" };
    const req = new Request("https://example.invalid/duties/duty/files/f");
    const ports = (who: Auth, now: number): DownloadPorts => ({
      authenticate: async () => who,
      readFreshAuthorization: async (authenticated) => {
        const s = await persisted();
        return { actor: authenticated, duty: s.duty, now, fileVersion: "fixture-only",
          activeMember: id => ["worker", "peer", "lead"].includes(id), canReleaseItem: id => id === "f" };
      },
      readPrivateObject: async () => new Uint8Array([1, 2, 3]).buffer,
    });
    await submit();
    expect((await serveScopedAttachment(req, target, ports(sender, endpointTime))).status).toBe(404);
    await approve();
    const result = await serveScopedAttachment(req, target, ports(sender, endpointTime + 604_799_999));
    expect(result.status).toBe(200);
    expect([...new Uint8Array(await result.arrayBuffer())]).toEqual([1, 2, 3]);
    expect((await serveScopedAttachment(req, target, ports({ ...sender, actorId: "peer" }, endpointTime))).status).toBe(404);
    expect((await serveScopedAttachment(req, target, ports(sender, endpointTime + 604_800_000))).status).toBe(404);
    expect((await persisted()).requests).toHaveLength(1);
  });
  it("rechecks a persisted revocation after the private read and sends no file", async () => {
    await submit();
    await approve();
    const response = await serveScopedAttachment(new Request("https://example.invalid/duties/duty/files/f"),
      { projectId: sender.projectId, dutyId: "duty", itemId: "f" }, {
        authenticate: async () => sender,
        readFreshAuthorization: async authenticated => ({
          actor: authenticated, duty: (await persisted()).duty, now: endpointTime,
          fileVersion: "fixture-only", activeMember: id => id === sender.actorId, canReleaseItem: id => id === "f",
        }),
        readPrivateObject: async () => {
          await write(rep, (s, c) => revokeRequest(s, c, { ...scope, revision: 2, key: "revoke-in-read" }));
          return new Uint8Array([1, 2, 3]).buffer;
        },
      });
    expect(response.status).toBe(404);
    expect((await response.arrayBuffer()).byteLength).toBe(0);
    expect((await persisted()).duty.grants[0].revokedAt).toBe(endpointTime);
  });
});

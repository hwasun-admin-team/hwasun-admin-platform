import { describe, expect, it } from "vitest";
import { decideRequest, pendingInbox, submitRequest, type RequestState } from "../src/staff-duty-disclosure-requests.server";
import { mayReadSharedItem, replaceRepresentative } from "../src/staff-duty-disclosure-policy";

const actor = (actorId: string) => ({
  actorId, projectId: "org1", now: 100, activeMember: (id: string) => !id.startsWith("removed"),
  canDisclose: (id: string) => id !== "internal",
});
const base: RequestState = {
  projectId: "org1", revision: 1, requests: [], duty: {
    id: "d1", mode: "scoped", creatorId: "owner", representativeId: "lead",
    stages: [{ id: "s1", title: "준비", status: "진행 중" }],
    shares: [{ recipientId: "worker", stageIds: ["s1"], itemIds: [] }],
    items: [
      { id: "dot", stageId: "s1", kind: "dot", title: "영수증 정리" },
      { id: "file", stageId: "s1", kind: "file", title: "영수증.pdf", parentDotId: "dot" },
      { id: "internal", stageId: "s1", kind: "file", title: "내부 자료.pdf" },
    ], grants: [],
  },
};
const send = { dutyId: "d1", requestId: "req", stepId: "s1", revision: 1, note: "증빙을 보고 싶습니다." };
const pending = submitRequest(base, actor("worker"), send);
const approve = { dutyId: "d1", requestId: "req", revision: 2, key: "once", choice: "stage" as const, itemIds: ["dot", "file"] };
const reader = { activeMember: actor("worker").activeMember, canReleaseItem: actor("worker").canDisclose };

describe("server command contract, before the persistent adapter", () => {
  it("routes only to the authenticated representative, without private file names", () => {
    expect(pendingInbox(pending, actor("peer"), "d1")).toEqual([]);
    expect(pendingInbox(pending, actor("lead"), "d1")).toMatchObject([{ id: "req", requesterId: "worker" }]);
    expect(JSON.stringify(pendingInbox(pending, actor("lead"), "d1"))).not.toContain("내부 자료");
  });
  it("denies cross-org, hidden-stage, inactive and legacy requests", () => {
    expect(() => submitRequest(base, { ...actor("worker"), projectId: "org2" }, send)).toThrow();
    expect(() => submitRequest(base, actor("peer"), send)).toThrow();
    expect(() => submitRequest(base, actor("removed-worker"), send)).toThrow();
    expect(() => submitRequest({ ...base, duty: { ...base.duty, mode: "legacy" } }, actor("worker"), send)).toThrow();
  });
  it("handles exact request retry without writing twice and denies payload changes", () => {
    expect(submitRequest(pending, actor("worker"), send)).toBe(pending);
    expect(() => submitRequest(pending, actor("worker"), { ...send, note: "변경" })).toThrow();
    expect(() => submitRequest(pending, actor("worker"), { ...send, requestId: "other", revision: 2 })).toThrow();
  });
  it("preserves pending requests across representative replacement", () => {
    const moved = { ...pending, duty: replaceRepresentative(pending.duty, "new-lead", true, actor("lead").activeMember) };
    expect(pendingInbox(moved, actor("lead"), "d1")).toEqual([]);
    expect(pendingInbox(moved, actor("new-lead"), "d1")).toHaveLength(1);
    expect(() => decideRequest(moved, actor("lead"), approve)).toThrow();
    expect(decideRequest(moved, actor("new-lead"), approve).duty.grants).toHaveLength(1);
  });
  it("does not treat approval as an assignment, and enforces expiry and recipient", () => {
    const approved = decideRequest(pending, actor("lead"), approve);
    expect(approved.duty.shares).toBe(base.duty.shares);
    expect(approved.duty.grants[0]).toMatchObject({ recipientId: "worker", expiresAt: 604800100 });
    expect(mayReadSharedItem(approved.duty, "worker", "file", 604800099, reader)).toBe(true);
    expect(mayReadSharedItem(approved.duty, "worker", "file", 604800100, reader)).toBe(false);
    expect(mayReadSharedItem(approved.duty, "peer", "file", 100, reader)).toBe(false);
    expect(mayReadSharedItem(approved.duty, "worker", "internal", 100, reader)).toBe(false);
  });
  it("rejects stale previews, even if eligible items change without a revision", () => {
    expect(() => decideRequest({ ...pending, revision: 3 }, actor("lead"), approve)).toThrow("다시 확인");
    const added = { ...pending, duty: { ...pending.duty, items: [...pending.duty.items,
      { id: "new", stageId: "s1", kind: "file" as const, title: "새 파일" }] } };
    expect(() => decideRequest(added, actor("lead"), approve)).toThrow("다시 확인");
    expect(added.duty.grants).toHaveLength(0);
  });
  it("fails closed instead of silently adding a parent task or granting an unusable attachment", () => {
    expect(() => decideRequest(pending, actor("lead"), { ...approve, choice: "selection", itemIds: ["file"] })).toThrow("다시 확인");
    expect(pending.duty.grants).toHaveLength(0);
    expect(decideRequest(pending, actor("lead"), { ...approve, choice: "selection", itemIds: ["dot"] }).duty.grants[0].itemIds).toEqual(["dot"]);
  });
  it("never duplicates approvals or turns a decline into a grant", () => {
    const approved = decideRequest(pending, actor("lead"), approve);
    expect(decideRequest(approved, actor("lead"), approve)).toBe(approved);
    expect(() => decideRequest(approved, actor("lead"), { ...approve, choice: "decline" })).toThrow();
    const declined = decideRequest(pending, actor("lead"), { ...approve, choice: "decline" });
    expect(declined.requests[0].state).toBe("declined");
    expect(declined.duty.grants).toHaveLength(0);
  });
});

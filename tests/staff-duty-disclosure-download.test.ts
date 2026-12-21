import { describe, expect, it, vi } from "vitest";
import { serveScopedAttachment, type DownloadPorts } from "../src/staff-duty-disclosure-download.server";
import type { Duty } from "../src/staff-duty-disclosure-policy";

const actor = { projectId: "center-a", actorId: "worker" };
const target = { projectId: "center-a", dutyId: "duty", itemId: "f" };
const duty: Duty = {
  id: "duty", mode: "scoped", creatorId: "owner", representativeId: "lead",
  stages: [{ id: "stage", title: "준비", status: "진행 중" }],
  items: [
    { id: "f", stageId: "stage", kind: "file", title: "출력 자료.pdf" },
    { id: "private", stageId: "stage", kind: "file", title: "비공개 이름.pdf" },
  ],
  shares: [{ recipientId: "worker", stageIds: ["stage"], itemIds: [] }],
  grants: [{ recipientId: "worker", stageId: "stage", itemIds: ["f"], expiresAt: 1_001 }],
};
const snapshot = {
  actor, duty, now: 1_000, fileVersion: "immutable-server-key",
  activeMember: (id: string) => id === "worker", canReleaseItem: () => true,
};
const req = () => new Request("http://127.0.0.1/staff-duties/scoped/download", { headers: { "X-Actor-ID": "lead" } });
function fixture() {
  return {
    authenticate: vi.fn<DownloadPorts["authenticate"]>().mockResolvedValue(actor),
    readFreshAuthorization: vi.fn<DownloadPorts["readFreshAuthorization"]>().mockResolvedValue(snapshot),
    readPrivateObject: vi.fn<DownloadPorts["readPrivateObject"]>().mockResolvedValue(new TextEncoder().encode("가상 파일").buffer as ArrayBuffer),
  };
}
describe("isolated scope-checked download response", () => {
  it("sends bytes only for the authenticated authorized participant, with no reusable storage URL", async () => {
    const f = fixture();
    const res = await serveScopedAttachment(req(), target, f);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("가상 파일");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toContain(encodeURIComponent("출력 자료.pdf"));
    expect(res.headers.get("location")).toBeNull();
    const returnedHeaders: string[] = [];
    res.headers.forEach(value => returnedHeaders.push(value));
    expect(returnedHeaders.join(" ")).not.toContain(snapshot.fileVersion);
    expect(f.readFreshAuthorization.mock.calls).toEqual([[actor, target], [actor, target]]);
  });
  it("does not fetch bytes for unauthenticated or cross-institution requests", async () => {
    for (const session of [null, { ...actor, projectId: "center-b" }]) {
      const f = fixture();
      f.authenticate.mockResolvedValue(session);
      expect((await serveScopedAttachment(req(), target, f)).status).toBe(404);
      expect(f.readFreshAuthorization).not.toHaveBeenCalled();
      expect(f.readPrivateObject).not.toHaveBeenCalled();
    }
  });
  it("does not reveal names when a file is hidden, missing, belongs elsewhere, or the duty is legacy", async () => {
    for (const [targetCase, snap] of [
      [{ ...target, itemId: "private" }, snapshot],
      [{ ...target, itemId: "missing" }, snapshot],
      [target, { ...snapshot, actor: { ...actor, projectId: "center-b" } }],
      [target, { ...snapshot, duty: { ...duty, mode: "legacy" as const } }],
    ] as const) {
      const f = fixture();
      f.readFreshAuthorization.mockResolvedValue(snap);
      const res = await serveScopedAttachment(req(), targetCase, f);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
      expect(res.headers.get("content-disposition")).toBeNull();
      expect(f.readPrivateObject).not.toHaveBeenCalled();
    }
  });
  it("withholds bytes when access expires or is revoked during the private read", async () => {
    for (const final of [
      { ...snapshot, now: 1_001 },
      { ...snapshot, duty: { ...duty, grants: [{ ...duty.grants[0], revokedAt: 1_000 }] } },
      { ...snapshot, activeMember: () => false },
      { ...snapshot, canReleaseItem: () => false },
    ]) {
      const f = fixture();
      f.readFreshAuthorization.mockResolvedValueOnce(snapshot).mockResolvedValueOnce(final);
      const res = await serveScopedAttachment(req(), target, f);
      expect(f.readPrivateObject).toHaveBeenCalledOnce();
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
    }
  });
  it("withholds stale bytes when a file version or session changes during the private read", async () => {
    for (const change of ["version", "session"]) {
      const f = fixture();
      if (change === "version") f.readFreshAuthorization.mockResolvedValueOnce(snapshot).mockResolvedValueOnce({ ...snapshot, fileVersion: "replacement" });
      if (change === "session") f.authenticate.mockResolvedValueOnce(actor).mockResolvedValueOnce(null);
      expect((await serveScopedAttachment(req(), target, f)).status).toBe(404);
    }
  });
  it("does not forward a storage error, unsupported method, or oversized payload", async () => {
    const f = fixture();
    f.readPrivateObject.mockRejectedValueOnce(new Error("private back-end path"));
    expect(await (await serveScopedAttachment(req(), target, f)).text()).toBe("");
    const invalid = await serveScopedAttachment(new Request(req(), { method: "POST" }), target, f);
    expect(invalid.status).toBe(405);
    f.readPrivateObject.mockResolvedValue(new ArrayBuffer(20 * 1024 * 1024 + 1));
    expect((await serveScopedAttachment(req(), target, f)).status).toBe(404);
  });
});

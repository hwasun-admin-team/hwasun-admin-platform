import { describe, expect, it } from "vitest";
import { compareEntryScripts, parseReleaseRecord } from "../src/release-inspector";

const record = {
  schemaVersion: 1, kind: "build_source_record",
  repository: "hwasun-admin-team/hwasun-admin-platform",
  projectId: "appgprj_6ae94f0251048191b9645ccf5f5eca2d",
  githubSha: "a".repeat(40), sitesSha: "b".repeat(40), sourceTree: "c".repeat(40),
  builtAt: "2026-11-05T12:00:00.000Z", entryScripts: ["/assets/index-abc123.js"],
};
describe("public source-packaging record", () => {
  it("accepts the approved safe contract and keeps GitHub and Site identities separate", () => {
    const parsed = parseReleaseRecord(record);
    expect(parsed.githubSha).toBe(record.githubSha);
    expect(parsed.sitesSha).toBe(record.sitesSha);
    expect(parsed).toEqual(record);
    parsed.entryScripts.push("/assets/another.js");
    expect(record.entryScripts).toEqual(["/assets/index-abc123.js"]);
  });
  it("preserves absent GitHub comparison as unknown instead of inventing a source", () => {
    expect(parseReleaseRecord({ ...record, githubSha: null }).githubSha).toBeNull();
  });
  it("rejects extra keys including purported credentials or publication guarantees without echoing values", () => {
    for (const extra of [{ token: "FAKE_SECRET_VALUE" }, { status: "succeeded" }, { userEmail: "fake@example.invalid" }]) {
      expect(() => parseReleaseRecord({ ...record, ...extra })).toThrow("게시본 기록의 형식을 확인할 수 없습니다.");
    }
  });
  it("rejects invalid identities, timestamps, digests and script paths", () => {
    for (const invalid of [
      null, [], { ...record, repository: "other/repository" }, { ...record, projectId: "other-site" },
      { ...record, githubSha: "<script>" }, { ...record, sitesSha: "a".repeat(39) },
      { ...record, sourceTree: "MAIN" }, { ...record, builtAt: "yesterday" },
      { ...record, builtAt: "2026-11-05" }, { ...record, entryScripts: ["https://example.invalid/asset.js"] },
      { ...record, entryScripts: ["/assets/../private.js"] },
      { ...record, entryScripts: ["/assets/index.js?token=fake"] },
      { ...record, entryScripts: ["/assets/index.js", "/assets/index.js"] },
    ]) expect(() => parseReleaseRecord(invalid)).toThrow();
  });
  it("compares currently loaded script paths and reports stale or incomplete records without claiming deployment success", () => {
    const parsed = parseReleaseRecord(record);
    expect(compareEntryScripts(parsed, ["/assets/index-abc123.js"])).toBe("same");
    expect(compareEntryScripts(parsed, ["/assets/index-old.js"])).toBe("different");
    expect(compareEntryScripts(parsed, ["/assets/index-abc123.js", "/assets/other.js"])).toBe("different");
    expect(compareEntryScripts(parsed, [])).toBe("unknown");
    expect(compareEntryScripts(parsed, null)).toBe("unknown");
    expect(compareEntryScripts({ ...parsed, entryScripts: [] }, ["/assets/index-abc123.js"])).toBe("unknown");
  });
});

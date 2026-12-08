import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { evidenceArchiveName, makeEvidenceArchive } from "../src/staff-workflow-evidence-zip";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";

function material(id: string, name: string): StaffWorkflowFile {
  return { id, caseId: "case", kind: "material", stepKey: "purchase", name, mime: "text/plain", size: 1,
    sha256: "a".repeat(64), uploadedAt: "2026-12-02T00:10:00Z", uploaderName: "검수자" };
}

describe("인계 원본 증빙 파일철", () => {
  it("preserves separate originals with the same name and lists their exact paths", async () => {
    const files = [material("1", "=자료.txt"), material("2", "=자료.txt")];
    const seen: string[] = [];
    const blob = await makeEvidenceArchive(files, async file => {
      seen.push(file.id);
      return new Blob([file.id]);
    }, () => true, () => {}, async () => files);
    const zipped = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(seen).toEqual(["1", "2"]);
    expect(strFromU8(zipped["증빙/01_=자료.txt"])).toBe("1");
    expect(strFromU8(zipped["증빙/02_=자료.txt"])).toBe("2");
    const index = strFromU8(zipped["증빙목록.csv"]);
    expect(index).toContain("'=자료.txt");
    expect(index).toContain("증빙/02_=자료.txt");
    expect(index).toContain("09:10:00");
    expect(evidenceArchiveName("../자조모임/교육:구매")).toBe("증빙파일철__자조모임_교육_구매.zip");
  });

  it("stops after access changes and never returns a partial bundle", async () => {
    let valid = true;
    const seen: string[] = [];
    await expect(makeEvidenceArchive([material("1", "사진.txt"), material("2", "명세서.txt")], async file => {
      seen.push(file.id);
      valid = false;
      return new Blob(["1"]);
    }, () => valid, () => {}, async () => [])).rejects.toThrow("변경");
    expect(seen).toEqual(["1"]);
  });

  it("withholds the completed ZIP if an earlier original was recalled during a later download", async () => {
    const files = [material("first", "합성 확인서.txt"), material("last", "합성 사본.txt")];
    // Same display name and hash on another original must not substitute for the withdrawn file.
    let latest = files;
    let finished = 0;
    await expect(makeEvidenceArchive(files, async file => {
      if (file.id === "last") latest = [{ ...files[0], id: "replacement" }, file];
      return new Blob(["x"]);
    }, () => true, count => { finished = count; }, async () => latest)).rejects.toThrow("열람 권한이 변경");
    expect(finished).toBe(2);
  });

  it("checks the original digest and the active account again after refreshing permissions", async () => {
    const original = material("original", "합성 자료.txt");
    const load = async () => new Blob(["x"]);
    await expect(makeEvidenceArchive([original], load, () => true, () => {},
      async () => [{ ...original, sha256: "b".repeat(64) }])).rejects.toThrow("자료나 열람 권한이 변경");
    let current = true;
    await expect(makeEvidenceArchive([original], load, () => current, () => {},
      async () => { current = false; return [original]; })).rejects.toThrow("계정이 변경");
  });
});

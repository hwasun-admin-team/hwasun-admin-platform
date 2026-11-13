import { describe, it, expect } from "vitest";
import {
  copyOfficialDraft,
  exportOfficialDraft,
  importOfficialDraft,
  newOfficialDraft,
  officialBodyText,
  officialClipboardHTML,
  parseOfficialDraft,
  parseOfficialDraftData,
  type OfficialDraft,
} from "../src/official-draft-model";
const id = "a1000000-0000-4000-8000-000000000001",
  actor = "a2000000-0000-4000-8000-000000000001";
const source: OfficialDraft = {
  id,
  revision: 3,
  number: "교육팀2026-031",
  sequence: 31,
  data: {
    ...newOfficialDraft(),
    year: 2026,
    date: "2026-01-13",
    title: "SYNTHETIC DOCUMENT",
    body: "1. 검증 본문",
    attachments: "1. 검증 붙임 1부.",
  },
  createdBy: actor,
  updatedAt: "2026-11-13T00:00:00Z",
};
describe("official composition", () => {
  it("copies only content and provenance, retaining the original number", () => {
    const copy = copyOfficialDraft(source);
    expect(copy.title).toBe(source.data.title);
    expect(copy.copiedFrom).toBe(id);
    expect("number" in copy).toBe(false);
    expect(source.number).toBe("교육팀2026-031");
  });
  it("roundtrips draft files without importing issued numbers or approvals", () => {
    const text = exportOfficialDraft(source.data);
    expect(text).not.toContain(source.number);
    expect(importOfficialDraft(text).body).toBe(source.data.body);
    expect(importOfficialDraft(text).copiedFrom).toBeNull();
    expect(() =>
      importOfficialDraft(
        JSON.stringify({ ...source, format: "hwasun-official-draft-1" }),
      ),
    ).toThrow();
  });
  it("copies safe HTML paragraphs with attachments and a single end marker", () => {
    const data = { ...source.data, body: "<script>검증</script>\n둘째 줄" };
    const html = officialClipboardHTML(data);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(
      officialBodyText({ ...data, attachments: "1. 검증 1부. 끝." }).match(
        /끝\./g,
      ),
    ).toHaveLength(1);
    expect(officialClipboardHTML(data)).not.toContain("문서번호");
  });
  it("validates server numbering and rejects altered team/date or client-only fields", () => {
    expect(parseOfficialDraft(source).number).toBe(source.number);
    expect(() =>
      parseOfficialDraft({ ...source, number: "행정팀2026-031" }),
    ).toThrow();
    expect(() =>
      parseOfficialDraftData({ ...source.data, date: "2026-02-30" }),
    ).toThrow();
    expect(() =>
      parseOfficialDraftData({ ...source.data, number: "교육팀2026-999" }),
    ).toThrow();
    expect(() =>
      parseOfficialDraftData({ ...source.data, year: 2025 }),
    ).toThrow();
  });
});

import { describe, it, expect } from "vitest";
import {
  copyOfficialDraft,
  exportOfficialDraft,
  importOfficialDraft,
  importOfficialSourceText,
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

it("cuts historical approval and dispatch blocks after attachments even when HWP emits labels on separate lines", () => {
  const raw =
    "수신자\n내부결재\n제 목\n1. SYNTHETIC BODY\n붙임 1. SYNTHETIC ATTACHMENT 1부.\n2. SYNTHETIC FORM 1부. 끝.\n교육팀장\nSYNTHETIC_APPROVER\n시행\n교육팀2026-099\n전화번호\nSYNTHETIC_PRIVATE_CONTACT";
  const data = importOfficialSourceText(
      raw,
      "[교육팀2026-099] SYNTHETIC TITLE.hwp",
    ),
    copy = officialBodyText(data);
  expect(data.title).toBe("SYNTHETIC TITLE");
  expect(data.body).toContain("SYNTHETIC BODY");
  expect(data.attachments).toContain("SYNTHETIC FORM");
  for (const forbidden of [
    "SYNTHETIC_APPROVER",
    "교육팀2026-099",
    "SYNTHETIC_PRIVATE_CONTACT",
    "시행",
  ])
    expect(copy).not.toContain(forbidden);
});
it("cuts a separate dispatch label without requiring trailing whitespace and identifies an external recipient", () => {
  const data = importOfficialSourceText(
    "수신자\nSYNTHETIC 기관\n제목\n1. SYNTHETIC BODY\n붙임\nSYNTHETIC ATTACHMENT\n시행\n교육팀2026-009\nSYNTHETIC CONTACT",
    "[행정팀2026-009] SYNTHETIC.hwp",
  );
  expect(data.team).toBe("administration");
  expect(data.kind).toBe("external");
  expect(data.recipient).toBe("SYNTHETIC 기관");
  expect(data.attachments).toBe("SYNTHETIC ATTACHMENT");
});

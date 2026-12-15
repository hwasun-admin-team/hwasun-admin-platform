import { issuedNumberRows } from "../src/official-number-list";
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

it("번호 찾기에는 검증한 발급본의 제목과 번호만 쓰고 검색어로 본문·첨부를 드러내지 않는다", () => {
  const source = parseOfficialDraft({
    id, revision: 3, number: "교육팀2026-031", sequence: 31,
    data: { ...newOfficialDraft(), year: 2026, date: "2026-11-01", title: "합성 <직원> 자료",
      body: "합성 비공개 본문", attachments: "합성 확인서", kind: "external", recipient: "열람대상" },
    createdBy: actor, updatedAt: "2026-11-02T00:00:00Z",
  });
  const original = structuredClone(source);
  const draft = { ...source, id: actor, sequence: null, number: null, data: { ...source.data, title: "미발급 제목" } };
  const result = issuedNumberRows([draft, source], "교육팀 2026-031");
  expect(result).toContain("합성 &lt;직원&gt; 자료");
  expect(result).not.toMatch(/원고|미발급 제목|비공개 본문|합성 확인서|열람대상|<직원>|<button|<a\b/);
  expect(issuedNumberRows([draft, source], "")).toContain("발급번호 1건");
  expect(issuedNumberRows([draft, source], "합성 확인서")).not.toContain("교육팀2026-031");
  expect(issuedNumberRows([draft], "")).toContain("확인된 발급 번호가 없습니다");
  expect(source).toEqual(original);
});

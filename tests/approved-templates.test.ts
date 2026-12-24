import { describe, expect, it } from "vitest";
import { approvedTemplates, copyName, matchesApprovedTemplate, templatePeriod } from "../src/approved-templates";
import type { FoundationItem, FoundationSnapshot, FoundationVersion } from "../src/foundation-cloud-repository";

const project = "98000000-0000-4000-8000-000000000001";
const actor = "98000000-0000-4000-8000-000000000002";
const reviewer = "98000000-0000-4000-8000-000000000003";
const documentId = "98000000-0000-4000-8000-000000000004";
const versionId = "98000000-0000-4000-8000-000000000005";
const day = "2026-12-16";
const form: FoundationItem = {
  id: documentId, projectId: project, filename: "빈 점검표.pdf", mime: "application/pdf", size: 256, revision: 3,
  originalVersionId: "98000000-0000-4000-8000-000000000006", currentVersionId: versionId,
  metadata: {
    bundleId: "operations", title: "시설 점검표", documentKind: "blankForm", visibility: "operators",
    revisionDate: "2026-12-01", appliesFrom: day, appliesTo: "2027-01-01",
    reviewNote: "조회 결과에 넣지 않는 내부 검토 내용", referenceLocation: "비공개 원본 경로",
  },
  reviewState: "approved", submittedBy: actor, approvedBy: reviewer, approvedRevision: 3, createdBy: actor,
  createdAt: "2026-11-30T09:30:00Z", updatedAt: "2026-12-06T07:00:00Z",
};
const version: FoundationVersion = {
  id: versionId, itemId: form.id, version: 3, filename: form.filename, mime: form.mime, size: form.size,
  metadata: form.metadata, createdBy: actor, createdAt: form.createdAt, sha256: "a".repeat(64),
  path: [project, actor, form.id, versionId].join("/"),
};
const snapshot: FoundationSnapshot = { role: "operator", canApprove: false, items: [form], operators: [] };
const view = (change: Partial<FoundationItem> = {}, date = day) =>
  approvedTemplates({ ...snapshot, items: [{ ...form, ...change }] }, project, date);

describe("작성용 사본을 받을 수 있는 보호자료실 승인 양식", () => {
  it("적용 첫날과 마지막 날을 포함하고 회신·개인기록·서명본·심사 중인 자료를 제외한다", () => {
    expect(view()).toHaveLength(1);
    expect(view({}, "2027-01-01")).toHaveLength(1);
    expect(view({}, "2027-01-02")).toEqual([]);
    expect(view({}, "2026-12-15")).toEqual([]);
    expect(view({ metadata: { ...form.metadata, revisionDate: "2027-01-01" } })).toEqual([]);
    for (const documentKind of ["guideline", "ledger", "evidence", "personalRecord", "signedCopy", "schedule"] as const)
      expect(view({ metadata: { ...form.metadata, documentKind } })).toEqual([]);
    for (const change of [{ reviewState: "draft" }, { reviewState: "submitted" }, { approvedBy: null },
      { approvedRevision: 2 }, { submittedBy: null }, { revision: 4 }] as const) expect(view(change)).toEqual([]);
  });
  it("직원 개인 정보와 원문 사유를 화면 상태에 담지 않고, 다른 기관·상충하는 중복은 거부한다", () => {
    expect(JSON.stringify(view())).not.toMatch(/내부 검토|비공개 원본|000000000002|000000000003/);
    expect(() => view({ projectId: actor })).toThrow();
    expect(() => approvedTemplates({ ...snapshot, items: [form, form] }, project, day)).toThrow();
    expect(approvedTemplates({ ...snapshot, items: [form, { ...form, id: actor }] }, project, day)).toHaveLength(2);
  });
  it("담당 교사에게는 자료실이 허용한 교육 범위만 제공한다", () => {
    const teaching = { ...form, metadata: {
      ...form.metadata, bundleId: "attendance" as const, visibility: "teaching" as const, programId: "수업1",
    } };
    expect(() => approvedTemplates({ ...snapshot, role: "teacher" }, project, day)).toThrow();
    expect(approvedTemplates({ ...snapshot, role: "teacher", items: [teaching] }, project, day)).toHaveLength(1);
    expect(() => approvedTemplates({ ...snapshot, role: "teacher", items: [{ ...teaching,
      metadata: { ...teaching.metadata, programId: undefined } }] }, project, day)).toThrow();
  });
  it("받는 도중 개정·권한·유효 기간·원본 내용이 바뀌면 사본을 내주지 않는다", () => {
    const current = view()[0];
    const match = (item = form, v = version, date = day) => matchesApprovedTemplate(current, item, v, "operator", project, date);
    expect(match()).toBe(true);
    expect(match({ ...form, currentVersionId: actor })).toBe(false);
    expect(match({ ...form, approvedRevision: null })).toBe(false);
    expect(match(form, { ...version, version: 4 })).toBe(false);
    expect(match(form, { ...version, metadata: { ...version.metadata, documentKind: "personalRecord" } })).toBe(false);
    expect(match(form, { ...version, metadata: { ...version.metadata, title: "다른 문서" } })).toBe(false);
    expect(match(form, version, "2027-01-02")).toBe(false);
    expect(matchesApprovedTemplate(current, form, version, "teacher", project, day)).toBe(false);
  });
  it("기간 미기재와 사본을 명시하고 파일명에 경로·제어문자를 허용하지 않는다", () => {
    const noDates = view({ metadata: { ...form.metadata, appliesFrom: undefined, appliesTo: undefined } })[0];
    expect(templatePeriod(noDates)).toContain("적용 기간 미기재");
    expect(copyName(noDates)).toBe("시설 점검표_00000004_3판_작성용.pdf");
    expect(copyName({ ...noDates, title: "..\\일지/결과\u202e?:*" })).not.toMatch(/[\\/?*:\u202e]/);
  });
});

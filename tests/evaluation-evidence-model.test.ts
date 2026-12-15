import { describe, expect, it, vi } from "vitest";
import { addEvidence, originalPresent, recheckEvidence, referenceOf, removeEvidence } from "../src/evaluation-evidence-model";
import type { StaffWorkflowFile, WorkflowMaterialItem } from "../src/staff-workflow-files-api";

const file: StaffWorkflowFile = {
  id: "96000000-0000-4000-8000-000000000001", caseId: "96000000-0000-4000-8000-000000000002",
  stepKey: "schedule", kind: "material", name: "실시 결과.pdf", mime: "application/pdf", size: 730,
  sha256: "a".repeat(64), uploadedAt: "2026-11-21T01:00:00Z", uploaderName: "표시하지 않을 담당자",
};
const item: WorkflowMaterialItem = {
  file, section: "운영", stepTitle: "실시 결과", dotTitle: "결과 보고", sameDot: false,
  caseTitle: "합성 운영 업무", originalCaseTitle: "합성 운영 업무",
};
const source = referenceOf(item);

describe("평가증빙의 임시 검토표", () => {
  it("입력한 지표만 만들고 재입력이나 중복 담기 없이 빈 항목을 구분한다", () => {
    const required = addEvidence([], "  1-2    운영 실적 ");
    expect(required).toEqual([{ indicator: "1-2 운영 실적", sources: [] }]);
    const rows = addEvidence(required, "1-2 운영 실적", source);
    expect(addEvidence(rows, "1-2 운영 실적", source)).toEqual(rows);
    expect(rows[0].sources).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("표시하지 않을 담당자");
    expect(removeEvidence(rows, "1-2 운영 실적", file.caseId + "/" + file.id)).toEqual(required);
    expect(removeEvidence(rows, "1-2 운영 실적")).toEqual([]);
    expect(required[0].sources).toHaveLength(0);
  });
  it("지표를 추정하거나 파일 이름만으로 다른 원본을 합치지 않는다", () => {
    const second = referenceOf({ ...item, file: { ...file, id: "96000000-0000-4000-8000-000000000005" } });
    const rows = addEvidence(addEvidence([], "", source), "", second);
    expect(rows).toHaveLength(1);
    expect(rows[0].indicator).toBe("");
    expect(rows[0].sources).toHaveLength(2);
    expect(() => addEvidence(rows, "", { ...source, digest: "b".repeat(64) })).toThrow();
    expect(referenceOf({ ...item, originalCaseTitle: "최초 업무" })).toMatchObject({ caseTitle: "최초 업무", step: null, dot: null });
  });
  it("사본 링크, 다른 업무, 바뀐 원본과 확정 결과물을 제출 원본으로 오인하지 않는다", () => {
    expect(originalPresent(source, [file])).toBe(true);
    for (const change of [{ originalFileId: file.caseId }, { kind: "final" }, { sha256: "z" },
      { name: "같은 내용의 다른 파일" }, { caseId: file.id }] as const) {
      expect(originalPresent(source, [{ ...file, ...change }])).toBe(false);
    }
    expect(() => referenceOf({ ...item, file: { ...file, originalFileId: file.id } })).toThrow();
    expect(() => referenceOf({ ...item, file: { ...file, kind: "final" } })).toThrow();
  });
  it("여러 지표에 같은 업무를 참조할 때 한 번만 재조회하고 회수된 원본은 목록에서도 없앤다", async () => {
    const rows = addEvidence(addEvidence([], "기준 가", source), "기준 나", source);
    const list = vi.fn(async () => [file]);
    const visible = await recheckEvidence(rows, list, () => true);
    expect(list).toHaveBeenCalledTimes(1);
    expect(visible.every(row => row.sources.length === 1)).toBe(true);
    const lost = await recheckEvidence(rows, async () => { throw Error("권한 회수"); }, () => true);
    expect(lost.every(r => !r.sources.length && r.recheck)).toBe(true);
    expect(JSON.stringify(lost)).not.toMatch(/실시 결과|합성 운영 업무|96000000|aaaaaa/);
    expect(await recheckEvidence(addEvidence([], "", source), async () => [], () => true)).toEqual([]);
    let live = true;
    expect(await recheckEvidence(rows, async () => { live = false; return [file]; }, () => live)).toEqual([]);
  });

  it("원본이 다시 확인된 지표만 경고를 해소하고, 일부 누락·다른 지표·빈 항목은 보류한다", async () => {
    const marked = ["가", "나", "다"].map(indicator => ({
      indicator, sources: indicator === "다" ? [] : [source], recheck: true,
    }));
    const list = vi.fn(async () => [file]);
    const refresh = await recheckEvidence(marked, list, () => true);
    expect(refresh.every(row => row.recheck)).toBe(true);
    const revised = await recheckEvidence(refresh, list, () => true, "가");
    expect(list).toHaveBeenCalledTimes(2);
    expect(revised.map(row => row.recheck)).toEqual([false, true, true]);
    expect((await recheckEvidence(revised, list, () => true, "다"))[2].recheck).toBe(true);
    const partial = addEvidence(marked, "가", { ...source, fileId: file.caseId });
    const lost = await recheckEvidence(partial, list, () => true, "가");
    expect(lost[0]).toMatchObject({ recheck: true, sources: [source] });
    const denied = await recheckEvidence(revised, async () => [], () => true, "나");
    expect(denied.every(row => row.recheck && !row.sources.length)).toBe(true);
    expect(JSON.stringify(denied)).not.toContain(file.name);
    expect(marked[0].recheck).toBe(true);
  });
});

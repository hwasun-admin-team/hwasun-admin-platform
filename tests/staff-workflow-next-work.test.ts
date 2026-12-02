import { expect, it } from "vitest";
import { buildNextWorkDraft } from "../src/staff-workflow-next-work";
import type { WorkflowDetails, WorkflowStep } from "../src/staff-workflow-model";
import type { WorkflowFlowLink } from "../src/staff-workflow-flow";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";

const phase: WorkflowStep = { key: "a", title: "사내 단계명", requirement: "required", status: "active",
  note: "메모 원문", followUpOn: null, subtasks: [
    { key: "first", title: "후속", important: false, done: false },
    { key: "check", title: "먼저 확인", important: true, done: false, evidenceHint: "내부 양식" },
    { key: "report", title: "제출", important: false, done: true, evidenceHint: "제출 문서" },
  ] };
const row: WorkflowDetails["case"] = { id: "case", dutyId: "duty", title: "내부 업무명", assigneeId: "person-id",
  assigneeName: "담당자 이름", dueOn: null, year: 2026, category: "general", mode: "new", basisVersion: "general-v1",
  sourceCaseId: null, status: "open", revision: 7, steps: [phase], outcome: "비공개 결과" };
const record: StaffWorkflowFile = { id: "file-id", caseId: "case", kind: "material", stepKey: "a", dotKey: "check",
  name: "비공개.txt", mime: "text/plain", size: 1, sha256: "sha", uploadedAt: "", uploaderName: "첨부자" };

it("selects a concrete DOT and only counts material linked to that DOT in the same stage and case", () => {
  const files = [record, { ...record, id: "stage-file", dotKey: null },
    { ...record, caseId: "other", dotKey: "report" }, { ...record, stepKey: "other", dotKey: "report" }];
  const draft = buildNextWorkDraft(row, files, false);
  expect(draft.next).toEqual({ type: "perform_dot", stepKey: "a", dotKey: "check" });
  expect(draft.materialReview).toEqual([{ stepKey: "a", dotKey: "report" }]);
  expect(draft.stages[0].dots.map(dot => dot.linkedMaterialCount)).toEqual([0,1,0]);
  expect(draft).toMatchObject({ format: "hwasun.workflow-next-work.v1", caseId: "case", dutyId: "duty", revision: 7 });
  const exported = JSON.stringify(draft);
  for (const privateField of ["내부 업무명","사내 단계명","내부 양식","담당자 이름","메모 원문","첨부자","비공개","file-id","person-id"])
    expect(exported).not.toContain(privateField);
  expect(buildNextWorkDraft(row, files, true).stages[0].dots[1].materialGuidance).toBe("내부 양식");
});

it("distinguishes unqueried evidence, skipped stages and finished occurrences", () => {
  const querying = buildNextWorkDraft(row, null, false);
  expect(querying.materialCountsAvailable).toBe(false);
  expect(querying.materialReview).toEqual([]);
  expect(querying.stages[0].dots.every(dot => dot.linkedMaterialCount === null)).toBe(true);
  expect(buildNextWorkDraft({ ...row, status: "closed" }, [], false).next).toBe(null);
  const skipped = buildNextWorkDraft({ ...row, steps: [{ ...phase, status: "skipped" }] }, [], false);
  expect(skipped.next).toBe(null);
  expect(skipped.materialReview).toEqual([]);
});

it("keeps a previously recorded DOT occurrence and its selected original materials in the same next-work draft", () => {
  const source: WorkflowFlowLink = { id: "link", caseId: row.id, caseTitle: row.title, stepKey: phase.key, stepTitle: phase.title,
    dutyId: "original", childIndex: 3, occurrenceOn: "2026-12-01", title: "기존 DOT", completedAt: null,
    linkedAt: "2026-12-02T00:00:00Z", hasWorkflow: true, sourceCaseId: "original", canShareFiles: false, files: [record] };
  const entry = { ...row, steps: [{ ...phase, subtasks: [] }] };
  const linked = buildNextWorkDraft(entry, null, false, [source, { ...source, caseId: "other" }]);
  expect(linked.next).toEqual({ type: "perform_dot", stepKey: "a", dotKey: "record:link" });
  expect(linked.stages[0].dots).toEqual([{ source: "calendar", dotKey: "record:link", linkId: "link", dutyId: "original",
    childIndex: 3, occurrenceOn: "2026-12-01", important: null, done: false, hasMaterialGuidance: null, linkedMaterialCount: 1 }]);
  expect(buildNextWorkDraft(entry, [], true, [{ ...source, completedAt: source.linkedAt }]).next?.type).toBe("review_stage");
});

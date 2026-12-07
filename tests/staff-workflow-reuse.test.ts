import { expect, it } from "vitest";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";
import type { WorkflowFlowLink } from "../src/staff-workflow-flow";
import type { WorkflowStep } from "../src/staff-workflow-model";
import { planFromChoice, stageDotChoices } from "../src/staff-workflow-reuse";

const stage: WorkflowStep = { key: "visit", title: "현장 확인", status: "done", requirement: "required", note: "",
  followUpOn: null, subtasks: [{ key: "local", title: "안전 점검", important: true, done: true, color: "#3f67ab", recurrence: "repeat", evidenceHint: "점검표" }] };
function material(id: string, caseId: string, mime = "application/pdf"): StaffWorkflowFile {
  return { id, caseId, mime, kind: "material", stepKey: "visit", dotKey: "local", name: "이전 기록.pdf",
    size: 32, sha256: "hash", uploadedAt: "2026-02-01", uploaderName: "담당자" };
}
function link(occurrenceOn: string, changes: Partial<WorkflowFlowLink> = {}): WorkflowFlowLink {
  return { id: crypto.randomUUID(), caseId: "prior", stepKey: "visit", caseTitle: "지난 운영", stepTitle: stage.title,
    title: "소방 설비 확인", dutyId: "source", childIndex: null, occurrenceOn, completedAt: occurrenceOn, linkedAt: occurrenceOn,
    hasWorkflow: true, canShareFiles: false, sourceCaseId: "source", files: [], ...changes };
}

it("reuses independent DOTs from the selected case and stage once per source, with only their selected source materials", () => {
  const pdf = material("f1", "source"), csv = material("f2", "source", "text/csv");
  const earlier = link("2026-04-01", { files: [pdf] });
  const later = link("2026-04-08", { files: [pdf, csv, material("wrong", "different")] });
  const options = stageDotChoices("prior", stage, [material("own", "prior")], [
    earlier, later, link("2026-04-09", {childIndex: 0}), link("2026-04-10", {stepKey: "other"}),
    link("2026-04-11", {caseId: "other-case"}),
  ]);
  expect(options).toHaveLength(3);
  expect(options[0].files.map(file => file.id)).toEqual(["own"]);
  expect(options[1]).toMatchObject({ title: "소방 설비 확인", linkedCount: 2, evidenceHint: "PDF 문서, CSV 표" });
  expect(options[1].files.map(file => file.id)).toEqual(["f1", "f2"]);
  expect(options[2].files).toEqual([]);
  const copy = planFromChoice(options[1]);
  expect(copy).toEqual({ key: expect.any(String), title: "소방 설비 확인", important: false, done: false, evidenceHint: "PDF 문서, CSV 표" });
  expect(copy.key).not.toBe(options[1].key);
  expect(planFromChoice(options[1]).key).not.toBe(copy.key);
  expect(stage.subtasks?.[0].done).toBe(true);
});

it("offers inline plans without flow metadata, and does not infer material from a neighbouring DOT or a case-level file", () => {
  const [choice] = stageDotChoices("prior", stage, [
    {...material("misc", "prior"), dotKey: null}, {...material("neighbour", "prior"), dotKey: "other"},
    {...material("final", "prior"), kind: "final"}, material("elsewhere", "later"),
  ], []);
  expect(choice.files).toEqual([]);
  expect(planFromChoice(choice)).toMatchObject({title: "안전 점검", done: false, important: true, color: "#3f67ab", recurrence: "repeat", evidenceHint: "점검표"});
});

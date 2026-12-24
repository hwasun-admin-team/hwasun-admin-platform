import { expect, it } from "vitest";
import { dutyStageSnapshot } from "../src/shared-duty-detail-overview";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";
import type { WorkflowFlowLink } from "../src/staff-workflow-flow";
import type { WorkflowDetails, WorkflowStep } from "../src/staff-workflow-model";

const date = "2026-12-10";
const prepare: WorkflowStep = {
  key: "prepare", title: "준비", requirement: "required", status: "done", note: "", followUpOn: null,
  subtasks: [{ key: "check", title: "장비 확인", important: false, done: true }],
};
const run: WorkflowStep = {
  ...prepare, key: "run", title: "진행", status: "active",
  subtasks: [{ key: "notice", title: "안내 발송", important: true, done: false }],
};
const entry: WorkflowDetails["case"] = {
  id: "case", dutyId: "duty", title: "정기 업무", assigneeId: "staff", assigneeName: "담당자",
  dueOn: date, year: 2026, category: "general", mode: "new", basisVersion: "general-v1", sourceCaseId: null,
  status: "open", revision: 1, steps: [prepare, run], outcome: "",
};
const file: StaffWorkflowFile = {
  id: "file", caseId: entry.id, kind: "material", stepKey: "prepare", dotKey: "check", name: "점검표.txt",
  mime: "text/plain", size: 1, sha256: "a".repeat(64), uploadedAt: "", uploaderName: "담당자",
};
const link: WorkflowFlowLink = {
  id: "link", caseId: entry.id, caseTitle: entry.title, stepKey: "prepare", stepTitle: prepare.title,
  dutyId: "linked-duty", childIndex: 1, occurrenceOn: "2026-12-09", title: "원본 점 업무", completedAt: null,
  linkedAt: "2026-12-02T00:00:00Z", hasWorkflow: true, sourceCaseId: "source", canShareFiles: false, files: [file],
};

it("keeps a completed stage when a permission-scoped linked DOT is still open", () => {
  const snapshot = dutyStageSnapshot(entry, undefined, {
    files: [{ ...file, id: "stage-file", dotKey: null }],
    links: [link, { ...link, id: "unrelated", caseId: "other" }, { ...link, id: "complete", completedAt: date }],
  });
  if (snapshot.state !== "ready") throw new Error("Expected a resolved workflow");
  expect(snapshot.recommendedStageKeys).toEqual(new Set(["prepare", "run"]));
  expect(snapshot.pending[0]).toMatchObject({ key: "prepare", state: "done", materialCount: 1, dots: [{
    title: "원본 점 업무", target: { stepKey: "prepare", linkId: "link" }, date: "2026-12-09",
    materialCount: 1, completionUnknown: false,
  }] });
  expect(snapshot.pending[0].dots).toHaveLength(1);
});

it("checks exact case and date before marking a recurring DOT completed or counting its files", () => {
  const selectedPlan = { caseId: entry.id, occurrenceOn: date, stepKey: "prepare", dotKey: "check",
    done: false, files: [file] };
  const snapshot = dutyStageSnapshot(entry, { date, plans: [
    selectedPlan,
    { ...selectedPlan, caseId: "other", done: true },
    { ...selectedPlan, occurrenceOn: "2026-12-09", done: true },
  ] }, { files: [file, { ...file, id: "base-template" }], links: [] });
  if (snapshot.state !== "ready") throw new Error("Expected a resolved workflow");
  expect(snapshot.pending[0]).toMatchObject({ key: "prepare", dots: [{
    title: "장비 확인", target: { stepKey: "prepare", dotKey: "check" }, materialCount: 1, completionUnknown: false,
  }] });
  expect(snapshot.doneDots).toBe(0);

  const complete = dutyStageSnapshot(entry, { date, plans: [{ ...selectedPlan, done: true }] });
  if (complete.state !== "ready") throw new Error("Expected a resolved workflow");
  expect(complete.pending.map(stage => stage.key)).toEqual(["run"]);
  expect(complete.doneDots).toBe(1);

  const unknown = dutyStageSnapshot(entry, { date });
  if (unknown.state !== "ready") throw new Error("Expected a resolved workflow");
  expect(unknown.pending[0].dots[0]).toMatchObject({ completionUnknown: true, materialCount: null });
  expect(unknown.recommendedStageKeys).toEqual(new Set(["run"]));
});

it("does not count skipped dots in the progress label or lose them from the plan", () => {
  const snapshot = dutyStageSnapshot({ ...entry, steps: [
    { ...prepare, status: "skipped" }, { ...run, subtasks: [] },
  ] });
  expect(snapshot).toMatchObject({ dotCount: 1, includesDots: false, unitProgress: { done: 0, total: 1 } });
  expect(dutyStageSnapshot(entry)).toMatchObject({ includesDots: true });
});

it("omits items in a closed workflow", () => {
  const snapshot = dutyStageSnapshot({ ...entry, status: "closed" }, undefined, { files: [file], links: [link] });
  if (snapshot.state !== "ready") throw new Error("Expected a resolved workflow");
  expect(snapshot.pending).toEqual([]);
  expect(snapshot.recommendedStageKeys.size).toBe(0);
});

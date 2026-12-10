import { expect, it } from "vitest";
import type { WorkflowStep } from "../src/staff-workflow-model";
import { workflowOccurrenceDotCompletion, workflowOccurrenceStepStatus, workflowUnitProgress } from "../src/staff-workflow-progress";

function step(key: string, status: WorkflowStep["status"], completed: boolean[] = [],
  requirement: WorkflowStep["requirement"] = "required"): WorkflowStep {
  return { key, status, title: key, requirement, note: "", followUpOn: null,
    subtasks: completed.map((done, index) => ({ key: String(index), title: "점검", done, important: false })) };
}

it("counts each applicable DOT once and counts explicit work only on a stage without DOTs", () => {
  expect(workflowUnitProgress([
    step("historical", "done", [true, false, false]),
    step("explicit", "done"),
    step("pending", "pending"),
    step("optional", "pending", [true], "optional"),
    step("skipped", "skipped", [true, true]),
    step("excluded", "not_applicable", [], "conditional"),
  ])).toEqual({ done: 3, total: 6 });
  expect(workflowUnitProgress([step("excluded", "skipped")])).toEqual({ done: 0, total: 0 });
});

it("uses only the selected case and occurrence, preserving empty and explicitly completed stages", () => {
  const stage = { ...step("plan", "done", [true, true]), dotAutoCompleted: true };
  stage.subtasks![0].recurrence = "once";
  stage.subtasks![1].recurrence = "repeat";
  const repeated = step("other-stage", "pending", [true]);
  const own = { caseId: "case-a", occurrenceOn: "2026-12-10", stepKey: stage.key, dotKey: "0", done: true };
  const partial = workflowOccurrenceDotCompletion("case-a", "2026-12-10", [
    own, { ...own, dotKey: "1", caseId: "case-b" }, { ...own, dotKey: "1", occurrenceOn: "2026-12-11" },
    { ...own, dotKey: "1", occurrenceOn: null }, { ...own, dotKey: "1", done: false },
  ]);
  expect(workflowUnitProgress([stage, repeated], partial)).toEqual({ done: 1, total: 3 });
  expect(workflowOccurrenceStepStatus(stage, partial)).toBe("pending");
  expect(workflowOccurrenceStepStatus(step("explicit", "done", [false]), partial)).toBe("done");
  expect(workflowOccurrenceStepStatus(step("empty", "pending"), partial)).toBe("pending");
  const complete = workflowOccurrenceDotCompletion("case-a", "2026-12-10", [own, { ...own, dotKey: "1" }]);
  expect(workflowOccurrenceStepStatus({ ...stage, status: "pending", dotAutoCompleted: undefined }, complete)).toBe("done");
});

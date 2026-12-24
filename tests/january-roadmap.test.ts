import { describe, expect, it } from "vitest";
import { januaryGuides } from "../src/january-roadmap-guides";
import { isJanuaryDuty, januaryMemo, januarySection, januaryWorkflow, matchesJanuaryGuide, validJanuaryPlan } from "../src/january-roadmap-model";
import { emptyDutyMetadata, validDutyMetadata } from "../src/shared-duty-metadata";
import { validWorkflowStepPlan } from "../src/staff-workflow-model";

describe("January projects", () => {
  it("produces editable weekly plans with the mandatory keys and no default requests", () => {
    expect(new Set(januaryGuides.map(item => item.title)).size).toBe(januaryGuides.length);
    for (const guide of januaryGuides) {
      expect(validJanuaryPlan(guide)).toBe(true);
      const flow = januaryWorkflow(guide);
      expect(flow.steps.map(step => step.key)).toEqual(["prepare", "run", "review", "evidence"]);
      expect(flow.steps.every(step => validWorkflowStepPlan(step, false))).toBe(true);
      expect(flow.steps.map(step => step.subtasks![0].title)).toEqual(guide.weeks);
      expect(flow.dotPlans?.map(dot => dot.startOn)).toEqual(["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"]);
      expect(flow.dotPlans?.map(dot => dot.dueOn)).toEqual(["2027-01-08", "2027-01-15", "2027-01-22", "2027-01-29"]);
      expect(flow.dotPlans?.every(dot => !dot.assigneeId && !dot.note)).toBe(true);
    }
  });
  it("keeps renamed guide tasks discoverable and excludes unrelated duties", () => {
    const guide = januaryGuides[0];
    const custom = { ...guide, title: "직접 작성한 과제", goal: "가".repeat(1000) };
    const row = { title: custom.title, structure: null, metadata: { ...emptyDutyMetadata, memo: januaryMemo(custom, guide) } };
    expect(validDutyMetadata(row.metadata)).toBe(true);
    expect(matchesJanuaryGuide(row, guide)).toBe(true);
    expect(matchesJanuaryGuide(row, januaryGuides[1])).toBe(false);
    expect(isJanuaryDuty({ ...row, metadata: undefined, title: "행정망 로드맵 관리" })).toBeFalsy();
    expect(isJanuaryDuty({ ...row, metadata: undefined, structure: { section: januarySection, workType: null, checklist: [] } })).toBe(true);
    expect(validJanuaryPlan({ ...custom, weeks: ["a"] })).toBe(false);
    expect(validJanuaryPlan({ ...custom, title: "가".repeat(201) })).toBe(false);
  });
});

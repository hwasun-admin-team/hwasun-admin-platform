import { describe, expect, it } from "vitest";
import {
  appendPurchasePhases, isPurchaseWorkflow, missingPurchaseSteps, purchasePhaseForStep,
  purchasePhases, purchasePlanForDraft, purchaseStepKey,
} from "../src/staff-workflow-purchase-preset";
import { stepsFromWorkflowCase, validWorkflowStepPlan, type WorkflowDetails, type WorkflowStart } from "../src/staff-workflow-model";

const blank: WorkflowStart = {
  category: "general", mode: "new", basisVersion: "general-v1", sourceCaseId: null, year: 2027,
  steps: stepsFromWorkflowCase("general"),
};
function occurrence(plan: WorkflowStart): WorkflowDetails {
  return { case: { ...plan, title: "합성 구매", id: "case", dutyId: "case", assigneeId: "actor",
    assigneeName: "담당자", dueOn: null, status: "open", revision: 7, outcome: "",
    steps: plan.steps.map(step => ({ ...step, status: "pending", note: "", followUpOn: null })) },
    history: [], workCompletedAt: null, canEdit: true, canManage: false };
}

describe("물품 구매·지출 절차", () => {
  it("creates an editable eight-stage plan with concrete DOT evidence requirements and the required baseline keys", () => {
    const plan = purchasePlanForDraft(blank, 2026)!;
    expect(plan.year).toBe(2027);
    expect(plan.steps.map(step => step.key)).toEqual(["prepare", "purchase-request", "purchase-payment", "purchase-paperwork",
      "run", "purchase-storage", "evidence", "purchase-review"]);
    expect(plan.steps.every(step => validWorkflowStepPlan(step, false) && step.subtasks?.every(dot => dot.evidenceHint && !dot.done))).toBe(true);
    for (const key of ["prepare", "run", "evidence"]) expect(plan.steps.find(step => step.key === key)?.requirement).toBe("required");
    expect(plan.steps[3].subtasks?.map(dot => dot.key)).toEqual(["purchase-paperwork-receipt", "purchase-paperwork-statement"]);
    expect(plan.steps[4].subtasks?.map(dot => dot.key)).toContain("purchase-inspection-photo");
    expect(plan.steps[5].subtasks?.map(dot => dot.key)).toEqual(["purchase-storage-label", "purchase-storage-place"]);
    expect(new Set(plan.steps.flatMap(step => step.subtasks!.map(dot => dot.key))).size).toBe(plan.steps.flatMap(step => step.subtasks!).length);
    expect(missingPurchaseSteps(plan.steps)).toEqual([]);
    plan.steps[0].subtasks![0].title = "이번 회차 조사";
    expect(purchasePlanForDraft(null, 2026)!.steps[0].subtasks![0].title).toBe("사용 목적·품명·수량 확인");
  });

  it("preserves edited drafts and omits phases already planned even after renaming", () => {
    const original = { ...blank, steps: [{ ...blank.steps[0], title: "직접 쓴 단계", estimatedMinutes: 7 }, ...blank.steps.slice(1)] };
    const plan = purchasePlanForDraft(original, 2026)!;
    expect(plan.steps.slice(0, 3)).toEqual(original.steps);
    expect(plan.steps.slice(3).map(step => step.key)).toEqual(purchasePhases.map(phase => "purchase-" + phase.phase));
    expect(purchasePhaseForStep({ ...plan.steps[3], title: "변경" } as typeof plan.steps[number])).toEqual("research");
    expect(purchasePhaseForStep({ key: "run", subtasks: [{ key: "unrelated" }] })).toBeNull();
    expect(isPurchaseWorkflow(blank.steps)).toBe(false);
    expect(purchasePlanForDraft(plan, 2026)).toBeNull();
    expect(purchasePlanForDraft({ ...blank, mode: "template" }, 2026)).toBeNull();
    const crowded = { ...blank, steps: Array.from({ length: 25 }, (_, i) => ({ ...blank.steps[0], key: "custom" + i })) };
    expect(purchasePlanForDraft(crowded, 2026)).toBeNull();
  });

  it("retains a deliberately selected category, published template and source case; fits a partial draft at the stage limit", () => {
    for (const category of ["inspection", "event"] as const) {
      const plan = { ...blank, category, basisVersion: category + "-v1", steps: stepsFromWorkflowCase(category) };
      const merged = purchasePlanForDraft(plan, 2026, ["storage"])!;
      expect(merged.category).toBe(category);
      expect(merged.basisVersion).toBe(category + "-v1");
      expect(merged.steps.slice(0, -1)).toEqual(plan.steps);
      expect(merged.steps.at(-1)?.key).toBe("purchase-storage");
    }
    const copied = { ...blank, mode: "repeat" as const, sourceCaseId: "prior" };
    expect(purchasePlanForDraft(copied, 2026, ["payment"])).toMatchObject({ mode: "adapt", sourceCaseId: "prior" });
    const template = { ...blank, mode: "template" as const, templateId: "published", templateRevision: 2 };
    expect(purchasePlanForDraft(template, 2026)).toBeNull();
    expect(missingPurchaseSteps(occurrence(template).case.steps, ["storage"])).toHaveLength(1);
    const nearLimit = { ...blank, steps: Array.from({ length: 29 }, (_, i) => ({ ...blank.steps[0], key: "k" + i })) };
    expect(purchasePlanForDraft(nearLimit, 2026)).toBeNull();
    expect(purchasePlanForDraft(nearLimit, 2026, ["payment"])!.steps).toHaveLength(30);
  });

  it("repeating a purchase preserves authored phase titles and clears earlier completion", () => {
    const plan = occurrence(purchasePlanForDraft(null, 2026)!);
    plan.case.steps[0].title = "사용부서 요청 확인";
    plan.case.steps[0].subtasks![0].done = true;
    const copied = stepsFromWorkflowCase("general", plan.case);
    expect(copied[0].title).toBe("사용부서 요청 확인");
    expect(copied[0].subtasks![0].done).toBe(false);
    expect(plan.case.steps[0].subtasks![0].done).toBe(true);
    expect(purchaseStepKey(copied, "inspection")).toBe("run");
  });

  it("resumes an interrupted retrospective append from saved work and never rewrites prior steps", async () => {
    const entry = occurrence(blank);
    entry.case.steps[0].note = "원래 업무 기록";
    let calls = 0;
    await expect(appendPurchasePhases(entry, ["inspection", "storage"], async command => {
      calls++;
      expect(command.expectedRevision).toBe(entry.case.revision);
      if (calls === 2) throw new Error("응답 유실");
      if (command.action !== "add") throw new Error("기존 단계 변경");
      entry.case.steps.push({ key: command.stepKey, title: command.title, subtasks: command.subtasks, requirement: "optional",
        status: "pending", note: "", followUpOn: null });
      return { revision: ++entry.case.revision };
    })).rejects.toThrow("응답 유실");
    const saved: string[] = [];
    const added = await appendPurchasePhases(entry, ["inspection", "storage"], async command => {
      saved.push(command.stepKey);
      return { revision: command.expectedRevision + 1 };
    });
    expect(added).toBe(1);
    expect(saved).toEqual(["purchase-storage"]);
    expect(entry.case.steps[0].note).toBe("원래 업무 기록");
  });

  it("uses a distinct identity when a previously removed purchase phase is deliberately reintroduced", async () => {
    const entry = occurrence(blank);
    entry.history.push({ action: "editTimeline", actorName: "담당", recordedAt: "2026-12-02T00:00:00Z",
      stepKey: "purchase-storage", note: "", previousStatus: null, resultingStatus: null });
    await appendPurchasePhases(entry, ["storage"], async command => {
      expect(command.stepKey).toBe("purchase-storage-r2");
      expect(purchasePhaseForStep({ key: command.stepKey })).toBe("storage");
      return { revision: 8 };
    });
  });
});

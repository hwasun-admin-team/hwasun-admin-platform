import { describe, expect, it } from "vitest";
import { inventoryAddress, inventoryOrders, purchaseCalendarHref, purchaseInventoryRoute } from "../src/inventory-navigation";
import { purchaseEvidenceTargets } from "../src/inventory-purchase-workflow";
import { purchaseFinanceTask } from "../src/staff-purchase-execution-panel";
import { purchasePlanForDraft } from "../src/staff-workflow-purchase-preset";
import type { WorkflowStep } from "../src/staff-workflow-model";

const caseId = "11111111-2222-4333-8444-555555555555", orderId = "aaaa1111-2222-4333-8444-555555555555";
const stage = (fields: Pick<WorkflowStep, "key" | "title"> & Partial<WorkflowStep>): WorkflowStep =>
  ({ status: "pending", requirement: "required", note: "", followUpOn: null, ...fields });

describe("구입신청서 원본과 업무 단계 연결", () => {
  it("offers only the finance action authorized for the current purchase state", () => {
    const row = { caseId, caseTitle: "합성 구매", requestId: orderId, state: "requested" as const, canPay: false, canReview: false };
    expect(purchaseFinanceTask(row)).toBeNull();
    expect(purchaseFinanceTask({ ...row, canReview: true })).toBeNull();
    expect(purchaseFinanceTask({ ...row, canPay: true })?.title).toBe("카드결제일 기록");
    expect(purchaseFinanceTask({ ...row, state: "submitted", canPay: true })).toBeNull();
    expect(purchaseFinanceTask({ ...row, state: "submitted", canReview: true })?.title).toBe("지출 증빙 검토");
    for (const state of ["approved", "paid", "returned", "cancelled"] as const) {
      expect(purchaseFinanceTask({ ...row, state, canPay: true, canReview: true })).toBeNull();
    }
  });

  it("preserves the exact case and order across a trip to the journal or QR labels", () => {
    const inventory = new URL(inventoryOrders(caseId, orderId), "https://example.test/");
    expect(inventory.searchParams.get("inventory")).toBe("orders");
    expect(purchaseInventoryRoute(inventory.search)).toEqual({ caseId, orderId });
    for (const tab of ["items", "history", "stock"] as const) {
      const to = inventoryAddress(inventory.href, "operations-inventory", tab);
      expect(purchaseInventoryRoute(to.search)).toEqual({ caseId, orderId });
    }
    expect(purchaseCalendarHref(caseId)).toBe("?view=common-staff-duties&dutyCase=" + caseId);
    expect(purchaseInventoryRoute("?workflowCase=untrusted&purchaseOrder=wrong")).toEqual({ caseId: null, orderId: null });
  });

  it("offers paperwork before shipment, then physical inspection and storage after receipt", () => {
    const steps = purchasePlanForDraft(null, 2026)!.steps.map(step => stage(step));
    const inspection = steps.find(step => step.subtasks?.some(dot => dot.key === "purchase-inspection-photo"))!;
    inspection.title = "도착 때 확인할 내용";
    const before = purchaseEvidenceTargets(steps, false);
    expect(before.map(target => target.dot)).toEqual(["purchase-paperwork-receipt", "purchase-paperwork-statement"]);
    expect(purchaseEvidenceTargets(steps, false, true).some(target => target.step === inspection.key)).toBe(false);
    const after = purchaseEvidenceTargets(steps, true);
    expect(after.find(target => target.photo)).toMatchObject({ step: inspection.key, dot: "purchase-inspection-photo" });
    expect(after.find(target => target.photo)?.label).toContain(inspection.title);
    expect(after.some(target => target.dot === "purchase-storage-place")).toBe(true);
    inspection.status = "skipped";
    expect(purchaseEvidenceTargets(steps, true, true).some(target => target.photo)).toBe(false);
  });

  it("allows a linked custom case without a predefined purchase DOT to receive original files on its own stage", () => {
    const steps = [stage({ key: "prepare", title: "거래처 확정" }), stage({ key: "run", title: "부서 검토",
      subtasks: [{key: "custom-check", title: "거래 명세 확인", done: false, important: false, evidenceHint: "거래명세서 PDF"}] })];
    expect(purchaseEvidenceTargets(steps, false)).toEqual([]);
    expect(purchaseEvidenceTargets(steps, false, true)).toMatchObject([
      { step: "prepare", dot: null, label: "거래처 확정" },
      { step: "run", dot: "custom-check", hint: "거래명세서 PDF" },
    ]);
  });
});

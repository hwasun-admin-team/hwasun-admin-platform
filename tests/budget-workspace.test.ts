import { describe, expect, it } from "vitest";
import {
  actBudgetRequest,
  budgetSeed,
  budgetTotals,
  cancelBudgetExecution,
  recordBudgetExecution,
  saveBudgetCategory,
  saveBudgetRequest,
  validateBudgetState,
  type BudgetState,
} from "../src/budget-workspace";

const writer = "작성자 체험" as const;
const reviewer = "검토자 체험" as const;
const selected = (state: BudgetState, id = "REQ-DEMO") => {
  const item = state.requests.find((request) => request.id === id);
  if (!item) throw new Error(`Missing test request ${id}`);
  return item;
};
const input = (state: BudgetState, id = "REQ-DEMO") => {
  const item = selected(state, id);
  return {
    categoryId: item.categoryId,
    title: item.title,
    date: item.date,
    purpose: item.purpose,
    amount: item.amount,
    evidence: item.evidence,
  };
};
const submit = (state: BudgetState, id = "REQ-DEMO") =>
  actBudgetRequest(state, id, "제출", writer, state.revision, selected(state, id).revision);
const approve = (state: BudgetState, id = "REQ-DEMO") => {
  const submitted = submit(state, id);
  return actBudgetRequest(submitted, id, "승인", reviewer, submitted.revision, selected(submitted, id).revision);
};
const execution = (id: string, amount: number, requestId = "REQ-DEMO") => ({
  id, requestId, amount, date: "2026-11-05", reference: "가상 증빙 참조 A",
});

describe("budget request and execution separation", () => {
  it("retains rejection and resubmission history, and approval alone never reduces the balance", () => {
    const original = budgetSeed();
    const originalRevision = original.revision;
    const allocation = budgetTotals(original, "CAT-DEMO").allocated;
    let state = submit(original);
    state = actBudgetRequest(state, "REQ-DEMO", "반려", reviewer, state.revision, selected(state).revision, "가상 수량 설명을 보완해 주세요.");
    expect(selected(state).status).toBe("반려");
    const returnedHistory = structuredClone(selected(state).history);
    state = saveBudgetRequest(state, { ...input(state), purpose: "가상 수업 물품 10묶음" }, writer, "REQ-DEMO", state.revision, selected(state).revision);
    state = submit(state);
    state = actBudgetRequest(state, "REQ-DEMO", "승인", reviewer, state.revision, selected(state).revision);
    expect(selected(state).status).toBe("승인");
    expect(selected(state).history.slice(0, returnedHistory.length)).toEqual(returnedHistory);
    expect(selected(state).approvedSnapshot).toBeTruthy();
    expect(budgetTotals(state, "CAT-DEMO")).toMatchObject({ executed: 0, remaining: allocation });
    expect(original.revision).toBe(originalRevision);
    expect(selected(original).status).toBe("작성 중");
  });

  it("requires a rejection reason and refuses review, payment or edit at the wrong stage or role", () => {
    const draft = budgetSeed();
    expect(() => actBudgetRequest(draft, "REQ-DEMO", "승인", reviewer, draft.revision, selected(draft).revision)).toThrow();
    expect(() => actBudgetRequest(draft, "REQ-DEMO", "제출", reviewer, draft.revision, selected(draft).revision)).toThrow();
    expect(() => recordBudgetExecution(draft, execution("EX-01", 10), reviewer, draft.revision)).toThrow();
    const submitted = submit(draft);
    expect(() => actBudgetRequest(submitted, "REQ-DEMO", "반려", reviewer, submitted.revision, selected(submitted).revision, " ")).toThrow();
    expect(() => actBudgetRequest(submitted, "REQ-DEMO", "승인", writer, submitted.revision, selected(submitted).revision)).toThrow();
    expect(() => saveBudgetRequest(submitted, input(submitted), writer, "REQ-DEMO", submitted.revision, selected(submitted).revision)).toThrow();
  });

  it("supports partial execution, blocks duplicate IDs and rejects a total above the approved amount", () => {
    let state = approve(budgetSeed());
    const approvedAmount = selected(state).amount;
    const first = Math.floor(approvedAmount / 2);
    state = recordBudgetExecution(state, execution("EX-01", first), reviewer, state.revision);
    expect(budgetTotals(state, "CAT-DEMO").executed).toBe(first);
    expect(() => recordBudgetExecution(state, execution("EX-01", 1), reviewer, state.revision)).toThrow();
    expect(() => recordBudgetExecution(state, execution("EX-02", approvedAmount), reviewer, state.revision)).toThrow();
    expect(() => recordBudgetExecution(state, execution("EX-02", 1), writer, state.revision)).toThrow();
    state = recordBudgetExecution(state, execution("EX-02", approvedAmount - first), reviewer, state.revision);
    expect(budgetTotals(state, "CAT-DEMO").executed).toBe(approvedAmount);
    expect(state.executions).toHaveLength(2);
  });

  it("cancellation preserves the original execution and restores the balance with a linked reason", () => {
    let state = approve(budgetSeed());
    const originalBalance = budgetTotals(state, "CAT-DEMO").remaining;
    state = recordBudgetExecution(state, execution("EX-01", 20000), reviewer, state.revision);
    const originalExecution = structuredClone(state.executions[0]);
    expect(budgetTotals(state, "CAT-DEMO").remaining).toBe(originalBalance - 20000);
    const cancellation = { id: "CANCEL-01", executionId: "EX-01", date: "2026-11-06", reason: "가상 중복 입력 정정" };
    expect(() => cancelBudgetExecution(state, { ...cancellation, reason: " " }, reviewer, state.revision)).toThrow();
    state = cancelBudgetExecution(state, cancellation, reviewer, state.revision);
    expect(state.executions[0]).toEqual(originalExecution);
    expect(state.cancellations[0]).toMatchObject(cancellation);
    expect(budgetTotals(state, "CAT-DEMO")).toMatchObject({ executed: 0, remaining: originalBalance });
    expect(() => cancelBudgetExecution(state, { ...cancellation, id: "CANCEL-02" }, reviewer, state.revision)).toThrow();
    expect(() => cancelBudgetExecution(state, { ...cancellation, id: "CANCEL-03", executionId: "MISSING" }, reviewer, state.revision)).toThrow();
  });

  it("flags allocation overruns without inventing a policy that prevents an otherwise approved execution", () => {
    let state = budgetSeed();
    const amount = budgetTotals(state, "CAT-DEMO").allocated + 1;
    state = saveBudgetRequest(state, { ...input(state), amount }, writer, "REQ-DEMO", state.revision, selected(state).revision);
    state = approve(state);
    expect(budgetTotals(state, "CAT-DEMO").executed).toBe(0);
    state = recordBudgetExecution(state, execution("EX-OVER", amount), reviewer, state.revision);
    expect(budgetTotals(state, "CAT-DEMO")).toMatchObject({ executed: amount, remaining: -1, overBudget: true });
  });
});

describe("budget revision and data integrity", () => {
  it("reconciles a returned, revised and partly cancelled request from the same saved copy", () => {
    let state = submit(budgetSeed());
    const note = "수정 견적 대조 필요";
    state = actBudgetRequest(state, "REQ-DEMO", "반려", reviewer, state.revision, selected(state).revision, note);
    state = saveBudgetRequest(state, { ...input(state), amount: 45000, evidence: "가상 견적 2판" },
      writer, "REQ-DEMO", state.revision, selected(state).revision);
    state = approve(state);
    const totals = () => budgetTotals(state, "CAT-DEMO");
    expect(totals()).toMatchObject({ approved: 45000, executed: 0, remaining: 100000 });
    state = recordBudgetExecution(state, execution("EX-PART-A", 20000), reviewer, state.revision);
    expect(totals().remaining).toBe(80000);
    state = recordBudgetExecution(state, { ...execution("EX-PART-B", 25000), reference: "가상 증빙 참조 B" }, reviewer, state.revision);
    expect(totals().remaining).toBe(55000);
    const reversal = { id: "COR-B", executionId: "EX-PART-B", date: "2026-11-06", reason: "가상 취소 전표" };
    state = cancelBudgetExecution(state, reversal, reviewer, state.revision);
    const restored = validateBudgetState(JSON.parse(JSON.stringify(state)));
    expect(restored).toEqual(state);
    expect(selected(restored).submissions.map(draft => draft.amount)).toEqual([50000, 45000]);
    expect(selected(restored).history).toContainEqual(expect.objectContaining({ action: "반려", note }));
    expect(selected(restored).approvedSnapshot?.amount).toBe(45000);
    expect(restored.executions.map(row => row.amount)).toEqual([20000, 25000]);
    expect(restored.cancellations).toEqual([reversal]);
    expect(budgetTotals(restored, "CAT-DEMO")).toMatchObject({ approved: 45000, executed: 20000, remaining: 80000 });
    expect(() => cancelBudgetExecution(restored, { ...reversal, id: "COR-AGAIN" }, reviewer, restored.revision)).toThrow();
    const damaged = structuredClone(restored);
    damaged.executions[0].requestId = "missing";
    expect(() => validateBudgetState(damaged)).toThrow();
  });


  it("rejects stale state and request revisions without changing the saved state", () => {
    const state = budgetSeed();
    const updated = saveBudgetCategory(state, { year: 2026, name: "가상 행사비", allocated: 50000 }, "CAT-02", state.revision);
    const before = structuredClone(updated);
    expect(() => saveBudgetRequest(updated, input(updated), writer, "REQ-DEMO", state.revision, selected(updated).revision)).toThrow();
    const submitted = submit(updated);
    expect(() => actBudgetRequest(submitted, "REQ-DEMO", "승인", reviewer, submitted.revision, selected(updated).revision)).toThrow();
    expect(updated).toEqual(before);
  });

  it("does not allow an approved proposal to be rewritten and preserves the approval snapshot during ledger changes", () => {
    let state = approve(budgetSeed());
    const saved = structuredClone(selected(state));
    expect(() => saveBudgetRequest(state, { ...input(state), amount: 1 }, writer, "REQ-DEMO", state.revision, selected(state).revision)).toThrow();
    expect(() => actBudgetRequest(state, "REQ-DEMO", "반려", reviewer, state.revision, selected(state).revision, "승인 뒤 수정")).toThrow();
    state = recordBudgetExecution(state, execution("EX-01", 1), reviewer, state.revision);
    expect(selected(state).approvedSnapshot).toEqual(saved.approvedSnapshot);
    expect(selected(state).amount).toBe(saved.amount);
  });

  it("rejects invalid dates, unsafe amounts, duplicate IDs and missing category references", () => {
    const state = budgetSeed();
    const originalAmount = selected(state).amount;
    for (const amount of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
      expect(() => saveBudgetRequest(state, { ...input(state), amount }, writer, "REQ-02", state.revision)).toThrow();
    for (const date of ["2026-02-30", "2026-13-01", "not-a-date"])
      expect(() => saveBudgetRequest(state, { ...input(state), date }, writer, "REQ-02", state.revision)).toThrow();
    expect(() => saveBudgetRequest(state, { ...input(state), categoryId: "MISSING" }, writer, "REQ-02", state.revision)).toThrow();
    expect(() => saveBudgetCategory(state, { year: 2026, name: "다른 가상 이름", allocated: 1000 }, "CAT-DEMO", state.revision)).toThrow();
    expect(selected(state).amount).toBe(originalAmount);
  });

  it("validates persisted records as one linked model and refuses malformed or contradictory data", () => {
    const state = approve(budgetSeed());
    expect(validateBudgetState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    for (const value of [null, [], {}, { ...state, schemaVersion: 2 }, { ...state, revision: -1 }])
      expect(() => validateBudgetState(value)).toThrow();
    const duplicate = structuredClone(state);
    duplicate.categories.push(structuredClone(duplicate.categories[0]));
    expect(() => validateBudgetState(duplicate)).toThrow();
    const missingCategory = structuredClone(state);
    missingCategory.requests[0].categoryId = "MISSING";
    expect(() => validateBudgetState(missingCategory)).toThrow();
    const rewrittenApproval = structuredClone(state);
    rewrittenApproval.requests[0].amount += 1;
    expect(() => validateBudgetState(rewrittenApproval)).toThrow();
  });

  it("rejects persisted approval history that repeats a final review without a new pending submission", () => {
    const state = approve(budgetSeed());
    const request = selected(state);
    request.revision += 1;
    request.history.push({ action: "승인", revision: request.revision, note: "손상된 중복 승인 이력" });
    expect(() => validateBudgetState(state)).toThrow();
  });

  it("accepts zero allocation and calculates category totals only from that category's records", () => {
    let state = budgetSeed();
    state = saveBudgetCategory(state, { year: 2026, name: "가상 미배정 예산", allocated: 0 }, "CAT-ZERO", state.revision);
    state = approve(state);
    state = recordBudgetExecution(state, execution("EX-01", 1000), reviewer, state.revision);
    expect(budgetTotals(state, "CAT-ZERO")).toMatchObject({ allocated: 0, approved: 0, executed: 0, remaining: 0, overBudget: false });
    expect(budgetTotals(state, "CAT-DEMO").executed).toBe(1000);
  });
});

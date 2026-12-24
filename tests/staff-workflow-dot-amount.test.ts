import { describe, expect, it } from "vitest";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";
import { dotExpenseText, parseWorkflowDotExpense, stageExpenseSummary, stageExpenseTotals } from "../src/staff-workflow-dot-expense";
import { createWorkflowDotPlansApi } from "../src/staff-workflow-dot-plans-api";
import { parseWorkflowStepPlan, validWorkflowStepPlan } from "../src/staff-workflow-model";
import { expenseDraftFor, expenseFromDraft } from "../src/workflow-dot-expense-fields";

const card = { budgetSource: "교육청", paymentMethod: "카드" } as const;
const transfer = { budgetSource: "지자체", paymentMethod: "계좌이체", subject: "차량 임차" } as const;
const dot = { key: "transport", title: "임차료 지급", done: false, important: false };
const invalid = (): never => { throw new Error("malformed"); };

describe("점 업무 지출 예정 금액", () => {
  it("기존 분류와 0원을 구분하고 단계 조회·재편집 시 다른 점 업무의 금액도 유지한다", () => {
    const subtasks = [
      { ...dot, expense: { ...transfer, amount: 350000 } },
      { ...dot, key: "snacks", expense: { ...card, amount: 0 } },
      { ...dot, key: "legacy", expense: card },
      { ...dot, key: "free", expense: null },
      { ...dot, key: "inherit" },
    ];
    const result = parseWorkflowStepPlan({ subtasks }, invalid).subtasks!;
    expect(result).toEqual(subtasks);
    for (const item of result) expect(expenseFromDraft(expenseDraftFor(item.expense))).toEqual(item.expense);
    expect(dotExpenseText(result[0].expense!)).toBe("지자체 계좌이체 · 차량 임차 · 350,000원");
    expect(dotExpenseText(result[1].expense!)).toBe("교육청 카드 · 0원");
    expect(stageExpenseTotals(result)).toEqual({ entered: 2, missing: 1, total: 350000n });
    expect(stageExpenseSummary(result)).toBe("점 업무 기본 지출 합계 350,000원 · 금액 미입력 1건");
  });

  it("금액을 지워도 지출 분류를 보존하고, 미지출·상속으로 바꾸면 지출 객체를 내보내지 않는다", () => {
    const draft = expenseDraftFor({ ...transfer, amount: 100 });
    expect(expenseFromDraft({ ...draft, fields: { ...draft.fields, amount: null } })).toEqual(transfer);
    expect(expenseFromDraft({ ...draft, mode: "none" })).toBeNull();
    expect(expenseFromDraft({ ...draft, mode: "inherit" })).toBeUndefined();
    expect(expenseFromDraft({ ...draft, fields: { ...draft.fields, invalidAmount: true } })).toBeUndefined();
    expect(parseWorkflowDotExpense({ ...transfer, amount: null })).toEqual(transfer);
    expect(stageExpenseSummary([{ expense: card }, { expense: null }])).toBe("");
  });

  it("개별 금액의 허용 범위를 넘는 합계도 반올림하지 않는다", () => {
    const large = { expense: { ...card, amount: Number.MAX_SAFE_INTEGER } };
    expect(stageExpenseTotals([large, large, large]).total).toBe(27021597764222973n);
  });

  it.each([-1, 1.5, "3000", {}, false, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity])("잘못된 금액 %j을 거절한다", amount => {
    const expense = { ...transfer, amount };
    expect(parseWorkflowDotExpense(expense)).toBeUndefined();
    expect(validWorkflowStepPlan({ subtasks: [{ ...dot, expense }] })).toBe(false);
  });

  it("반복 회차의 지출은 기본값과 별도로 읽고 금액이 잘못된 응답은 거부한다", async () => {
    const id = "98000000-0000-4000-8000-000000000096";
    const caseId = "98000000-0000-4000-8000-000000000095";
    const scope = { userId: "98000000-0000-4000-8000-000000000094", projectId: "98000000-0000-4000-8000-000000000093" };
    const expense = { ...card, amount: 30000 };
    const plan = { id, caseId, dutyId: caseId, stepKey: "pay", dotKey: dot.key, caseTitle: "체험학습", stepTitle: "계약",
      dotTitle: dot.title, startOn: null, dueOn: null, occurrenceOn: "2027-01-05", requesterId: scope.userId, requesterName: "담당자",
      assigneeId: null, assigneeName: null, note: "", response: "", revision: 1, done: false, canManage: true, canWork: true,
      metadata: emptyDutyMetadata, expense, expenseOverride: expense, files: [], sharedFiles: [] };
    const api = createWorkflowDotPlansApi({} as Parameters<typeof createWorkflowDotPlansApi>[0], scope, () => true,
      async () => ({ rows: [plan] }));
    expect(await api.get(id)).toMatchObject({ expense, expenseOverride: expense });
    plan.expenseOverride = { ...expense, amount: -1 };
    await expect(api.get(id)).rejects.toThrow();
  });
});

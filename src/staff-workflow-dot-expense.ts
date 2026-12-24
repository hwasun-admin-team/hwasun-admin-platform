import { validDutyAmount, type DutyBudgetSource, type DutyPaymentMethod } from "./shared-duty-metadata";

export const workflowDotExpenseSources = ["교육청", "지자체"] as const satisfies readonly DutyBudgetSource[];
export const workflowDotExpensePaymentMethods = ["카드", "계좌이체"] as const satisfies readonly DutyPaymentMethod[];
export const workflowDotExpenseSubjectLimit = 120;

export type WorkflowDotExpense = {
  budgetSource: DutyBudgetSource;
  paymentMethod: DutyPaymentMethod;
  subject?: string;
  amount?: number | null;
};

export function parseWorkflowDotExpense(value: unknown): WorkflowDotExpense | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { budgetSource, paymentMethod, subject, amount } = value as Record<string, unknown>;
  if (budgetSource !== "교육청" && budgetSource !== "지자체") return undefined;
  if (paymentMethod !== "카드" && paymentMethod !== "계좌이체") return undefined;
  if (amount !== undefined && !validDutyAmount(amount)) return undefined;
  const expense: WorkflowDotExpense = { budgetSource, paymentMethod };
  // Older rows omit the amount. Sending an explicit expense without it also clears a prior amount.
  if (amount != null) expense.amount = amount;
  if (subject === undefined) return expense;
  if (typeof subject !== "string" || /[\u0000-\u001f\u007f]/u.test(subject)) return undefined;
  const cleaned = subject.trim();
  if ([...cleaned].length > workflowDotExpenseSubjectLimit) return undefined;
  if (cleaned) expense.subject = cleaned;
  return expense;
}

export function dotExpenseText(expense: WorkflowDotExpense, separator = " ") {
  const { budgetSource, paymentMethod, subject, amount } = expense;
  return [budgetSource + separator + paymentMethod, subject, amount != null && amount.toLocaleString("ko-KR") + "원"]
    .filter(Boolean).join(" · ");
}

// Base DOT budgets only. The parent and per-occurrence overrides cover different scopes.
export function stageExpenseTotals(dots: readonly { expense?: WorkflowDotExpense | null }[]) {
  let total = 0n, entered = 0, missing = 0;
  for (const { expense } of dots) {
    if (!expense) continue;
    if (expense.amount == null) missing++;
    else {
      total += BigInt(expense.amount);
      entered++;
    }
  }
  return { total, entered, missing };
}

export function stageExpenseSummary(dots: readonly { expense?: WorkflowDotExpense | null }[]) {
  const { total, entered, missing } = stageExpenseTotals(dots);
  if (!entered) return "";
  return "점 업무 기본 지출 합계 " + total.toLocaleString("ko-KR") + "원" +
    (missing ? " · 금액 미입력 " + missing + "건" : "");
}

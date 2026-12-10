import type { DutyBudgetSource, DutyPaymentMethod } from "./shared-duty-metadata";

export const workflowDotExpenseSources = ["교육청", "지자체"] as const satisfies readonly DutyBudgetSource[];
export const workflowDotExpensePaymentMethods = ["카드", "계좌이체"] as const satisfies readonly DutyPaymentMethod[];
export const workflowDotExpenseSubjectLimit = 120;

export type WorkflowDotExpense = {
  budgetSource: DutyBudgetSource;
  paymentMethod: DutyPaymentMethod;
  subject?: string;
};

export function parseWorkflowDotExpense(value: unknown): WorkflowDotExpense | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { budgetSource, paymentMethod, subject } = value as Record<string, unknown>;
  if (budgetSource !== "교육청" && budgetSource !== "지자체") return undefined;
  if (paymentMethod !== "카드" && paymentMethod !== "계좌이체") return undefined;
  if (subject === undefined) return { budgetSource, paymentMethod };
  if (typeof subject !== "string" || /[\u0000-\u001f\u007f]/u.test(subject)) return undefined;
  const cleaned = subject.trim();
  if ([...cleaned].length > workflowDotExpenseSubjectLimit) return undefined;
  return cleaned ? { budgetSource, paymentMethod, subject: cleaned } : { budgetSource, paymentMethod };
}

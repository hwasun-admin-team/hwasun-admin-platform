import type { Ref } from "react";
import { DutyBudgetAmount } from "./shared-duty-budget-amount";
import {
  parseWorkflowDotExpense, workflowDotExpensePaymentMethods, workflowDotExpenseSources, workflowDotExpenseSubjectLimit, type WorkflowDotExpense,
} from "./staff-workflow-dot-expense";

export type WorkflowDotExpenseDraftFields = {
  budgetSource: string; paymentMethod: string; subject: string; amount: number | null; invalidAmount?: boolean;
};
export type WorkflowDotExpenseDraft = {
  mode: "inherit" | "none" | "expense";
  fields: WorkflowDotExpenseDraftFields;
};

export function workflowDotExpenseDraft(value?: WorkflowDotExpense | null): WorkflowDotExpenseDraftFields {
  return { budgetSource: value?.budgetSource ?? "", paymentMethod: value?.paymentMethod ?? "",
    subject: value?.subject ?? "", amount: value?.amount ?? null };
}

export function expenseDraftFor(value: WorkflowDotExpense | null | undefined): WorkflowDotExpenseDraft {
  return {
    mode: value === null ? "none" : value ? "expense" : "inherit",
    fields: workflowDotExpenseDraft(value),
  };
}

export function expenseFromDraft(draft: WorkflowDotExpenseDraft): WorkflowDotExpense | null | undefined {
  return draft.mode === "none" ? null : draft.mode === "expense" && !draft.fields.invalidAmount
    ? parseWorkflowDotExpense(draft.fields) : undefined;
}

export function WorkflowDotExpenseFields({ value, onChange, first }: {
  value: WorkflowDotExpenseDraftFields;
  onChange: (next: WorkflowDotExpenseDraftFields) => void;
  first?: Ref<HTMLSelectElement>;
}) {
  return <>
    <label>예산 출처
      <select ref={first} required value={value.budgetSource} onChange={event => onChange({ ...value, budgetSource: event.currentTarget.value })}>
        <option value="">선택</option>
        {workflowDotExpenseSources.map(source => <option key={source}>{source}</option>)}
      </select>
    </label>
    <label>결제 방식
      <select required value={value.paymentMethod} onChange={event => onChange({ ...value, paymentMethod: event.currentTarget.value })}>
        <option value="">선택</option>
        {workflowDotExpensePaymentMethods.map(method => <option key={method}>{method}</option>)}
      </select>
    </label>
    <label className="workflow-timeline-editor-wide">지출과목 (선택)
      <input type="text" maxLength={workflowDotExpenseSubjectLimit} pattern={"[^\\x00-\\x1f\\x7f]*"} value={value.subject}
        onChange={event => onChange({ ...value, subject: event.currentTarget.value })} />
    </label>
    <DutyBudgetAmount label="지출 예정 금액(원, 선택)" amount={value.amount}
      onReject={() => onChange({ ...value, invalidAmount: true })}
      onChange={amount => onChange({ ...value, amount, invalidAmount: undefined })} />
  </>;
}

export function WorkflowDotExpenseChoice({ value, onChange, allowInherit = true, first }: {
  value: WorkflowDotExpenseDraft;
  onChange: (next: WorkflowDotExpenseDraft) => void;
  allowInherit?: boolean;
  first?: Ref<HTMLSelectElement>;
}) {
  return <>
    <label>지출 여부
      <select ref={value.mode !== "expense" ? first : undefined} value={value.mode}
        onChange={event => {
          const mode = event.currentTarget.value as WorkflowDotExpenseDraft["mode"];
          onChange({ mode, fields: mode === "expense" ? value.fields : workflowDotExpenseDraft() });
        }}>
        {allowInherit && <option value="inherit">상위 업무 예산 따름</option>}
        <option value="none">지출 없음</option>
        <option value="expense">지출 있음</option>
      </select>
    </label>
    {value.mode === "expense" && <WorkflowDotExpenseFields value={value.fields} first={first}
      onChange={fields => onChange({ ...value, fields })} />}
  </>;
}

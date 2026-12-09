import { DutyBudgetFields } from "./shared-duty-editor-fields";
import { emptyDutyMetadata } from "./shared-duty-metadata";
import type { WorkflowDotBudget } from "./staff-workflow-dot-plans-api";

export function WorkflowDotBudgetFields({ budget, occurrence = false, onChange }: {
  budget?: WorkflowDotBudget | null;
  occurrence?: boolean;
  onChange: (budget: WorkflowDotBudget | null) => void;
}) {
  return <DutyBudgetFields value={budget ? { ...emptyDutyMetadata, ...budget } : emptyDutyMetadata}
    unspecifiedLabel={occurrence ? "기본 계획 예산 따름" : "상위 업무 예산 따름"} showAmount={false}
    onChange={({ expenditure, budgetSource, paymentMethod }) =>
      onChange(expenditure === null ? null : { expenditure, budgetSource, paymentMethod })} />;
}

import { useState } from "react";
import type { WorkflowDotPlanDraft } from "./staff-workflow-dot-plans-api";
import { dutyBudgetSummary } from "./shared-duty-metadata";
import { WorkflowDotBudgetFields } from "./workflow-dot-budget-fields";
import { DotPlanDates, dotDates, dotDateValues, dotDateSummary, type DotDates } from "./workflow-dot-plan-dates";

export type DotPlanPerson = { id: string; name: string; team: string | null };

export function NewWorkflowDotPlan({ stepKey, dotKey, value, people, onChange }: {
  stepKey: string; dotKey: string; value?: WorkflowDotPlanDraft; people: DotPlanPerson[];
  onChange: (next: WorkflowDotPlanDraft) => void;
}) {
  const plan: WorkflowDotPlanDraft = value ?? {stepKey,dotKey,occurrenceOn:null,startOn:null,dueOn:null,assigneeId:null,note:""};
  const [dates,setDates] = useState(() => dotDates(value));
  function schedule(next:DotDates) {
    setDates(next);
    onChange({...plan,...dotDateValues(next)});
  }
  const recipient = people.find(person => person.id === plan.assigneeId);
  return <><details className="sw-stage-plan-request">
    <summary>점 업무 일정·협조{value && <small> · {[dotDateSummary(plan),recipient?.name].filter(Boolean).join(" · ")}</small>}</summary>
    <DotPlanDates dates={dates} change={schedule} cooperation={!!plan.assigneeId} />
    <label>협조 담당자<select value={plan.assigneeId ?? ""} onChange={e => onChange({...plan,assigneeId:e.target.value || null,note:e.target.value ? plan.note : ""})}>
      <option value="">지정 안 함</option>
      {plan.assigneeId && !recipient && <option value={plan.assigneeId} disabled>담당자 다시 선택</option>}
      {people.map(person => <option key={person.id} value={person.id}>{person.name}{person.team && " · " + person.team}</option>)}
    </select></label>
    {plan.assigneeId && <label>협조 요청 내용<textarea rows={2} required maxLength={2000} value={plan.note}
      onChange={e => onChange({...plan,note:e.target.value})} /></label>}
  </details><details className="sw-stage-plan-request">
    <summary>점 업무 지출·예산{plan.budget && <small> · {dutyBudgetSummary(plan.budget)}</small>}</summary>
    <WorkflowDotBudgetFields budget={plan.budget} onChange={budget => onChange({...plan,budget})} />
  </details></>;
}

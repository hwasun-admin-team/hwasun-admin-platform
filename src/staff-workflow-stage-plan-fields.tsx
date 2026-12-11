import { useRef, useState, type ReactNode } from "react";
import {
  workflowDotRecurrenceLabels, workflowStepEstimateLimit, workflowStageSubtaskLimit, workflowStepTitleLimit,
  type WorkflowStepDefinition, type WorkflowStepPlan,
} from "./staff-workflow-model";
import { WorkflowDotSettingsFields } from "./workflow-dot-settings-fields";
import type { WorkflowDotExpense } from "./staff-workflow-dot-expense";
import { expenseDraftFor, expenseFromDraft, WorkflowDotExpenseChoice } from "./workflow-dot-expense-fields";
import "./staff-workflow-stage-plan-fields.css";

function NewDotExpense({ value, onChange }: {
  value: WorkflowDotExpense | null | undefined;
  onChange: (next: WorkflowDotExpense | null | undefined) => void;
}) {
  const [draft, setDraft] = useState(() => expenseDraftFor(value));
  const summary = value === null ? "지출 없음" : value && [value.budgetSource, value.paymentMethod].join(" · ");

  return <details className="sw-stage-plan-dot-expense" onInvalidCapture={event => { event.currentTarget.open = true; }}>
    <summary>점 업무 지출{summary && <small>{summary}</small>}</summary>
    <WorkflowDotExpenseChoice value={draft} onChange={next => {
      setDraft(next);
      const expense = expenseFromDraft(next);
      if (next.mode !== "expense" || expense) onChange(expense);
    }} />
  </details>;
}

export function WorkflowStagePlanFields({ step, index, dots = false, dotExpenses, onChange, dotSettings }: {
  step: WorkflowStepDefinition;
  index: number;
  dots?: boolean;
  dotExpenses?: boolean;
  dotSettings?: (dotKey:string) => ReactNode;
  onChange?: (plan: WorkflowStepPlan) => void;
}) {
  const focusNew = useRef<string | null>(null);
  const children = step.subtasks ?? [];
  const childLabel = dots ? "점업무" : "하위 작업";
  const stage = (index + 1) + "단계";
  const summary = [
    step.estimatedMinutes != null && "예상 " + step.estimatedMinutes + "분",
    children.length > 0 && childLabel + " " + children.length + "개",
  ].filter(Boolean).join(" · ");
  if (!onChange && !children.length) return summary ? <p className="sw-stage-plan-summary">{summary}</p> : null;

  function changeChildren(next: NonNullable<WorkflowStepPlan["subtasks"]>) {
    onChange?.({ subtasks: next });
  }

  return <details className="sw-stage-plan" data-workflow-stage-plan={step.key}
    onInvalidCapture={event => { event.currentTarget.open = true; }}>
    <summary><span>{dots ? "점업무·예상 소요시간" : "소요시간·하위 작업"}</span>{summary && <small>{summary}</small>}</summary>
    {onChange ? <div className="sw-stage-plan-fields">
      <label className="sw-stage-plan-time">예상 소요시간(분)
        <input type="number" min={1} max={workflowStepEstimateLimit} step={1} inputMode="numeric" aria-label={stage + " 예상 소요시간(분)"}
          value={step.estimatedMinutes ?? ""} placeholder="선택"
          onChange={event => onChange({
            estimatedMinutes: event.currentTarget.value === "" ? null : event.currentTarget.valueAsNumber,
          })} />
      </label>
      {children.length > 0 && <ul aria-label={`${stage} ${childLabel}`}>
        {children.map((child, position) => {
          const row = stage + " " + (position + 1) + "번";
          return <li key={child.key} className="sw-stage-plan-child">
            <label>{childLabel} {position + 1}
              <input type="text" required maxLength={workflowStepTitleLimit} aria-label={`${row} ${childLabel}명`} value={child.title}
                ref={node => { if (node && focusNew.current === child.key) { focusNew.current = null; node.focus(); } }}
                onChange={event => changeChildren(children.map(item => item.key === child.key ? { ...item, title: event.currentTarget.value } : item))}
                onBlur={() => { if (child.title !== child.title.trim()) changeChildren(children.map(item =>
                  item.key === child.key ? { ...item, title: child.title.trim() } : item)); }} />
            </label>
            <label className="sw-stage-plan-important"><input type="checkbox" aria-label={row + " 중요"} checked={child.important}
              onChange={event => changeChildren(children.map(item => item.key === child.key ? { ...item, important: event.currentTarget.checked } : item))} />중요</label>
            <button type="button" aria-label={`${row} ${childLabel} 제거`}
              onClick={() => changeChildren(children.filter(item => item.key !== child.key))}>제거</button>
            <WorkflowDotSettingsFields value={child} label={row + " " + childLabel}
              onChange={change => changeChildren(children.map(item => item.key === child.key ? { ...item, ...change } : item))} />
            {dotSettings?.(child.key)}
            {dotExpenses && <NewDotExpense value={child.expense}
              onChange={expense => changeChildren(children.map(item => {
                if (item.key !== child.key) return item;
                const next = { ...item, expense };
                if (expense === undefined) delete next.expense;
                return next;
              }))} />}
            <label className="sw-stage-plan-child-evidence">준비할 자료
              <input type="text" maxLength={workflowStepTitleLimit} aria-label={row + " 준비할 자료"} value={child.evidenceHint ?? ""}
                onChange={event => changeChildren(children.map(item => item.key === child.key
                  ? { ...item, evidenceHint: event.currentTarget.value } : item))} />
            </label>
          </li>;
        })}
      </ul>}
      <button type="button" className="sw-stage-plan-add" aria-label={`${stage} ${childLabel} 추가`} disabled={children.length >= workflowStageSubtaskLimit}
        onClick={() => {
          const key = crypto.randomUUID();
          focusNew.current = key;
          changeChildren([...children, { key, title: "", important: false, done: false }]);
        }}>{childLabel} 추가</button>
    </div> : children.length > 0 ? <ul className="sw-stage-plan-preview" aria-label={`${stage} ${childLabel}`}>
      {children.map(child => <li key={child.key}>
        {child.color && <i className="sw-stage-plan-color" style={{ backgroundColor: child.color }} aria-hidden="true" />}
        {child.title}{child.important && <small>중요</small>}
        {child.recurrence === "repeat" && <small>{workflowDotRecurrenceLabels.repeat}</small>}
        {child.evidenceHint && <span>준비할 자료 · {child.evidenceHint}</span>}{dotSettings?.(child.key)}</li>)}
    </ul> : null}
  </details>;
}

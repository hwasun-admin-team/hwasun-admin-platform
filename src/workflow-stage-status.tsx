import { useId, useRef, useState } from "react";
import { WorkflowActionIcon } from "./workflow-action-button";
import { calendarStageTone } from "./calendar-state-chip";
import { workflowStatusLabels, type WorkflowStep } from "./staff-workflow-model";

export function WorkflowStageStatus({ step, disabled, onProgress, onApprove, onEdit, onRemove, calendar }: {
  calendar?: boolean;
  step: WorkflowStep;
  disabled: boolean;
  onProgress?: () => void;
  onApprove?: () => void;
  onEdit?: (button: HTMLButtonElement) => void;
  onRemove?: (button: HTMLButtonElement) => void;
}) {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const state = workflowStatusLabels[step.status];
  const label = step.status === "skipped"
    ? <span><span className="workflow-skip-scope">이번 회차만 </span>생략</span> : state;
  const tone = calendar ? calendarStageTone(step.status) : undefined;
  if (!onProgress && !onApprove && !onEdit && !onRemove) return <span className="workflow-step-status" data-status={step.status} data-cal-tone={tone} title={state}>{label}</span>;

  function choose(action: (button: HTMLButtonElement) => void) {
    const button = trigger.current;
    if (!button || disabled) return;
    setOpen(false);
    button.focus({preventScroll:true});
    action(button);
  }
  return <div className="workflow-stage-status-controls" data-open={open && !disabled || undefined}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    onKeyDown={e => {
      if (e.key === "Escape" && open) {
        e.stopPropagation(); e.preventDefault(); setOpen(false); trigger.current?.focus({preventScroll:true});
      }
    }}>
    <button ref={trigger} type="button" className="workflow-step-status" data-status={step.status} data-cal-tone={tone}
      aria-label={step.title + " 단계 상태 · " + state} aria-controls={id} aria-expanded={open && !disabled}
      disabled={disabled} title="단계 상태와 설정" onClick={() => setOpen(value => !value)}>
      {label}<WorkflowActionIcon icon="collapse" />
    </button>
    <div id={id} hidden={!open || disabled} className="workflow-stage-state-options" role="group" aria-label={step.title + " 단계 설정"}>
      {onProgress && <button type="button" onClick={() => choose(onProgress)}>진행 상태 변경</button>}
      {onApprove && <button type="button" onClick={() => choose(onApprove)}>예외 승인</button>}
      {onEdit && <button type="button" onClick={() => choose(onEdit)}>단계 편집</button>}
      {onRemove && <button type="button" className="workflow-danger" onClick={() => choose(onRemove)}>단계 제거</button>}
    </div>
  </div>;
}

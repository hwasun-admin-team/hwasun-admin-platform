import { useState } from "react";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { workflowCaseSection, workflowCurrentStep, workflowStatusLabels, type WorkflowCaseSummary } from "./staff-workflow-model";
import { WorkflowActionIcon } from "./workflow-action-button";
import { stamp, type CaseOutline } from "./workflow-dot-finder";

export function WorkflowDotCaseCard({row, outline, disabled, select}: {
  row: WorkflowCaseSummary; outline?: CaseOutline; disabled: boolean;
  select: (stepKey?: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const stages = outline?.stages ?? [];
  const current = !outline?.done && workflowCurrentStep(stages);
  const activeIndex = current ? stages.indexOf(current) : -1;
  const showAll = expanded || stages.length <= 3;
  const shown = showAll ? stages : activeIndex > 2 ? [stages[0],stages[1],stages[activeIndex]] : stages.slice(0,3);
  return <article className="dot-map-card" aria-label={row.title}>
    <button className="dot-map-open" type="button" disabled={disabled} onClick={()=>select()}>
      <span className="dot-map-section">
        <span>{workflowCaseSection(row)}</span>
        {outline && <span>점 업무 {outline.total}건</span>}
      </span>
      <span className="dot-map-title"><strong>{row.title}</strong><WorkflowActionIcon icon="chevronDown"/></span>
      <span className="dot-map-info">
        <span>{dutyAssigneeLabel(row)}</span>
        <span>{stamp(row)}{row.dueOn ? " 마감" : row.completedAt ? " 완료" : ""}</span>
      </span>
    </button>
    {shown.length > 0 && <ol className="dot-map-path">
      {shown.map(stage => <li key={stage.key} data-current={current===stage} data-status={stage.status}>
        <button type="button" disabled={disabled || !stage.count} onClick={()=>select(stage.key)}
          aria-label={stage.title + " · " + workflowStatusLabels[stage.status] + " · 점 업무 " + stage.count + "건"}>
          <span>{stage.title}</span>
          <small>{workflowStatusLabels[stage.status]}</small>
          <b>{stage.count}건</b>
        </button>
      </li>)}
    </ol>}
    {stages.length>3 && <button type="button" className="dot-map-expand" aria-expanded={expanded}
      onClick={()=>setExpanded(value=>!value)}>{expanded ? "단계 접기" : "전체 " + stages.length + "단계 보기"}</button>}
  </article>;
}

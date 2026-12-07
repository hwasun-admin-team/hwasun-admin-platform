import { useState } from "react";
import { ReadState, StageSelect, useRead } from "./staff-workflow-flow-panel";
import type { WorkflowMapCase, WorkflowMapSnapshot } from "./staff-workflow-map";

export type RegistrationStageChoice = { caseId: string; stepKey: string; expectedRevision: number; parentTitle?: string; stageTitle?: string };

type Props = {
  part?: "relation" | "references";
  load: () => Promise<WorkflowMapSnapshot>;
  value?: RegistrationStageChoice;
  onChange: (choice?: RegistrationStageChoice) => void;
  source: string;
  onSource: (id: string) => void;
  hasCategory: boolean;
  revision: number;
};

function caseLabel(row: WorkflowMapCase) {
  return [row.title, row.section, row.assigneeName, row.dueOn].filter(Boolean).join(" · ");
}

export function DutyRegistrationLinks({ part, load, value, onChange, source, onSource, hasCategory, revision }: Props) {
  const [retry, setRetry] = useState(0);
  const read = useRead(load, revision + retry);
  if (!read?.value) return <ReadState error={read?.error} retry={() => setRetry(n => n + 1)} />;
  const cases = read.value.cases;
  const goals = cases.filter(row => row.status === "open" && row.canEdit &&
    row.stages.some(step => step.status !== "skipped" && step.status !== "not_applicable"));
  const parent = goals.find(row => row.id === value?.caseId);
  function chooseParent(id: string) {
    const row = goals.find(item => item.id === id);
    onChange(row && { caseId: row.id, expectedRevision: row.revision, stepKey: "", parentTitle:row.title });
  }
  return <div className="shared-duty-link-fields">
    {part !== "references" && <><label>연결할 상위 업무<select value={value?.caseId ?? ""} onChange={e => chooseParent(e.currentTarget.value)}>
      <option value="">연결하지 않음</option>
      {value && !parent && <option value={value.caseId} disabled>다시 선택할 업무</option>}
      {goals.map(row => <option key={row.id} value={row.id}>{caseLabel(row)}</option>)}
    </select></label>
    {parent && <StageSelect label="연결할 진행 단계" stages={parent.stages} value={value?.stepKey ?? ""}
      onChange={stepKey => onChange({ caseId: parent.id, expectedRevision: parent.revision, stepKey, parentTitle:parent.title, stageTitle:parent.stages.find(step => step.key === stepKey)?.title })} />}
    {value && !parent && <p role="alert">상위 업무를 다시 선택하거나 연결을 해제해 주세요.</p>}
    </>}
    {part !== "relation" && <label>참고 자료를 가져올 업무<select value={source} onChange={e => onSource(e.currentTarget.value)}>
      <option value="">{parent ? "선택한 상위 단계" : hasCategory ? "선택한 중분류" : "선택 안 함"}</option>
      {cases.map(row => <option key={row.id} value={row.id}>{caseLabel(row)}</option>)}
    </select></label>}
  </div>;
}

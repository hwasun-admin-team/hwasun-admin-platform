import { useState, type ReactNode } from "react";
import { DutyParentPicker, linkableParents } from "./shared-duty-parent-picker";
import { ReadState, useRead } from "./staff-workflow-flow-panel";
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
  section: string;
  title: string;
  revision: number;
};

// Closed optional panels must not issue map requests for an unrelated section.
export function RegistrationLinkPanel({ label, expanded, children }: {label:string; expanded:boolean; children:ReactNode}) {
  const [open, setOpen] = useState(expanded);
  return <details className="duty-disclosure" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{label}</summary>
    {open && children}
  </details>;
}

function caseLabel(row: WorkflowMapCase) {
  return [row.title, row.section, row.assigneeName, row.dueOn].filter(Boolean).join(" · ");
}

export function DutyRegistrationLinks({ part, load, value, onChange, source, onSource, hasCategory, revision, section, title }: Props) {
  const [retry, setRetry] = useState(0);
  const read = useRead(load, revision + retry);
  if (!read?.value) return <ReadState error={read?.error} retry={() => setRetry(n => n + 1)} />;
  const cases = read.value.cases;
  const parent = part !== "relation" && value && linkableParents(cases).find(row => row.id === value.caseId);
  return <div className="shared-duty-link-fields">
    {part !== "references" && <DutyParentPicker title={title} cases={cases} section={section} value={value} onChange={onChange} />}
    {part !== "relation" && <label>참고 자료를 가져올 업무<select value={source} onChange={e => onSource(e.currentTarget.value)}>
      <option value="">{parent ? "선택한 상위 단계" : hasCategory ? "선택한 중분류" : "선택 안 함"}</option>
      {cases.map(row => <option key={row.id} value={row.id}>{caseLabel(row)}</option>)}
    </select></label>}
  </div>;
}

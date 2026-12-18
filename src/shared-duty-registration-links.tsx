import { useRef, useState, type ReactNode } from "react";
import { DutyParentPicker, linkableParents } from "./shared-duty-parent-picker";
import { ReadState, useRead } from "./staff-workflow-flow-panel";
import type { WorkflowMapCase, WorkflowMapSnapshot } from "./staff-workflow-map";

export type RegistrationStageChoice = { caseId: string; stepKey: string; expectedRevision: number; parentTitle?: string; stageTitle?: string };

type Props = {
  part: "relation" | "references";
  selectedFiles: number;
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

type Change = {source:string} | {relation?:RegistrationStageChoice};

export function DutyRegistrationLinks({ part, load, value, onChange, source, onSource, hasCategory, revision, section, title, selectedFiles }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const [pending,setPending] = useState<Change>();
  const [retry, setRetry] = useState(0);
  const read = useRead(load, revision + retry);
  if (!read?.value) return <ReadState error={read?.error} retry={() => setRetry(n => n + 1)} />;
  const cases = read.value.cases;
  const parent = part !== "relation" && value && linkableParents(cases).find(row => row.id === value.caseId);
  function change(next:Change) {
    const changesContext = "source" in next ? source !== next.source :
      !source && (next.relation?.caseId !== value?.caseId || next.relation?.stepKey !== value?.stepKey);
    if (selectedFiles && changesContext) setPending(next);
    else if ("source" in next) onSource(next.source);
    else onChange(next.relation);
  }
  function decide(accept:boolean) {
    if (pending && accept) {
      if ("source" in pending) onSource(pending.source);
      else onChange(pending.relation);
    }
    setPending(undefined);
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>("select,[data-parent-focus]")?.focus());
  }
  return <div ref={panel} className="shared-duty-link-fields">
    {pending ? <div className="duty-category-review" role="alert" data-editor-pending>
      <p>연결을 바꾸면 이 초안에서 참고 자료 {selectedFiles}개의 선택이 풀립니다. 원본 파일은 그대로 남아요.</p>
      <button type="button" autoFocus onClick={() => decide(false)}>기존 연결 유지</button>
      <button type="button" onClick={() => decide(true)}>연결 변경</button>
    </div> : part === "relation" ?
      <DutyParentPicker title={title} cases={cases} section={section} value={value} onChange={relation => change({relation})} /> :
      <label>참고 자료를 가져올 업무<select value={source} onChange={e => change({source:e.currentTarget.value})}>
      <option value="">{parent ? "선택한 상위 단계" : hasCategory ? "선택한 중분류" : "선택 안 함"}</option>
      {cases.map(row => <option key={row.id} value={row.id}>{caseLabel(row)}</option>)}
    </select></label>}
  </div>;
}

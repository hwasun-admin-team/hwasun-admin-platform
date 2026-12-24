import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DutyParentPicker, linkableParents } from "./shared-duty-parent-picker";
import { ReadState, useRead } from "./staff-workflow-flow-panel";
import type { WorkflowMapCase, WorkflowMapSnapshot } from "./staff-workflow-map";

export type RegistrationStageChoice = { caseId: string; stepKey: string; expectedRevision: number; parentTitle?: string; stageTitle?: string };

type Props = {
  part: "relation" | "references";
  selectedFiles: number;
  load: () => Promise<WorkflowMapSnapshot>;
  value?: RegistrationStageChoice;
  reviewRequired: boolean;
  onInvalid: (choice: RegistrationStageChoice) => void;
  onChange: (choice?: RegistrationStageChoice) => void;
  source: string;
  onSource: (id: string) => void;
  hasCategory: boolean;
  section: string;
  title: string;
  revision: number;
};

// Closed optional panels must not issue map requests for an unrelated section.
export function RegistrationLinkPanel({ label, status, expanded, children }: {
  label:string; status?:string; expanded:boolean; children:ReactNode;
}) {
  const [open, setOpen] = useState(expanded);
  return <details className="duty-disclosure" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{label}{status && <small>{status}</small>}</summary>
    {open && children}
  </details>;
}

function caseLabel(row: WorkflowMapCase) {
  return [row.title, row.section, row.assigneeName, row.dueOn].filter(Boolean).join(" · ");
}

type Change = {source:string} | {relation?:RegistrationStageChoice};

export function DutyRegistrationLinks({ part, load, value, onChange, source, onSource, hasCategory, revision, section, title, selectedFiles, reviewRequired, onInvalid }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const [pending,setPending] = useState<Change>();
  const [retry, setRetry] = useState(0);
  const retryFocus = useRef(false);
  const read = useRead(load, revision + retry);
  const cases = read?.value?.cases;
  const eligible = useMemo(() => cases && (part === "relation" || value) ? linkableParents(cases) : [], [cases, part, value]);
  const parent = value && eligible.find(row => row.id === value.caseId);
  const stale = !!value && (reviewRequired || (!!cases && (!parent || parent.revision !== value.expectedRevision ||
    !parent.stages.some(step => step.key === value.stepKey))));
  useLayoutEffect(() => {
    if (value && stale && !reviewRequired) onInvalid(value);
  }, [value, stale, reviewRequired, onInvalid]);
  useLayoutEffect(() => {
    if (!retryFocus.current || !read) return;
    retryFocus.current = false;
    const focus = document.activeElement;
    // Don't interrupt someone who moved to another field while the map loaded.
    if (focus === document.body || focus === panel.current || focus === panel.current?.closest("dialog")) {
      panel.current?.querySelector<HTMLElement>("[data-parent-focus], select, .workflow-flow-error button")?.focus();
    }
  }, [read]);
  if (!cases) {
    const checking = part === "relation" && !!value;
    return <div ref={panel} data-editor-pending={checking || undefined} tabIndex={checking && !read?.error ? -1 : undefined}>
      <ReadState error={read?.error} retry={() => { retryFocus.current = true; setRetry(n => n + 1); }} />
    </div>;
  }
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
      <DutyParentPicker title={title} eligible={eligible} stale={stale} section={section} value={value} onChange={relation => change({relation})} /> :
      <label>참고 자료를 가져올 업무<select value={source} onChange={e => change({source:e.currentTarget.value})}>
      <option value="">{stale ? "상위 업무 연결 다시 확인" : parent ? "선택한 상위 단계" : hasCategory ? "선택한 중분류" : "선택 안 함"}</option>
      {cases.map(row => <option key={row.id} value={row.id}>{caseLabel(row)}</option>)}
    </select></label>}
  </div>;
}

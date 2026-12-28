import { workflowIdLabel } from "./workflow-id-label";
import { useEffect, useState } from "react";
import type { WorkflowMapSnapshot } from "./staff-workflow-map";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow, WorkflowFlowLink } from "./staff-workflow-flow";
import { distinctMaterials, planFromChoice, stageDotChoices } from "./staff-workflow-reuse";
import {
  workflowCaseSection, workflowStageSubtaskLimit, workflowStatusLabels,
  type WorkflowCaseSummary, type WorkflowDetails, type WorkflowStageSubtask, type WorkflowStep,
} from "./staff-workflow-model";

export type WorkflowHistorySources = {
  categoryByDuty?: ReadonlyMap<string, string>;
  overview: () => Promise<WorkflowMapSnapshot>;
  current: WorkflowCaseSummary;
  cases: readonly WorkflowCaseSummary[];
  get: (id: string) => Promise<WorkflowDetails>;
  files: (id: string) => Promise<StaffWorkflowFile[]>;
  flow: (id: string) => Promise<WorkflowFlow>;
  download: (file: StaffWorkflowFile) => void;
};

export type ReusableStage = Pick<WorkflowStep, "title" | "estimatedMinutes"> & { subtasks: WorkflowStageSubtask[] };
type Props = WorkflowHistorySources & {
  onApply: (plan: ReusableStage) => void;
};

export function WorkflowHistoryPicker({ current, cases, get, files, flow, download, onApply }: Props) {
  const [caseId, setCaseId] = useState("");
  const [stageKey, setStageKey] = useState("");
  const [included, setIncluded] = useState<string[] | null>(null);
  const [retry, setRetry] = useState(0);
  const [source, setSource] = useState<WorkflowDetails["case"] | null>(null);
  const [materials, setMaterials] = useState<StaffWorkflowFile[]>([]);
  const [links, setLinks] = useState<WorkflowFlowLink[]>([]);
  const [linksLoading, setLinksLoading] = useState(false);
  const [linksError, setLinksError] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [materialsLoading,setMaterialsLoading]=useState(false);
  const [materialsError, setMaterialsError] = useState("");
  const section = workflowCaseSection(current);
  const options = cases.filter(entry => entry.status === "closed" && entry.id !== current.id)
    .sort((left, right) => Number(workflowCaseSection(right) === section) - Number(workflowCaseSection(left) === section) ||
      (right.completedAt ?? "").localeCompare(left.completedAt ?? "") || right.year - left.year);
  const selectedCase=options.find(entry=>entry.id===caseId);
  const selectedId=selectedCase?.id ?? "";

  useEffect(() => {
    let active = true;
    setSource(null);
    setMaterials([]);
    setLinks([]);
    setLinksLoading(!!selectedId);
    setLinksError("");
    setSourceError("");
    setMaterialsLoading(!!selectedId);
    setMaterialsError("");
    setStageKey("");
    setIncluded(null);
    if (selectedId) {
      void get(selectedId).then(({ case: record }) => {
        if (record.id !== selectedId || record.status !== "closed") throw Error("지난 완료 사례를 다시 확인해 주세요.");
        if (!active) return;
        if (record.revision!==selectedCase?.revision) {
          setSourceError("지난 회차의 판본이 변경되었습니다. 목록을 새로 고친 뒤 다시 선택하세요.");
          return;
        }
        setSource(record);
      }).catch(() => { if (active) setSourceError("지난 업무의 진행 단계를 불러오지 못했습니다."); });
      void files(selectedId).then(items => {
        if (active) setMaterials(items.filter(item => item.caseId === selectedId && item.kind === "material"));
      }).catch(() => { if (active) setMaterialsError("지난 업무의 자료를 불러오지 못했습니다."); })
        .finally(() => { if (active) setMaterialsLoading(false); });
      void flow(selectedId).then(data => {
        if (active) setLinks(data.links.filter(link => link.caseId === selectedId));
      }).catch(() => { if (active) setLinksError("지난 회차에 연결했던 독립 DOT를 불러오지 못했습니다."); })
        .finally(() => { if (active) setLinksLoading(false); });
    }
    return () => { active = false; };
  }, [selectedId, selectedCase?.revision, get, files, flow, retry]);

  if (!options.length) return null;
  const stages = source?.id === selectedId && source.revision===selectedCase?.revision ? source.steps : [];
  const stage = stages.find(step => step.key === stageKey);
  const children = stage ? stageDotChoices(selectedId, stage, materials, links) : [];
  const includedKeys = included ?? children.slice(0, workflowStageSubtaskLimit).map(child => child.key);
  const selected = children.filter(child => includedKeys.includes(child.key));
  const submitted = distinctMaterials([
    ...materials.filter(file => file.caseId === selectedId && file.stepKey === stage?.key && !file.dotKey),
    ...selected.flatMap(child => child.files),
  ]);
  function historicalFiles(items: StaffWorkflowFile[], label: string) {
    return items.length > 0 && <details><summary>{label} {items.length}건</summary>
      <ul>{items.map(file => <li key={file.id}><button type="button" onClick={() => download(file)}
        aria-label={file.name + " 지난 자료 받기"}>{file.name}</button></li>)}</ul>
    </details>;
  }
  return <details className="duty-disclosure workflow-timeline-reuse workflow-timeline-editor-wide">
    <summary>지난 업무에서 가져오기</summary>
    <label>지난 업무
      <select value={selectedId} onChange={event => setCaseId(event.currentTarget.value)}>
        <option value="">완료 사례 선택</option>
        {options.map(entry => <option key={entry.id} value={entry.id}>{entry.title} · {entry.year}년 · {workflowCaseSection(entry)} · {workflowIdLabel(entry.id)}</option>)}
      </select>
    </label>
    {caseId && !selectedId && <p role="alert">이전 회차가 없거나 열람 권한이 변경되었습니다. 다른 완료 사례를 선택하세요.</p>}
    {selectedId && !sourceError && source?.id !== selectedId && <p role="status">지난 업무를 불러오는 중입니다.</p>}
    {(sourceError || materialsError || linksError) && <div><p role="alert">{sourceError || materialsError || linksError}</p>
      <button type="button" onClick={() => setRetry(value => value + 1)}>다시 불러오기</button></div>}
    {source?.id === selectedId && (stages.length > 0 ? <label>가져올 단계
      <select value={stageKey} onChange={event => {
        setStageKey(event.currentTarget.value); setIncluded(null);
      }}>
        <option value="">단계 선택</option>
        {stages.map(step => <option key={step.key} value={step.key}>{step.title} · {workflowStatusLabels[step.status]}</option>)}
      </select>
    </label> : <p>{linksLoading ? "지난 회차에 연결된 점 업무를 확인하고 있습니다." :
      "이 업무에는 가져올 단계가 없습니다."}</p>)}
    {stage && <>
      {children.length > 0 && <fieldset className="workflow-reuse-children">
        <legend>함께 가져올 점 업무</legend>
        {children.map(child => <label className="workflow-timeline-editor-check" key={child.key}>
          <input type="checkbox" checked={includedKeys.includes(child.key)}
            disabled={!includedKeys.includes(child.key) && selected.length >= workflowStageSubtaskLimit}
            onChange={event => setIncluded(event.currentTarget.checked ? [...includedKeys, child.key] : includedKeys.filter(key => key !== child.key))} />
          <span>{child.title}{child.linkedCount > 0 && <small>연결했던 독립 DOT · {child.linkedCount}건</small>}
            {child.evidenceHint && <small>준비할 자료 · {child.evidenceHint}</small>}</span>
        </label>)}
        {children.length > workflowStageSubtaskLimit && <p>단계당 {workflowStageSubtaskLimit}개까지 고를 수 있습니다.</p>}
      </fieldset>}
      {(materialsLoading || linksLoading) && <p role="status">지난 자료와 점 업무를 확인하고 있습니다.</p>}
      {historicalFiles(submitted, "이 단계의 지난 제출 자료")}
      <p>이번 단계에 점 업무 {selected.length}개를 새로 만듭니다. 이전 완료 이력과 자료는 원본에 남습니다.</p>
      <button type="button" disabled={materialsLoading || linksLoading || !!linksError || !!materialsError} onClick={event => {
        onApply({title: stage.title, estimatedMinutes: stage.estimatedMinutes, subtasks: selected.map(child => planFromChoice(child))});
        const disclosure = event.currentTarget.closest("details");
        if (disclosure) disclosure.open = false;
        event.currentTarget.form?.querySelector<HTMLInputElement>('input[type="text"][required]')?.focus();
      }}>작성 중인 단계에 적용</button>
    </>}
  </details>;
}

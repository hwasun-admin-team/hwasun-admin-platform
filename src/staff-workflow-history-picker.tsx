import { useEffect, useState } from "react";
import { evidenceScopes } from "./staff-evidence-access";
import { staffWorkflowOriginalKey, type StaffWorkflowFile, type WorkflowFileReference } from "./staff-workflow-files-api";
import type { WorkflowFlow, WorkflowFlowLink } from "./staff-workflow-flow";
import { distinctMaterials, planFromChoice, stageDotChoices, submissionFormats } from "./staff-workflow-reuse";
import {
  workflowCaseSection, workflowReuseMaterialLimit, workflowStageSubtaskLimit, workflowStatusLabels,
  type WorkflowCaseSummary, type WorkflowDetails, type WorkflowStageSubtask, type WorkflowStep,
} from "./staff-workflow-model";

export type WorkflowHistorySources = {
  current: WorkflowCaseSummary;
  cases: readonly WorkflowCaseSummary[];
  get: (id: string) => Promise<WorkflowDetails>;
  files: (id: string) => Promise<StaffWorkflowFile[]>;
  flow: (id: string) => Promise<WorkflowFlow>;
  download: (file: StaffWorkflowFile) => void;
};

export type ReusableStage = Pick<WorkflowStep, "title" | "estimatedMinutes"> & { subtasks: WorkflowStageSubtask[]; files?: WorkflowFileReference[] };
type Props = WorkflowHistorySources & {
  kind: "addStep" | "addDot";
  onApply: (plan: ReusableStage) => void;
  onLinkCalendarDot?: () => void;
};

export function WorkflowHistoryPicker({ current, cases, get, files, flow, download, kind, onApply, onLinkCalendarDot }: Props) {
  const [query, setQuery] = useState("");
  const [fileKeys, setFileKeys] = useState<string[]>([]);
  const [caseId, setCaseId] = useState("");
  const [stageKey, setStageKey] = useState("");
  const [childKey, setChildKey] = useState("");
  const [included, setIncluded] = useState<string[] | null>(null);
  const [useSubmittedFormats, setUseSubmittedFormats] = useState(false);
  const [retry, setRetry] = useState(0);
  const [source, setSource] = useState<WorkflowDetails["case"] | null>(null);
  const [materials, setMaterials] = useState<StaffWorkflowFile[]>([]);
  const [links, setLinks] = useState<WorkflowFlowLink[]>([]);
  const [linksLoading, setLinksLoading] = useState(false);
  const [linksError, setLinksError] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [materialsError, setMaterialsError] = useState("");
  const stageMode = kind === "addStep";
  const section = workflowCaseSection(current);
  const available = stageMode ? cases.filter(entry => entry.status === "closed" && entry.id !== current.id)
    : [current, ...cases.filter(entry => entry.id !== current.id)];
  const search = query.trim().normalize("NFKC").toLocaleLowerCase("ko");
  const options = available.filter(entry => [entry.title, workflowCaseSection(entry), entry.year].join(" ")
    .normalize("NFKC").toLocaleLowerCase("ko").includes(search))
    .sort((left, right) => Number(right.id === current.id) - Number(left.id === current.id) || Number(workflowCaseSection(right) === section) - Number(workflowCaseSection(left) === section) ||
      (right.completedAt ?? "").localeCompare(left.completedAt ?? "") || right.year - left.year);
  const selectedId = options.some(entry => entry.id === caseId) ? caseId : "";

  useEffect(() => {
    let active = true;
    setSource(null);
    setMaterials([]);
    setLinks([]);
    setLinksLoading(!!selectedId);
    setLinksError("");
    setSourceError("");
    setMaterialsError("");
    setStageKey("");
    setChildKey("");
    setIncluded(null);
    setUseSubmittedFormats(false);
    setFileKeys([]);
    if (selectedId) {
      void get(selectedId).then(({ case: record }) => {
        if (record.id !== selectedId || (stageMode && record.status !== "closed")) throw Error("지난 완료 사례를 다시 확인해 주세요.");
        if (active) setSource(record);
      }).catch(() => { if (active) setSourceError("지난 업무의 진행 단계를 불러오지 못했습니다."); });
      void files(selectedId).then(items => {
        if (active) setMaterials(items.filter(item => item.caseId === selectedId && item.kind === "material"));
      }).catch(() => { if (active) setMaterialsError("지난 업무의 자료를 불러오지 못했습니다."); });
      void flow(selectedId).then(data => {
        if (active) setLinks(data.links.filter(link => link.caseId === selectedId));
      }).catch(() => { if (active) setLinksError("지난 회차에 연결했던 독립 DOT를 불러오지 못했습니다."); })
        .finally(() => { if (active) setLinksLoading(false); });
    }
    return () => { active = false; };
  }, [selectedId, stageMode, get, files, flow, retry]);

  if (!available.length) return null;
  const stages = source?.id === selectedId ? source.steps.filter(step => stageMode || step.subtasks?.length ||
    links.some(link => link.caseId === selectedId && link.stepKey === step.key)) : [];
  const stage = stages.find(step => step.key === stageKey);
  const children = stage ? stageDotChoices(selectedId, stage, materials, links) : [];
  const includedKeys = included ?? children.slice(0, workflowStageSubtaskLimit).map(child => child.key);
  const selected = stageMode ? children.filter(child => includedKeys.includes(child.key))
    : children.filter(child => child.key === childKey);
  const submitted = stageMode ? distinctMaterials([
    ...materials.filter(file => file.caseId === selectedId && file.stepKey === stage?.key && !file.dotKey),
    ...selected.flatMap(child => child.files),
  ]) : distinctMaterials(selected[0]?.files ?? []);
  const sharedMaterials = stageMode ? [] : materials.filter(file => file.caseId === selectedId && file.stepKey === stage?.key && !file.dotKey);
  const chosenFiles = submitted.filter(file => fileKeys.includes(staffWorkflowOriginalKey(file)));
  const observedFormats = submissionFormats(submitted);
  function historicalFiles(items: StaffWorkflowFile[], label: string) {
    return items.length > 0 && <details><summary>{label} {items.length}건</summary>
      <ul>{items.map(file => <li key={file.id}><button type="button" onClick={() => download(file)}
        aria-label={file.name + " 지난 자료 받기"}>{file.name}</button></li>)}</ul>
    </details>;
  }
  return <details className="duty-disclosure workflow-timeline-reuse workflow-timeline-editor-wide">
    <summary>{stageMode ? "지난 업무에서 가져오기" : "기존 점 업무 가져오기"}</summary>
    {onLinkCalendarDot && !selectedId && <button type="button" onClick={onLinkCalendarDot}>업무지도에서 독립 점 업무 연결</button>}
    {!stageMode && <label>업무명·분류 검색<input type="search" value={query} onChange={event => {
      setQuery(event.currentTarget.value); setCaseId("");
    }} /></label>}
    <label>{stageMode ? "지난 업무" : "원본 업무"}
      <select value={selectedId} onChange={event => setCaseId(event.currentTarget.value)}>
        <option value="">{stageMode ? "완료 사례 선택" : options.length ? "업무 선택" : "검색 결과 없음"}</option>
        {options.map(entry => <option key={entry.id} value={entry.id}>{entry.title} · {entry.year}년 · {workflowCaseSection(entry)}{!stageMode && (entry.id === current.id ? " · 현재 업무" : entry.status === "closed" ? " · 완료" : " · 진행 중")}</option>)}
      </select>
    </label>
    {selectedId && !sourceError && source?.id !== selectedId && <p role="status">지난 업무를 불러오는 중입니다.</p>}
    {(sourceError || materialsError || linksError) && <div><p role="alert">{sourceError || materialsError || linksError}</p>
      <button type="button" onClick={() => setRetry(value => value + 1)}>다시 불러오기</button></div>}
    {source?.id === selectedId && (stages.length > 0 ? <label>가져올 단계
      <select value={stageKey} onChange={event => {
        setStageKey(event.currentTarget.value); setChildKey(""); setIncluded(null); setUseSubmittedFormats(false); setFileKeys([]);
      }}>
        <option value="">단계 선택</option>
        {stages.map(step => <option key={step.key} value={step.key}>{step.title} · {workflowStatusLabels[step.status]}</option>)}
      </select>
    </label> : <p>{linksLoading ? "지난 회차에 연결된 점 업무를 확인하고 있습니다." :
      "이 업무에는 가져올 " + (stageMode ? "단계" : "점 업무") + "가 없습니다."}</p>)}
    {stage && <>
      {stageMode && children.length > 0 && <fieldset className="workflow-reuse-children">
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
      {!stageMode && <label>가져올 점 업무<select value={childKey} onChange={event => {
        setChildKey(event.currentTarget.value); setUseSubmittedFormats(false); setFileKeys([]);
      }}>
        <option value="">점 업무 선택</option>
        {children.map(child => <option key={child.key} value={child.key}>{child.title}
          {child.linkedCount > 0 ? " · 연결했던 독립 DOT " + child.linkedCount + "건" : ""}</option>)}
      </select></label>}
      {!stageMode && selected[0]?.evidenceHint && <p>준비할 자료 · {selected[0].evidenceHint}</p>}
      {stageMode ? historicalFiles(submitted, "이 단계의 지난 제출 자료") : submitted.length > 0 && <fieldset className="workflow-reuse-children workflow-reuse-files">
        <legend>함께 연결할 원본 자료 · {chosenFiles.length}개 선택</legend>
        <p>선택한 자료의 원본 열람 권한이 유지됩니다.</p>
        {submitted.map(file => {
          const key = staffWorkflowOriginalKey(file);
          const checked = fileKeys.includes(key);
          return <div className="workflow-reuse-file" key={key}>
            <label className="workflow-timeline-editor-check">
              <input type="checkbox" checked={checked} disabled={!checked && chosenFiles.length >= workflowReuseMaterialLimit}
                onChange={event => setFileKeys(event.currentTarget.checked ? [...fileKeys, key] : fileKeys.filter(item => item !== key))} />
              <span>{file.name}{file.visibilityMode && <small>{file.visibilityMode === "private" ? "비공개 원본" : evidenceScopes[file.visibilityMode]}</small>}</span>
            </label>
            <button type="button" aria-label={file.name + " 지난 자료 받기"} onClick={() => download(file)}>받기</button>
          </div>;
        })}
        {chosenFiles.length >= workflowReuseMaterialLimit && <p>한 번에 {workflowReuseMaterialLimit}개까지 연결할 수 있습니다.</p>}
      </fieldset>}
      {historicalFiles(sharedMaterials, "이 단계의 공통 자료")}
      {!stageMode && observedFormats && observedFormats !== selected[0]?.evidenceHint && <label className="workflow-timeline-editor-check">
        <input type="checkbox" checked={useSubmittedFormats} onChange={event => setUseSubmittedFormats(event.currentTarget.checked)} />
        지난 제출 형식을 이번 자료 요건으로 사용 · {observedFormats}
      </label>}
      <button type="button" disabled={!stageMode && !selected.length} onClick={event => {
        onApply({
          title: stage.title,
          estimatedMinutes: stage.estimatedMinutes,
          ...(!stageMode && { files: chosenFiles.map(file => ({
            sourceCaseId: file.originalCaseId ?? file.caseId, fileId: file.originalFileId ?? file.id,
          })) }),
          subtasks: selected.map(child => planFromChoice(child, !stageMode && useSubmittedFormats && observedFormats
            ? observedFormats : child.evidenceHint)),
        });
        const disclosure = event.currentTarget.closest("details");
        if (disclosure) disclosure.open = false;
        event.currentTarget.form?.querySelector<HTMLInputElement>('input[type="text"][required]')?.focus();
      }}>{stageMode ? "작성 중인 단계에 적용" : "작성 중인 점 업무에 적용"}</button>
    </>}
  </details>;
}

import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  stepsFromWorkflowCase, workflowCategoryLabels, workflowModeLabels, workflowProcedures,
  workflowRequirementLabels, workflowStatusLabels, workflowStoragePath,
  workflowStepLimit, workflowStepTitleLimit, workflowVersionLabel,
  type WorkflowCaseSummary, type WorkflowCategory, type WorkflowDetails,
  type WorkflowMode, type WorkflowRequirement, type WorkflowStart,
} from "./staff-workflow-model";
import "./staff-workflow-composer.css";

type Props = {
  value: WorkflowStart | null;
  onChange: Dispatch<SetStateAction<WorkflowStart | null>>;
  title: string;
  today: string;
  cases: WorkflowCaseSummary[];
  loading: boolean;
  error: string;
  loadCase: (id: string) => Promise<WorkflowDetails>;
  onRefresh: () => void;
};

const modeDescriptions: Record<WorkflowMode, string> = {
  repeat: "지난 순서에 현재 기준을 적용",
  adapt: "공통 단계를 가져와 이번 업무에 맞춤",
  new: "업무 종류의 기본 단계에서 시작",
};

function categoryForTitle(title: string): WorkflowCategory {
  if (/납품|물품\s*검수|교구\s*검수/u.test(title)) return "inspection";
  if (/행사|발표회|전시회/u.test(title)) return "event";
  return "general";
}

export function StaffWorkflowComposer({ value, onChange, title, today, cases, loading, error, loadCase, onRefresh }: Props) {
  const group = useId();
  const [source, setSource] = useState<WorkflowDetails["case"] | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const sequence = useRef(0);

  useEffect(() => () => { sequence.current++; }, []);

  function resetSource() {
    sequence.current++;
    setSource(null);
    setLoadingSource(false);
    setSourceError("");
  }

  function chooseMode(mode: WorkflowMode) {
    resetSource();
    const category = value?.category ?? categoryForTitle(title);
    onChange({
      mode, category, year: value?.year || Number(today.slice(0, 4)),
      basisVersion: workflowProcedures[category].version, sourceCaseId: null,
      steps: mode === "new" ? stepsFromWorkflowCase(category) : [],
    });
  }

  function chooseCategory(category: WorkflowCategory) {
    resetSource();
    onChange(current => current && ({
      ...current, category, basisVersion: workflowProcedures[category].version, sourceCaseId: null,
      steps: current.mode === "new" ? stepsFromWorkflowCase(category) : [],
    }));
  }

  async function chooseSource(id: string) {
    resetSource();
    if (!value) return;
    const request = sequence.current;
    const category = value.category;
    onChange(current => current && { ...current, sourceCaseId: id || null, steps: [] });
    if (!id) return;
    setLoadingSource(true);
    try {
      const { case: selected } = await loadCase(id);
      if (request !== sequence.current) return;
      if (selected.status !== "closed" || selected.category !== category) throw new Error("같은 업무 종류의 완료 사례를 다시 선택해 주세요.");
      setSource(selected);
      onChange(current => current && { ...current, steps: stepsFromWorkflowCase(category, selected) });
    } catch (problem) {
      if (request !== sequence.current) return;
      onChange(current => current && { ...current, sourceCaseId: null });
      setSourceError(problem instanceof Error ? problem.message : "지난 완료 사례를 다시 확인해 주세요.");
    } finally {
      if (request === sequence.current) setLoadingSource(false);
    }
  }

  function setStep(key: string, change: { title?: string; requirement?: WorkflowRequirement }) {
    onChange(current => current && ({ ...current, steps: current.steps.map(step => step.key === key ? { ...step, ...change } : step) }));
  }

  const procedure = value && workflowProcedures[value.category];
  const suggestions = value && value.mode !== "new" ? cases.filter(item => item.category === value.category && item.status === "closed") : [];
  return <section className="sw-composer" aria-labelledby={group}>
    <div className="sw-composer-heading">
      <h3 id={group}>진행 방식</h3>
      {value && <button type="button" className="sw-composer-simple" onClick={() => { resetSource(); onChange(null); }}>일정만 등록</button>}
    </div>
    <div className="sw-composer-modes" role="group" aria-label="업무 시작 방식">
      {(Object.keys(workflowModeLabels) as WorkflowMode[]).map(mode => <button
        key={mode} type="button" aria-pressed={value?.mode === mode} onClick={() => chooseMode(mode)}>
        <strong>{workflowModeLabels[mode]}</strong>
        <span>{modeDescriptions[mode]}</span>
      </button>)}
    </div>
    {value && procedure && <>
      <div className="sw-composer-controls">
        <div className="sw-composer-fields">
          <label>업무 종류<select value={value.category} onChange={event => chooseCategory(event.target.value as WorkflowCategory)}>
            {Object.entries(workflowCategoryLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></label>
          <label>보관 연도<input type="number" inputMode="numeric" min={1900} max={2200} required
            value={value.year || ""} onChange={event => {
              const year = event.target.valueAsNumber || 0;
              onChange(current => current && { ...current, year });
            }} /></label>
        </div>
        {value.mode !== "new" && <div className="sw-composer-source">
          <label>지난 완료 사례<select value={value.sourceCaseId ?? ""} disabled={loading || suggestions.length === 0}
            onChange={event => void chooseSource(event.target.value)}>
            <option value="">{loading ? "불러오는 중" : suggestions.length ? "완료 사례 선택" : "이 종류의 완료 사례 없음"}</option>
            {suggestions.map(item => <option key={item.id} value={item.id}>{item.year}년 · {item.title}</option>)}
          </select></label>
          {error && <div className="sw-composer-retry"><p role="alert">{error}</p><button onClick={onRefresh} type="button">사례 다시 불러오기</button></div>}
          {sourceError && <p className="sw-composer-error" role="alert">{sourceError}</p>}
          {loadingSource && <p role="status">지난 진행 순서를 불러오고 있습니다.</p>}
        </div>}
      </div>
      <div className="sw-composer-body">
        {source && <details className="sw-composer-prior">
          <summary>지난 회차 실제 기록</summary>
          <p>당시 적용 절차 · {workflowVersionLabel(source.basisVersion)}</p>
          <p>{source.year}년 · {source.title} · 담당 {source.assigneeName}
            {source.dueOn && <> · 마감 <time dateTime={source.dueOn}>{source.dueOn}</time></>}</p>
          <p>{workflowStoragePath(source.category, source.title, source.year).join(" / ")}</p>
          <ol>{source.steps.map(step => <li key={step.key}>{step.title} · {workflowStatusLabels[step.status]}</li>)}</ol>
        </details>}
        {!!value.steps.length && <section className="sw-composer-steps" aria-label="진행 순서">
          <div className="sw-composer-heading"><h4>진행 순서</h4><span>현재 기본 절차 · {workflowVersionLabel(procedure.version)}</span></div>
          {value.steps.length > workflowStepLimit && <p className="sw-composer-error" role="alert">
            현재 절차까지 포함하면 단계가 {workflowStepLimit}개를 넘습니다. 비슷한 업무에서 시작해 불필요한 단계를 제외해 주세요.
          </p>}
          <ol>{value.steps.map((step, index) => {
            const standard = procedure.steps.some(item => item.key === step.key);
            return <li key={step.key}><div className="sw-composer-step-line" data-custom={standard ? undefined : "true"}>
              {standard ? <span className="sw-composer-step-title">{step.title}</span>
                : <label className="sw-composer-custom">단계 {index + 1}
                  <input value={step.title} maxLength={workflowStepTitleLimit} required onChange={event => setStep(step.key, { title: event.target.value })} />
                </label>}
              {standard ? <span className="sw-composer-requirement" data-requirement={step.requirement}>{workflowRequirementLabels[step.requirement]}</span>
                : <label className="sw-composer-custom">단계 기준<select value={step.requirement}
                  onChange={event => setStep(step.key, { requirement: event.target.value as WorkflowRequirement })}>
                  {Object.entries(workflowRequirementLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select></label>}
              {value.mode !== "repeat" && !standard && <button type="button" aria-label={`${step.title || "단계"} 제외`}
                onClick={() => onChange(current => current && { ...current, steps: current.steps.filter(item => item.key !== step.key) })}>제외</button>}
            </div></li>;
          })}</ol>
          {value.mode !== "repeat" && <button type="button" disabled={value.steps.length >= workflowStepLimit} onClick={() => {
            const key = crypto.randomUUID();
            onChange(current => current && { ...current, steps: [...current.steps, { key, title: "", requirement: "optional" }] });
          }}>단계 추가</button>}
        </section>}
        <div className="sw-composer-path">
          <strong>저장 위치</strong>
          <p>{workflowStoragePath(value.category, title, value.year || Number(today.slice(0, 4))).join(" / ")}</p>
          <span>진행 자료 · 최종 증빙</span>
        </div>
      </div>
    </>}
  </section>;
}

import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  startFromWorkflowProcedure, stepsFromWorkflowCase, workflowCaseProcedureLabel, workflowCaseSection, workflowCategoryForTitle,
  workflowCategoryLabels, workflowModeLabels, workflowProcedures,
  workflowRequirementLabels, workflowStatusLabels, workflowStoragePath,
  workflowStepLimit, workflowStepTitleLimit, workflowVersionLabel,
  type WorkflowCaseSummary, type WorkflowCategory, type WorkflowDetails,
  type WorkflowMode, type WorkflowProcedureTemplate, type WorkflowRequirement, type WorkflowStart, type WorkflowStepDefinition,
} from "./staff-workflow-model";
import { WorkflowStagePlanFields } from "./staff-workflow-stage-plan-fields";
import { PurchaseProcedurePicker } from "./staff-workflow-purchase-picker";
import { purchasePhaseForStep, purchasePlanForDraft, usesFreshPurchaseBaseline } from "./staff-workflow-purchase-preset";
import "./staff-workflow-composer.css";

import { NewWorkflowDotPlan, type DotPlanPerson } from "./workflow-new-dot-plan";
import type { WorkflowDotPlanDraft } from "./staff-workflow-dot-plans-api";

type Props = {
  people?: DotPlanPerson[];
  value: WorkflowStart | null;
  onChange: Dispatch<SetStateAction<WorkflowStart | null>>;
  title: string;
  today: string;
  date: string;
  cases: WorkflowCaseSummary[];
  loading: boolean;
  error: string;
  procedures: WorkflowProcedureTemplate[];
  proceduresLoading: boolean;
  proceduresError: string;
  loadCase: (id: string) => Promise<WorkflowDetails>;
  onRefresh: () => void;
};

type ManualMode = Exclude<WorkflowMode, "template">;
const modeDescriptions: Record<ManualMode, string> = {
  repeat: "지난 순서에 현재 기준을 적용",
  adapt: "공통 단계를 가져와 이번 업무에 맞춤",
  new: "업무 종류의 기본 단계에서 시작",
};

export function StaffWorkflowComposer({
  value, onChange, title, today, date, cases, loading, error,
  procedures, proceduresLoading, proceduresError, loadCase, onRefresh, people,
}: Props) {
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

  function chooseMode(mode: ManualMode) {
    resetSource();
    const category = value?.category ?? (mode === "new" ? "general" : workflowCategoryForTitle(title));
    onChange({
      mode, category, year: value?.year || Number(today.slice(0, 4)),
      basisVersion: workflowProcedures[category].version, sourceCaseId: null,
      steps: mode === "new" ? stepsFromWorkflowCase(category) : [],
    });
  }

  function chooseProcedure(id: string) {
    resetSource();
    const selected = procedures.find(item => item.id === id);
    onChange(current => selected ? startFromWorkflowProcedure(selected, date) :
      current?.mode === "template" ? null : current);
  }

  function chooseCategory(category: WorkflowCategory) {
    resetSource();
    onChange(current => current && ({
      ...current, dotPlans:undefined, category, basisVersion: workflowProcedures[category].version, sourceCaseId: null,
      steps: current.mode === "new" ? stepsFromWorkflowCase(category) : [],
    }));
  }

  async function chooseSource(id: string) {
    resetSource();
    if (!value) return;
    const request = sequence.current;
    const category = value.category;
    onChange(current => current && { ...current, dotPlans:undefined, sourceCaseId: id || null, steps: [] });
    if (!id) return;
    setLoadingSource(true);
    try {
      const { case: selected } = await loadCase(id);
      if (request !== sequence.current) return;
      if (selected.status !== "closed" || selected.category !== category) throw new Error("같은 업무 종류의 완료 사례를 다시 선택해 주세요.");
      setSource(selected);
      onChange(current => current?.sourceCaseId === id && current.category === category
        ? { ...current, steps: stepsFromWorkflowCase(category, selected) } : current);
    } catch (problem) {
      if (request !== sequence.current) return;
      onChange(current => current?.sourceCaseId === id ? { ...current, sourceCaseId: null } : current);
      setSourceError(problem instanceof Error ? problem.message : "지난 완료 사례를 다시 확인해 주세요.");
    } finally {
      if (request === sequence.current) setLoadingSource(false);
    }
  }

  function moveStep(index: number, target: number) {
    onChange(current => {
      if (!current || target < 0 || target >= current.steps.length) return current;
      const steps = [...current.steps];
      const [step] = steps.splice(index, 1);
      steps.splice(target, 0, step);
      return {...current, steps};
    });
  }

  function withSteps(current: WorkflowStart, steps: WorkflowStepDefinition[]): WorkflowStart {
    const plans = current.dotPlans?.filter(plan => steps.some(step =>
      step.key === plan.stepKey && step.subtasks?.some(dot => dot.key === plan.dotKey)));
    return { ...current, steps, dotPlans: plans?.length ? plans : undefined };
  }
  function setStep(key: string, change: Partial<WorkflowStepDefinition>) {
    onChange(current => current && withSteps(current, current.steps.map(step => step.key === key ? { ...step, ...change } : step)));
  }
  function setDotPlan(next: WorkflowDotPlanDraft) {
    onChange(current => {
      if (!current) return current;
      const plans = (current.dotPlans ?? []).filter(plan => plan.stepKey !== next.stepKey || plan.dotKey !== next.dotKey);
      if (next.startOn || next.dueOn || next.assigneeId) plans.push(next);
      return { ...current, dotPlans: plans.length ? plans : undefined };
    });
  }

  const freshPurchase = usesFreshPurchaseBaseline(value);
  const procedure = value && workflowProcedures[value.category];
  const usesTemplate = value?.mode === "template";
  const usesMap = usesTemplate && value.basisVersion === "map-v1";
  const usesBoard = usesTemplate && !usesMap;
  const latestProcedure = usesTemplate ? procedures.find(item => item.id === value.templateId) : undefined;
  const boardProcedure = latestProcedure?.revision === value?.templateRevision ? latestProcedure : undefined;
  const usesPrior = value && (value.mode === "repeat" || value.mode === "adapt");
  const prior = usesPrior && source?.id === value.sourceCaseId ? source : null;
  const suggestions = usesPrior ? cases.filter(item => item.category === value.category && item.status === "closed") : [];
  const startOptions = <>
    {(procedures.length > 0 || proceduresLoading || !!proceduresError || usesTemplate) && <div className="sw-composer-board">
      <label>{usesMap ? "등록 기본 절차" : "업무분장표 절차"}<select value={boardProcedure?.id ?? ""}
        disabled={proceduresLoading || !procedures.length} onChange={event => chooseProcedure(event.target.value)}>
        <option value="">{proceduresLoading ? "업무분장표 절차 조회 중" : "업무 구분 선택"}</option>
        {procedures.map(item => <option key={item.id} value={item.id}>{item.middleTitle ? `${item.middleTitle} · 지도 기본 절차` : item.section}</option>)}
      </select></label>
      {proceduresError && <div className="sw-composer-retry">
        <p className="sw-composer-error" role="status">{proceduresError}</p>
        <button type="button" onClick={onRefresh}>절차 다시 조회</button>
      </div>}
      {usesBoard && !boardProcedure && !proceduresLoading && !proceduresError &&
        <p className="sw-composer-error" role="status">기본 절차가 변경되었습니다. 최신 절차를 다시 선택해 주세요.</p>}
    </div>}
    <div className="sw-composer-modes" role="group" aria-label="업무 시작 방식">
      {(Object.keys(modeDescriptions) as ManualMode[]).map(mode => <button
        key={mode} type="button" aria-pressed={value?.mode === mode} onClick={() => chooseMode(mode)}>
        <strong>{workflowModeLabels[mode]}</strong>
        <span>{modeDescriptions[mode]}</span>
      </button>)}
    </div>
    <PurchaseProcedurePicker mode="plan" steps={value?.steps ?? []} selectPhases={!freshPurchase} afterRegistration={usesBoard}
      capacity={value && !freshPurchase ? workflowStepLimit - value.steps.length : workflowStepLimit}
      locked={!!usesPrior && !value?.sourceCaseId} onApply={phases => {
        resetSource();
        onChange(current => purchasePlanForDraft(current, Number(date.slice(0, 4)), phases) ?? current);
      }} />
  </>;
  return <section className="sw-composer" aria-labelledby={group}>
    <div className="sw-composer-heading">
      <h3 id={group}>진행 방식</h3>
      {value && <button type="button" className="sw-composer-simple" onClick={() => { resetSource(); onChange(null); }}>일정만 등록</button>}
    </div>
    {usesMap && !boardProcedure && !proceduresLoading && <div className="sw-composer-retry">
      <p role="alert">{proceduresError || "지도 기본 절차가 변경되었습니다. 최신 절차를 불러와 이번 등록 내용을 확인해 주세요."}</p>
      {latestProcedure ? <button type="button" onClick={() => chooseProcedure(latestProcedure.id)}>최신 지도 기본 절차 불러오기</button>
        : <button type="button" onClick={onRefresh}>기본 절차 다시 조회</button>}
    </div>}
    {usesMap ? <details className="sw-composer-alternatives"><summary>다른 진행 방식 선택</summary>{startOptions}</details> : startOptions}
    {value && procedure && <>
      <div className="sw-composer-controls">
        <div className="sw-composer-fields">
          {usesTemplate ? <div className="sw-composer-board-type"><span>업무 종류</span><strong>{workflowCategoryLabels[value.category]}</strong></div> :
          <label>업무 종류<select value={value.category} onChange={event => chooseCategory(event.target.value as WorkflowCategory)}>
            {Object.entries(workflowCategoryLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></label>}
          <label>보관 연도<input type="number" inputMode="numeric" min={1900} max={2200} required
            value={value.year || ""} onChange={event => {
              const year = event.target.valueAsNumber || 0;
              onChange(current => current && { ...current, year });
            }} /></label>
        </div>
        {usesPrior && <div className="sw-composer-source">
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
        {prior && <details className="sw-composer-prior">
          <summary>지난 회차 실제 기록</summary>
          <p>당시 적용 절차 · {workflowCaseProcedureLabel(prior)}</p>
          <p>{prior.year}년 · {prior.title} · 담당 {dutyAssigneeLabel(prior)}
            {prior.dueOn && <> · 마감 <time dateTime={prior.dueOn}>{prior.dueOn}</time></>}</p>
          <p>{workflowStoragePath(prior.category, prior.title, prior.year, workflowCaseSection(prior)).join(" / ")}</p>
          <ol>{prior.steps.map(step => <li key={step.key}>{step.title} · {workflowStatusLabels[step.status]}</li>)}</ol>
        </details>}
        {!!value.steps.length && <section className="sw-composer-steps" aria-label="진행 순서">
          <div className="sw-composer-heading"><h4>진행 순서</h4><span>{usesMap ? `지도 기본 절차 ${value.templateRevision}판 · 이번 등록에만 변경 적용` : usesBoard
            ? `${boardProcedure?.section ?? "업무분장표"} · ${value.templateRevision}판`
            : `현재 기본 절차 · ${workflowVersionLabel(procedure.version)}`}</span></div>
          {value.steps.length > workflowStepLimit && <p className="sw-composer-error" role="alert">
            현재 절차까지 포함하면 단계가 {workflowStepLimit}개를 넘습니다. 비슷한 업무에서 시작해 불필요한 단계를 제외해 주세요.
          </p>}
          <ol>{value.steps.map((step, index) => {
            const standard = usesBoard || !usesMap && procedure.steps.some(item => item.key === step.key);
            const editableTitle = !usesBoard && (!standard || !!purchasePhaseForStep(step));
            return <li key={step.key}><div className="sw-composer-step-line" data-custom={standard ? undefined : "true"}>
              {!editableTitle ? <span className="sw-composer-step-title">{step.title}</span>
                : <label className="sw-composer-custom">단계 {index + 1}
                  <input value={step.title} maxLength={workflowStepTitleLimit} required onChange={event => setStep(step.key, { title: event.target.value })} />
                </label>}
              {standard ? <span className="sw-composer-requirement" data-requirement={step.requirement}>{workflowRequirementLabels[step.requirement]}</span>
                : <label className="sw-composer-custom">단계 기준<select value={step.requirement}
                  onChange={event => setStep(step.key, { requirement: event.target.value as WorkflowRequirement })}>
                  {Object.entries(workflowRequirementLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select></label>}
              {usesMap && <span className="sw-composer-order">
                <button type="button" aria-label={`${index + 1}단계 위로 이동`} disabled={index === 0} onClick={() => moveStep(index,index-1)}>위로</button>
                <button type="button" aria-label={`${index + 1}단계 아래로 이동`} disabled={index === value.steps.length-1} onClick={() => moveStep(index,index+1)}>아래로</button>
              </span>}
              {value.mode !== "repeat" && !standard && <button type="button" disabled={usesMap && value.steps.length === 1} aria-label={`${step.title || "단계"} 제외`}
                onClick={() => onChange(current => current && withSteps(current, current.steps.filter(item => item.key !== step.key)))}>제외</button>}
            </div>
              {step.hint && <p className="sw-composer-step-hint"><strong>담당자 안내</strong> {step.hint}</p>}
              <WorkflowStagePlanFields step={step} index={index} dots={usesMap} dotExpenses={!usesBoard}
                dotSettings={people && (dotKey => <NewWorkflowDotPlan stepKey={step.key} dotKey={dotKey}
                  value={value.dotPlans?.find(plan => plan.stepKey === step.key && plan.dotKey === dotKey)}
                  people={people} onChange={setDotPlan} />)}
                onChange={usesBoard ? undefined : plan => setStep(step.key, plan)} />
            </li>;
          })}</ol>
          {value.mode !== "repeat" && !usesBoard && <button type="button" disabled={value.steps.length >= workflowStepLimit} onClick={() => {
            const key = crypto.randomUUID();
            onChange(current => current && { ...current, steps: [...current.steps, { key, title: "", requirement: "optional" }] });
          }}>단계 추가</button>}
        </section>}
        <div className="sw-composer-path">
          <strong>저장 위치</strong>
          <p>{workflowStoragePath(value.category, title, value.year || Number(today.slice(0, 4)), boardProcedure?.section).join(" / ")}</p>
          <span>진행 자료 · 최종 증빙</span>
        </div>
      </div>
    </>}
  </section>;
}

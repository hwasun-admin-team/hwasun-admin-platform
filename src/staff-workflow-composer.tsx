import { workflowIdLabel } from "./workflow-id-label";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { createDutySearch } from "./shared-duty-search";
import { useEffect, useId, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import {
  startFromWorkflowProcedure, stepsFromWorkflowCase, validWorkflowStepPlan, workflowCaseProcedureLabel, workflowCaseSection, workflowCategoryForTitle,
  workflowCategoryLabels, workflowProcedures, workflowStageSubtaskLimit,
  workflowRequirementLabels, workflowStatusLabels, workflowStoragePath,
  workflowStepLimit, workflowStepTitleLimit, workflowVersionLabel,
  type WorkflowCaseSummary, type WorkflowCategory, type WorkflowDetails,
  type WorkflowMode, type WorkflowProcedureTemplate, type WorkflowRequirement, type WorkflowStepDefinition,
} from "./staff-workflow-model";
import { WorkflowStagePlanFields } from "./staff-workflow-stage-plan-fields";
import { ReceivedStagePicker } from "./staff-workflow-received-picker";
import type { ReceivedServices, WorkflowDesign } from "./staff-workflow-received-plan";
import { PurchaseProcedurePicker } from "./staff-workflow-purchase-picker";
import { purchasePhaseForStep, purchasePlanForDraft, usesFreshPurchaseBaseline } from "./staff-workflow-purchase-preset";
import "./staff-workflow-composer.css";

import { NewWorkflowDotPlan, type DotPlanPerson } from "./workflow-new-dot-plan";
import type { WorkflowDotPlanDraft } from "./staff-workflow-dot-plans-api";
import { WorkflowDotBatch } from "./workflow-dot-batch";
import { dotDateSummary } from "./workflow-dot-plan-dates";
import { invalidDotPeriod, type DotPeriod } from "./workflow-dot-rounds";

type Props = {
  dotFile?:(stepKey:string,dotKey:string,label:string)=>ReactNode;
  audience?:string;
  references?:number;
  people?: DotPlanPerson[];
  period?: DotPeriod;
  value: WorkflowDesign | null;
  onChange: Dispatch<SetStateAction<WorkflowDesign | null>>;
  received: ReceivedServices;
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
  onUseTitle: (title: string) => void;
  priorFiles: (source: WorkflowDetails["case"]) => ReactNode;
};

type ManualMode = Exclude<WorkflowMode, "template">;
const modes: Record<ManualMode, [string, string]> = {
  repeat: ["그대로 반복", "지난 순서 유지"],
  adapt: ["수정 후 사용", "단계와 순서 편집"],
  new: ["새로 설계", "기본 단계로 시작"],
};
const normalize = (text: string) => text.normalize("NFKC").toLocaleLowerCase("ko").replace(/\s+/gu, "");

function previousCases(cases: WorkflowCaseSummary[], title: string, query: string, category: string) {
  const name = normalize(title), direct=normalize(query);
  const matches = createDutySearch(query);
  function rank(row: WorkflowCaseSummary) {
    const label = normalize(row.title);
    if (direct) return label===direct ? 4 : label.startsWith(direct) ? 3 : label.includes(direct) ? 2 : matches?.(row.title) ? 1 : 0;
    return !name ? 0 : name === label ? 2 : label.includes(name) || name.includes(label) ? 1 : 0;
  }
  return cases.filter(row => {
    if (row.status !== "closed" || category && row.category !== category) return false;
    return !matches || matches(row.title, row.year + "년", dutyAssigneeLabel(row), workflowCaseSection(row));
  }).sort((a, b) => rank(b) - rank(a) || b.year - a.year ||
    (b.completedAt || b.dueOn || "").localeCompare(a.completedAt || a.dueOn || "") || a.id.localeCompare(b.id));
}

export function StaffWorkflowComposer({
  value, onChange, title, today, date, period, cases, loading, error, audience, references, dotFile,
  procedures, proceduresLoading, proceduresError, loadCase, onRefresh, people, priorFiles, onUseTitle, received,
}: Props) {
  const group = useId();
  const [source, setSource] = useState<WorkflowDetails["case"] | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState("");
  const [openStages, setOpenStages] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);
  const [reset, setReset] = useState<{ label: string; run: () => void }>();
  const stages = useRef<HTMLOListElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const [materialTarget,setMaterialTarget] = useState("");
  const [editingRequest, setEditingRequest] = useState(false);
  const sourceId = value?.sourceCaseId;
  const sourceCategory = value?.category;

  // Reopen the source after applying a section without overwriting an edited draft.
  useEffect(() => {
    if (!sourceId) return;
    let live = true;
    setLoadingSource(true);
    setSourceError("");
    void loadCase(sourceId).then(({ case: selected }) => {
      if (!live) return;
      if (selected.id !== sourceId || selected.status !== "closed" || selected.category !== sourceCategory)
        throw new Error("이전 업무의 완료 상태와 종류를 다시 확인해 주세요.");
      setSource(selected);
      onChange(current => current?.sourceCaseId === sourceId && !current.steps.length
        ? { ...current, steps: stepsFromWorkflowCase(selected.category, selected) } : current);
    }).catch(problem => {
      if (live) setSourceError(problem instanceof Error ? problem.message : "이전 업무를 다시 확인해 주세요.");
    }).finally(() => { if (live) setLoadingSource(false); });
    return () => { live = false; };
  }, [sourceId, sourceCategory, retry, loadCase, onChange]);

  function resetSource() {
    setMaterialTarget("");
    setOpenStages([]);
    setRenaming("");
    setSource(null);
    setLoadingSource(false);
    setSourceError("");
  }

  function replacePlan(label: string, run: () => void) {
    if (value?.steps.length && (value.mode === "template" || value.sourceCaseId || value.dotPlans?.length || value.stageActions?.length ||
      JSON.stringify(value.steps) !== JSON.stringify(stepsFromWorkflowCase(value.category)))) {
      setReset({ label, run });
    } else run();
  }

  function chooseMode(mode: ManualMode) {
    if (mode === value?.mode) return;
    if (mode === "adapt" && value?.mode === "repeat") {
      onChange({ ...value, mode });
      return;
    }
    if (mode === "repeat" && value?.mode === "adapt" && source && source.id === sourceId) {
      replacePlan("지난 순서로 복원", () => {
        setOpenStages([]);
        setRenaming("");
        onChange({ ...value, mode, dotPlans: undefined, stageActions:undefined, steps: stepsFromWorkflowCase(value.category, source) });
      });
      return;
    }
    replacePlan(modes[mode][0], () => {
      resetSource();
      setFilter(""); setQuery("");
      const category = mode === "new" ? "general" : workflowCategoryForTitle(title);
      onChange({
        mode, category, year: value?.year || Number(date.slice(0, 4)),
        basisVersion: workflowProcedures[category].version, sourceCaseId: null,
        steps: mode === "new" ? stepsFromWorkflowCase(category) : [],
      });
    });
  }

  function chooseProcedure(id: string) {
    const selected = procedures.find(item => item.id === id);
    if (!selected && value?.mode !== "template") return;
    replacePlan(selected?.section || "절차 선택 해제", () => {
      resetSource();
      onChange(selected ? startFromWorkflowProcedure(selected, date) : null);
    });
  }

  function chooseCategory(category: WorkflowCategory) {
    replacePlan(workflowCategoryLabels[category], () => {
      resetSource();
      onChange(current => current && ({
        ...current, dotPlans:undefined, stageActions:undefined, category, basisVersion: workflowProcedures[category].version, sourceCaseId: null,
        steps: stepsFromWorkflowCase(category),
      }));
    });
  }

  function chooseSource(id: string) {
    const next = cases.find(item => item.id === id && item.status === "closed");
    if (!value || sourceId === id || id && !next) return;
    const category = next?.category ?? value.category;
    replacePlan(next?.title ?? "이전 업무 다시 찾기", () => {
      resetSource();
      onChange({ ...value, category, basisVersion: workflowProcedures[category].version,
        dotPlans: undefined, stageActions:undefined, sourceCaseId: id || null, steps: [] });
    });
  }

  function moveStep(index: number, target: number, control: HTMLButtonElement) {
    const key = value?.steps[index]?.key;
    onChange(current => {
      if (!current || target < 0 || target >= current.steps.length) return current;
      const steps = [...current.steps];
      const [step] = steps.splice(index, 1);
      steps.splice(target, 0, step);
      return {...current, steps};
    });
    requestAnimationFrame(() => {
      if (control.disabled && key) focusStage(key);
      else control.focus();
    });
  }

  function showStage(key: string, open: boolean) {
    setOpenStages(current => open
      ? current.includes(key) ? current : [...current, key]
      : current.filter(item => item !== key));
  }

  function focusStage(key: string, showPlan = false) {
    const stage = stages.current?.querySelector<HTMLElement>('[data-stage-key="' + CSS.escape(key) + '"]');
    if (!stage) return;
    const plan = showPlan ? stage.querySelector<HTMLDetailsElement>("[data-workflow-stage-plan]") : null;
    if (plan) plan.open = true;
    const target = plan?.querySelector("summary") ?? stage.querySelector<HTMLButtonElement>(".sw-stage-toggle");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }

  function moveDot(from: string, dotKey: string, to: string) {
    if (!value || from === to) return;
    const dot = value.steps.find(step => step.key === from)?.subtasks?.find(dot => dot.key === dotKey);
    const target = value.steps.find(step => step.key === to);
    if (!dot || !target || (target.subtasks?.length ?? 0) >= workflowStageSubtaskLimit ||
        target.subtasks?.some(item => item.key === dotKey)) return;
    const steps = value.steps.map(step => step.key === from
      ? { ...step, subtasks: step.subtasks?.filter(item => item.key !== dotKey) }
      : step.key === to ? { ...step, subtasks: [...step.subtasks ?? [], dot] } : step);
    const dotPlans = value.dotPlans?.map(plan => plan.stepKey === from && plan.dotKey === dotKey ? { ...plan, stepKey: to } : plan);
    onChange({ ...value, steps, dotPlans });
    showStage(to, true);
    if (!editingRequest) setMaterialTarget(to);
    requestAnimationFrame(() => focusStage(to, true));
  }

  function withSteps(current: WorkflowDesign, steps: WorkflowStepDefinition[]): WorkflowDesign {
    const plans = current.dotPlans?.filter(plan => steps.some(step =>
      step.key === plan.stepKey && step.subtasks?.some(dot => dot.key === plan.dotKey)));
    const actions = current.stageActions?.filter(action=>steps.some(step=>step.key===action.stepKey));
    return { ...current, steps, dotPlans: plans?.length ? plans : undefined, stageActions:actions };
  }
  function setStep(key: string, change: Partial<WorkflowStepDefinition>) {
    onChange(current => current && withSteps(current, current.steps.map(step => step.key === key ? { ...step, ...change } : step)));
  }
  function setDotPlan(next: WorkflowDotPlanDraft) {
    onChange(current => {
      if (!current) return current;
      const plans = (current.dotPlans ?? []).filter(plan => plan.stepKey !== next.stepKey || plan.dotKey !== next.dotKey);
      if (next.daily || next.startOn || next.dueOn || next.assigneeId) plans.push(next);
      const wasDaily = current.dotPlans?.some(plan => plan.stepKey === next.stepKey && plan.dotKey === next.dotKey && plan.daily);
      const steps = next.daily || wasDaily ? current.steps.map(step => step.key !== next.stepKey ? step : {
        ...step, subtasks: step.subtasks?.map(dot => dot.key === next.dotKey ?
          {...dot, recurrence: next.daily ? "repeat" as const : "once" as const} : dot),
      }) : current.steps;
      return { ...current, steps, dotPlans: plans.length ? plans : undefined };
    });
  }

  const freshPurchase = !value?.stageActions?.length && usesFreshPurchaseBaseline(value);
  const currentStage = value?.steps.find(step => step.key === materialTarget) ?? value?.steps[0];
  const procedure = value && workflowProcedures[value.category];
  const usesTemplate = value?.mode === "template";
  const usesMap = usesTemplate && value.basisVersion === "map-v1";
  const usesBoard = usesTemplate && !usesMap;
  const latestProcedure = usesTemplate ? procedures.find(item => item.id === value.templateId) : undefined;
  const boardProcedure = latestProcedure?.revision === value?.templateRevision ? latestProcedure : undefined;
  const usesPrior = value && (value.mode === "repeat" || value.mode === "adapt");
  const prior = usesPrior && source?.id === value.sourceCaseId ? source : null;
  const addedRequired = prior && procedure ? procedure.steps.filter(step =>
    step.requirement === "required" && !prior.steps.some(saved => saved.key === step.key)).length : 0;
  const suggestions = useMemo(() => sourceId ? [] : previousCases(cases, title, query, filter), [cases, title, query, filter, sourceId]);
  const modePicker = <div className="sw-composer-modes" role="group" aria-label="업무 시작 방식">
    {(Object.keys(modes) as ManualMode[]).map(mode => <button
      key={mode} type="button" disabled={editingRequest} aria-pressed={value?.mode === mode} aria-label={modes[mode][0]} onClick={() => chooseMode(mode)}>
      <strong>{modes[mode][0]}</strong><span>{modes[mode][1]}</span>
    </button>)}
  </div>;
  const startOptions = <>
    {(procedures.length > 0 || proceduresLoading || !!proceduresError || usesTemplate) && <div className="sw-composer-board">
      <label>{usesMap ? "등록 기본 절차" : "업무분장표 절차"}<select value={boardProcedure?.id ?? ""}
        disabled={editingRequest || proceduresLoading || !procedures.length} onChange={event => chooseProcedure(event.target.value)}>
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
    <PurchaseProcedurePicker mode="plan" steps={value?.steps ?? []} selectPhases={!freshPurchase} afterRegistration={usesBoard}
      capacity={value && !freshPurchase ? workflowStepLimit - value.steps.length : workflowStepLimit}
      locked={editingRequest || !!usesPrior && !prior} onApply={phases => {
        const apply=()=>onChange(current => purchasePlanForDraft(current, Number(date.slice(0, 4)), phases) ?? current);
        if(value?.stageActions?.length && usesFreshPurchaseBaseline(value))replacePlan("물품 구매·지출",apply);
        else apply();
      }} />
  </>;
  return <section className="sw-composer" aria-labelledby={group}>
    <div className="sw-composer-heading">
      <h4 id={group}>이 업무의 단계</h4>
      {value && <button type="button" className="sw-composer-simple" disabled={editingRequest} onClick={() =>
        replacePlan("단계 설정 해제", () => { resetSource(); onChange(null); })}>단계 설정 해제</button>}
    </div>
    {reset && <div className="sw-composer-confirm" role="alert" data-editor-pending>
      <p>‘{reset.label}’ 선택 시 작성한 단계와 점 업무 설정이 바뀝니다. 이전 업무를 바꾸면 여기서 고른 참고 자료와 수정본도 해제됩니다.</p>
      {!!value?.stageActions?.length && <p>사라지거나 교체되는 단계의 자료와 최신본 요청은 저장되지 않습니다.</p>}
      <div className="sw-composer-actions">
        <button type="button" autoFocus onClick={() => setReset(undefined)}>계속 편집</button>
        <button type="button" onClick={() => { reset.run(); setReset(undefined); }}>변경 확인</button>
      </div>
    </div>}
    <fieldset className="sw-composer-content" disabled={!!reset}>
    {usesMap && !boardProcedure && !proceduresLoading && <div className="sw-composer-retry">
      <p role="alert">{proceduresError || "지도 기본 절차가 변경되었습니다. 최신 절차를 불러와 이번 등록 내용을 확인해 주세요."}</p>
      {latestProcedure ? <button type="button" onClick={() => chooseProcedure(latestProcedure.id)}>최신 지도 기본 절차 불러오기</button>
        : <button type="button" onClick={onRefresh}>기본 절차 다시 조회</button>}
    </div>}
    {usesMap ? <details className="sw-composer-alternatives"><summary>다른 진행 방식 선택</summary>{modePicker}{startOptions}</details> : modePicker}
    {!value && !loading && !error && !!suggestions.length && <button type="button"
      onClick={()=>chooseMode("adapt")}>완료 사례로 다음 회차 만들기</button>}
    {!value && <p className="sw-composer-tip">{!loading && !error && suggestions.length
      ? `이전 업무 ${suggestions.length}건에서 단계와 자료를 가져올 수 있습니다.`
      : "단계 없이도 상위 업무에 연결할 수 있어요."}</p>}
    {!usesMap && !usesPrior && startOptions}
    {value && procedure && <>
      <div className="sw-composer-controls">
        <div className="sw-composer-fields">
          {usesTemplate || sourceId ? <div className="sw-composer-board-type"><span>업무 종류</span><strong>{workflowCategoryLabels[value.category]}</strong></div> :
          <label>업무 종류<select disabled={editingRequest} value={usesPrior ? filter : value.category}
            onChange={event => usesPrior ? setFilter(event.target.value) : chooseCategory(event.target.value as WorkflowCategory)}>
            {usesPrior && <option value="">모든 종류</option>}
            {Object.entries(workflowCategoryLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></label>}
          <label>보관 연도<input type="number" inputMode="numeric" min={1900} max={2200} required
            value={value.year || ""} onChange={event => {
              const year = event.target.valueAsNumber || 0;
              onChange(current => current && { ...current, year });
            }} /></label>
        </div>
        {usesPrior && <div className="sw-composer-source">
          {!sourceId ? <>
            <label>완료 업무 찾기<input type="search" value={query} placeholder="업무명·초성, 연도 또는 담당자"
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) { event.stopPropagation(); return; }
                if (event.key === "Enter") event.preventDefault();
              }}
              onChange={event => setQuery(event.target.value)} /></label>
            {loading ? <p role="status">이전 업무를 불러오는 중입니다.</p> : !error && <>
              <p role="status">{suggestions.length ? `완료 업무 ${suggestions.length}건${query.trim() ? " · 검색어 일치 우선" : title ? " · 같은 이름 우선" : ""}`
                : query || filter ? "일치하는 완료 업무가 없습니다." : "열람할 수 있는 완료 업무가 없습니다. 새로 설계할 수 있습니다."}</p>
              {!suggestions.length && (query || filter) && <button type="button" onClick={() => { setFilter(""); setQuery(""); }}>모든 완료 업무 보기</button>}
              <div className="sw-source-results">{suggestions.map(item =>
                <button type="button" key={item.id} onClick={() => chooseSource(item.id)}>
                  <strong>{item.title}</strong><span>{[item.year + "년", workflowCaseSection(item), dutyAssigneeLabel(item),
                    item.dueOn && "마감 " + item.dueOn, "회차 "+workflowIdLabel(item.id)].filter(Boolean).join(" · ")}</span>
                </button>)}</div>
            </>}
          </> : <div className="sw-composer-heading">
            <strong>{prior?.title || cases.find(item => item.id === sourceId)?.title}</strong>
            <button type="button" disabled={editingRequest} onClick={() => chooseSource("")}>다른 업무 찾기</button>
          </div>}
          {error && <div className="sw-composer-retry"><p role="alert">{error}</p><button onClick={onRefresh} type="button">사례 다시 불러오기</button></div>}
          {sourceError && <p className="sw-composer-error" role="alert">{sourceError}
            <button type="button" onClick={() => setRetry(n => n + 1)}>다시 조회</button></p>}
          {loadingSource && <p role="status">지난 진행 순서를 불러오고 있습니다.</p>}
        </div>}
      </div>
      <div className="sw-composer-body">
        {prior && <>
          {!title && <button type="button" onClick={() => onUseTitle(prior.title)}>이전 업무명 사용</button>}
          <section className="sw-composer-prior" aria-label="다음 회차 미리보기">
            <strong>다음 회차 만들기 · 아직 저장되지 않음</strong>
            <p>원본 {prior.title} · 회차 {workflowIdLabel(prior.id)} · {workflowCaseProcedureLabel(prior)}</p>
            <p>이번 마감 {period?.dueOn || "미정"} · {audience} · 단계 {value.steps.length}개 · 점 업무 {value.steps.reduce((n,s)=>n+(s.subtasks?.length ?? 0),0)}개 · 원본 참조 {references ?? 0}건</p>
            <p>이전 완료·승인·실지출·공유는 가져오지 않습니다. 담당과 날짜를 검토하고 필요한 자료만 골라 주세요.</p>
          </section>
          <details className="sw-composer-prior">
          <summary>{prior.year}년 · {dutyAssigneeLabel(prior)} · 이전 기록 비교</summary>
          <p>당시 적용 절차 · {workflowCaseProcedureLabel(prior)}</p>
          <p>{prior.year}년 · {prior.title} · 담당 {dutyAssigneeLabel(prior)}
            {prior.dueOn && <> · 마감 <time dateTime={prior.dueOn}>{prior.dueOn}</time></>}</p>
          <p>{workflowStoragePath(prior.category, prior.title, prior.year, workflowCaseSection(prior)).join(" / ")}</p>
          <ol>{prior.steps.map(step => <li key={step.key}>{step.title} · {workflowStatusLabels[step.status]}</li>)}</ol>
          </details>
        </>}
        {!!value.steps.length && <section className="sw-composer-steps" aria-label="진행 순서">
          <div className="sw-composer-heading"><h4>이번 업무 흐름</h4><span>{usesMap ? `지도 기본 절차 ${value.templateRevision}판 · 이번 등록에만 변경 적용` : usesBoard
            ? `${boardProcedure?.section ?? "업무분장표"} · ${value.templateRevision}판`
            : `현재 기본 절차 · ${workflowVersionLabel(procedure.version)}`}</span></div>
          {value.steps.length > workflowStepLimit && <p className="sw-composer-error" role="alert">
            현재 절차까지 포함하면 단계가 {workflowStepLimit}개를 넘습니다. ‘수정 후 사용’에서 불필요한 단계를 제외해 주세요.
          </p>}
          {!!addedRequired && <p className="sw-composer-tip">이전 업무에 없던 필수 단계 {addedRequired}개를 끝에 추가했습니다.</p>}
          <p className="sw-composer-tip">{prior && "완료 기록과 메모는 원본에 남습니다. "}단계를 선택한 뒤 아래 목록에서 펼쳐 점 업무와 자료를 설정하세요.</p>
          <div className="sw-step-route" role="group" aria-label="단계별 점 업무 바로가기">
            {value.steps.map((step, index) => <button type="button" key={step.key} data-stage-target={step.key}
              aria-current={currentStage?.key === step.key ? "step" : undefined} disabled={editingRequest}
              onClick={() => {
                const materials = picker.current?.querySelector<HTMLDetailsElement>("details.swr-browser");
                if (materials && !editingRequest) materials.open = false;
                setMaterialTarget(step.key);
                requestAnimationFrame(() => focusStage(step.key));
              }}>
              <strong>{index + 1}. {step.title || "새 단계"}</strong>
              <span>점 업무 {step.subtasks?.length ?? 0}개</span>
              {value.stageActions?.some(a=>a.stepKey===step.key)&&<span>자료·요청 {value.stageActions.filter(a=>a.stepKey===step.key).length}건</span>}
            </button>)}
          </div>
          <div ref={picker}>
            <ReceivedStagePicker services={received} title={title} category={value.category} steps={value.steps}
              target={materialTarget} select={setMaterialTarget} actions={value.stageActions ?? []} onEditing={setEditingRequest}
              change={stageActions=>onChange(current=>current && {...current,stageActions})} />
          </div>
          {prior && priorFiles(prior)}
          <ol ref={stages}>{value.steps.map((step, index) => {
            const canArrange = !usesBoard && value.mode !== "repeat";
            const standard = !canArrange || !usesMap && procedure.steps.some(item => item.key === step.key && item.requirement === "required");
            const editableTitle = canArrange && (!standard || !!purchasePhaseForStep(step) || renaming === step.key || !step.title.trim());
            const expanded = openStages.includes(step.key);
            const panel = group + "-stage-" + index;
            const stageTitle = step.title.trim() || "새 단계";
            const materials = value.stageActions?.filter(row => row.stepKey === step.key).length ?? 0;
            const invalidDates = invalidDotPeriod(value.dotPlans?.filter(plan => plan.stepKey === step.key), period);
            const invalid = !step.title.trim() || !validWorkflowStepPlan(step, false) || invalidDates ||
              value.dotPlans?.some(plan => plan.stepKey === step.key && plan.assigneeId &&
                (!plan.note.trim() || !people?.some(person => person.id === plan.assigneeId)));
            return <li key={step.key} data-stage-key={step.key}>
              <span className="sw-step-number" aria-hidden="true">{index + 1}</span>
              <button type="button" className="sw-stage-toggle" aria-controls={panel} aria-expanded={expanded}
                aria-label={`${index + 1}단계 ${expanded ? "접기" : "펼치기"} · ${stageTitle}`}
                aria-describedby={panel + "-info"} aria-current={currentStage?.key === step.key ? "step" : undefined}
                onClick={() => {
                  showStage(step.key, !expanded);
                  if (!expanded && !editingRequest) setMaterialTarget(step.key);
                }}>
                <span className="sw-composer-step-title" title={stageTitle}>{stageTitle}</span>
                <span id={panel + "-info"} className="sw-stage-info">
                  <span className="sw-composer-requirement" data-requirement={step.requirement}>{workflowRequirementLabels[step.requirement]}</span>
                  <span>점 업무 {step.subtasks?.length ?? 0}개</span>
                  <span>자료·요청 {materials}건</span>
                  {step.estimatedMinutes != null && <span>예상 {step.estimatedMinutes}분</span>}
                  {invalid && !expanded && <strong className="sw-composer-error">입력 확인</strong>}
                </span>
              </button>
              <div className="sw-stage-body" id={panel} hidden={!expanded} onInvalidCapture={event => {
                // Reveal all ancestors before the browser tries to focus the invalid field.
                event.currentTarget.hidden = false;
                showStage(step.key, true);
                event.currentTarget.querySelectorAll("details").forEach(detail => {
                  if (event.target instanceof Node && detail.contains(event.target)) detail.open = true;
                });
              }}>
                {canArrange && <div className="sw-composer-step-line">
                  {editableTitle && <label className="sw-composer-custom">단계 {index + 1}
                    <input value={step.title} maxLength={workflowStepTitleLimit} required onChange={event => setStep(step.key, { title: event.target.value })} />
                  </label>}
                  {!standard && <label className="sw-composer-custom">단계 기준<select value={step.requirement}
                      onChange={event => setStep(step.key, { requirement: event.target.value as WorkflowRequirement })}>
                      {Object.entries(workflowRequirementLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                    </select></label>}
                  <span className="sw-composer-order">
                    {standard && !editableTitle && <button type="button" aria-label={`${index + 1}단계 이름 수정`} onClick={() => {
                      setRenaming(step.key);
                      requestAnimationFrame(() => stages.current?.querySelector<HTMLInputElement>('[data-stage-key="' + CSS.escape(step.key) + '"] input')?.select());
                    }}>이름 수정</button>}
                    <button type="button" aria-label={`${index + 1}단계 위로 이동`} disabled={index === 0} onClick={event => moveStep(index,index-1,event.currentTarget)}>위로</button>
                    <button type="button" aria-label={`${index + 1}단계 아래로 이동`} disabled={index === value.steps.length-1} onClick={event => moveStep(index,index+1,event.currentTarget)}>아래로</button>
                  </span>
                  {!standard && <button type="button" disabled={editingRequest || usesMap && value.steps.length === 1} aria-label={`${step.title || "단계"} 제외`}
                    onClick={() => {
                      const remove = () => {
                        const next = value.steps[index + 1] ?? value.steps[index - 1];
                        onChange(current => current && withSteps(current, current.steps.filter(item => item.key !== step.key)));
                        showStage(step.key, false);
                        if (next) {
                          setMaterialTarget(next.key);
                          requestAnimationFrame(() => focusStage(next.key));
                        }
                      };
                      if (materials) replacePlan(step.title + " 제외", remove);
                      else remove();
                    }}>제외</button>}
                </div>}
                {step.hint && <p className="sw-composer-step-hint"><strong>담당자 안내</strong> {step.hint}</p>}
                <button type="button" className="swr-jump" disabled={editingRequest} aria-label={`${index+1}단계 받은 자료 찾기`} onClick={() => {
                  setMaterialTarget(step.key);
                  const browser = picker.current?.querySelector<HTMLDetailsElement>("details.swr-browser");
                  if (browser) browser.open = true;
                  requestAnimationFrame(() => {
                    const target = picker.current?.querySelector<HTMLElement>("select:enabled, input[type=search]:enabled")
                      ?? browser?.querySelector("summary");
                    target?.focus({ preventScroll: true });
                    target?.scrollIntoView({ block: "nearest" });
                  });
                }}>받은 자료 찾기{materials ? " · " + materials + "건 선택" : ""}</button>
                {invalidDates && <p role="alert">점 업무의 시작일과 마감일을 확인하세요. 회차 날짜는 띠 기간 안에서 순서대로 지정하세요.</p>}
                {step.subtasks?.length && !step.subtasks.some(dot => /^(batch|round)-/.test(dot.key)) ?
                  <p className="sw-dot-preview">{step.subtasks.map(dot => dot.title || "새 점 업무").join(" · ")}</p> : null}
                <WorkflowStagePlanFields step={step} index={index} dots dotExpenses={!usesBoard}
                  daily={dotKey => !!value.dotPlans?.some(plan => plan.stepKey === step.key && plan.dotKey === dotKey && plan.daily)}
                  batch={!usesBoard && people && <WorkflowDotBatch step={step} period={period} add={(dots, plans) => {
                    onChange(current => {
                      if (!current) return current;
                      const steps = current.steps.map(item => item.key === step.key ?
                        { ...item, subtasks: [...item.subtasks ?? [], ...dots] } : item);
                      return { ...current, steps, ...(plans.length && { dotPlans: [...current.dotPlans ?? [], ...plans] }) };
                    });
                  }} />}
                  dotSummary={dotKey => {
                    const plan = value.dotPlans?.find(plan => plan.stepKey === step.key && plan.dotKey === dotKey);
                    return plan ? dotDateSummary(plan) : "날짜 미정";
                  }}
                  dotSettings={people && (dotKey => <>
                    {canArrange && value.steps.length > 1 && <label className="sw-dot-destination">연결 단계
                      <select aria-label={`${index + 1}단계 ${step.subtasks?.find(dot => dot.key === dotKey)?.title} 연결 단계`}
                        value={step.key} onChange={event => moveDot(step.key, dotKey, event.target.value)}>
                        {value.steps.map((target, i) => <option key={target.key} value={target.key}
                          disabled={target !== step && ((target.subtasks?.length ?? 0) >= workflowStageSubtaskLimit ||
                            target.subtasks?.some(item => item.key === dotKey))}>
                          {i + 1}. {target.title || "새 단계"}
                        </option>)}
                      </select>
                    </label>}
                    {value.mode==="new" && !value.sourceCaseId && dotFile?.(step.key,dotKey,
                      (index+1)+"단계 점 업무 "+((step.subtasks?.findIndex(dot=>dot.key===dotKey) ?? -1)+1))}
                    <NewWorkflowDotPlan stepKey={step.key} dotKey={dotKey} period={period}
                    evidenceHint={step.subtasks?.find(dot=>dot.key===dotKey)?.evidenceHint}
                    value={value.dotPlans?.find(plan => plan.stepKey === step.key && plan.dotKey === dotKey)}
                    people={people} onChange={setDotPlan} /></>)}
                  onChange={usesBoard ? undefined : plan => setStep(step.key, plan)} />
              </div>
            </li>;
          })}</ol>
          {value.mode !== "repeat" && !usesBoard && <button type="button" disabled={value.steps.length >= workflowStepLimit} onClick={() => {
            const key = crypto.randomUUID();
            onChange(current => current && { ...current, steps: [...current.steps, { key, title: "", requirement: "optional" }] });
            showStage(key, true);
            if (!editingRequest) setMaterialTarget(key);
            requestAnimationFrame(() => stages.current?.querySelector<HTMLInputElement>('[data-stage-key="' + key + '"] input')?.focus());
          }}>단계 추가</button>}
        </section>}
        {prior && startOptions}
        {!!value.steps.length && <div className="sw-composer-path">
          <strong>저장 위치</strong>
          <p>{workflowStoragePath(value.category, title, value.year || Number(today.slice(0, 4)), boardProcedure?.section).join(" / ")}</p>
          <span>진행 자료 · 최종 증빙</span>
        </div>}
      </div>
    </>}
    </fieldset>
  </section>;
}

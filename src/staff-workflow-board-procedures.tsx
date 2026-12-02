import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { createStaffWorkflowProceduresApi } from "./staff-workflow-procedures-api";
import {
  validWorkflowStepPlan, workflowCategoryLabels, workflowRequirementLabels, workflowStepLimit, workflowStepTitleLimit,
  type WorkflowCategory, type WorkflowProcedureTemplate, type WorkflowRequirement, type WorkflowStepDefinition,
} from "./staff-workflow-model";
import { WorkflowStagePlanFields } from "./staff-workflow-stage-plan-fields";
import "./staff-workflow-board-procedures.css";

type BoardProcedureApi = Pick<ReturnType<typeof createStaffWorkflowProceduresApi>, "list" | "save">;
type Domain = { id: string; title: string };
type Draft = { expectedRevision: number; category: WorkflowCategory; steps: WorkflowStepDefinition[] };
type Props = {
  domains: readonly Domain[];
  api: BoardProcedureApi;
  onSaved?: (template: WorkflowProcedureTemplate) => void;
  onPendingChange?: (pending: boolean) => void;
};

function cleanSteps(steps: WorkflowStepDefinition[]) {
  return steps.map(({ key, title, requirement, hint, estimatedMinutes, subtasks }) => {
    const guide = hint?.trim();
    return { key, title: title.trim(), requirement, ...(guide ? { hint: guide } : {}),
      ...(estimatedMinutes !== undefined ? { estimatedMinutes } : {}),
      ...(subtasks !== undefined ? { subtasks: subtasks.map(child => ({ key: child.key, title: child.title.trim(),
        important: child.important, done: false, ...(child.evidenceHint !== undefined ? { evidenceHint: child.evidenceHint.trim() } : {}) })) } : {}),
    };
  });
}

function comparableSteps(steps: WorkflowStepDefinition[]) {
  return JSON.stringify(cleanSteps(steps).map(({ estimatedMinutes, subtasks, ...definition }) => ({
    ...definition, estimatedMinutes: estimatedMinutes ?? null, subtasks: subtasks ?? [],
  })));
}

export function StaffWorkflowBoardProcedures({ domains, api, onSaved, onPendingChange }: Props) {
  const heading = useId();
  const [templates, setTemplates] = useState<WorkflowProcedureTemplate[]>([]);
  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [notice, setNotice] = useState("");
  const submitting = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    onPendingChange?.(!!draft || saving);
  }, [draft, saving, onPendingChange]);
  const areaSelected = !!selected;
  useEffect(() => {
    if (!areaSelected) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    setReadError("");
    void api.list().then(rows => {
      if (active) setTemplates(rows);
    }).catch(error => {
      if (active) setReadError(error instanceof Error ? error.message : "공유 절차를 불러오지 못했습니다.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [api, revision, areaSelected]);

  const domain = domains.find(item => item.id === selected);
  const saved = templates.find(template => template.domainKey === selected);
  const form = draft ?? { expectedRevision: saved?.revision ?? 0, category: saved?.category ?? "general", steps: saved?.steps ?? [] };
  const stale = !!draft && draft.expectedRevision !== (saved?.revision ?? 0);
  const locked = loading || saving || !!readError || stale;
  const valid = !!domain && domain.title.trim().length > 0 && domain.title.trim().length <= 100
    && form.steps.length > 0 && form.steps.length <= workflowStepLimit
    && form.steps.every(step => step.title.trim() && step.title.trim().length <= workflowStepTitleLimit
      && (step.hint?.length ?? 0) <= 500 && validWorkflowStepPlan(step, false));
  const changed = !!draft || !!(domain && saved && saved.section !== domain.title.trim());

  function edit(next: Partial<Draft>) {
    setDraft({ ...form, ...next });
    setNotice("");
    setWriteError("");
  }
  function editStep(key: string, change: Partial<WorkflowStepDefinition>) {
    edit({ steps: form.steps.map(step => step.key === key ? { ...step, ...change } : step) });
  }
  function moveStep(index: number, offset: -1 | 1) {
    const steps = [...form.steps];
    [steps[index], steps[index + offset]] = [steps[index + offset], steps[index]];
    edit({ steps });
  }
  function cancel() {
    setDraft(null);
    if (!domain) setSelected("");
    setNotice("");
    setWriteError("");
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!domain || locked || !valid || !changed || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setNotice("");
    setWriteError("");
    const command = { domainKey: domain.id, section: domain.title.trim(), category: form.category,
      expectedRevision: form.expectedRevision, steps: cleanSteps(form.steps) };
    function confirmed(result: WorkflowProcedureTemplate) {
      setTemplates(rows => [...rows.filter(item => item.domainKey !== result.domainKey), result]);
      setDraft(null);
      setNotice(result.section + " 공유 절차 " + result.revision + "판을 저장했습니다.");
      onSaved?.(result);
    }
    try {
      const result = await api.save(command);
      if (mounted.current) confirmed(result);
    } catch (error) {
      if (!mounted.current) return;
      try {
        const rows = await api.list();
        if (!mounted.current) return;
        setTemplates(rows);
        const latest = rows.find(template => template.domainKey === command.domainKey);
        if (latest && latest.revision === command.expectedRevision + 1 && latest.section === command.section &&
            latest.category === command.category && comparableSteps(latest.steps) === comparableSteps(command.steps)) {
          confirmed(latest);
          return;
        }
      } catch (problem) {
        if (!mounted.current) return;
        setReadError(problem instanceof Error ? problem.message : "공유 절차를 불러오지 못했습니다.");
      }
      setWriteError(error instanceof Error ? error.message : "공유 절차 저장 결과를 확인하지 못했습니다.");
    } finally {
      submitting.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return <section className="board-procedures" aria-labelledby={heading}>
    <header><h3 id={heading}>업무 영역별 공유 절차</h3>
      <p>저장된 업무 영역에 진행 순서와 담당자 안내를 연결합니다. 저장한 절차는 직원이 새 업무를 시작할 때 사용합니다.</p>
    </header>
    <div className="board-procedures-pick">
      <label>업무 영역<select value={selected} disabled={saving || !!draft || !domains.length}
        onChange={event => { setSelected(event.target.value); setWriteError(""); setNotice(""); }}>
        <option value="">영역 선택</option>
        {domains.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      {domain && !loading && !readError && <span>{saved ? "현재 " + saved.revision + "판" : "등록된 공유 절차 없음"}</span>}
    </div>
    {!domains.length && <p>업무분장표에 업무 영역을 추가하고 저장하면 선택할 수 있습니다.</p>}
    {loading && <p role="status">공유 절차를 불러오는 중입니다.</p>}
    {readError && <div className="board-procedures-actions"><p role="alert">{readError}</p>
      <button type="button" disabled={loading || saving} onClick={() => setRevision(n => n + 1)}>다시 조회</button></div>}
    {!domain && draft && <div className="board-procedures-actions"><p role="alert">분장표에서 선택한 영역이 제거됐습니다.</p>
      <button type="button" disabled={saving} onClick={cancel}>입력 취소</button></div>}
    {domain && (!readError || draft) && <form onSubmit={save} aria-label={domain.title + " 공유 절차 편집"}>
      <fieldset disabled={locked}>
        <legend>{domain.title} 절차</legend>
        <label>업무 종류<select value={form.category} onChange={event => edit({ category: event.target.value as WorkflowCategory })}>
          {Object.entries(workflowCategoryLabels).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
        </select></label>
        <ol className="board-procedures-steps">
          {form.steps.map((step, index) => <li key={step.key}>
            <div className="board-procedures-step-fields">
              <label>{index + 1}단계 이름<input required maxLength={workflowStepTitleLimit} value={step.title}
                onChange={event => editStep(step.key, { title: event.target.value })} /></label>
              <label>단계 기준<select aria-label={index + 1 + "단계 기준"} value={step.requirement}
                onChange={event => editStep(step.key, { requirement: event.target.value as WorkflowRequirement })}>
                {Object.entries(workflowRequirementLabels).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
              </select></label>
            </div>
            <label>담당자 안내 (선택)<textarea rows={2} maxLength={500} aria-label={index + 1 + "단계 담당자 안내"} value={step.hint ?? ""}
              onChange={event => editStep(step.key, { hint: event.target.value })} /></label>
            <WorkflowStagePlanFields step={step} index={index} onChange={plan => editStep(step.key, plan)} />
            <div className="board-procedures-actions">
              <button type="button" disabled={!index} aria-label={index + 1 + "단계 위로"} onClick={() => moveStep(index, -1)}>위로</button>
              <button type="button" disabled={index === form.steps.length - 1} aria-label={index + 1 + "단계 아래로"} onClick={() => moveStep(index, 1)}>아래로</button>
              <button type="button" aria-label={index + 1 + "단계 삭제"} onClick={() => edit({ steps: form.steps.filter(item => item.key !== step.key) })}>삭제</button>
            </div>
          </li>)}
        </ol>
        <button type="button" disabled={form.steps.length >= workflowStepLimit}
          onClick={() => edit({ steps: [...form.steps, { key: crypto.randomUUID(), title: "", requirement: "required" }] })}>단계 추가</button>
      </fieldset>
      {stale && <p role="alert">저장된 절차의 판이 바뀌었습니다. 최신 저장본을 다시 열어 변경 내용을 확인하세요.</p>}
      {!stale && saved && saved.section !== domain.title.trim() && <p>공유 절차를 저장하면 분장표의 새 영역 이름이 반영됩니다.</p>}
      {writeError && <p role="alert">{writeError}</p>}
      <div className="board-procedures-actions">
        <button className="board-procedures-save" type="submit" disabled={!valid || !changed || locked}>{saving ? "저장 중…" : "공유 절차 저장"}</button>
        {draft && <button type="button" disabled={saving} onClick={cancel}>{stale ? "입력 취소하고 최신 저장본 열기" : "변경 취소"}</button>}
      </div>
    </form>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

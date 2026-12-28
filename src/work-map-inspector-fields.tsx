import { useEffect, useRef, useState, type FormEvent } from "react";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { WorkflowMapNode, WorkflowMapCase } from "./staff-workflow-map";
import { workflowStepTitleLimit, workflowDotRecurrenceLabels, workflowRequirementLabels, workflowStepEstimateLimit, type WorkflowDotSettings, type WorkflowRequirement, type WorkflowStep } from "./staff-workflow-model";
import type { MapPlanEdit } from "./work-map-rename";
import { WorkflowDotSettingsFields } from "./workflow-dot-settings-fields";

type Fields = WorkflowDotSettings & { title: string; minutes: string; requirement: WorkflowRequirement; important: boolean; evidenceHint: string };
type Save = (node: WorkflowMapNode, title: string, plan?: MapPlanEdit) => Promise<void>;

export function WorkMapInspectorFields({ node, revision, limit, locked, get, refresh, save, readOnly }: {
  readOnly?: boolean;
  node: WorkflowMapNode; revision?: number; limit: number; locked: boolean;
  get: ReturnType<typeof createStaffWorkflowApi>["get"]; refresh: () => void; save: Save;
}) {
  const [read, setRead] = useState<{revision?: number; step?: WorkflowStep; error?: string}>();
  const [retry, setRetry] = useState(0);
  const [draft, setDraft] = useState<{values: Fields; revision?: number; save: Save}>();
  const [error, setError] = useState("");
  const saving = useRef(false);
  const composing = useRef(false);
  const { stepKey, dutyId } = node;
  useEffect(() => {
    if (!stepKey) return;
    let current = true;
    void get(dutyId).then(details => {
      if (!current) return;
      const step = details.case.steps.find(item => item.key === stepKey);
      if (details.case.revision !== revision || !step) throw new Error("단계 정보가 변경되었습니다. 지도를 새로고침해 주세요.");
      setRead({revision, step});
    }).catch((cause: unknown) => {
      if (current) setRead({revision, error: cause instanceof Error ? cause.message : "단계 정보를 불러오지 못했습니다."});
    });
    return () => { current = false; };
  }, [get, dutyId, stepKey, revision, retry]);
  const source = read && read.revision === revision ? read : undefined;
  const step = source?.step;
  const dot = node.dotKey ? step?.subtasks?.find(item => item.key === node.dotKey) : undefined;
  const initial: Fields = { title: node.title, requirement: step?.requirement ?? "optional",
    minutes: step?.estimatedMinutes?.toString() ?? "", important: !!dot?.important, color: dot?.color, recurrence: dot?.recurrence, evidenceHint: dot?.evidenceHint ?? "" };
  const values = draft?.values ?? initial;
  const stale = !!draft && draft.revision !== revision;
  const dirty = !!draft && (Object.keys(initial) as (keyof Fields)[]).some(key => values[key] !== initial[key]);
  const approvedSkip = step?.status === "skipped" && step.requirement === "required";
  const disabled = locked || stale || !!stepKey && (!step || !!node.dotKey && !dot || approvedSkip);
  function change(values: Fields) {
    setDraft(previous => ({ values, revision: previous ? previous.revision : revision, save: previous?.save ?? save }));
    setError("");
  }
  function cancel() { setDraft(undefined); setError(""); }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft || disabled || !dirty || saving.current || composing.current || !values.title.trim()) return;
    const plan: MapPlanEdit | undefined = step && (dot
      ? {kind:"dot", important:values.important, evidenceHint:values.evidenceHint, color:values.color, recurrence:values.recurrence}
      : {kind:"stage", requirement:values.requirement, estimatedMinutes:values.minutes ? Number(values.minutes) : null});
    saving.current = true;
    setError("");
    try { await draft.save(node, values.title, plan); cancel(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "업무 정보를 저장하지 못했습니다."); }
    finally { saving.current = false; }
  }
  if (readOnly) return <>
    <h3>{node.title}</h3>
    {node.important && <strong>중요 점 업무</strong>}
    {dot && <p>업무 구분 · {workflowDotRecurrenceLabels[dot.recurrence ?? "once"]}</p>}
    {dot?.evidenceHint && <p className="work-map-dot-hint"><strong>필요한 증빙</strong> {dot.evidenceHint}</p>}
    {source?.error && <p role="status">{source.error}</p>}
  </>;
  return <form className="work-map-inspector-fields" data-map-unsaved={dirty || undefined} aria-label="선택 업무 정보 수정" onSubmit={submit}
    onCompositionStart={() => {composing.current = true;}} onCompositionEnd={() => {composing.current = false;}}
    onKeyDown={event => {
      if ((event.key === "Enter" || event.key === "Escape") && (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
        event.stopPropagation(); return;
      }
      if (event.key === "Escape" && draft && !saving.current && !event.currentTarget.closest(".work-map-dot-dialog")) {event.preventDefault(); event.stopPropagation(); cancel();}
    }}>
    <label>업무 이름{node.kind === "dot"
      ? <textarea rows={2} value={values.title} required maxLength={limit} disabled={disabled}
          onKeyDown={event => {
            if (event.key !== "Enter" || composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault(); event.currentTarget.form?.requestSubmit();
          }}
          onChange={event => change({...values, title:event.target.value.replace(/[\r\n]+/g," ")})} />
      : <input value={values.title} required maxLength={limit} disabled={disabled}
          onChange={event => change({...values, title:event.target.value})} />}</label>
    {step && !node.dotKey && <div className="work-map-stage-fields">
      <label>필수 여부<select value={values.requirement} disabled={disabled || step.status === "skipped" || step.status === "not_applicable"}
        onChange={event => change({...values, requirement:event.target.value as WorkflowRequirement})}>
        {Object.entries(workflowRequirementLabels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>소요 시간(분)<input type="number" min={1} max={workflowStepEstimateLimit} step={1} value={values.minutes}
        placeholder="미지정" disabled={disabled} onChange={event => change({...values, minutes:event.target.value})} /></label>
    </div>}
    {dot && <><WorkflowDotSettingsFields value={values} disabled={disabled} onChange={patch => change({ ...values, ...patch })} />
      <label>필요한 증빙<input value={values.evidenceHint} maxLength={workflowStepTitleLimit} disabled={disabled}
      placeholder="서명부, 지출결의서 등" onChange={event => change({...values, evidenceHint:event.target.value})} /></label>
      <label className="work-map-important"><input type="checkbox" checked={values.important} disabled={disabled}
        onChange={event => change({...values, important:event.target.checked})} />중요 점 업무</label></>}
    {dirty && (node.recurring || node.repeat || node.kind === "occurrence") && <small>원본 업무와 모든 회차에 적용됩니다.</small>}
    {source?.error && <div role="alert">{source.error}
      <button type="button" onClick={() => {refresh(); setRetry(count => count + 1);}}>다시 조회</button></div>}
    {stale && <small role="alert">업무 정보가 변경되었습니다. 취소를 눌러 최신 정보를 확인하세요.</small>}
    {(dirty || stale) && <div className="work-map-actions">
      <button type="submit" disabled={disabled || !values.title.trim()}>변경 저장</button>
      <button type="button" disabled={locked} onClick={cancel}>취소</button></div>}
    {error && <small role="alert">{error}</small>}
  </form>;
}

export function MapExpenditureField({ entry, locked, save }: {
  entry: WorkflowMapCase; locked: boolean; save: (value: boolean | null) => Promise<void>;
}) {
  const [error, setError] = useState("");
  const sending = useRef(false);
  useEffect(() => { setError(""); }, [entry.revision]);
  if (!entry.canEdit || entry.status !== "open" || entry.purchaseLinked) {
    return entry.expenditure == null ? "미지정" : entry.expenditure ? "지출 있음" : "지출 없음";
  }
  return <><select aria-label="지출 구분" value={entry.expenditure == null ? "" : String(entry.expenditure)}
    disabled={locked} onChange={async event => {
      if (locked || sending.current) return;
      const value = event.currentTarget.value;
      sending.current = true; setError("");
      try { await save(value === "" ? null : value === "true"); }
      catch (cause) { setError(cause instanceof Error ? cause.message : "지출 구분을 저장하지 못했습니다."); }
      finally { sending.current = false; }
    }}><option value="">미지정</option><option value="true">지출 있음</option><option value="false">지출 없음</option></select>
    {error && <small role="alert">{error}</small>}</>;
}

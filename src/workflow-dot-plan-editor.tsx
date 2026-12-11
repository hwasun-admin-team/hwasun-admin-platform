import { useRequestEvidence } from "./use-request-evidence";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { useEffect, useRef, useState } from "react";
import { opsDate } from "./operations-model";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { parseWorkflowDotExpense } from "./staff-workflow-dot-expense";
import { WorkflowDotExpenseFields, workflowDotExpenseDraft } from "./workflow-dot-expense-fields";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow } from "./staff-workflow-flow";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { dotDates, dotDateValues, DotPlanDates, validDotDates } from "./workflow-dot-plan-dates";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";
import "./workflow-dot-assignment.css";

export type DotPlanApi = ReturnType<typeof createStaffWorkflowApi>["dotPlans"];
export type DotPlanTarget = { caseId: string; stepKey: string; dotKey: string; title: string; occurrenceOn: string | null; chooseOccurrence?: boolean };
type Recipient = WorkflowFlow["recipients"][number];
type EditorProps = {
  api: DotPlanApi; target: DotPlanTarget; primaryId: string; actorId: string; files: StaffWorkflowFile[]; filesReady: boolean;
  loadPeople: () => Promise<Recipient[]>; onClose: () => void; onSaved: () => void;
};
export const dotPlanError = (error: unknown) => error instanceof Error ? error.message : "점 업무를 처리하지 못했습니다. 다시 시도해 주세요.";

export function DotPlanEditor(props: EditorProps) {
  const { api, target, primaryId, actorId, loadPeople } = props;
  const [plan, setPlan] = useState<WorkflowDotPlan | null>(), [error, setError] = useState("");
  const [people, setPeople] = useState<Recipient[]>(), [directoryError, setDirectoryError] = useState("");
  const [version, setVersion] = useState(0), [directoryVersion, setDirectoryVersion] = useState(0);
  const [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false);
  const [occurrence, setOccurrence] = useState(target.occurrenceOn), [dateInput, setDateInput] = useState(target.occurrenceOn ?? "");
  const [switchTo, setSwitchTo] = useState<{ day: string | null }>();
  const anchoredTarget = { ...target, occurrenceOn: occurrence };
  function switchOccurrence(day: string | null) {
    setSwitchTo(undefined); setDirty(false); setPlan(undefined); setDateInput(day ?? ""); setOccurrence(day);
  }
  function selectOccurrence(day: string | null) {
    if (day !== occurrence) {
      if (dirty) setSwitchTo({ day });
      else switchOccurrence(day);
    }
  }
  useEffect(() => {
    let active = true;
    setPlan(undefined); setError("");
    void api.byCase(target.caseId).then(rows => {
      if (active) setPlan(rows.find(row => row.dotKey === target.dotKey && row.stepKey === target.stepKey && row.occurrenceOn === occurrence) ?? null);
    }).catch(e => { if (active) setError(dotPlanError(e)); });
    return () => { active = false; };
  }, [api, target.caseId, target.dotKey, target.stepKey, occurrence, version]);
  useEffect(() => {
    let active = true;
    setDirectoryError("");
    void loadPeople().then(rows => {
      if (active) setPeople(rows.filter(row => row.id !== primaryId && row.id !== actorId));
    }).catch(e => { if (active) setDirectoryError(dotPlanError(e)); });
    return () => { active = false; };
  }, [loadPeople, primaryId, actorId, directoryVersion]);
  return <CalendarDrawerShell centered title="점 업무 일정·협조" blocked={busy} onClose={props.onClose}>
    <div className="workflow-dot-assignment">
      <p><strong>{target.title}</strong>{occurrence && " · " + occurrence + " 회차"}</p>
      {target.chooseOccurrence && !target.occurrenceOn && <details><summary>{occurrence ? "반복 회차 변경" : "기본 계획 · 반복 회차 선택"}</summary>
        <fieldset disabled={busy}>
          <label>반복 회차 날짜<input type="date" value={dateInput} onChange={e => setDateInput(e.target.value)} /></label>
          <div className="workflow-controls">
            <button type="button" disabled={!opsDate(dateInput) || dateInput === occurrence} onClick={() => selectOccurrence(dateInput)}>이 회차 열기</button>
            {occurrence && <button type="button" onClick={() => selectOccurrence(null)}>기본 계획 열기</button>}
          </div>
          {switchTo && <div><p>현재 입력을 취소하고 다른 회차를 열까요?</p>
            <button type="button" onClick={() => setSwitchTo(undefined)}>계속 편집</button>
            <button type="button" onClick={() => switchOccurrence(switchTo.day)}>입력 취소하고 열기</button></div>}
        </fieldset>
      </details>}
      {error ? <p role="alert">{error} <button type="button" onClick={() => setVersion(n => n + 1)}>다시 조회</button></p>
        : plan === undefined ? <p role="status">점 업무 일정을 확인하고 있습니다.</p>
        : <DotPlanForm {...props} target={anchoredTarget} onDirty={() => setDirty(true)} onReload={() => { setDirty(false); setVersion(n => n + 1); }} plan={plan} people={people ?? []} busy={busy} onBusy={setBusy} />}
      {directoryError && <p role="alert">협조자 목록을 불러오지 못했습니다. <button type="button"
        onClick={() => setDirectoryVersion(n => n + 1)}>담당자 다시 조회</button></p>}
    </div>
  </CalendarDrawerShell>;
}

function DotPlanForm({ api, target, plan, files, filesReady, people, busy, onBusy, onClose, onSaved, onDirty, onReload }: EditorProps & {
  plan: WorkflowDotPlan | null; people: Recipient[]; busy: boolean; onBusy: (v: boolean) => void; onDirty: () => void; onReload: () => void;
}) {
  const [dates, setDates] = useState(() => dotDates(plan));
  const initialOverride = plan?.expenseOverride ?? null;
  const [expenseMode, setExpenseMode] = useState(initialOverride === null ? "inherit" : initialOverride === false ? "none" : "expense");
  const [expenseDraft, setExpenseDraft] = useState(() => workflowDotExpenseDraft(initialOverride || plan?.expense));
  const expenseOverride = expenseMode === "expense" ? parseWorkflowDotExpense(expenseDraft) : expenseMode === "none" ? false : null;
  const expenseChanged = !!target.occurrenceOn && JSON.stringify(expenseOverride) !== JSON.stringify(initialOverride);
  const [assignee, setAssignee] = useState(plan?.assigneeId ?? ""), [note, setNote] = useState(plan?.note ?? "");
  const [shared, setShared] = useState<string[]>(() => plan?.sharedFiles.map(file => file.id) ?? []);
  const [error, setError] = useState(""), [confirmCancel, setConfirmCancel] = useState(false);
  const lock = useRef(false);
  const originals = files.filter(file => file.kind === "material" && !file.originalFileId && file.stepKey === target.stepKey && file.dotKey === target.dotKey);
  const access = useRequestEvidence(originals, assignee, api.access);
  const sharedFileIds = access.eligible.filter(file => shared.includes(file.id)).map(file => file.id);
  const checkingSelection = shared.length > 0 && (!filesReady || access.checking || access.failed);
  const canSave = !checkingSelection && validDotDates(dates) && (!assignee || !!note.trim()) &&
    expenseOverride !== undefined && !confirmCancel && (!plan || plan.canManage);
  async function submit(cancel: boolean) {
    if (lock.current || busy || (!cancel && !canSave) || (plan && !plan.canManage)) return;
    lock.current = true; onBusy(true); setError("");
    try {
      if (cancel && plan) await api.cancel(plan);
      else await api.save({ caseId: target.caseId, stepKey: target.stepKey, dotKey: target.dotKey, occurrenceOn: target.occurrenceOn,
        expectedRevision: plan?.revision ?? 0, ...dotDateValues(dates), assigneeId: assignee || null,
        note: assignee ? note.trim() : "", sharedFileIds: assignee ? sharedFileIds : [],
        ...(expenseChanged && { expenseOverride }) });
      window.dispatchEvent(new Event(dotAssignmentChanged));
      onSaved(); onClose();
    } catch (e) { setError(dotPlanError(e)); }
    finally { lock.current = false; onBusy(false); }
  }
  const signature = JSON.stringify([dates, assignee, note, shared, expenseMode, expenseMode === "expense" && expenseDraft]);
  const initial = useRef(signature);
  useCalendarDrawerDraft({ dirty: initial.current !== signature, busy, label: "일정·협조 저장", canSave,
    save: () => submit(false) });
  return <form onChange={onDirty} onSubmit={e => { e.preventDefault(); void submit(false); }}>
    <fieldset disabled={busy || !!plan && !plan.canManage}>
      <DotPlanDates dates={dates} change={setDates} cooperation={!!assignee} />
      {target.occurrenceOn && <>
        <label>이번 회차 지출<select value={expenseMode} onChange={e => setExpenseMode(e.currentTarget.value)}>
          <option value="inherit">점 업무 기본 지출 따름</option>
          <option value="none">지출 없음</option>
          <option value="expense">지출 있음</option>
        </select></label>
        {expenseMode === "expense" && <WorkflowDotExpenseFields value={expenseDraft} onChange={setExpenseDraft} />}
      </>}
      <label>협조 담당자<select value={assignee} onChange={e => {
        const next = e.target.value; setAssignee(next); setConfirmCancel(false);
        setShared([]);
      }}>
        <option value="">지정 안 함</option>
        {plan?.assigneeId && !people.some(p => p.id === plan.assigneeId) && <option value={plan.assigneeId}>{plan.assigneeName}</option>}
        {people.map(person => <option key={person.id} value={person.id}>{person.name}{person.team && " · " + person.team}</option>)}
      </select></label>
      {assignee && <><label>협조 요청 내용<textarea rows={3} maxLength={2000} required value={note}
        onChange={e => setNote(e.target.value)} /></label>
        {filesReady && originals.length > 0 && <details><summary>협조자에게 제공할 자료 · {sharedFileIds.length}개</summary>
          <small>담당자에게 공개한 자료를 선택하세요. 다른 원본은 자료함에서 공개 범위를 변경할 수 있습니다.</small>
          {access.checking && <small role="status">공개 범위 확인 중</small>}
          {access.failed && <p role="alert">일부 자료의 열람 범위를 확인하지 못했습니다. <button type="button" onClick={access.retry}>다시 확인</button></p>}
          {access.eligible.map(file => <label className="workflow-dot-file-check" key={file.id}><input type="checkbox" checked={shared.includes(file.id)}
            onChange={e => setShared(values => e.target.checked ? [...values, file.id] : values.filter(id => id !== file.id))} />{file.name}</label>)}
        </details>}</>}
      {plan?.assigneeId && !confirmCancel && <button type="button" onClick={() => setConfirmCancel(true)}>협조 배정 취소</button>}
      {confirmCancel && <div><p>이 점 업무의 협조 배정을 취소할까요? 저장된 일정은 유지됩니다.</p>
        <button type="button" onClick={() => setConfirmCancel(false)}>계속 배정</button>
        <button type="button" onClick={() => void submit(true)}>배정 취소 확인</button></div>}
      {error && <p role="alert">{error} <button type="button" onClick={onReload}>최신 저장값 다시 열기</button></p>}
      <div className="workflow-controls"><button type="button" onClick={onClose}>취소</button>
        <button className="workflow-primary" type="submit" disabled={!canSave}>일정·협조 저장</button></div>
    </fieldset>
  </form>;
}

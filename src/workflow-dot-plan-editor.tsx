import { materialByOwner, materialPerDay, needsNewMaterial } from "./duty-material-reminder";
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
import { dotDates, dotDateValues, dotDateSummary, DotPlanDates, validDotDates } from "./workflow-dot-plan-dates";
import { dailyDotRange, firstDotDay, invalidDotPeriod, roundGroup, type DotPeriod } from "./workflow-dot-rounds";
import { WorkflowDailyChecks } from "./workflow-dot-daily";
import { dotAssignmentHold, dotCancelQuestion } from "./workflow-dot-assignment-guard";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";
import "./workflow-dot-assignment.css";

export type DotPlanApi = ReturnType<typeof createStaffWorkflowApi>["dotPlans"];
export type DotPlanTarget = { evidenceHint?: string; caseId: string; stepKey: string; dotKey: string; title: string; occurrenceOn: string | null; chooseOccurrence?: boolean; completed?: boolean };
type Recipient = WorkflowFlow["recipients"][number];
export type EditorProps = {
  period?: DotPeriod;
  embedded?: boolean; onPending?: (value: boolean) => void; onCancel?: () => void;
  api: DotPlanApi; target: DotPlanTarget; primaryId: string; actorId: string; files: StaffWorkflowFile[]; filesReady: boolean;
  loadPeople: () => Promise<Recipient[]>; onClose: () => void; onSaved: () => void;
};
export const dotPlanError = (error: unknown) => error instanceof Error ? error.message : "점 업무를 처리하지 못했습니다. 다시 시도해 주세요.";

export function DotPlanEditor(props: EditorProps) {
  const { api, target, primaryId, actorId, loadPeople } = props;
  const [plan, setPlan] = useState<WorkflowDotPlan | null>(), [error, setError] = useState("");
  const [siblings, setSiblings] = useState<WorkflowDotPlan[]>([]);
  const [occurrences, setOccurrences] = useState<WorkflowDotPlan[]>([]);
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
      if (!active) return;
      const group = roundGroup(target.dotKey);
      setOccurrences(rows.filter(row => row.stepKey === target.stepKey && row.dotKey === target.dotKey && row.occurrenceOn));
      setSiblings(group ? rows.filter(row => !row.occurrenceOn && row.dotKey !== target.dotKey &&
        row.stepKey === target.stepKey && roundGroup(row.dotKey) === group) : []);
      setPlan(rows.find(row => row.dotKey === target.dotKey && row.stepKey === target.stepKey && row.occurrenceOn === occurrence) ?? null);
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
  const dailyRows = occurrences.filter(row => row.daily);
  const body = <div className="workflow-dot-assignment">
      <p><strong>{target.title}</strong>{occurrence && " · " + occurrence + " 회차"}</p>
      {target.chooseOccurrence && !target.occurrenceOn && !dailyRows.length && <details><summary>{occurrence ? "반복 회차 변경" : "기본 계획 · 반복 회차 선택"}</summary>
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
        : dailyRows.length && !occurrence ? <>
          <WorkflowDailyChecks rows={dailyRows} />
          <p>매일 반복 중입니다. 진행 타임라인에서 날짜별로 완료하거나 취소할 수 있어요.</p>
          <button type="button" onClick={props.onCancel ?? props.onClose}>닫기</button>
        </> : <DotPlanForm {...props} hasOccurrences={!!occurrences.length} target={anchoredTarget} onDirty={() => setDirty(true)} onReload={() => { setDirty(false); setVersion(n => n + 1); }} plan={plan} siblings={siblings} people={people ?? []} busy={busy} onBusy={active => { setBusy(active); props.onPending?.(active); }} />}
      {directoryError && <p role="alert">협조자 목록을 불러오지 못했습니다. <button type="button"
        onClick={() => setDirectoryVersion(n => n + 1)}>담당자 다시 조회</button></p>}
    </div>;
  return props.embedded ? body : <CalendarDrawerShell centered title="점 업무 일정·협조" blocked={busy} onClose={props.onClose}>
    {body}
  </CalendarDrawerShell>;
}

function DotPlanForm({ api, target, plan, period, siblings, hasOccurrences, files, filesReady, people, busy, onBusy, onClose, onCancel, onSaved, onDirty, onReload }: EditorProps & {
  hasOccurrences: boolean;
  siblings: WorkflowDotPlan[];
  plan: WorkflowDotPlan | null; people: Recipient[]; busy: boolean; onBusy: (v: boolean) => void; onDirty: () => void; onReload: () => void;
}) {
  const [dates, setDates] = useState(() => dotDates(plan));
  const [confirmed, setConfirmed] = useState("");
  const initialOverride = plan?.expenseOverride ?? null;
  const [expenseMode, setExpenseMode] = useState(initialOverride === null ? "inherit" : initialOverride === false ? "none" : "expense");
  const [expenseDraft, setExpenseDraft] = useState(() => workflowDotExpenseDraft(initialOverride || undefined));
  const expenseOverride = expenseMode === "expense" ? expenseDraft.invalidAmount ? undefined : parseWorkflowDotExpense(expenseDraft)
    : expenseMode === "none" ? false : null;
  const expenseChanged = !!target.occurrenceOn && JSON.stringify(expenseOverride) !== JSON.stringify(initialOverride);
  const [assignee, setAssignee] = useState(plan?.assigneeId ?? ""), [note, setNote] = useState(plan?.note ?? "");
  const [shared, setShared] = useState<string[]>(() => plan?.sharedFiles.map(file => file.id) ?? []);
  const [error, setError] = useState(""), [confirmCancel, setConfirmCancel] = useState(false);
  const lock = useRef(false);
  const originals = files.filter(file => file.kind === "material" && !file.originalFileId && file.stepKey === target.stepKey && file.dotKey === target.dotKey);
  const access = useRequestEvidence(originals, assignee, api.access);
  const sharedFileIds = access.eligible.filter(file => shared.includes(file.id)).map(file => file.id);
  const checkingSelection = shared.length > 0 && (!filesReady || access.checking || access.failed);
  const nextPlan = {
    stepKey: target.stepKey, dotKey: target.dotKey, occurrenceOn: null, ...dotDateValues(dates), assigneeId: null, note: "",
  };
  const beyondPeriod = !target.occurrenceOn && validDotDates(dates) && invalidDotPeriod([nextPlan], period);
  const outOfOrder = !target.occurrenceOn && validDotDates(dates) && dates.mode !== "undated" &&
    siblings.some(sibling => invalidDotPeriod([nextPlan, sibling]));
  const daily = dates.mode === "daily";
  const hold = dotAssignmentHold(plan);
  const range = dailyDotRange(dates,period);
  const dailyIssue = !daily ? "" : target.completed || plan?.done ? "완료 기록이 있는 점 업무입니다. 새 점 업무로 매일 반복을 설정하세요."
    : hasOccurrences ? "이미 날짜별 회차가 있습니다. 다른 점 업무를 추가하세요."
    : plan?.assigneeId || plan?.response || plan?.sharedFiles.length || plan?.files.length
      ? "협조 배정이나 제출 기록이 있는 점 업무입니다. 배정을 해제하거나 새 점 업무를 사용하세요."
      : shared.length ? "매일 반복에는 공유 자료를 일괄 배정할 수 없습니다. 선택한 자료를 해제하세요." : "";
  const recipient = people.find(person => person.id === assignee);
  const replacing = !!plan?.assigneeId && !!assignee && assignee !== plan.assigneeId;
  const rule = plan?.materialRule ?? (needsNewMaterial(target.evidenceHint) ?
    {byOwner:materialByOwner(target.evidenceHint),perDay:materialPerDay(target.evidenceHint)} : null);
  const byDate = !!(rule?.perDay && (daily || target.occurrenceOn));
  const registration = rule?.byOwner ? "업무 담당자" :
    !byDate && hasOccurrences ? "첫 협조 회차 담당자" :
    assignee ? (recipient?.name || plan?.assigneeName || "협조 담당자") : "업무 담당자";
  const otherChanges = replacing && (note !== plan.note || expenseChanged ||
    JSON.stringify(dates) !== JSON.stringify(dotDates(plan)) ||
    shared.length !== plan.sharedFiles.length || plan.sharedFiles.some(file => !shared.includes(file.id)));
  const handoffReady = !replacing || (!!recipient && !otherChanges && !hold &&
    (!plan.sharedFiles.length || confirmed === assignee));
  const confirmKey = JSON.stringify([dates,assignee,note]);
  const underReview = plan?.adjustment?.status === "pending" || plan?.adjustment?.status === "offered";
  const canSave = !underReview && handoffReady && !dailyIssue && (!daily || !assignee || !!recipient && confirmed === confirmKey) &&
    (replacing || !checkingSelection) && !beyondPeriod && !outOfOrder && validDotDates(dates,period) && (!assignee || !!note.trim()) &&
    expenseOverride !== undefined && !confirmCancel && (!plan || plan.canManage);
  async function submit(cancel: boolean, navigating = false) {
    if (lock.current || busy || (!cancel && !canSave) || (plan && !plan.canManage) ||
      (hold && (cancel || (assignee || null) !== plan?.assigneeId))) return;
    lock.current = true; onBusy(true); setError("");
    try {
      if (cancel && plan) await api.cancel(plan);
      else if (replacing && plan) await api.offer(plan,assignee);
      else if (daily) await api.saveDaily({ caseId: target.caseId, stepKey: target.stepKey, dotKey: target.dotKey,
        expectedRevision: plan?.revision ?? 0, startOn: dates.startOn, dueOn: dates.dueOn,
        assigneeId: assignee || null, note: assignee ? note.trim() : "" });
      else await api.save({ caseId: target.caseId, stepKey: target.stepKey, dotKey: target.dotKey, occurrenceOn: target.occurrenceOn,
        expectedRevision: plan?.revision ?? 0, ...dotDateValues(dates), assigneeId: assignee || null,
        note: assignee ? note.trim() : "", sharedFileIds: assignee ? sharedFileIds : [],
        ...(expenseChanged && { expenseOverride }) });
      window.dispatchEvent(new Event(dotAssignmentChanged));
      onSaved();
      if (!navigating) onClose();
      return true;
    } catch (e) { setError(dotPlanError(e)); }
    finally { lock.current = false; onBusy(false); }
  }
  const signature = JSON.stringify([dates, assignee, note, shared, expenseMode, expenseMode === "expense" && expenseDraft]);
  const initial = useRef(signature);
  useCalendarDrawerDraft({ dirty: initial.current !== signature, busy, label: replacing ? "인계 제안 작성 중" : "일정·협조 저장",
    canSave: canSave && !replacing, saveHint: replacing ? "인계할 업무와 동료를 확인하고 직접 제안을 보내세요." : undefined,
    save: () => submit(false, true) });
  if (underReview) return <section role="status">
    <p>{plan?.adjustment?.status === "offered"
      ? "동료의 수락을 기다리고 있습니다. 수락 전까지 현재 담당자가 유지됩니다."
      : "조정 요청을 검토 중입니다."} 협조함에서 이 업무를 열어 요청을 확인하세요.</p>
    <button type="button" onClick={onCancel ?? onClose}>닫기</button>
  </section>;
  return <form onChange={onDirty} onSubmit={e => { e.preventDefault(); void submit(false); }}>
    <fieldset disabled={busy || !!plan && !plan.canManage}>
      {!replacing && !plan?.daily && <DotPlanDates dates={dates} change={setDates} cooperation={!!assignee} period={period}
        dailyAllowed={!target.occurrenceOn && !roundGroup(target.dotKey)} />}
      {dailyIssue && <p role="alert">{dailyIssue}</p>}
      {!daily && beyondPeriod && <p role="alert">띠 기간 안의 날짜를 선택하세요. {firstDotDay(period)} ~ {period?.dueOn}</p>}
      {!beyondPeriod && outOfOrder && <p role="alert">다른 회차의 시작일을 확인해 순서대로 날짜를 지정하세요.</p>}
      {!replacing && target.occurrenceOn && <>
        <label>이번 회차 지출<select value={expenseMode} onChange={e => {
          setExpenseMode(e.currentTarget.value);
          if (e.currentTarget.value !== "expense") setExpenseDraft(workflowDotExpenseDraft());
        }}>
          <option value="inherit">점 업무 기본 지출 따름</option>
          <option value="none">지출 없음</option>
          <option value="expense">지출 있음</option>
        </select></label>
        {expenseMode === "expense" && <WorkflowDotExpenseFields value={expenseDraft} onChange={setExpenseDraft} />}
      </>}
      <label>협조 담당자<select value={assignee} disabled={!!hold} onChange={e => {
        const next = e.target.value; setAssignee(next); setConfirmCancel(false);
        setConfirmed("");
        if (!plan?.assigneeId) setShared([]);
      }}>
        <option value="">지정 안 함</option>
        {plan?.assigneeId && !people.some(p => p.id === plan.assigneeId) && <option value={plan.assigneeId}>{plan.assigneeName}</option>}
        {people.map(person => <option key={person.id} value={person.id}>{person.name}{person.team && " · " + person.team}</option>)}
      </select></label>
      {rule && <p className="dot-material-rule" role="status">
        <strong>자료 등록 · {registration}{replacing && !rule.byOwner && " (수락 후)"}</strong>
        {" · "}{byDate ? daily && range.count ? "날짜별 "+range.count+"건" : "해당 날짜 1건" : "업무당 한 번"}
        {assignee && !rule.byOwner && <small> · 완료 후에도 미등록이면 업무 담당자에게도 알려요.</small>}
      </p>}
      {replacing && plan ? <section className="dot-transfer-preview dot-adjust-effect" aria-label="인계 제안 확인">
        <strong>{plan.assigneeName} → {recipient?.name} · 수락 후 변경</strong>
        <p>{dotDateSummary(plan)}{plan.daily && " · 이 날짜만 인계"}</p>
        <p>수락 전에는 {plan.assigneeName}님이 계속 담당합니다. 거절하면 현재 배정이 유지되고 거절 사유를 알립니다.</p>
        {otherChanges ? <p role="alert">다른 수정 사항이 있습니다. 기존 담당자를 다시 선택해 변경 내용을 먼저 저장하세요.</p>
          : <><p>수락 후 기존 요청 내용과 원본 파일 {plan.sharedFiles.length}개가 전달됩니다.</p>
            {!!plan.sharedFiles.length && <>
              <ul>{plan.sharedFiles.map(file => <li key={file.id}>{file.name}</li>)}</ul>
              <label className="workflow-dot-file-check"><input type="checkbox" checked={confirmed === assignee}
                onChange={event => setConfirmed(event.target.checked ? assignee : "")} />기존 원본 파일 전달 확인</label>
            </>}</>}
      </section> : assignee && <><label>협조 요청 내용<textarea rows={3} maxLength={2000} required value={note}
        onChange={e => setNote(e.target.value)} /></label>
        {filesReady && originals.length > 0 && (!daily || !!shared.length) && <details><summary>협조자에게 제공할 자료 · {sharedFileIds.length}개</summary>
          <small>담당자에게 공개한 자료를 선택하세요. 다른 원본은 자료함에서 공개 범위를 변경할 수 있습니다.</small>
          {access.checking && <small role="status">공개 범위 확인 중</small>}
          {access.failed && <p role="alert">일부 자료의 열람 범위를 확인하지 못했습니다. <button type="button" onClick={access.retry}>다시 확인</button></p>}
          {access.eligible.map(file => <label className="workflow-dot-file-check" key={file.id}><input type="checkbox" checked={shared.includes(file.id)}
            onChange={e => setShared(values => e.target.checked ? [...values, file.id] : values.filter(id => id !== file.id))} />{file.name}</label>)}
        </details>}</>}
      {daily && !!range.count && recipient && !dailyIssue && <label className="workflow-dot-file-check">
        <input type="checkbox" checked={confirmed === confirmKey} onChange={event => setConfirmed(event.target.checked ? confirmKey : "")} />
        {recipient.name}님에게 날짜별 협조 {range.count}건을 요청합니다. 배정 내용을 확인했어요.
      </label>}
      {hold && <p role="status">{hold}</p>}
      {plan?.assigneeId && !replacing && !hold && !confirmCancel && <button type="button" onClick={() => setConfirmCancel(true)}>협조 배정 취소</button>}
      {plan && !hold && confirmCancel && <div><p>{dotCancelQuestion(plan)}</p>
        <button type="button" onClick={() => setConfirmCancel(false)}>계속 배정</button>
        <button type="button" onClick={() => void submit(true)}>배정 취소 확인</button></div>}
      {error && <p role="alert">{error} <button type="button" onClick={onReload}>최신 저장값 다시 열기</button></p>}
      <div className="workflow-controls"><button type="button" onClick={onCancel ?? onClose}>취소</button>
        <button className="workflow-primary" type="submit" disabled={!canSave}>{replacing ? "인계 제안 보내기" : daily ? assignee ? "매일 협조 요청" : "매일 반복 저장" : "일정·협조 저장"}</button></div>
    </fieldset>
  </form>;
}

import { WorkResponses } from "./work-response";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DotPlanEditor, type EditorProps as DotPlanEditorProps } from "./workflow-dot-plan-editor";
import type { WorkflowStageSubtask } from "./staff-workflow-model";
import { mobileBackStack } from "./mobile-back-stack";
import { StageHelpAttachments, StageHelpConversation } from "./staff-workflow-help-conversation";
import { StageHelpReply, useStageHelpReply } from "./staff-workflow-help-reply";
import { opsUUID } from "./operations-model";
import { calendarDrawerAccessRestored } from "./shared-duty-drawer-events";
import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow } from "./staff-workflow-flow";
import type { StaffStageHelpApi, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpCaseHref, stageHelpChanged, stageHelpCompose, type HelpDraft, stageHelpHref, stageHelpTargetLabel } from "./staff-workflow-help-address";
import { isMaterialHandoff, materialHandoffMessage, stageHelpActivity, stageHelpParticipants, stageHelpPresentation } from "./staff-workflow-help-presentation";
import { StageHelpCompose, type HelpStageFiles } from "./staff-workflow-stage-help-compose";
import { WorkflowActionButton, WorkflowActionIcon } from "./workflow-action-button";
import { StageHelpHistory, type WorkflowHelpExampleApi } from "./staff-workflow-stage-help-history";
import { showStatusToast } from "./status-toast";
import "./staff-workflow-stage-help.css";
import "./staff-workflow-help-drawer.css";

const displayTime = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
const errorText = (error: unknown) => error instanceof Error ? error.message : "요청을 처리하지 못했습니다. 다시 시도해 주세요.";
type Recipient = WorkflowFlow["recipients"][number];

export function useStageRequests(api: StaffStageHelpApi, caseId: string, reload: number) {
  const [result, setResult] = useState<{ api: StaffStageHelpApi; caseId: string; rows: StageHelpRequest[]; error?: string }>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    window.addEventListener(stageHelpChanged, refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener(calendarDrawerAccessRestored, refresh);
    return () => {
      window.removeEventListener(calendarDrawerAccessRestored, refresh);
      window.removeEventListener(stageHelpChanged, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);
  useEffect(() => {
    let active = true;
    void api.byCase(caseId).then(rows => {
      if (active) setResult({ api, caseId, rows });
    }).catch(e => { if (active) setResult({ api, caseId, rows: [], error: errorText(e) }); });
    return () => { active = false; };
  }, [caseId, api, reload, revision]);
  return { result: result?.api === api && result.caseId === caseId ? result : undefined, refresh };
}

export function StageHelpControl({ api, caseId, stepKey, stepTitle, actorId, editable, locked, records, loadRecipients, onPending, stageFiles, filesReady, dots, assignment }: Omit<HelpStageFiles, "dots"> & {
  dots: WorkflowStageSubtask[];
  assignment?: Pick<DotPlanEditorProps, "api" | "primaryId" | "files" | "onSaved" | "period"> & { occurrenceOn: string | null; recurring?: boolean };
  api: StaffStageHelpApi; caseId: string; stepKey: string; stepTitle: string; actorId: string;
  editable: boolean; locked: boolean; records: ReturnType<typeof useStageRequests>;
  loadRecipients: () => Promise<Recipient[]>; onPending: (value: boolean) => void;
}) {
  const navigation = useRef<DrawerNavigation | null>(null);
  const [draft, setDraft] = useState<HelpDraft | null>(null);
  const [schedule, setSchedule] = useState(false);
  const [planKey, setPlanKey] = useState("");
  const requestedKeys = useRef<string[]>([]);
  const rememberTargets = useCallback((keys: string[]) => { requestedKeys.current = keys; }, []);
  const onlyKey = dots.length === 1 ? dots[0].key : "";
  const canStart = !!(editable || assignment) && !locked && !draft;
  const start = useCallback((initial: HelpDraft) => {
    setSchedule(false);
    setPlanKey(initial.dotKey ?? onlyKey);
    requestedKeys.current = initial.dotKey ? [initial.dotKey] : [];
    setDraft(initial);
  }, [onlyKey]);
  useEffect(() => {
    if (!canStart) return;
    function compose(event: Event) {
      const data = (event as CustomEvent<HelpDraft & { caseId: string; stepKey: string }>).detail;
      if (data?.caseId !== caseId || data.stepKey !== stepKey) return;
      start(data);
    }
    window.addEventListener(stageHelpCompose, compose);
    return () => window.removeEventListener(stageHelpCompose, compose);
  }, [caseId, stepKey, canStart, start]);
  const rows = records.result?.rows.filter(row => row.stepKey === stepKey) ?? [];
  if (!editable && !assignment && !rows.length) return null;
  const assigning = !!assignment && (schedule || !editable);
  const selected = dots.find(dot => dot.key === planKey);
  const close = () => setDraft(null);
  function switchMode(toSchedule: boolean) {
    if (toSchedule === assigning) return;
    navigation.current?.(() => {
      const keys = requestedKeys.current;
      if (toSchedule) setPlanKey(keys.length === 1 ? keys[0] : onlyKey);
      else {
        requestedKeys.current = selected ? [selected.key] : [];
        setDraft({ dotKey: selected?.key });
      }
      setSchedule(toSchedule);
    });
  }
  return <div className="workflow-stage-help">
    <WorkflowActionButton icon="help" label={stepTitle + (editable ? " 자료·도움 요청 · 협조" : assignment ? " 일정·협조 배정" : " 협조 내역")} caption="협조"
      tooltip={assignment && editable ? "자료·도움 요청 또는 일정·협조 배정" : undefined} aria-haspopup="dialog"
      disabled={locked} onClick={() => start({})} />
    {draft && <CalendarDrawerShell navigation={navigation} centered title={assigning ? "점 업무 일정·협조" : "자료·도움 요청"} blocked={locked} onClose={close}>
      <div className="workflow-help-content">
        <p className="workflow-help-target"><strong>{stepTitle}</strong></p>
        {assignment && editable && <div role="group" aria-label="협조 방식" className="workflow-cooperation-mode">
          <button type="button" disabled={locked} aria-pressed={!assigning} onClick={() => switchMode(false)}>자료·도움 요청</button>
          <button type="button" disabled={locked} aria-pressed={assigning} onClick={() => switchMode(true)}>일정·협조 배정</button>
          <small>{assigning ? "점 업무 하나의 일정과 협조 담당자를 정합니다." : "여러 점 업무를 골라 자료나 답변을 요청할 수 있습니다."}</small>
        </div>}
        {assigning && assignment && <>
          {dots.length > 1 && <label>배정할 점 업무<select value={selected?.key ?? ""} disabled={locked} onChange={event => {
            const next = event.currentTarget.value;
            navigation.current?.(() => setPlanKey(next));
          }}>
            <option value="">점 업무 선택</option>
            {dots.map((dot, index) => <option key={dot.key} value={dot.key}>{index + 1}번 · {dot.title}</option>)}
          </select></label>}
          {selected && <DotPlanEditor key={selected.key} embedded api={assignment.api} primaryId={assignment.primaryId}
            period={assignment.period}
            target={{ caseId, stepKey, dotKey: selected.key, title: selected.title, evidenceHint: selected.evidenceHint, occurrenceOn: assignment.occurrenceOn, completed: selected.done,
              chooseOccurrence: selected.recurrence === "repeat" || assignment.recurring }}
            actorId={actorId} files={assignment.files} filesReady={filesReady} loadPeople={loadRecipients}
            onPending={onPending} onClose={close} onCancel={() => navigation.current?.(close)}
            onSaved={() => { assignment.onSaved(); showStatusToast("점 업무 일정과 협조 정보를 저장했습니다."); }} />}
        </>}
        {!assigning && editable && <StageHelpCompose api={api} caseId={caseId} stepKey={stepKey} stepTitle={stepTitle} actorId={actorId} initial={draft} locked={locked}
          existingRequests={rows} onTargetsChange={rememberTargets}
          stageFiles={stageFiles} filesReady={filesReady} dots={dots} loadRecipients={loadRecipients} onPending={onPending}
          onSent={(text, navigating) => { showStatusToast(text); if (!navigating) setDraft(null); }} />}
        {!assigning && rows.length > 0 && <details open={!editable}><summary>이 단계의 요청 {rows.length}건</summary>
          <ul className="workflow-help-items">{rows.map(row => {
            const presentation = stageHelpPresentation(row, actorId);
            return <li key={row.id}><a href={stageHelpHref(row.id)} onClick={e => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              navigation.current?.(() => {
                setDraft(null);
                window.dispatchEvent(new CustomEvent("workflow-stage-help-open", { detail: row.id }));
              });
            }}><strong>{row.material || row.note}</strong><span>{stageHelpTargetLabel(row)}</span>
              <small>{presentation.directionLabel} · {presentation.stateLabel}</small>
              <small>{stageHelpParticipants.sender} {row.senderName} · {stageHelpParticipants.recipient} {row.recipientName}</small>
              {row.material && row.note !== row.material && <span>{row.note}</span>}
              <span>{presentation.actionLabel}</span>
            </a></li>;
          })}</ul></details>}
        {records.result?.error && <p role="alert">{records.result.error} <button type="button" onClick={records.refresh}>요청 이력 다시 조회</button></p>}
      </div>
    </CalendarDrawerShell>}
  </div>;
}

function RequestBrief({ row }: { row: StageHelpRequest }) {
  const subject = row.material || row.note;
  const materialOnly = isMaterialHandoff(row);
  const note = materialOnly ? row.note.slice(materialHandoffMessage.length).trim() : row.note;
  const longNote = note.length > 160 || note.split("\n").length > 3;
  const headline = longNote && subject === row.note
    ? Array.from(row.note.replace(/\s+/g, " ").trim()).slice(0, 76).join("") + "…"
    : subject;
  return <>
    <h3 className="workflow-help-subject">{headline}</h3>
    {materialOnly && <p className="workflow-help-material-role">
      <strong>자료만 제출</strong>
      {row.canAnswer ? "파일을 첨부하고 ‘보내기’를 누르면 됩니다. 점 업무 완료는 기존 담당자가 처리합니다." :
        "점 업무 완료는 기존 담당자가 처리합니다."}
    </p>}
    {longNote
      ? <details className="workflow-help-full-note"><summary>요청 내용 전체 보기</summary><p className="workflow-help-note">{note}</p></details>
      : note && note !== subject && <p className="workflow-help-note">{note}</p>}
  </>;
}

function RequestDetail({ id, api, workflow, locked, setBusy, changed }: { id: string; api: StaffStageHelpApi; workflow: WorkflowHelpExampleApi; locked: boolean; setBusy: (v: boolean) => void; changed: () => void }) {
  const detail = useRef<HTMLElement>(null);
  const [record, setRow] = useState<{api: StaffStageHelpApi; row: StageHelpRequest}>(), [readError, setReadError] = useState("");
  const row = record?.api === api && record.row.id === id ? record.row : undefined;
  const [revision, setRevision] = useState(0);
  const [outcome, setOutcome] = useState<{revision: number; ids: string[]}>();
  const [error, setError] = useState("");
  const working = useRef(false), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let valid = true; setReadError("");
    void api.get(id).then(data => { if (valid) setRow({api, row:data}); }).catch(e => { if (valid) { setRow(undefined); setReadError(errorText(e)); } });
    return () => { valid = false; };
  }, [api, id, revision]);
  async function act(action: () => Promise<void>, success = "") {
    if (working.current || locked) return false;
    working.current = true; setBusy(true); setError("");
    try {
      await action();
      if (mounted.current && success) { showStatusToast(success); setRevision(n => n + 1); changed(); }
      return true;
    } catch (e) { if (mounted.current) { setError(errorText(e)); setRevision(n => n + 1); } return false; }
    finally { working.current = false; if (mounted.current) setBusy(false); }
  }
  async function download(request: StageHelpRequest, original: StaffWorkflowFile) {
    const data = await api.download(request, original);
    if (!mounted.current) return;
    const url = URL.createObjectURL(data), a = document.createElement("a");
    a.href = url; a.download = original.name; document.body.append(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const reply = useStageHelpReply({ api, row, locked, act });
  const recall = (fileId: string | null) => row ? act(async () => {
    await api.recall(row, fileId);
  }, fileId ? "선택한 파일을 회수했습니다." : "제출을 회수했습니다.") : Promise.resolve(false);
  useEffect(() => {
    const refresh = () => { if (!document.hidden) setRevision(n => n + 1); };
    window.addEventListener("focus", refresh); window.addEventListener(stageHelpChanged, refresh);
    window.addEventListener(calendarDrawerAccessRestored, refresh);
    const timer = window.setInterval(refresh, 60000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(stageHelpChanged, refresh);
      window.removeEventListener(calendarDrawerAccessRestored, refresh);
      window.clearInterval(timer);
    };
  }, []);
  if (!row) return readError ? <p role="alert">{readError} <button type="button" onClick={() => setRevision(n => n + 1)}>다시 조회</button></p> : <p role="status">현재 계정의 요청을 확인하고 있습니다.</p>;
  const actorId = api.isSupplier(row) ? row.recipientId : api.isRequester(row) ? row.senderId : undefined;
  const presentation = stageHelpPresentation(row, actorId);
  const changedAt = new Date(stageHelpActivity(row));
  const canSelect = row.canRevise && api.isRequester(row) && row.state === "answered" && row.replyRevision !== undefined;
  const selected = outcome?.revision === row.replyRevision ? outcome?.ids ?? [] : [];
  const missing = canSelect && ((!!outcome?.ids.length && outcome.revision !== row.replyRevision) ||
    selected.some(id => !row.files.some(file => file.id === id)));
  const fileCount = (row.sharedFiles?.length ?? 0) + row.files.length;
  function jumpTo(target: HTMLElement | null | undefined) {
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }
  return <section ref={detail} className="workflow-stage-help-detail" aria-label={row.stepTitle + " 단계 자료 요청"}>
    <header className="workflow-help-request-target" data-attention={presentation.needsAction || undefined}
      data-state={row.state} data-received-request={presentation.receivedNeedsAnswer || undefined}>
      <div className="workflow-help-request-state"><strong>{presentation.directionLabel}</strong>
        <span className="workflow-help-state">{presentation.stateLabel}</span>
        <time dateTime={changedAt.toISOString()} aria-label={"마지막 변경 " + displayTime.format(changedAt)}>{displayTime.format(changedAt)}</time>
      </div>
      <RequestBrief row={row} />
      <div className="stage-help-terms">
        <span>회차 {row.caseId.slice(-8)} · 요청 {row.id.slice(-8)}</span>
        {row.format && <span>제출 형식 · {row.format}</span>}
        {row.dueOn && <span data-overdue={presentation.overdue || undefined}>{presentation.overdue ? "기한 지남" : "제출 기한"} · {row.dueOn}</span>}
        {row.reviewedAt && row.state === "requested" && <strong>보완 요청 · {row.reviewNote}</strong>}
        {row.canAnswer && row.reviewedAt && !!row.files.length &&
          <span>기존 첨부도 함께 다시 제출합니다. 제외할 파일은 보내기 전에 회수하세요.</span>}
      </div>
      <div className="workflow-help-participants">
        <span>{stageHelpParticipants.sender} <b>{row.senderName}</b></span>
        <span>{stageHelpParticipants.recipient} <b>{row.recipientName}</b></span>
      </div>
      <div className="workflow-help-location">
        <span>{row.caseTitle}</span><span aria-hidden="true">›</span><span>{row.stepTitle}</span>
        <span className="workflow-help-target-name">{stageHelpTargetLabel(row)}</span>
      </div>
      {(row.canOpenCase || fileCount > 0 || reply.editable) && <div className="stage-help-shortcuts" role="group" aria-label="요청 바로가기">
        {row.canOpenCase && <a className="workflow-help-stage-link" href={stageHelpCaseHref(row)} target="_blank" rel="noopener noreferrer"
          aria-description="새 창에서 열기">
          <WorkflowActionIcon icon="newWindow" />{presentation.originLabel}
        </a>}
        {fileCount > 0 && <button type="button" onClick={() => jumpTo(detail.current?.querySelector<HTMLElement>(".stage-help-files"))}>
          <WorkflowActionIcon icon="attach" />자료 {fileCount}개</button>}
        {reply.editable && <button type="button" disabled={locked} className="workflow-primary" onClick={() => jumpTo(reply.textarea.current)}>
          <WorkflowActionIcon icon="edit" />메시지 작성</button>}
      </div>}
    </header>
    <WorkResponses kind="stage" id={row.id} recipient={row.recipientId} busy={locked} />
    <StageHelpConversation api={api} row={row} locked={locked} refresh={() => setRevision(n => n + 1)} download={original => void act(() => download(row, original))} />
    <StageHelpReply row={row} locked={locked} reply={reply} />
    <StageHelpAttachments api={api} row={row} locked={locked} download={original => void act(() => download(row, original))}
      comment={reply.canDiscuss ? reply.chooseReference : undefined} recall={recall} />
    {canSelect && (row.files.length > 0 || missing) && <fieldset className="stage-help-results" disabled={locked || reply.dirty}>
      <legend>협조 결과로 확인할 원본 (선택)</legend>
      {row.files.map(file => <label key={file.id}>
        <input type="checkbox" checked={selected.includes(file.id)}
          onChange={event=>setOutcome({revision:row.replyRevision!,ids:event.currentTarget.checked ?
            [...selected,file.id] : selected.filter(id=>id!==file.id)})} />
        {file.name} · {displayTime.format(new Date(file.uploadedAt))}
      </label>)}
      <small>선택한 원본에만 결과 표시를 남깁니다. 파일과 열람 권한은 바뀌지 않습니다.</small>
      {missing && <p role="alert">원본이 변경되었습니다. <button type="button" onClick={()=>setOutcome(undefined)}>다시 선택</button></p>}
    </fieldset>}
    {row.canResolve && row.state === "answered" && <p className="stage-help-review-hint">
      답변과 자료를 확인한 뒤 요청을 마치세요. 점 업무 완료는 기존 담당자가 처리합니다.
    </p>}
    {row.canResolve && <button type="button" disabled={locked || reply.dirty || missing} className="workflow-primary" onClick={() => void act(async () => {
      await api.command({ op: "resolve", id, expectedRevision: row.replyRevision,
        ...(canSelect && selected.length && {outcomeFileIds:selected}) });
    }, row.state === "requested" ? "답변 없이 요청을 종료했습니다." : "이 요청을 확인 완료했습니다.")}>
      {row.state === "requested" ? "답변 없이 요청 종료" : "확인 완료"}</button>}
    {error && <p role="alert">{error}</p>}
    <StageHelpHistory workflow={workflow} api={api} row={row} locked={locked} useAnswer={source => void act(async () => {
      const fresh = await api.get(source.id);
      if (!api.isSupplier(fresh) || fresh.caseId !== source.caseId || !fresh.answeredAt || fresh.answeredAt !== source.answeredAt || fresh.response !== source.response)
        throw new Error("이전 답변이 변경되거나 회수됐습니다. 자료를 다시 조회해 주세요.");
      if (!mounted.current) return;
      const next = reply.text ? reply.text + "\n" + fresh.response : fresh.response;
      if (next.length > 2000) { setError("답변은 2,000자까지 입력할 수 있습니다. 현재 답변의 내용을 줄여 주세요."); return; }
      setError(""); reply.edit(next);
      jumpTo(reply.textarea.current);
      showStatusToast("이전 답변을 메시지에 넣었습니다.");
    })} download={(source, original) => void act(() => download(source, original))}
      submitFile={(source, original) => void act(async () => { await api.reuseFile(row.id, source.id, original.id); },
        "제출 전 자료에 추가했습니다. 보내기를 눌러야 전달됩니다.")} />
  </section>;
}

export function StageHelpRoute({ api, workflow, onChanged }: { api: StaffStageHelpApi; workflow: WorkflowHelpExampleApi; onChanged: () => void }) {
  const [id, setId] = useState(() => new URLSearchParams(window.location.search).get("stageHelp"));
  const [busy, setBusy] = useState(false);
  const navigation = useRef<DrawerNavigation | null>(null);
  useLayoutEffect(() => {
    if (id) mobileBackStack.setDialogAddress("stageHelp", id);
  }, [id]);
  useEffect(() => {
    const open = (e: Event) => {
      const key = (e as CustomEvent).detail;
      if (busy || key === id || !opsUUID(key)) return;
      const next = () => setId(key);
      if (navigation.current) navigation.current(next); else next();
    };
    window.addEventListener("workflow-stage-help-open", open);
    return () => window.removeEventListener("workflow-stage-help-open", open);
  }, [id, busy]);
  if (!id) return null;
  return <CalendarDrawerShell navigation={navigation} taskDetail title="단계 자료 요청" blocked={busy} onClose={() => {
    const url = new URL(window.location.href); url.searchParams.delete("stageHelp");
    history.replaceState(history.state, "", url); setId(null);
  }}>{opsUUID(id) ? <RequestDetail key={id} api={api} workflow={workflow} id={id} locked={busy} setBusy={setBusy} changed={() => {
    window.dispatchEvent(new Event(stageHelpChanged)); onChanged();
  }} /> : <p role="alert">자료 요청 주소를 확인해 주세요.</p>}</CalendarDrawerShell>;
}

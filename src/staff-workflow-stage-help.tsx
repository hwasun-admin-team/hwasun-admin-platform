import { helpPopupPreferenceLabel, helpPopupsMuted, setHelpPopupsMuted, watchHelpPopupPreference, type HelpPopupScope } from "./staff-help-popup-preference";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { StageHelpAttachments, StageHelpConversation } from "./staff-workflow-help-conversation";
import { StageHelpReply, useStageHelpReply } from "./staff-workflow-help-reply";
import { opsUUID } from "./operations-model";
import { calendarDrawerAccessRestored } from "./shared-duty-drawer-events";
import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow } from "./staff-workflow-flow";
import type { StaffStageHelpApi, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpCaseHref, stageHelpChanged, stageHelpCompose, type HelpDraft, stageHelpHref, stageHelpTargetLabel } from "./staff-workflow-help-address";
import { stageHelpActivity, stageHelpNeedsAction, stageHelpParticipants, stageHelpPresentation } from "./staff-workflow-help-presentation";
import { StageHelpCompose, type HelpStageFiles } from "./staff-workflow-stage-help-compose";
import { WorkflowActionButton, WorkflowActionIcon } from "./workflow-action-button";
import { StageHelpHistory, type WorkflowHelpExampleApi } from "./staff-workflow-stage-help-history";
import "./staff-workflow-stage-help.css";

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

export function StageHelpControl({ api, caseId, stepKey, stepTitle, actorId, editable, locked, records, loadRecipients, onPending, stageFiles, filesReady, dots }: HelpStageFiles & {
  api: StaffStageHelpApi; caseId: string; stepKey: string; stepTitle: string; actorId: string;
  editable: boolean; locked: boolean; records: ReturnType<typeof useStageRequests>;
  loadRecipients: () => Promise<Recipient[]>; onPending: (value: boolean) => void;
}) {
  const navigation = useRef<DrawerNavigation | null>(null);
  const [draft, setDraft] = useState<HelpDraft | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    function compose(event: Event) {
      const data = (event as CustomEvent<HelpDraft & { caseId: string; stepKey: string }>).detail;
      if (data?.caseId !== caseId || data.stepKey !== stepKey || !editable || locked) return;
      setMessage(""); setDraft(data);
    }
    window.addEventListener(stageHelpCompose, compose);
    return () => window.removeEventListener(stageHelpCompose, compose);
  }, [caseId, stepKey, editable, locked]);
  const rows = records.result?.rows.filter(row => row.stepKey === stepKey) ?? [];
  if (!editable && !rows.length) return null;
  return <div className="workflow-stage-help">
    <WorkflowActionButton icon="help" label={stepTitle + " 자료·도움 요청"} aria-haspopup="dialog"
      disabled={locked} onClick={() => { setMessage(""); setDraft({}); }} />
    {message && <p role="status">{message}</p>}
    {draft && <CalendarDrawerShell navigation={navigation} centered title="자료·도움 요청" blocked={locked} onClose={() => setDraft(null)}>
      <div className="workflow-help-content">
        <p className="workflow-help-target"><strong>{stepTitle}</strong></p>
        {editable && <StageHelpCompose api={api} caseId={caseId} stepKey={stepKey} actorId={actorId} initial={draft} locked={locked}
          stageFiles={stageFiles} filesReady={filesReady} dots={dots} loadRecipients={loadRecipients} onPending={onPending}
          onSent={(text, navigating) => { setMessage(text); if (!navigating) setDraft(null); }} />}
        {rows.length > 0 && <details open={!editable}><summary>이 단계의 요청 {rows.length}건</summary>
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
  const longNote = row.note.length > 160 || row.note.split("\n").length > 3;
  const headline = longNote && subject === row.note
    ? Array.from(row.note.replace(/\s+/g, " ").trim()).slice(0, 76).join("") + "…"
    : subject;
  return <>
    <h3 className="workflow-help-subject">{headline}</h3>
    {longNote
      ? <details className="workflow-help-full-note"><summary>요청 내용 전체 보기</summary><p className="workflow-help-note">{row.note}</p></details>
      : row.note && row.note !== subject && <p className="workflow-help-note">{row.note}</p>}
  </>;
}

function RequestDetail({ id, api, workflow, locked, setBusy, changed }: { id: string; api: StaffStageHelpApi; workflow: WorkflowHelpExampleApi; locked: boolean; setBusy: (v: boolean) => void; changed: () => void }) {
  const [record, setRow] = useState<{api: StaffStageHelpApi; row: StageHelpRequest}>(), [readError, setReadError] = useState("");
  const row = record?.api === api && record.row.id === id ? record.row : undefined;
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const working = useRef(false), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let valid = true; setReadError("");
    void api.get(id).then(data => { if (valid) setRow({api, row:data}); }).catch(e => { if (valid) { setRow(undefined); setReadError(errorText(e)); } });
    return () => { valid = false; };
  }, [api, id, revision]);
  async function act(action: () => Promise<void>, success = "") {
    if (working.current || locked) return false;
    working.current = true; setBusy(true); setError(""); setMessage("");
    try {
      await action();
      if (mounted.current && success) { setMessage(success); setRevision(n => n + 1); changed(); }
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
  return <section className="workflow-stage-help-detail" aria-label={row.stepTitle + " 단계 자료 요청"}>
    <header className="workflow-help-request-target" data-attention={presentation.needsAction || undefined}
      data-received-request={presentation.receivedNeedsAnswer || undefined}>
      <div className="workflow-help-request-state"><strong>{presentation.directionLabel}</strong>
        <span className="workflow-help-state">{presentation.stateLabel}</span></div>
      <div className="workflow-help-location"><span>{row.caseTitle}</span><span aria-hidden="true">›</span><span>{row.stepTitle}</span></div>
      <p className="workflow-help-target-name">{stageHelpTargetLabel(row)}</p>
      <RequestBrief row={row} />
      {row.canOpenCase && <a className="workflow-help-stage-link" href={stageHelpCaseHref(row)} target="_blank" rel="noopener noreferrer"
        aria-description="새 창에서 열기">
        <WorkflowActionIcon icon="newWindow" />{presentation.originLabel}<small aria-hidden="true">새 창</small>
      </a>}
      <div className="workflow-help-participants"><span>{stageHelpParticipants.sender} <b>{row.senderName}</b></span>
        <span>{stageHelpParticipants.recipient} <b>{row.recipientName}</b></span>
        <span>마지막 변경 <time dateTime={changedAt.toISOString()}>{displayTime.format(changedAt)}</time></span></div>
    </header>
    <StageHelpConversation api={api} row={row} locked={locked} refresh={() => setRevision(n => n + 1)} download={original => void act(() => download(row, original))} />
    <StageHelpAttachments api={api} row={row} locked={locked} download={original => void act(() => download(row, original))}
      comment={reply.canDiscuss ? reply.chooseReference : undefined} recall={recall} />
    <StageHelpReply row={row} locked={locked} reply={reply} />
    <StageHelpHistory workflow={workflow} api={api} row={row} locked={locked} useAnswer={source => void act(async () => {
      const fresh = await api.get(source.id);
      if (!fresh.answeredAt || fresh.answeredAt !== source.answeredAt || fresh.response !== source.response)
        throw new Error("이전 답변이 변경되거나 회수됐습니다. 자료를 다시 조회해 주세요.");
      if (!mounted.current) return;
      const next = reply.text ? reply.text + "\n" + fresh.response : fresh.response;
      if (next.length > 2000) { setError("답변은 2,000자까지 입력할 수 있습니다. 현재 답변의 내용을 줄여 주세요."); return; }
      setError(""); reply.edit(next);
      setMessage("이전 답변을 답변란에 넣었습니다.");
    })} download={(source, original) => void act(() => download(source, original))}
      submitFile={(source, original) => void act(async () => { await api.reuseFile(row.id, source.id, original.id); },
        row.senderName + " 님에게 보낼 자료에 추가했습니다.")} />
    {row.canResolve && <button type="button" disabled={locked} className="workflow-primary" onClick={() => void act(async () => {
      await api.command({ op: "resolve", id, expectedRevision: row.replyRevision });
    }, "이 요청을 확인 완료했습니다.")}>확인 완료</button>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
  </section>;
}

function StageHelpPopupPreference({ projectId, userId }: HelpPopupScope) {
  const scope = { projectId, userId };
  const muted = useSyncExternalStore(changed => watchHelpPopupPreference(scope, changed), () => helpPopupsMuted(scope));
  return <button type="button" className="stage-help-popup-settings" onClick={() => setHelpPopupsMuted(scope, !muted)}>
    {helpPopupPreferenceLabel(muted)}
  </button>;
}

export function StageHelpMailbox({ api, actorId, projectId }: { api: StaffStageHelpApi; actorId: string; projectId: string }) {
  const entry = useRef(new URLSearchParams(window.location.search).get("stageInbox") === "1");
  const summary = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(entry.current);
  const [result, setResult] = useState<{ api: StaffStageHelpApi; actorId: string; projectId: string; rows?: StageHelpRequest[]; error?: string }>();
  const scoped = result?.api === api && result.actorId === actorId && result.projectId === projectId ? result : undefined;
  useEffect(() => {
    if (entry.current) { summary.current?.focus(); summary.current?.scrollIntoView({ block: "nearest" }); }
  }, []);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!open) return;
    const changed = () => { if (!document.hidden) setVersion(n => n + 1); };
    window.addEventListener(stageHelpChanged, changed); window.addEventListener("focus", changed);
    const timer = window.setInterval(changed, 60000);
    return () => { window.removeEventListener(stageHelpChanged, changed); window.removeEventListener("focus", changed); window.clearInterval(timer); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    let valid = true;
    void api.inbox().then(items => {
      if (!valid) return;
      const rows = [...items].sort((a, b) =>
        Number(stageHelpNeedsAction(b, actorId)) - Number(stageHelpNeedsAction(a, actorId)) ||
        stageHelpActivity(b) - stageHelpActivity(a) || a.id.localeCompare(b.id));
      setResult({ api, actorId, projectId, rows });
    }).catch(e => { if (valid) setResult({ api, actorId, projectId, error: errorText(e) }); });
    return () => { valid = false; };
  }, [api, actorId, projectId, open, version]);
  return <details className="workflow-stage-mailbox" aria-label="단계 자료 요청함" open={open} onToggle={e => {
    setOpen(e.currentTarget.open);
    if (entry.current && !e.currentTarget.open) {
      entry.current = false; const url = new URL(window.location.href); url.searchParams.delete("stageInbox"); history.replaceState(history.state, "", url);
    }
  }}>
    <summary ref={summary}>단계 자료 요청함 <span data-stage-help-count-label /></summary>
    {open && <StageHelpPopupPreference userId={actorId} projectId={projectId} />}
    {open && (scoped?.error ? <p role="alert">{scoped.error} <button type="button" onClick={() => {
      setResult(undefined); setVersion(n => n + 1);
    }}>다시 조회</button></p> : scoped?.rows?.length ? <ul className="workflow-help-items">{scoped.rows.map(row => {
      const presentation = stageHelpPresentation(row, actorId);
      return <li key={row.id}><button type="button" data-attention={presentation.needsAction || undefined}
        data-received-request={presentation.receivedNeedsAnswer || undefined}
        onClick={() => window.dispatchEvent(new CustomEvent("workflow-stage-help-open", { detail: row.id }))}>
        <strong>{row.caseTitle} · {row.stepTitle}</strong><span>{stageHelpTargetLabel(row)}</span>{row.material && <span>{row.material}</span>}
        <small>{presentation.directionLabel} · {presentation.stateLabel}</small>
        <small>{stageHelpParticipants.sender} {row.senderName} · {stageHelpParticipants.recipient} {row.recipientName}</small>
        <span>{presentation.actionLabel}</span>
      </button></li>;
    })}</ul> : <p role="status">{scoped?.rows ? "현재 계정의 단계 자료 요청이 없습니다." : "요청을 불러오고 있습니다."}</p>)}
  </details>;
}

export function StageHelpRoute({ api, workflow, onChanged }: { api: StaffStageHelpApi; workflow: WorkflowHelpExampleApi; onChanged: () => void }) {
  const [id, setId] = useState(() => new URLSearchParams(window.location.search).get("stageHelp"));
  const [busy, setBusy] = useState(false);
  const navigation = useRef<DrawerNavigation | null>(null);
  useEffect(() => {
    const open = (e: Event) => {
      const key = (e as CustomEvent).detail;
      if (busy || key === id || !opsUUID(key)) return;
      const next = () => {
        const url = new URL(window.location.href); url.searchParams.set("stageHelp", key);
        history.replaceState(history.state, "", url); setId(key);
      };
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

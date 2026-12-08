import { useCallback, useEffect, useRef, useState } from "react";
import { SubmissionRecall } from "./workflow-submission-recall";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { EvidenceAccessControl } from "./staff-evidence-access-control";
import { opsUUID } from "./operations-model";
import { calendarDrawerAccessRestored } from "./shared-duty-drawer-events";
import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import { WorkflowFilePicker } from "./staff-workflow-file-picker";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow } from "./staff-workflow-flow";
import type { StaffStageHelpApi, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpCaseHref, stageHelpChanged, stageHelpCompose, type HelpDraft, stageHelpHref, stageHelpLabel, stageHelpTargetLabel } from "./staff-workflow-help-address";
import { StageHelpCompose, type HelpStageFiles } from "./staff-workflow-stage-help-compose";
import { WorkflowActionButton } from "./workflow-action-button";
import { StageHelpHistory } from "./staff-workflow-stage-help-history";
import "./staff-workflow-stage-help.css";

const displayTime = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
const when = (time: string) => displayTime.format(new Date(time));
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
          <ul className="workflow-help-items">{rows.map(row => <li key={row.id}>
            <a href={stageHelpHref(row.id)} onClick={e => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              navigation.current?.(() => {
                setDraft(null);
                window.dispatchEvent(new CustomEvent("workflow-stage-help-open", { detail: row.id }));
              });
            }}><strong>{stageHelpLabel[row.state]} · {row.material || row.note}</strong><span>{stageHelpTargetLabel(row)}</span><span>자료 제공 {row.recipientName} → 자료 수령 {row.senderName}</span>
              {row.material && row.note !== row.material && <span>{row.note}</span>}</a>
          </li>)}</ul></details>}
        {records.result?.error && <p role="alert">{records.result.error} <button type="button" onClick={records.refresh}>요청 이력 다시 조회</button></p>}
      </div>
    </CalendarDrawerShell>}
  </div>;
}

function RequestDetail({ id, api, locked, setBusy, changed, navigate }: { navigate: DrawerNavigation; id: string; api: StaffStageHelpApi; locked: boolean; setBusy: (v: boolean) => void; changed: () => void }) {
  const [record, setRow] = useState<{api: StaffStageHelpApi; row: StageHelpRequest}>(), [readError, setReadError] = useState("");
  const row = record?.api === api && record.row.id === id ? record.row : undefined;
  const [revision, setRevision] = useState(0), [draft, setDraft] = useState(""), [file, setFile] = useState<File | null>(null);
  const [draftVersion, setDraftVersion] = useState<number>();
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
  const stale = draftVersion !== undefined && draftVersion !== row?.replyRevision;
  const canUpload = !!row?.canAnswer && !!file && !stale;
  const canSend = !!row?.canAnswer && !file && !stale && (!!draft.trim() || row.files.length > 0);
  const upload = () => row && file && canUpload ? act(async () => {
    await api.upload(row, file); if (mounted.current) setFile(null);
  }, "이 단계에 원본 자료를 저장했습니다.") : Promise.resolve(false);
  const sendAnswer = () => row && canSend ? act(async () => {
    await api.command({ op: "answer", id, note: draft.trim(), expectedRevision: row.replyRevision });
    if (mounted.current) { setDraft(""); setDraftVersion(undefined); }
  }, "요청한 담당자에게 답변을 보냈습니다.") : Promise.resolve(false);
  useCalendarDrawerDraft({ dirty: !!file, busy: locked, canSave: canUpload, label: "자료 제출", save: upload });
  useCalendarDrawerDraft({ dirty: !!draft, busy: locked, canSave: canSend, label: "답변 보내기", save: sendAnswer });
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
  const received = api.isSupplier(row);
  return <section className="workflow-stage-help-detail" aria-label={row.stepTitle + " 단계 자료 요청"}>
    <header className="workflow-help-request-target" data-received-request={received && row.state === "requested" || undefined}>
      <div className="workflow-help-request-state"><strong>{received ? "받은 요청" : api.isRequester(row) ? "보낸 요청" : "자료 요청"}</strong>
        <span className="workflow-help-state">{stageHelpLabel[row.state]}</span></div>
      <p className="workflow-help-case">{row.caseTitle}</p><h3>{row.stepTitle}</h3>
      <p><strong>요청 대상</strong> · {stageHelpTargetLabel(row)}</p>
    </header>
    <dl><dt>요청자 · 자료 받을 사람</dt><dd>{row.senderName} · <time dateTime={row.requestedAt}>{when(row.requestedAt)}</time></dd>
      <dt>자료를 보낼 담당자</dt><dd>{row.recipientName}</dd>
      <dt>요청 자료</dt><dd>{row.material || row.note}</dd>
      {row.material && row.note !== row.material && <><dt>요청 내용</dt><dd>{row.note}</dd></>}
      {row.lastRecalledAt && <><dt>최근 회수</dt><dd><time dateTime={row.lastRecalledAt}>{when(row.lastRecalledAt)}</time></dd></>}
      {row.answeredAt && <><dt>답변</dt><dd>{row.response || "자료 제출"} · <time dateTime={row.answeredAt}>{when(row.answeredAt)}</time></dd></>}
      {row.resolvedAt && <><dt>확인 완료</dt><dd>{row.resolverName && row.resolverName + " · "}<time dateTime={row.resolvedAt}>{when(row.resolvedAt)}</time></dd></>}
    </dl>
    {!!row.sharedFiles?.length && <section aria-label="요청자가 공유한 자료"><h4>요청자가 공유한 자료</h4>
      <ul className="workflow-help-items">{row.sharedFiles.map(file => <li key={file.id}>
        <small>{file.dotKey ? "점업무 · " + (file.dotTitle || row.dotTitle || "제출 자료") : "단계 제출 자료"}</small>
        <button type="button" disabled={locked} onClick={() => void act(() => download(row, file))}>{file.name}</button>
      </li>)}</ul></section>}
    {row.files.length > 0 && <section><h4>제출한 원본</h4><ul className="workflow-help-items">{row.files.map(original => <li key={original.id}>
      <button type="button" disabled={locked} onClick={() => void act(() => download(row, original))}>{original.name}</button>
      <small>{original.uploaderName} · {when(original.uploadedAt)}</small>
      <EvidenceAccessControl api={api.access} source="workflow" parentId={original.caseId} fileId={original.id}
        fileName={original.name} file={original} disabled={locked} responseOriginal />
      {received && original.canRecallSubmission && <SubmissionRecall fileName={original.name}
        disabled={locked} recall={() => recall(original.id)} />}</li>)}</ul></section>}
    {received && row.lastRecalledAt && row.answeredAt && !row.response && row.files.length === 0 &&
      <p>자료를 교체하려면 제출 전체를 회수한 뒤 요청이 다시 열렸는지 확인하세요.</p>}
    {received && row.replyRevision !== undefined && (row.answeredAt || row.files.some(f => f.canRecallSubmission)) &&
      <SubmissionRecall disabled={locked} recall={() => recall(null)} />}
    {received && <StageHelpHistory api={api} row={row} locked={locked} useAnswer={source => void act(async () => {
      const fresh = await api.get(source.id);
      if (!fresh.answeredAt || fresh.answeredAt !== source.answeredAt || fresh.response !== source.response)
        throw new Error("이전 답변이 변경되거나 회수됐습니다. 자료를 다시 조회해 주세요.");
      if (!mounted.current) return;
      const next = draft ? draft + "\n" + fresh.response : fresh.response;
      if (next.length > 2000) { setError("답변은 2,000자까지 입력할 수 있습니다. 현재 답변의 내용을 줄여 주세요."); return; }
      setError(""); setDraftVersion(row.replyRevision); setDraft(next);
      setMessage("이전 답변을 답변란에 넣었습니다.");
    })} download={(source, original) => void act(() => download(source, original))}
      submitFile={(source, original) => void act(async () => { await api.reuseFile(row.id, source.id, original.id); },
        row.senderName + " 님에게 보낼 자료에 추가했습니다.")} />}
    {row.canAnswer && <fieldset disabled={locked}><legend>요청에 답변</legend>
      <WorkflowFilePicker label="응답 자료 파일" selected={file?.name ?? null} disabled={locked}
        onChange={next => { setDraftVersion(row.replyRevision); setFile(next); }} />
      <button type="button" disabled={!canUpload} onClick={() => void upload()}>자료 제출</button>
      <label>답변 내용<textarea rows={2} maxLength={2000} value={draft} onChange={e => {
        if (!draft && !file) setDraftVersion(row.replyRevision); setDraft(e.currentTarget.value);
      }} /></label>
      <button type="button" className="workflow-primary" disabled={!canSend} onClick={() => void sendAnswer()}>답변 보내기</button>
      {stale && <p role="alert">요청 상태가 변경되었습니다. <button type="button" onClick={() => {
        setFile(null); setDraft(""); setDraftVersion(undefined);
      }}>최신 요청에서 다시 작성</button></p>}
    </fieldset>}
    {row.canResolve && <button type="button" disabled={locked} className="workflow-primary" onClick={() => void act(async () => {
      await api.command({ op: "resolve", id, expectedRevision: row.replyRevision });
    }, "이 요청을 확인 완료했습니다.")}>확인 완료</button>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    {row.canOpenCase && <a onClick={event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const url = event.currentTarget.href;
      navigate(() => window.location.assign(url));
    }} href={stageHelpCaseHref(row)}>{row.dotKey ? "요청한 점 업무 열기" : "업무 단계 열기"}</a>}
  </section>;
}

export function StageHelpMailbox({ api, actorId }: { api: StaffStageHelpApi; actorId: string }) {
  const entry = useRef(new URLSearchParams(window.location.search).get("stageInbox") === "1");
  const summary = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(entry.current), [rows, setRows] = useState<StageHelpRequest[]>(), [error, setError] = useState("");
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
    let valid = true; setError("");
    void api.inbox().then(items => { if (valid) setRows(items); }).catch(e => { if (valid) { setRows(undefined); setError(errorText(e)); } });
    return () => { valid = false; };
  }, [api, open, version]);
  return <details className="workflow-stage-mailbox" aria-label="단계 자료 요청함" open={open} onToggle={e => {
    setOpen(e.currentTarget.open);
    if (entry.current && !e.currentTarget.open) {
      entry.current = false; const url = new URL(window.location.href); url.searchParams.delete("stageInbox"); history.replaceState(history.state, "", url);
    }
  }}>
    <summary ref={summary}>단계 자료 요청함 <span data-stage-help-count-label /></summary>
    {open && (error ? <p role="alert">{error} <button type="button" onClick={() => setVersion(n => n + 1)}>다시 조회</button></p>
      : rows?.length ? <ul className="workflow-help-items">{rows.map(row => <li key={row.id}><button type="button"
        data-received-request={row.recipientId === actorId && row.state === "requested" || undefined}
        onClick={() => window.dispatchEvent(new CustomEvent("workflow-stage-help-open", { detail: row.id }))}>
        {row.caseTitle} · {row.stepTitle}<span>{stageHelpTargetLabel(row)}</span>{row.material && <span>{row.material}</span>} <small>{row.recipientId === actorId ? "받은 요청" : "보낸 요청"} · 자료 제공 {row.recipientName} → 자료 수령 {row.senderName} · {stageHelpLabel[row.state]}</small>
      </button></li>)}</ul> : <p role="status">{rows ? "현재 계정의 단계 자료 요청이 없습니다." : "요청을 불러오고 있습니다."}</p>)}
  </details>;
}

export function StageHelpRoute({ api, onChanged }: { api: StaffStageHelpApi; onChanged: () => void }) {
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
  return <CalendarDrawerShell navigation={navigation} title="단계 자료 요청" blocked={busy} onClose={() => {
    const url = new URL(window.location.href); url.searchParams.delete("stageHelp");
    history.replaceState(history.state, "", url); setId(null);
  }}>{opsUUID(id) ? <RequestDetail key={id} navigate={next => navigation.current?.(next)} api={api} id={id} locked={busy} setBusy={setBusy} changed={() => {
    window.dispatchEvent(new Event(stageHelpChanged)); onChanged();
  }} /> : <p role="alert">자료 요청 주소를 확인해 주세요.</p>}</CalendarDrawerShell>;
}

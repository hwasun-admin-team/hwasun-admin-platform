import { useCallback, useEffect, useRef, useState } from "react";
import { opsUUID } from "./operations-model";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { staffWorkflowFileAccept, type StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlow } from "./staff-workflow-flow";
import type { StaffStageHelpApi, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpChanged, stageHelpHref, stageHelpLabel } from "./staff-workflow-help-address";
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
    return () => window.removeEventListener(stageHelpChanged, refresh);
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

export function StageHelpControl({ api, caseId, stepKey, stepTitle, actorId, editable, locked, records, loadRecipients, onPending }: {
  api: StaffStageHelpApi; caseId: string; stepKey: string; stepTitle: string; actorId: string;
  editable: boolean; locked: boolean; records: ReturnType<typeof useStageRequests>;
  loadRecipients: () => Promise<Recipient[]>; onPending: (value: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [people, setPeople] = useState<Recipient[]>(), [directoryError, setDirectoryError] = useState("");
  const [retry, setRetry] = useState(0), [recipient, setRecipient] = useState(""), [note, setNote] = useState("");
  const [dotKey, setDotKey] = useState<string>();
  const [material, setMaterial] = useState("");
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [error, setError] = useState("");
  const saving = useRef(false), mounted = useRef(false), text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (saving.current) onPending(false); }; }, [onPending]);
  useEffect(() => {
    if (!open || !editable) return;
    let current = true;
    setPeople(undefined); setDirectoryError("");
    void loadRecipients().then(rows => { if (current) setPeople(rows.filter(row => row.id !== actorId)); })
      .catch(e => { if (current) setDirectoryError(errorText(e)); });
    return () => { current = false; };
  }, [loadRecipients, actorId, open, editable, retry]);
  useEffect(() => {
    function compose(e: Event) {
      const data = (e as CustomEvent<{ caseId: string; stepKey: string; note?: string; dotKey?: string; material?: string }>).detail;
      if (data?.caseId !== caseId || data.stepKey !== stepKey || !editable || locked) return;
      setOpen(true); setMessage(""); setError("");
      setDotKey(data.dotKey); setMaterial(data.material?.slice(0,160) ?? "");
      if (data.note) setNote(data.note.slice(0, 2000));
      requestAnimationFrame(() => text.current?.focus());
    }
    window.addEventListener("workflow-stage-help-compose", compose);
    return () => window.removeEventListener("workflow-stage-help-compose", compose);
  }, [caseId, stepKey, editable, locked]);
  const rows = records.result?.rows.filter(row => row.stepKey === stepKey) ?? [];
  if (!editable && !rows.length) return null;
  async function send() {
    const supplier = people?.find(person => person.id === recipient);
    if (locked || saving.current || (!material.trim() && !note.trim()) || !supplier) return;
    saving.current = true; setBusy(true); onPending(true); setError(""); setMessage("");
    try {
      await api.command({ op: "request", caseId, stepKey, recipientId: recipient, note: note.trim() || material.trim(), ...(material.trim() ? { material: material.trim() } : {}), ...(dotKey ? { dotKey } : {}) });
      window.dispatchEvent(new Event(stageHelpChanged));
      if (mounted.current) { setNote(""); setMaterial(""); setRecipient(""); setDotKey(undefined); setMessage(`${supplier.name} 님에게 ${material.trim() || "단계 자료"} 요청을 보냈습니다.`); }
    } catch (e) { if (mounted.current) setError(errorText(e)); }
    finally { saving.current = false; if (mounted.current) { setBusy(false); onPending(false); } }
  }
  return <div className="workflow-stage-help">
    <button type="button" aria-label={stepTitle + " 자료·도움 요청"} aria-expanded={open} disabled={busy || locked}
      onClick={() => { if (!open) { setDotKey(undefined); setNote(""); setMaterial(""); setMessage(""); setError(""); } setOpen(v => !v); }}>자료·도움 요청{rows.length ? ` ${rows.length}건` : ""}</button>
    {open && <div className="workflow-help-content">
      {rows.length > 0 && <ul className="workflow-help-items">{rows.map(row => <li key={row.id}>
        <a href={stageHelpHref(row.id)} onClick={e => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault(); window.dispatchEvent(new CustomEvent("workflow-stage-help-open", { detail: row.id }));
        }}><strong>{stageHelpLabel[row.state]} · {row.material || row.note}</strong><span>자료 제공 {row.recipientName} → 자료 수령 {row.senderName}</span>
          {row.material && row.note !== row.material && <span>{row.note}</span>}</a>
      </li>)}</ul>}
      {records.result?.error && <p role="alert">{records.result.error} <button type="button" onClick={records.refresh}>요청 이력 다시 조회</button></p>}
      {editable && <form onSubmit={e => { e.preventDefault(); void send(); }}><fieldset disabled={busy || locked}>
        <legend>단계 자료 요청</legend>
        <p>자료를 받을 사람 · 나 (요청자)</p>
        <label>요청할 자료<input maxLength={160} value={material} placeholder="예: 거래명세서" onChange={e => setMaterial(e.currentTarget.value)} /></label>
        <label>받는 담당자 (자료 제공)<select required value={recipient} onChange={e => setRecipient(e.currentTarget.value)}>
          <option value="">담당자 선택</option>{people?.map(row => <option value={row.id} key={row.id}>{row.name}{row.team ? ` · ${row.team}` : ""}</option>)}
        </select></label>
        {directoryError ? <p role="alert">{directoryError} <button type="button" onClick={() => setRetry(n => n + 1)}>담당자 다시 조회</button></p>
          : people && !people.length && <p>같은 기관에서 요청을 받을 담당자가 없습니다.</p>}
        <label>요청 내용<textarea ref={text} required={!material.trim()} maxLength={2000} rows={2} value={note} placeholder="필요한 자료나 도움을 적어 주세요." onChange={e => setNote(e.currentTarget.value)} /></label>
        <button type="submit" className="workflow-primary" disabled={!recipient || (!note.trim() && !material.trim()) || !people?.length}>요청 보내기</button>
      </fieldset></form>}
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    </div>}
  </div>;
}

function RequestDetail({ id, api, locked, setBusy, changed }: { id: string; api: StaffStageHelpApi; locked: boolean; setBusy: (v: boolean) => void; changed: () => void }) {
  const [record, setRow] = useState<{api: StaffStageHelpApi; row: StageHelpRequest}>(), [readError, setReadError] = useState("");
  const row = record?.api === api && record.row.id === id ? record.row : undefined;
  const [revision, setRevision] = useState(0), [draft, setDraft] = useState(""), [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null), working = useRef(false), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let valid = true; setReadError("");
    void api.get(id).then(data => { if (valid) setRow({api, row:data}); }).catch(e => { if (valid) { setRow(undefined); setReadError(errorText(e)); } });
    return () => { valid = false; };
  }, [api, id, revision]);
  async function act(action: () => Promise<void>, success = "") {
    if (working.current || locked) return;
    working.current = true; setBusy(true); setError(""); setMessage("");
    try {
      await action();
      if (mounted.current && success) { setMessage(success); setRevision(n => n + 1); changed(); }
    } catch (e) { if (mounted.current) { setError(errorText(e)); setRevision(n => n + 1); } }
    finally { working.current = false; if (mounted.current) setBusy(false); }
  }
  async function download(request: StageHelpRequest, original: StaffWorkflowFile) {
    const data = await api.download(request, original);
    if (!mounted.current) return;
    const url = URL.createObjectURL(data), a = document.createElement("a");
    a.href = url; a.download = original.name; document.body.append(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (!row) return readError ? <p role="alert">{readError} <button type="button" onClick={() => setRevision(n => n + 1)}>다시 조회</button></p> : <p role="status">현재 계정의 요청을 확인하고 있습니다.</p>;
  return <section className="workflow-stage-help-detail" aria-label={row.stepTitle + " 단계 자료 요청"}>
    <p className="workflow-help-case">{row.caseTitle}</p><h3>{row.stepTitle}</h3>
    {row.dotTitle && <p><strong>DOT 업무</strong> · {row.dotTitle}</p>}
    <p className="workflow-help-state">{stageHelpLabel[row.state]}</p>
    <dl><dt>요청자 · 자료 받을 사람</dt><dd>{row.senderName} · <time dateTime={row.requestedAt}>{when(row.requestedAt)}</time></dd>
      <dt>자료를 보낼 담당자</dt><dd>{row.recipientName}</dd>
      <dt>요청 자료</dt><dd>{row.material || row.note}</dd>
      {row.material && row.note !== row.material && <><dt>요청 내용</dt><dd>{row.note}</dd></>}
      {row.answeredAt && <><dt>답변</dt><dd>{row.response || "자료 제출"} · <time dateTime={row.answeredAt}>{when(row.answeredAt)}</time></dd></>}
      {row.resolvedAt && <><dt>확인 완료</dt><dd>{row.resolverName && row.resolverName + " · "}<time dateTime={row.resolvedAt}>{when(row.resolvedAt)}</time></dd></>}
    </dl>
    {row.files.length > 0 && <section><h4>제출한 원본</h4><ul className="workflow-help-items">{row.files.map(original => <li key={original.id}>
      <button type="button" disabled={locked} onClick={() => void act(() => download(row, original))}>{original.name}</button>
      <small>{original.uploaderName} · {when(original.uploadedAt)}</small></li>)}</ul></section>}
    {api.isSupplier(row) && <StageHelpHistory api={api} row={row} locked={locked} useAnswer={previous => {
      const next = draft ? draft + "\n" + previous : previous;
      if (next.length > 2000) { setError("답변은 2,000자까지 입력할 수 있습니다. 현재 답변의 내용을 줄여 주세요."); return; }
      setError(""); setDraft(next);
      setMessage("이전 답변을 답변란에 넣었습니다.");
    }} download={(source, original) => void act(() => download(source, original))}
      submitFile={(source, original) => void act(async () => { await api.reuseFile(row.id, source.id, original.id); },
        row.senderName + " 님에게 보낼 자료에 추가했습니다.")} />}
    {row.canAnswer && <fieldset disabled={locked}><legend>요청에 답변</legend>
      <label>응답 자료 파일<input ref={input} type="file" accept={staffWorkflowFileAccept} onChange={e => setFile(e.currentTarget.files?.[0] ?? null)} /></label>
      <button type="button" disabled={!file} onClick={() => file && void act(async () => {
        await api.upload(row, file); if (mounted.current) { setFile(null); if (input.current) input.current.value = ""; }
      }, "이 단계에 원본 자료를 저장했습니다.")}>자료 제출</button>
      <label>답변 내용<textarea rows={2} maxLength={2000} value={draft} onChange={e => setDraft(e.currentTarget.value)} /></label>
      <button type="button" className="workflow-primary" disabled={!!file || (!draft.trim() && !row.files.length)} onClick={() => void act(async () => {
        await api.command({ op: "answer", id, note: draft.trim() }); if (mounted.current) setDraft("");
      }, "요청한 담당자에게 답변을 보냈습니다.")}>답변 보내기</button>
    </fieldset>}
    {row.canResolve && <button type="button" disabled={locked} className="workflow-primary" onClick={() => void act(async () => {
      await api.command({ op: "resolve", id });
    }, "이 요청을 확인 완료했습니다.")}>확인 완료</button>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    {row.canOpenCase && <a href={`?view=common-staff-duties&dutyCase=${encodeURIComponent(row.caseId)}&dutyStep=${encodeURIComponent(row.stepKey)}`}>업무 단계 열기</a>}
  </section>;
}

export function StageHelpMailbox({ api }: { api: StaffStageHelpApi; actorId: string }) {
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
  return <details className="workflow-stage-mailbox" open={open} onToggle={e => {
    setOpen(e.currentTarget.open);
    if (entry.current && !e.currentTarget.open) {
      entry.current = false; const url = new URL(window.location.href); url.searchParams.delete("stageInbox"); history.replaceState(history.state, "", url);
    }
  }}>
    <summary ref={summary}>단계 자료 요청함 <span data-stage-help-count-label /></summary>
    {open && (error ? <p role="alert">{error} <button type="button" onClick={() => setVersion(n => n + 1)}>다시 조회</button></p>
      : rows?.length ? <ul className="workflow-help-items">{rows.map(row => <li key={row.id}><button type="button"
        onClick={() => window.dispatchEvent(new CustomEvent("workflow-stage-help-open", { detail: row.id }))}>
        {row.caseTitle} · {row.stepTitle}{row.material && <span>{row.material}</span>} <small>자료 제공 {row.recipientName} → 자료 수령 {row.senderName} · {stageHelpLabel[row.state]}</small>
      </button></li>)}</ul> : <p role="status">{rows ? "현재 계정의 단계 자료 요청이 없습니다." : "요청을 불러오고 있습니다."}</p>)}
  </details>;
}

export function StageHelpRoute({ api, onChanged }: { api: StaffStageHelpApi; onChanged: () => void }) {
  const [id, setId] = useState(() => new URLSearchParams(window.location.search).get("stageHelp"));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const open = (e: Event) => {
      const key = (e as CustomEvent).detail;
      if (busy || !opsUUID(key)) return;
      const url = new URL(window.location.href); url.searchParams.set("stageHelp", key);
      history.replaceState(history.state, "", url); setId(key);
    };
    window.addEventListener("workflow-stage-help-open", open);
    return () => window.removeEventListener("workflow-stage-help-open", open);
  }, [busy]);
  if (!id) return null;
  return <CalendarDrawerShell title="단계 자료 요청" blocked={busy} onClose={() => {
    const url = new URL(window.location.href); url.searchParams.delete("stageHelp");
    history.replaceState(history.state, "", url); setId(null);
  }}>{opsUUID(id) ? <RequestDetail key={id} api={api} id={id} locked={busy} setBusy={setBusy} changed={() => {
    window.dispatchEvent(new Event(stageHelpChanged)); onChanged();
  }} /> : <p role="alert">자료 요청 주소를 확인해 주세요.</p>}</CalendarDrawerShell>;
}

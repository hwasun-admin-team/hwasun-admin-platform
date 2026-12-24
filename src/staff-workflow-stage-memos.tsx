import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { SharedDutyError } from "./shared-staff-duty-api";
import { WorkflowActionIcon } from "./workflow-action-button";
import { stageMemoLimit, type StaffStageMemoApi, type WorkflowStageMemo } from "./staff-workflow-stage-memos-api";
import "./staff-workflow-stage-memos.css";

const dateTime = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });

export function WorkflowStageMemos({ api, caseId, stepKey, reloadToken, locked, onPending, renderReferences }: {
  api: StaffStageMemoApi; caseId: string; stepKey: string; reloadToken: number; locked: boolean;
  onPending: (pending: boolean) => void;
  renderReferences: (memoCount: number | undefined, refreshButton: ReactNode) => ReactNode;
}) {
  const [rows, setRows] = useState<WorkflowStageMemo[] | null>(null);
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [message, setMessage] = useState("");
  const [original, setOriginal] = useState<WorkflowStageMemo | null>(null);
  const [text, setText] = useState("");
  const [shared, setShared] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const writing = useRef(false);
  const mounted = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const visibilityId = useId();
  const contentId = useId();
  const refresh = useCallback(() => setRetry(value => value + 1), []);
  const dirty = text !== (original?.text ?? "") || shared !== (original?.shared ?? false);
  const latest = rows?.find(row => row.id === original?.id);
  const stale = !!original && !!rows && original.revision !== latest?.revision;
  const pending = dirty || saving;

  useEffect(() => {
    mounted.current = true;
    const onFocus = () => { if (!document.hidden) refresh(); };
    window.addEventListener("focus", onFocus);
    return () => { mounted.current = false; window.removeEventListener("focus", onFocus); };
  }, [refresh]);
  useEffect(() => { onPending(pending); }, [pending, onPending]);
  useEffect(() => () => onPending(false), [onPending]);

  useEffect(() => {
    let active = true;
    setRows(null); setReadError("");
    void api.list(caseId, stepKey).then(result => {
      if (active) setRows(result);
    }).catch(cause => {
      if (!active) return;
      if (cause instanceof SharedDutyError && cause.code === "access") {
        api.refreshPreviews(caseId);
        setOriginal(null); setText(""); setShared(false); setMessage("");
      }
      setReadError(cause instanceof Error ? cause.message : "단계 메모를 불러오지 못했습니다.");
    });
    return () => { active = false; };
  }, [api, caseId, stepKey, reloadToken, retry]);

  function edit(row: WorkflowStageMemo | null) {
    setOriginal(row); setText(row?.text ?? ""); setShared(row?.shared ?? false);
    setMessage(""); setWriteError("");
    textarea.current?.focus();
  }
  const canSave = !!rows && !locked && !stale && dirty && !!text.trim();
  useCalendarDrawerDraft({ dirty, busy: saving, label: "단계 메모 저장", canSave, save });
  async function save() {
    if (!canSave || writing.current) return false;
    writing.current = true; setSaving(true); setMessage(""); setWriteError("");
    try {
      await api.save(caseId, stepKey, original, text, shared);
      if (!mounted.current) return false;
      edit(null); setMessage(shared ? "업무 열람자에게 메모를 공유했습니다." : "나만 볼 수 있도록 메모를 저장했습니다.");
      refresh();
      return true;
    } catch (cause) {
      if (!mounted.current) return false;
      setWriteError(cause instanceof Error ? cause.message : "메모를 저장하지 못했습니다. 다시 시도해 주세요.");
      if (cause instanceof SharedDutyError && cause.code !== "unavailable") refresh();
      return false;
    } finally {
      writing.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  const refreshButton = <button type="button" className="workflow-notes-refresh"
    title="메모 새로고침" aria-label="메모 새로고침" disabled={locked || saving}
    onClick={() => { refresh(); api.refreshPreviews(caseId); }}><WorkflowActionIcon icon="refresh" /></button>;
  return <>
    {renderReferences(rows?.length, refreshButton)}
    <section className="workflow-stage-memos" aria-label="단계 메모">
    {readError ? <p role="alert">{readError}</p> : !rows ? <p role="status">메모를 불러오는 중입니다.</p> :
      <>
        {rows.length > 0 && <ul aria-label="저장한 단계 메모">{rows.map(row => <li key={row.id}>
          <header><strong>{row.authorName}</strong>
            <span data-shared={row.shared}>{row.shared ? "업무 열람자에게 공유" : "나만 보기"}</span>
          </header>
          <p>{row.text}</p>
          <div className="workflow-memo-meta">
            <time dateTime={row.updatedAt}>{dateTime.format(new Date(row.updatedAt))}{row.revision > 1 && " 수정"}</time>
            {row.mine && <button type="button" disabled={locked || saving || dirty} onClick={() => edit(row)}>메모 수정</button>}
          </div>
        </li>)}</ul>}
        <form onSubmit={event => { event.preventDefault(); void save(); }} aria-label={original ? "단계 메모 수정" : "단계 메모 작성"}>
          <fieldset disabled={locked || saving}>
            <div className="workflow-memo-label">
              <label htmlFor={contentId}>메모 내용</label>
              {original && <span>수정 중</span>}
              <span>{text.length.toLocaleString("ko-KR")} / {stageMemoLimit.toLocaleString("ko-KR")}자</span>
            </div>
            <textarea id={contentId} ref={textarea} rows={3} maxLength={stageMemoLimit} required
              placeholder="이 단계에서 확인할 내용을 적어 주세요."
              value={text} onChange={event => setText(event.currentTarget.value)} />
            <div className="workflow-memo-visibility">
              <label className="workflow-memo-share"><input type="checkbox" checked={shared} aria-describedby={visibilityId}
                onChange={event => setShared(event.currentTarget.checked)} />이 업무를 볼 수 있는 사람에게 공유</label>
              <p id={visibilityId}>{shared ? "저장하면 업무 열람자에게도 보입니다." : "저장하면 나만 볼 수 있습니다."}</p>
            </div>
            {stale && <p role="alert">메모가 변경되었습니다. 최신 내용을 확인한 뒤 다시 편집해 주세요.</p>}
            <div className="workflow-controls">
              {(dirty || original) && <button type="button" onClick={() => edit(null)}>{original ? "수정 취소" : "작성 취소"}</button>}
              {stale && latest && <button type="button" onClick={() => edit(latest)}>최신 메모로 다시 편집</button>}
              <button type="submit" className="workflow-primary" disabled={stale || !text.trim() || !dirty}>메모 저장</button>
            </div>
          </fieldset>
        </form>
      </>}
    {!rows && dirty && !saving && <button type="button" onClick={() => edit(null)}>{original ? "수정 취소" : "작성 취소"}</button>}
    {message && <p role="status" data-status-toast="">{message}</p>}
    {writeError && <p role="alert">{writeError}</p>}
    </section>
  </>;
}

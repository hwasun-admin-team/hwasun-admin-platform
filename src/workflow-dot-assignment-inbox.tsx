import { useCallback, useEffect, useRef, useState } from "react";
import { opsUUID } from "./operations-model";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import { staffWorkflowFileAccept, type StaffWorkflowFile, type createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import { dotAssignmentChanged, dotAssignmentOpened, openDotAssignment } from "./workflow-dot-assignment-events";
import { dotDates, dotDateSummary, dotDateValues, DotPlanDates, validDotDates } from "./workflow-dot-plan-dates";
import { DotPlanEditor, dotPlanError, type DotPlanApi } from "./workflow-dot-plan-editor";

type WorkflowApi = ReturnType<typeof createStaffWorkflowApi>;
type FilesApi = ReturnType<typeof createStaffWorkflowFilesApi>;

function useRequestRefresh(enabled: boolean) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    if (!enabled) return;
    function whileVisible() { if (!document.hidden) refresh(); }
    const timer = window.setInterval(whileVisible, 60000);
    window.addEventListener(dotAssignmentChanged, refresh);
    window.addEventListener("focus", whileVisible);
    document.addEventListener("visibilitychange", whileVisible);
    return () => {
      clearInterval(timer); window.removeEventListener(dotAssignmentChanged, refresh);
      window.removeEventListener("focus", whileVisible); document.removeEventListener("visibilitychange", whileVisible);
    };
  }, [enabled, refresh]);
  return { revision, refresh };
}

export function DotAssignmentMailbox({ api, actorId }: { api: DotPlanApi; actorId: string }) {
  const [open, setOpen] = useState(false), [direction, setDirection] = useState("received"), [state, setState] = useState("all");
  const [result, setResult] = useState<{ api: DotPlanApi; rows: WorkflowDotPlan[] }>(), [error, setError] = useState("");
  const { revision, refresh } = useRequestRefresh(open);
  useEffect(() => {
    if (!open) { setResult(undefined); return; }
    let active = true; setError("");
    void api.mine().then(rows => { if (active) setResult({ api, rows }); })
      .catch(e => { if (active) { setResult(undefined); setError(dotPlanError(e)); } });
    return () => { active = false; };
  }, [api, open, revision]);
  const rows = result?.api === api ? result.rows.filter(row =>
    (direction === "received" ? row.assigneeId === actorId : row.requesterId === actorId && !!row.assigneeId) &&
    (state === "all" || (state === "done") === row.done)) : undefined;
  return <details className="workflow-stage-mailbox" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>점 업무 협조 요청함</summary>
    {open && <div className="workflow-dot-assignment">
      <div className="workflow-dot-dates"><label>요청 구분<select value={direction} onChange={e => setDirection(e.target.value)}>
        <option value="received">받은 요청</option><option value="sent">보낸 요청</option></select></label>
        <label>완료 상태<select value={state} onChange={e => setState(e.target.value)}>
          <option value="all">전체</option><option value="open">진행 중</option><option value="done">완료</option></select></label></div>
      {error ? <p role="alert">{error} <button type="button" onClick={refresh}>다시 조회</button></p>
        : rows?.length ? <ul className="workflow-help-items">{rows.map(row => <li key={row.id}><button type="button" onClick={() => openDotAssignment(row.id)}>
          <strong>{row.dotTitle}</strong><span>{row.caseTitle} · {row.stepTitle}</span>
          <small>{direction === "received" ? row.requesterName : row.assigneeName} · {dotDateSummary(row)} · {row.done ? "완료" : "진행 중"}</small>
        </button></li>)}</ul> : <p role="status">{rows ? "해당하는 협조 요청이 없습니다." : "협조 요청을 불러오는 중입니다."}</p>}
    </div>}
  </details>;
}

export function DotAssignmentRoute({ api, fileApi, actorId, onChanged }: {
  api: WorkflowApi; fileApi: FilesApi; actorId: string; onChanged: () => void;
}) {
  const [id, setId] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => {
    function open(event: Event) {
      const key = (event as CustomEvent<unknown>).detail;
      if (!busy && opsUUID(key)) setId(key);
    }
    window.addEventListener(dotAssignmentOpened, open);
    return () => window.removeEventListener(dotAssignmentOpened, open);
  }, [busy]);
  return id && <CalendarDrawerShell title="점 업무 상세" blocked={busy} onClose={() => setId(null)}>
    <DotAssignmentDetail key={id} id={id} api={api} fileApi={fileApi} actorId={actorId} busy={busy} setBusy={setBusy} onChanged={onChanged} onRevoked={() => setId(null)} />
  </CalendarDrawerShell>;
}

function DotAssignmentDetail({ id, api, fileApi, actorId, busy, setBusy, onChanged, onRevoked }: {
  id: string; api: WorkflowApi; fileApi: FilesApi; actorId: string; busy: boolean; setBusy: (value: boolean) => void; onChanged: () => void; onRevoked: () => void;
}) {
  const [result, setResult] = useState<{ api: WorkflowApi; row: WorkflowDotPlan }>(), [readError, setReadError] = useState("");
  const [editing, setEditing] = useState<"date" | "assignment" | "cancel" | null>(null);
  const [editRevision, setEditRevision] = useState<number>();
  const [responseRevision, setResponseRevision] = useState<number>();
  const [dates, setDates] = useState(() => dotDates()), [response, setResponse] = useState<string | null>(null), [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState(""), [feedback, setFeedback] = useState("");
  const [originals, setOriginals] = useState<StaffWorkflowFile[]>();
  const fileInput = useRef<HTMLInputElement>(null), working = useRef(false);
  const { revision, refresh } = useRequestRefresh(true);
  const row = result?.api === api ? result.row : undefined;
  useEffect(() => {
    let active = true; setReadError("");
    void api.dotPlans.get(id).then(row => { if (active) setResult({ api, row }); })
      .catch(e => { if (active) { setResult(undefined); setReadError(dotPlanError(e)); } });
    return () => { active = false; };
  }, [api, id, revision]);
  const caseId = row?.caseId;
  const loadPeople = useCallback(async () => caseId ? (await api.flow(caseId)).recipients : [], [api, caseId]);
  useEffect(() => {
    if (!row?.canManage || !caseId || editing !== "assignment") return;
    let active = true; setOriginals(undefined);
    void fileApi.list(caseId).then(files => { if (active) setOriginals(files); }).catch(() => { if (active) setOriginals(undefined); });
    return () => { active = false; };
  }, [fileApi, caseId, row?.canManage, editing]);
  async function act(operation: () => Promise<unknown>, message: string, relinquishAccess = false) {
    if (working.current || busy) return;
    working.current = true; setBusy(true); setError(""); setFeedback("");
    try {
      await operation();
      if (message) {
        if (relinquishAccess) {
          window.dispatchEvent(new Event(dotAssignmentChanged)); onChanged(); onRevoked(); return;
        }
        try {
          const latest = await api.dotPlans.get(id);
          setResult({ api, row: latest });
        } catch (e) {
          setResult(undefined); setReadError(dotPlanError(e));
        }
        setEditing(null); setFeedback(message); window.dispatchEvent(new Event(dotAssignmentChanged)); onChanged();
      }
    } catch (e) { setError(dotPlanError(e)); refresh(); }
    finally { working.current = false; setBusy(false); }
  }
  if (!row) return <div className="workflow-dot-assignment">{readError
    ? <p role="alert">{readError} <button type="button" onClick={refresh}>다시 조회</button></p>
    : <p role="status">점 업무를 확인하고 있습니다.</p>}</div>;
  const canWork = row.canWork || row.canManage;
  const received = row.assigneeId === actorId && row.canWork;
  const files = [...new Map([...row.sharedFiles, ...row.files].map(item => [item.id, item])).values()];
  const responseValue = response ?? row.response;
  const responseStale = response !== null && responseRevision !== row.revision;
  const editStale = editing !== null && editRevision !== row.revision;
  function beginEdit(next: "date" | "assignment" | "cancel") {
    setEditRevision(row!.revision); setEditing(next);
  }
  return <section className="workflow-dot-assignment" aria-label={row.dotTitle + " 점 업무"}>
    <p>{row.caseTitle} · {row.stepTitle}{row.occurrenceOn && " · " + row.occurrenceOn + " 회차"}</p>
    <h3>{row.dotTitle}</h3>
    <dl><dt>일정</dt><dd>{dotDateSummary(row)}</dd><dt>상태</dt><dd>{row.done ? "완료" : "진행 중"}</dd>
      {row.leadTeam && <><dt>주관 팀</dt><dd>{row.leadTeam}</dd></>}
      <dt>예산·결제</dt><dd>{row.budgetBadge}</dd>
      {row.assigneeId && <><dt>요청자</dt><dd>{row.requesterName}</dd><dt>협조 담당자</dt><dd>{row.assigneeName}</dd>
        <dt>요청 내용</dt><dd>{row.note}</dd></>}
      {row.response && <><dt>제출 내용</dt><dd>{row.response}</dd></>}
    </dl>
    {files.length > 0 && <div><h4>제공·제출 자료</h4><ul>{files.map(item => <li key={item.id}><button type="button" disabled={busy}
      onClick={() => void act(async () => saveWorkflowFile(await api.dotPlans.download(row, item), item.name), "")}>{item.name} 다운로드</button></li>)}</ul></div>}
    <fieldset disabled={busy}>
      {received && !row.done && <><label>수행 내용<textarea rows={3} maxLength={2000} value={responseValue}
        onChange={e => { if (response === null) setResponseRevision(row.revision); setResponse(e.target.value); }} /></label>
        <button type="button" disabled={responseStale || !responseValue.trim() || responseValue.trim() === row.response} onClick={() =>
          void act(async () => { await api.dotPlans.respond(row, responseValue.trim()); setResponse(null); }, "수행 내용을 제출했습니다.")}>내용 제출</button>
        {responseStale && <p role="alert">점 업무가 변경되었습니다. <button type="button" onClick={() => setResponse(null)}>저장된 수행 내용 다시 보기</button></p>}
        <label>제출할 파일<input type="file" ref={fileInput} accept={staffWorkflowFileAccept} onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
        <button type="button" disabled={!file} onClick={() => file && void act(async () => {
          await api.dotPlans.upload(row, file); setFile(null); if (fileInput.current) fileInput.current.value = "";
        }, "점 업무 자료를 제출했습니다.")}>파일 제출</button></>}
      {canWork && !editing && <div className="workflow-controls">
        <button type="button" className="workflow-primary" onClick={() => void act(() => api.dotPlans.setDone(row, !row.done),
          row.done ? "점 업무를 진행 중으로 되돌렸습니다." : "점 업무를 완료했습니다.")}>{row.done ? "점 업무 완료 취소" : "점 업무 완료"}</button>
        <button type="button" onClick={() => { setDates(dotDates(row)); beginEdit("date"); }}>일정 변경</button>
        {row.canManage && <button type="button" onClick={() => beginEdit("assignment")}>협조 배정 변경</button>}
        {row.assigneeId && <button type="button" onClick={() => beginEdit("cancel")}>협조 배정 취소</button>}
      </div>}
      {editing === "date" && canWork && <><DotPlanDates dates={dates} change={setDates} /><div className="workflow-controls">
        <button type="button" onClick={() => setEditing(null)}>취소</button><button type="button" disabled={!validDotDates(dates) || editStale}
          onClick={() => { const datesToSave = dotDateValues(dates);
            void act(() => api.dotPlans.reschedule(row, datesToSave.startOn, datesToSave.dueOn), "일정을 변경했습니다.");
          }}>일정 저장</button></div></>}
      {editing === "cancel" && canWork && <div><p>이 점 업무의 협조 배정을 취소할까요?</p>
        <button type="button" onClick={() => setEditing(null)}>계속 배정</button>
        <button type="button" disabled={editStale} onClick={() => void act(() => api.dotPlans.cancel(row), "협조 배정을 취소했습니다.", !row.canManage)}>배정 취소 확인</button></div>}
      {editStale && editing !== "assignment" && <p role="alert">점 업무가 변경되었습니다. 취소한 뒤 최신 상태에서 다시 열어 주세요.</p>}
    </fieldset>
    {editing === "assignment" && row.canManage && <DotPlanEditor api={api.dotPlans} target={{
      caseId: row.caseId, stepKey: row.stepKey, dotKey: row.dotKey, title: row.dotTitle, occurrenceOn: row.occurrenceOn,
    }} primaryId={row.requesterId} actorId={actorId} files={originals ?? []} filesReady={!!originals} loadPeople={loadPeople}
      onSaved={onChanged} onClose={() => setEditing(null)} />}
    {error && <p role="alert">{error}</p>}{feedback && <p role="status">{feedback}</p>}
  </section>;
}

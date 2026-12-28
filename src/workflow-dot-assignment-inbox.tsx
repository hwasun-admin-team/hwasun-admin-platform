import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { SubmissionRecall } from "./workflow-submission-recall";
import { EvidenceAccessControl } from "./staff-evidence-access-control";
import { opsUUID } from "./operations-model";
import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { dotAssignmentHold, dotCancelQuestion } from "./workflow-dot-assignment-guard";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { StaffWorkflowFile, createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import { WorkflowFilePicker } from "./staff-workflow-file-picker";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import { dotAssignmentChanged, dotAssignmentOpened, takeDotAssignmentEntry, type DotEntry } from "./workflow-dot-assignment-events";
import { workingReceipt } from "./receipt-action";
import { DutyDeadlineBadge } from "./duty-late-badge";
import { calendarCooperation, dutyDeadline } from "./shared-duty-calendar-signals";
import { seoulToday } from "./directory-presentation";
import { dotDates, dotDateSummary, dotDateValues, DotPlanDates, validDotDates } from "./workflow-dot-plan-dates";
import { DotPlanEditor, dotPlanError } from "./workflow-dot-plan-editor";
import { DotPeople, DotRoute, dotRoles } from "./workflow-dot-roles";
import { DotAdjustmentPanel, openDotProposal } from "./workflow-dot-adjustment";
import { WorkResponses } from "./work-response";
import { dotTurnKey, matchesReceipt, refreshWorkReceipts, useWorkReceipts } from "./work-receipts";
import { DotConversation } from "./dot-conversation";
import { MaterialReviewDetail } from "./material-gaps";
import { atDot, pendingCaption } from "./dot-material-status";
import { gapKey, materialSnapshot, registerMaterial, watchMaterials } from "./pending-materials";
import { WorkflowActionIcon } from "./workflow-action-button";

type WorkflowApi = ReturnType<typeof createStaffWorkflowApi>;
type FilesApi = ReturnType<typeof createStaffWorkflowFilesApi>;
const fileTime = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });

function useRequestRefresh(enabled: boolean) {
  const ownEvent = useRef<Event | null>(null);
  function notify() {
    const event = new Event(dotAssignmentChanged);
    ownEvent.current = event;
    try { window.dispatchEvent(event); } finally { ownEvent.current = null; }
  }
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    if (!enabled) return;
    function whileVisible() { if (!document.hidden) refresh(); }
    const timer = window.setInterval(whileVisible, 60000);
    const changed = (event: Event) => { if (event !== ownEvent.current) refresh(); };
    window.addEventListener(dotAssignmentChanged, changed);
    window.addEventListener("focus", whileVisible);
    document.addEventListener("visibilitychange", whileVisible);
    return () => {
      clearInterval(timer); window.removeEventListener(dotAssignmentChanged, changed);
      window.removeEventListener("focus", whileVisible); document.removeEventListener("visibilitychange", whileVisible);
    };
  }, [enabled, refresh]);
  return { revision, refresh, notify };
}

export function DotAssignmentRoute({ api, fileApi, actorId, remoteRevision = 0, onChanged, onPlanSaved = onChanged }: {
  api: WorkflowApi; fileApi: FilesApi; actorId: string; onChanged: () => void; onPlanSaved?: () => void; remoteRevision?: number;
}) {
  const [entry, setEntry] = useState<DotEntry | null>(null), [busy, setBusy] = useState(false);
  const id = entry?.id;
  const navigation = useRef<DrawerNavigation | null>(null);
  useLayoutEffect(() => {
    const entry = takeDotAssignmentEntry();
    if (entry) setEntry(entry);
  }, []);
  useEffect(() => {
    function open(event: Event) {
      const key = (event as CustomEvent<unknown>).detail;
      if (busy || !opsUUID(key) || key.toLowerCase() === id) return;
      const next = () => setEntry({id:key.toLowerCase()});
      if (navigation.current) navigation.current(next); else next();
    }
    window.addEventListener(dotAssignmentOpened, open);
    return () => window.removeEventListener(dotAssignmentOpened, open);
  }, [id, busy]);
  return id && <CalendarDrawerShell navigation={navigation} title="점 업무 상세" blocked={busy} onClose={() => setEntry(null)}>
    <DotAssignmentDetail key={id} initialAction={entry?.action} remoteRevision={remoteRevision} id={id} api={api} fileApi={fileApi} actorId={actorId} busy={busy} setBusy={setBusy} onChanged={onChanged} onPlanSaved={onPlanSaved} onRevoked={() => setEntry(null)} />
  </CalendarDrawerShell>;
}

function DotAssignmentDetail({ id, api, fileApi, actorId, busy, setBusy, remoteRevision, onChanged, onPlanSaved, onRevoked, initialAction }: {
  initialAction?: DotEntry["action"];
  id: string; api: WorkflowApi; fileApi: FilesApi; actorId: string; busy: boolean; setBusy: (value: boolean) => void; onChanged: () => void; onPlanSaved: () => void; remoteRevision: number; onRevoked: () => void;
}) {
  const [result, setResult] = useState<{ api: WorkflowApi; row: WorkflowDotPlan }>(), [readError, setReadError] = useState("");
  const [editing, setEditing] = useState<"date" | "assignment" | "cancel" | null>(null);
  const [editRevision, setEditRevision] = useState<number>();
  const [responseRevision, setResponseRevision] = useState<number>();
  const [dates, setDates] = useState(() => dotDates()), [response, setResponse] = useState<string | null>(null), [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState(""), [feedback, setFeedback] = useState("");
  const [originals, setOriginals] = useState<StaffWorkflowFile[]>();
  const [adjustmentDraft, setAdjustmentDraft] = useState(false);
  const working = useRef(false);
  const assignmentHintId = useId();
  const { revision, refresh, notify } = useRequestRefresh(true);
  const row = result?.api === api ? result.row : undefined;
  const detailGeneration = useRef(0);
  useEffect(() => {
    const generation = ++detailGeneration.current;
    setReadError("");
    void api.dotPlans.get(id).then(row => {
      if (generation === detailGeneration.current) setResult({ api, row });
    }).catch(e => {
      if (generation === detailGeneration.current) { setResult(undefined); setReadError(dotPlanError(e)); }
    });
    return () => { detailGeneration.current++; };
  }, [api, id, revision, remoteRevision]);
  const [asking,setAsking]=useState(false);
  const [questionDraft,setQuestionDraft]=useState(false);
  const receipts=useWorkReceipts(row?.occurrenceOn);
  const receipt=row?.assigneeId ? receipts.find(r=>matchesReceipt(r,"dot",row.id,row.occurrenceOn??null,row.assigneeId)) : undefined;
  useEffect(()=>{setAsking(false);},[receipt?.turnAt,receipt?.recipientId,receipt?.done]);
  const caseId = row?.caseId;
  const cooperation = calendarCooperation(row, actorId);
  const recipient = !!cooperation && row?.assigneeId === actorId;
  const offered = row?.adjustment?.status === "offered" && !row.done;
  const pending = offered || (row?.adjustment?.status === "pending" && !row.done);
  // A notification link only opens an editor. Recheck both the live receipt and
  // the assignment before showing it, and never reopen after dismissal or refresh.
  const requestedEditor = useRef(initialAction);
  useEffect(() => {
    const kind = requestedEditor.current;
    if (!kind || !row || !receipt) return;
    requestedEditor.current = undefined;
    if (!recipient || !row.canWork || row.done || busy || editing || pending ||
      !receipt.canRespond || receipt.done || row.requesterId === actorId ||
      (row.daily && row.occurrenceOn && row.occurrenceOn > seoulToday()) ||
      (kind === "transfer" ? row.response.trim() || row.files.length : row.daily)) return;
    openDotProposal(row.id, kind);
  }, [row, receipt, recipient, busy, editing, pending, actorId]);
  const manage = !!row && !recipient && (row.canManage || !cooperation && row.canWork);
  const editable = !!row && manage && !pending && !row.done;
  const loadPeople = useCallback(async () => caseId ? (await api.flow(caseId)).recipients : [], [api, caseId]);
  useEffect(() => {
    if (!editable || !row?.canManage || !caseId || editing !== "assignment") return;
    let active = true; setOriginals(undefined);
    void fileApi.list(caseId).then(files => { if (active) setOriginals(files); }).catch(() => { if (active) setOriginals(undefined); });
    return () => { active = false; };
  }, [fileApi, caseId, row?.canManage, editable, editing]);
  async function act(operation: () => Promise<unknown>, message: string, relinquishAccess = false, saved = onChanged) {
    if (working.current || busy) return false;
    working.current = true; setBusy(true); setError(""); setFeedback("");
    try {
      await operation();
      if (message) {
        // Run the lists and the detail read in parallel after the write succeeds.
        // This dialog owns the explicit get below, so ignore its own event.
        notify();
        refreshWorkReceipts();
        saved();
        if (relinquishAccess) { onRevoked(); return true; }
        const generation = ++detailGeneration.current;
        setReadError("");
        try {
          const latest = await api.dotPlans.get(id);
          if (generation !== detailGeneration.current) { setEditing(null); setFeedback(message); return true; }
          setResult({ api, row: latest });
          // A separate upload or proposal can advance the plan while the
          // recipient is still composing their reply. Keep that draft usable
          // only when the saved reply and both parties are unchanged.
          if (row && responseRevision === row.revision && latest.response === row.response &&
              latest.assigneeId === actorId && latest.requesterId === row.requesterId &&
              latest.revision === row.revision + 1) setResponseRevision(latest.revision);
        } catch (e) {
          if (generation === detailGeneration.current) { setResult(undefined); setReadError(dotPlanError(e)); }
        }
        setEditing(null); setFeedback(message);
      }
      return true;
    } catch (e) { setError(dotPlanError(e)); refresh(); return false; }
    finally { working.current = false; setBusy(false); }
  }
  const canRespond = !!row && row.assigneeId === actorId && row.canWork && !row.done && response !== null &&
    responseRevision === row.revision && !!response.trim() && response.trim() !== row.response;
  const sendResponse = () => row && canRespond && response !== null ? act(async () => {
    await api.dotPlans.respond(row, response.trim()); setResponse(null);
  }, "수행 내용을 제출했습니다.") : Promise.resolve(false);
  const materials = useSyncExternalStore(watchMaterials, materialSnapshot);
  // A draft stays attached to its original requirement, even if a concurrent
  // upload, change of responsibility or handoff arrives while choosing a file.
  const [fileTarget, setFileTarget] = useState<{key:string; requestId:string}>();
  const requirement = row && materials.scope.endsWith(":" + actorId)
    ? atDot(materials.rows, row.caseId, row.stepKey, row.dotKey, row.occurrenceOn)
      ?.find(item => !item.occurrenceOn || !item.planId || item.planId === row.id) : undefined;
  const requiredHere = requirement?.canUpload ? requirement : undefined;
  const optionalHere = !!row?.canWork && row.assigneeId === actorId && !row.done;
  const targetKey = JSON.stringify([actorId, row?.id, requiredHere && gapKey(requiredHere), requiredHere?.planId]);
  const staleFile = !!file && (fileTarget?.key !== targetKey || !(requiredHere || optionalHere));
  const canUpload = !!file && !staleFile && (!!requiredHere || optionalHere);
  const upload = () => canUpload && row && file && fileTarget ? act(async () => {
    if (requiredHere) await registerMaterial(materials.scope, requiredHere, file, fileTarget.requestId);
    else await api.dotPlans.upload(row, file);
    setFile(null);
  }, requiredHere?.status==="correction" ? "자료를 다시 제출했습니다. 요청자의 검토를 기다립니다." : requiredHere ? "자료를 등록했습니다." : "점 업무 자료를 제출했습니다.") : Promise.resolve(false);
  const responseChanged = response !== null && response !== row?.response;
  useCalendarDrawerDraft({ dirty: responseChanged, busy, canSave: canRespond, label: "수행 내용 제출", save: sendResponse });
  useCalendarDrawerDraft({ dirty: !!file, busy, canSave: canUpload, label: "파일 제출", save: upload });
  const currentDates = dotDates(row);
  const datesChanged = editable && editing === "date" && (dates.mode !== currentDates.mode || dates.startOn !== currentDates.startOn || dates.dueOn !== currentDates.dueOn);
  const canReschedule = !!row && !row.daily && editable && editRevision === row.revision && validDotDates(dates);
  const saveDates = () => {
    if (!row || !canReschedule) return Promise.resolve(false);
    const { startOn, dueOn } = dotDateValues(dates);
    return act(() => api.dotPlans.reschedule(row, startOn, dueOn), "일정을 변경했습니다.", false, onPlanSaved);
  };
  useCalendarDrawerDraft({ dirty: datesChanged, busy, canSave: canReschedule, label: "일정 저장", save: saveDates });
  const recall = (fileId: string | null) => row ? act(async () => { await api.dotPlans.recall(row, fileId); },
    fileId ? "선택한 파일을 회수했습니다." : "제출을 회수했습니다.") : Promise.resolve(false);
  if (!row) return <div className="workflow-dot-assignment">{readError
    ? <p role="alert">{readError} <button type="button" onClick={refresh}>다시 조회</button></p>
    : <p role="status">점 업무를 확인하고 있습니다.</p>}</div>;
  const roles = cooperation ? dotRoles(row, actorId) : undefined;
  const canWork = row.canWork || row.canManage;
  const received = row.assigneeId === actorId && row.canWork;
  const directCompletion = received && recipient;
  const highlightCompletion = directCompletion && !row.done && !!workingReceipt(receipts, "dot", row.id, row.occurrenceOn ?? null, actorId);
  const pendingSubmission = received && (responseChanged || file !== null);
  const futureDaily = row.daily && row.occurrenceOn && row.occurrenceOn > seoulToday();
  const hold = offered ? "인계 요청이 끝난 뒤 일정과 배정을 바꿀 수 있습니다."
    : pending ? "조정 요청을 검토한 뒤 일정과 배정을 바꿀 수 있습니다."
    : dotAssignmentHold(row);
  const closingHint = offered ? "점 업무를 완료하면 동료에게 보낸 인계 요청이 종료됩니다."
    : "점 업무를 완료하면 검토 중인 조정 요청도 종료됩니다.";
  const ownDocuments = row.assigneeId ? row.files.filter(item=>item.isResponseOriginal===false) : [];
  const results = new Map(row.files.filter(item=>!ownDocuments.includes(item)).map(item => [item.id, item]));
  const provided = row.sharedFiles.filter(item => !results.has(item.id));
  const submitted = !!row.response.trim() || results.size > 0;
  const participant = actorId === row.requesterId || actorId === row.assigneeId || roles?.requester?.self;
  const limited = roles?.limited;
  const status = row.done ? (row.checkedWithStage ? "단계와 함께 완료" : cooperation ? "협조 완료" : "완료")
    : submitted ? "제출됨 · 업무 진행 중" : cooperation?.status ?? "진행 중";
  const attachments = (files: StaffWorkflowFile[], responseOriginal: boolean) => files.length > 0 &&
    <ul className="workflow-dot-documents" aria-label={responseOriginal ? "제출 파일" : "요청 원본 파일"}>
      {files.map(item => <li key={item.id}>
        <button type="button" className="workflow-dot-download" disabled={busy}
          onClick={() => void act(async () => saveWorkflowFile(await api.dotPlans.download(row, item), item.name), "")}>
          <span>{item.name}</span> 다운로드
        </button>
        <small>{item.uploaderName} · <time dateTime={item.uploadedAt}>{fileTime.format(new Date(item.uploadedAt))}</time></small>
        <EvidenceAccessControl api={fileApi.access} source="workflow" parentId={item.caseId} fileId={item.id}
          fileName={item.name} file={item} disabled={busy} responseOriginal={responseOriginal} />
        {responseOriginal && row.assigneeId === actorId && item.canRecallSubmission &&
          <SubmissionRecall fileName={item.name} disabled={busy} recall={() => recall(item.id)} />}
      </li>)}
    </ul>;
  const responseValue = response ?? row.response;
  const responseStale = responseChanged && responseRevision !== row.revision;
  const editStale = editing !== null && editRevision !== row.revision;
  function beginEdit(next: "date" | "assignment" | "cancel") {
    setEditRevision(row!.revision); setEditing(next);
  }
  const resultView=(
      <section aria-label="제출 내용과 결과" data-result="">
        <h4><WorkflowActionIcon icon="memo"/>제출 내용</h4>
        {roles ? (!row.response.trim() && results.size ? <span>제출자는 각 파일에 표시됩니다.</span> : <DotRoute roles={roles} result/>)
          : <span>협조 담당자 <b>{row.assigneeName || "미지정"}</b></span>}
        <p data-empty={!submitted}>{row.response.trim() || (results.size ? "파일만 제출했습니다."
          : limited ? "제출 내용은 참여자만 볼 수 있습니다."
          : !participant ? "표시할 제출 내용이 없습니다."
          : row.done ? "별도로 제출한 내용이나 파일이 없습니다." : "아직 제출한 내용이나 파일이 없습니다.")}</p>
        {!!results.size && <strong>제출 파일 {results.size}개</strong>}
        {attachments([...results.values()], true)}
        {row.assigneeId === actorId && (row.response || row.files.some(f => f.canRecallSubmission)) &&
          <SubmissionRecall disabled={busy} recall={() => recall(null)} />}
      </section>
  );
  const workEntry=received && !row.done ? <fieldset aria-label="업무 결과 제출" disabled={busy} className="dot-process">
      <div className="dot-submit">
        <label>수행 내용<textarea rows={2} maxLength={2000} value={responseValue}
          placeholder="처리한 내용이나 전달할 사항을 적어 주세요."
          onChange={e => {
            if (e.target.value === row.response) { setResponse(null); setResponseRevision(undefined); return; }
            if (response === null) setResponseRevision(row.revision);
            setResponse(e.target.value);
          }} /></label>
        <button type="button" disabled={!canRespond} onClick={() => void sendResponse()}>내용 제출</button>
        {responseStale && <p role="alert">점 업무가 변경되었습니다. <button type="button" onClick={() => setResponse(null)}>저장된 수행 내용 다시 보기</button></p>}
      </div>
    </fieldset> : null;
  const completion = <button type="button" className="workflow-primary" disabled={busy || !row.done && (pendingSubmission || !!futureDaily || adjustmentDraft || questionDraft)}
    aria-disabled={busy || undefined}
    aria-describedby={directCompletion ? assignmentHintId + "-title " + assignmentHintId : undefined}
    onClick={() => void act(() => api.dotPlans.setDone(row, !row.done),
      row.done ? "점 업무를 진행 중으로 되돌렸습니다." : "점 업무를 완료했습니다.", false, onPlanSaved)}>
    <WorkflowActionIcon icon={row.done ? "undo" : "check"}/>{directCompletion ? row.done ? "완료 취소" : "해당 업무 완료" : row.done ? "점 업무 완료 취소" : "점 업무 완료"}
  </button>;
  return <section className="workflow-dot-assignment workflow-dot-detail" data-received={directCompletion||undefined} aria-label={row.dotTitle + " 점 업무"}>
    <header className="dot-summary">
      <p>{roles && <span className="dot-direction">{roles.direction}</span>}
        {row.caseTitle} · {row.stepTitle}{row.occurrenceOn && !row.daily && " · " + row.occurrenceOn + " 회차"}</p>
      <h3>{row.dotTitle}</h3>
      <strong role="status" data-status-toast="inline" data-done={row.done} data-submitted={submitted}>
        <WorkflowActionIcon icon={row.done ? "check" : submitted ? "memo" : "checklist"}/>{status}
      </strong>
      <dl className="workflow-dot-facts" aria-label="업무 정보">
        {offered && <div className="dot-offer-state"><dt><WorkflowActionIcon icon="share"/>인계</dt><dd>동료 수락 대기</dd></div>}
        {row.daily && row.occurrenceOn ? <div><dt><WorkflowActionIcon icon="calendar"/>매일 반복</dt><dd>{row.occurrenceOn} 하루만 처리</dd></div>
          : <div><dt><WorkflowActionIcon icon="calendar"/>{cooperation?.dateLabel ?? "일정"}</dt><dd>{cooperation ? cooperation.date ?? "미정" : dotDateSummary(row)}{" "}
            {cooperation?.dueOn && <DutyDeadlineBadge state={dutyDeadline(cooperation.dueOn, seoulToday(), row.done)} />}</dd></div>}
        {cooperation?.dueOn && row.startOn && <div><dt><WorkflowActionIcon icon="calendar"/>협조 시작</dt><dd>{row.startOn}</dd></div>}
        <div><dt><WorkflowActionIcon icon="share"/>주관 팀</dt><dd>{row.leadTeam || "미지정"}</dd></div>
        <div><dt><WorkflowActionIcon icon="payment"/>예산·결제</dt><dd>{row.budgetBadge}</dd></div>
        {row.expense?.amount != null && <div><dt><WorkflowActionIcon icon="payment"/>지출 예정 금액</dt><dd>{row.expense.amount.toLocaleString("ko-KR")}원</dd></div>}
        {row.done && row.completedAt && <div><dt><WorkflowActionIcon icon="check"/>완료 시각</dt>
          <dd><time dateTime={row.completedAt}>{fileTime.format(new Date(row.completedAt))}</time></dd></div>}
      </dl>
    </header>
    {roles && <DotPeople roles={roles}/>}
    {!requirement && row.materialRule?.byOwner && recipient && <p className="dot-material-rule">
      <strong>자료 등록은 업무 담당자가 맡아요</strong> · {row.materialRule.perDay && row.occurrenceOn ? "날짜별" : "업무당 한 번"}
    </p>}
    {requirement?.status && <MaterialReviewDetail key={gapKey(requirement)} row={requirement} scope={materials.scope} disabled={busy}/>}
    {requirement && !requirement.status && <p className="dot-material-rule" data-mine={!!requiredHere}>
      <strong>자료 등록 필요</strong> · {pendingCaption([requirement])}
      {requirement.hint && <> · {requirement.hint}</>}
    </p>}
    {(row.assigneeId || submitted || provided.length > 0) && <div className="workflow-dot-comparison">
      <section aria-label="요청 내용과 원본">
        <h4><WorkflowActionIcon icon="help"/>요청 내용</h4>
        {roles ? <DotRoute roles={roles}/> : <span>요청자 <b>{row.requesterName}</b></span>}
        <p data-empty={!row.note.trim()}>{row.note.trim() || (limited ? "요청 내용은 참여자만 볼 수 있습니다." : "별도 요청 내용이 없습니다.")}</p>
        {!!provided.length && <strong>요청 원본 파일 {provided.length}개</strong>}
        {attachments(provided, false)}
        {!!ownDocuments.length && <><strong>업무 담당자 등록 자료 {ownDocuments.length}개</strong>
          {attachments(ownDocuments, false)}</>}
      </section>
      {!directCompletion && resultView}
    </div>}
    {cooperation && !editing && row.assigneeId && <WorkResponses kind="dot" id={row.id}
      date={row.occurrenceOn} recipient={row.assigneeId} busy={busy || !!futureDaily || row.done}
      inlineChoice={directCompletion} onQuestion={directCompletion ? ()=>setAsking(true):undefined}
      period={Array.from(new Set([row.startOn,row.dueOn].filter(Boolean))).join(" ~ ")||"협조 일정 미정"}
      scope={offered ? "새 동료가 수락할 때까지 현재 담당자가 처리합니다."
        : pending ? "변경안 검토 중 · 현재 담당과 마감이 유지됩니다."
        : row.daily ? "이 날짜의 확인과 완료만 기록합니다." : "이 단계에 배정된 점 업무를 처리합니다."}
      onExtend={recipient && !pending && !row.daily && !row.done ? ()=>openDotProposal(row.id,"schedule"):undefined}
      onHandoff={recipient && !pending && !submitted && !row.done ? ()=>openDotProposal(row.id,"transfer"):undefined} />}
    {roles && !roles.helper.self && !editing && !limited && <p className="dot-review">
      {row.done ? "완료된 점 업무입니다. 요청 내용과 제출 결과를 비교해 보세요."
        : pending ? closingHint
        : submitted ? "제출 기록이 있습니다. 점 업무는 아직 진행 중입니다."
        : "협조 담당자가 처리할 점 업무입니다."}
    </p>}
    {!editing && cooperation && <DotAdjustmentPanel row={row} actorId={actorId} api={api.dotPlans}
      fanEnabled={!!receipt?.canRespond && directCompletion} turnKey={receipt && dotTurnKey(receipt)}
      busy={busy} hasSubmission={submitted} act={act} onDraft={setAdjustmentDraft}/>}
    {!editing && (directCompletion || receipt?.canViewThread || optionalHere || requiredHere || !!file) &&
      <section className="dot-studio" aria-label="대화와 자료">
        <h4><WorkflowActionIcon icon="help"/>{received || requiredHere ? "대화·자료 제출" : "업무 대화"}</h4>
        {directCompletion && (submitted || row.done) && <div className="workflow-dot-comparison">{resultView}</div>}
        {offered && received && !submitted && <p className="dot-review">내용이나 파일을 제출하면 회수할 때까지 동료가 인계를 수락할 수 없습니다.</p>}
        {receipt?.canViewThread ? <DotConversation key={dotTurnKey(receipt)} actorId={actorId}
          receipt={receipt} asking={asking} onClose={()=>setAsking(false)} busy={busy} onBusy={setBusy}
          onDraft={directCompletion?setQuestionDraft:undefined}>
            {workEntry}
          </DotConversation> : workEntry}
        {(requiredHere || optionalHere || !!file) && <fieldset className="dot-submit dot-files" aria-label="자료 제출" disabled={busy}>
        <div className="dot-upload"><WorkflowFilePicker label={requiredHere?.status==="correction" ? "다시 제출할 자료" : requiredHere ? "등록할 자료" : requirement && !requirement.status ? "참고 파일" : "제출할 파일"}
          selected={file?.name ?? null} disabled={busy || !(requiredHere || optionalHere)}
          onChange={picked => {
            setFile(picked);
            setFileTarget(picked ? {key:targetKey, requestId:crypto.randomUUID()} : undefined);
          }} />
        {file && <button type="button" onClick={() => setFile(null)}>선택 취소</button>}</div>
        <button type="button" disabled={!canUpload} onClick={() => void upload()}>{requiredHere?.status==="correction" ? "자료 재등록" : requiredHere ? "자료 등록" : requirement && !requirement.status ? "참고 파일 제출" : "파일 제출"}</button>
        {staleFile && <p role="alert">자료 등록 대상이 달라졌습니다. 선택을 취소한 뒤 다시 확인해 주세요.</p>}
        </fieldset>}
      </section>}
    {canWork && !recipient && <fieldset disabled={busy}>
      {!editing && <div className="workflow-controls dot-actions">
        {completion}
        {manage && !row.daily && <button type="button" disabled={!editable} onClick={() => { setDates(dotDates(row)); beginEdit("date"); }}><WorkflowActionIcon icon="calendar"/>일정 변경</button>}
        {row.canManage && <button type="button" disabled={!editable || adjustmentDraft} onClick={() => beginEdit("assignment")}><WorkflowActionIcon icon="edit"/>협조 배정 변경</button>}
        {manage && row.assigneeId && <button type="button" className="dot-revoke" disabled={!!hold}
          aria-describedby={hold ? assignmentHintId + "-hold" : undefined} onClick={() => beginEdit("cancel")}>협조 배정 취소</button>}
      </div>}
      {manage && row.assigneeId && hold && (!editing || editing === "cancel") &&
        <p className="dot-review" id={assignmentHintId + "-hold"}>{hold}</p>}
      {editing === "date" && editable && <><DotPlanDates dates={dates} change={setDates} cooperation={!!cooperation} /><div className="workflow-controls">
        <button type="button" onClick={() => setEditing(null)}>취소</button><button type="button" disabled={!canReschedule} onClick={() => void saveDates()}>일정 저장</button></div></>}
      {editing === "cancel" && editable && <div><p>{dotCancelQuestion(row)}</p>
        <button type="button" onClick={() => setEditing(null)}>계속 배정</button>
        <button type="button" disabled={editStale || !!hold || !row.assigneeId}
          onClick={() => void act(() => api.dotPlans.cancel(row), "협조 배정을 취소했습니다.", !row.canManage)}>배정 취소 확인</button></div>}
      {editStale && editing !== "assignment" && <p role="alert">점 업무가 변경되었습니다. 취소한 뒤 최신 상태에서 다시 열어 주세요.</p>}
      {editing && !editable && <button type="button" onClick={() => setEditing(null)}>편집 닫기</button>}
    </fieldset>}
    {editing === "assignment" && editable && row.canManage && <DotPlanEditor api={api.dotPlans} target={{
      caseId: row.caseId, stepKey: row.stepKey, dotKey: row.dotKey, title: row.dotTitle, occurrenceOn: row.occurrenceOn,
    }} primaryId={row.requesterId} actorId={actorId} files={originals ?? []} filesReady={!!originals} loadPeople={loadPeople}
      onSaved={onChanged} onClose={() => setEditing(null)} />}
    {error && <p role="alert">{error}</p>}{feedback && <p role="status" data-status-toast="">{feedback}</p>}
    {directCompletion && <footer className="workflow-dot-assignment-hint dot-finish" data-done={row.done} data-receipt-working={highlightCompletion || undefined}>
      <div>
        <strong id={assignmentHintId+"-title"} title={row.dotTitle}>{row.dotTitle}</strong>
        <p id={assignmentHintId}>{row.done ? "완료됨" : futureDaily ? row.occurrenceOn+"부터 완료할 수 있습니다."
          : adjustmentDraft ? "조정 요청을 먼저 보내거나 닫아 주세요."
          : questionDraft ? "‘질문 하기’에서 초안을 보내거나 지워 주세요."
          : pendingSubmission ? "작성한 내용이나 선택한 파일을 먼저 제출하거나 되돌려 주세요."
          : pending ? closingHint : row.daily ? row.occurrenceOn+" 회차만 완료합니다."
          : submitted ? "제출됨 · 완료 처리 필요" : highlightCompletion ? "진행 중 · 마치면 완료를 눌러 주세요." : "내가 맡은 점 업무"}</p>
      </div>
      {completion}
    </footer>}
  </section>;
}

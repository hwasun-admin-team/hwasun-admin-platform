import { useEffect, useRef, useState } from "react";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { DutyAttachmentApi } from "./shared-duty-attachment-api";
import { DutyAttachmentList } from "./shared-duty-attachments";
import type { createStaffWorkflowApi, WorkflowDetails } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi, StaffWorkflowFile } from "./staff-workflow-files-api";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { collectFinalEvidence } from "./staff-workflow-final-evidence";
import { StageHelpConversation } from "./staff-workflow-help-conversation";
import { workflowStatusLabels } from "./staff-workflow-model";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./shared-duty-disclosure.css";
import "./calendar-copy-history.css";

type Props = {
  api: ReturnType<typeof createStaffWorkflowApi>;
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  actorId: string;
  sourceId: string;
  active: () => boolean;
  sourceDuty?: SharedDuty;
  sourceHasWorkflow?: boolean;
  dutyAttachmentApi?: DutyAttachmentApi;
};

const formatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short",
});
function When({ at }: { at: string }) {
  return <time dateTime={at}>{formatter.format(new Date(at))}</time>;
}

// Only the participants may revisit a conversation. Copying a case, including
// as a manager, must never enlarge that audience or acknowledge an alert.
function participant(row: StageHelpRequest, sourceId: string, actorId: string) {
  return row.caseId === sourceId && [row.senderId, row.recipientId].includes(actorId);
}
export async function readCopyHistory({ api, fileApi, sourceId, actorId, active }: Props) {
  if (!sourceId || !actorId || !active()) throw new Error("원본을 확인할 수 없습니다.");
  const details = await api.get(sourceId);
  if (!active() || details.case.id !== sourceId) throw new Error("원본을 다시 확인해 주세요.");
  const [files, help, plans] = await Promise.allSettled([
    fileApi.list(sourceId), api.help.byCase(sourceId), api.dotPlans.byCase(sourceId),
  ]);
  if (!active()) throw new Error("원본을 확인할 수 없습니다.");
  return {
    api, fileApi, details,
    files: files.status === "fulfilled" ? files.value.filter(file => file.caseId === sourceId) : null,
    requests: help.status === "fulfilled" ? help.value.filter(row => participant(row, sourceId, actorId))
      .sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt)) : null,
    plans: plans.status === "fulfilled" ? plans.value.filter(plan => plan.caseId === sourceId &&
      [plan.requesterId, plan.assigneeId].includes(actorId) && (plan.note || plan.response || plan.files.length || plan.sharedFiles.length || plan.completedAt)) : null,
  };
}

function useDownload(active: Props["active"]) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  async function download(file: StaffWorkflowFile, read: () => Promise<Blob>) {
    if (!active() || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const blob = await read();
      if (live.current && active()) saveWorkflowFile(blob, file.name);
    } catch {
      if (live.current && active()) setFailed(true);
    } finally {
      if (live.current && active()) setBusy(false);
    }
  }
  return { busy, download, notice: failed && <p role="alert">파일을 받지 못했습니다. 원본 자료와 열람 권한을 확인해 주세요.</p> };
}

function ArchiveFiles({ files, read, active, details }: {
  files: StaffWorkflowFile[]; read: (file: StaffWorkflowFile) => Promise<Blob>;
  active: Props["active"]; details?: WorkflowDetails;
}) {
  const { busy, download, notice } = useDownload(active);
  if (!files.length) return null;
  return <>
    <ul className="copy-archive-files">{files.map(file => {
      const step = details?.case.steps.find(s => s.key === file.stepKey);
      const dot = step?.subtasks?.find(d => d.key === file.dotKey);
      return <li key={file.id}>
        <small>{[step?.title, dot?.title, file.kind === "final" && "확정 결과", file.uploaderName].filter(Boolean).join(" · ")} · <When at={file.uploadedAt} /></small>
        <button type="button" disabled={busy} aria-label={file.name + " 다운로드"}
          onClick={() => void download(file, () => read(file))}><WorkflowActionIcon icon="attach" />{file.name}</button>
      </li>;
    })}</ul>
    {notice}
  </>;
}

function PriorThread({ api, actorId, sourceId, active, id }: Props & { id: string }) {
  const [row, setRow] = useState<StageHelpRequest | null>();
  const [attempt, setAttempt] = useState(0);
  const { busy, download, notice } = useDownload(active);
  function refresh() { setRow(undefined); setAttempt(n => n + 1); }
  useEffect(() => {
    let live = true;
    void api.help.get(id).then(current => {
      if (live && active()) setRow(current.id === id && participant(current, sourceId, actorId) ? current : null);
    }, () => { if (live && active()) setRow(null); });
    return () => { live = false; };
  }, [api, id, actorId, sourceId, active, attempt]);
  if (row === undefined) return <p role="status">대화를 불러오고 있습니다.</p>;
  if (!row) return <p role="alert">이전 대화를 볼 수 없습니다. <button type="button" onClick={refresh}>다시 조회</button></p>;
  const read = (file: StaffWorkflowFile) => api.help.download(row, file);
  return <>
    <StageHelpConversation api={api.help} row={row} locked={busy} refresh={refresh}
      download={file => void download(file, () => read(file))} />
    {notice}
    {!!row.sharedFiles?.length && <><b>요청 자료</b><ArchiveFiles active={active} files={row.sharedFiles} read={read} /></>}
    {!!row.files.length && <><b>답변 자료</b><ArchiveFiles active={active} files={row.files} read={read} /></>}
  </>;
}

function PriorConversations({ scope, requests, plans }: {
  scope: Props; requests: StageHelpRequest[]; plans: WorkflowDotPlan[];
}) {
  const [opened, setOpened] = useState<string>();
  return <details className="copy-archive-group" onToggle={event => {
    if (!event.currentTarget.open) setOpened(undefined);
  }}>
    <summary>이전 대화와 협조 기록 {requests.length + plans.length}건</summary>
    {requests.map(row => <details key={row.id} open={opened === row.id} onToggle={event => {
      if (event.currentTarget.open) setOpened(row.id);
      else setOpened(previous => previous === row.id ? undefined : previous);
    }}>
      <summary>{row.stepTitle} · {row.dotTitle || row.material || "단계 전체"}
        <small>{row.senderName} → {row.recipientName} · <When at={row.requestedAt} /></small>
      </summary>
      {opened === row.id && <PriorThread {...scope} id={row.id} />}
    </details>)}
    {plans.map(plan => <details key={plan.id}>
      <summary>점 업무 · {plan.stepTitle} · {plan.dotTitle}
        <small>{plan.requesterName}{plan.assigneeName && " → " + plan.assigneeName}
          {plan.occurrenceOn && " · " + plan.occurrenceOn}
          {plan.completedAt && <> · <When at={plan.completedAt} /> 완료</>}</small>
      </summary>
      {plan.note && <p><b>요청</b> {plan.note}</p>}
      {plan.response && <p><b>답변</b> {plan.response}</p>}
      <ArchiveFiles active={scope.active} files={[...plan.sharedFiles, ...plan.files]} read={file => scope.api.dotPlans.download(plan, file)} />
    </details>)}
  </details>;
}

const actionNames: Record<string, string> = {
  create: "업무 시작", step: "단계 저장", approveSkip: "단계 생략 승인", setExpenditure: "지출 여부 변경",
  finish: "증빙 정리 완료", editTimeline: "타임라인 변경", setDotDone: "점 업무 변경",
};
function PriorTimeline({ details }: { details: WorkflowDetails }) {
  const { steps } = details.case;
  const { stages } = collectFinalEvidence(details, null, []);
  return <>
    <details className="copy-archive-group">
      <summary>단계와 점 업무 · {steps.filter(s => s.status === "done").length}/{steps.length}단계 완료</summary>
      <ol className="copy-archive-list">{steps.map((step, index) => {
        const { completed, stageCompletion } = stages[index];
        return <li key={step.key}>
          <strong>{step.title} · {workflowStatusLabels[step.status]}</strong>
          {stageCompletion && <small>{stageCompletion.actorName} · <When at={stageCompletion.recordedAt} /></small>}
          {step.note && <p>{step.note}</p>}
          {step.subtasks?.map(dot => {
            const done = completed.find(item => item.key === dot.key);
            return <p key={dot.key}>{dot.done ? "완료" : "미완료"} · {dot.title}
              {done && <small>{done.actor} · <When at={done.at} /></small>}
            </p>;
          })}
        </li>;
      })}</ol>
    </details>
    {!!details.history.length && <details className="copy-archive-group">
      <summary>처리 이력 {details.history.length}건 · 최근순</summary>
      <ol className="copy-archive-list">{[...details.history].sort((a,b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt))
        .map((event,index) => {
          const step = steps.find(s => s.key === event.stepKey);
          return <li key={index}>
            <strong>{actionNames[event.action] ?? "변경 기록"}{step && " · " + step.title}</strong>
            {event.resultingStatus && " · " + workflowStatusLabels[event.resultingStatus]}
            <small>{event.actorName} · <When at={event.recordedAt} /></small>
            {event.note && <p>{event.note}</p>}
          </li>;
        })}</ol>
    </details>}
  </>;
}

function SourceSummary({ duty, details, dutyId, dutyAttachmentApi }: {
  duty?: SharedDuty; details?: WorkflowDetails; dutyId: string; dutyAttachmentApi?: DutyAttachmentApi;
}) {
  const source = details?.case ?? duty;
  if (!source) return <p role="alert">원본 업무가 없거나 열람할 수 없습니다.</p>;
  const at = details?.workCompletedAt ?? source.completedAt;
  return <>
    <header>
      <strong>{source.title}</strong>
      <small>{source.assigneeName} · {source.dueOn ? source.dueOn + " 마감" : "마감일 미정"}</small>
      {duty && <small>등록 · <When at={duty.assignedAt} /></small>}
      {at && <small>완료 · {duty?.completedByName} <When at={at} /></small>}
      {details?.case.outcome && <p>{details.case.outcome}</p>}
    </header>
    {!!duty?.completedSubtasks?.length && <details className="copy-archive-group">
      <summary>완료한 체크 항목 {duty.completedSubtasks.length}건</summary>
      <ol className="copy-archive-list">{duty.completedSubtasks.map(item => <li key={item.index}>
        {duty.structure?.checklist[item.index]?.title ?? "체크 항목 " + (item.index + 1)}
        <small>{item.completedByName} · <When at={item.completedAt} /></small>
      </li>)}</ol>
    </details>}
    {dutyAttachmentApi && <DutyAttachmentList api={dutyAttachmentApi} prior dutyId={dutyId} />}
  </>;
}

function SourceRecord(props: Props) {
  const { api, fileApi, sourceId, actorId, active, sourceHasWorkflow = true, sourceDuty, dutyAttachmentApi } = props;
  const [record, setRecord] = useState<Awaited<ReturnType<typeof readCopyHistory>> | null>();
  const [attempt, retry] = useState(0);
  const again = <button type="button" onClick={() => { setRecord(undefined); retry(n => n + 1); }}>다시 조회</button>;
  useEffect(() => {
    if (!sourceHasWorkflow || !active()) return;
    let live = true;
    void readCopyHistory({api, fileApi, sourceId, actorId, active}).then(result => {
      if (live && active()) setRecord(result);
    }, () => { if (live && active()) setRecord(null); });
    return () => { live = false; };
  }, [sourceHasWorkflow, api, fileApi, sourceId, actorId, active, attempt]);
  if (!active()) return null;
  if (!sourceHasWorkflow) return <SourceSummary duty={sourceDuty?.id === sourceId ? sourceDuty : undefined} dutyId={sourceId}
    dutyAttachmentApi={dutyAttachmentApi} />;
  if (record === null) return <p role="alert">원본이 삭제되었거나 열람할 수 없습니다. {again}</p>;
  if (record?.api !== api || record.fileApi !== fileApi) return <p role="status">이전 업무를 불러오고 있습니다.</p>;
  const { details, files, requests, plans } = record;
  const { dutyId } = details.case;
  return <>
    <SourceSummary details={details} duty={sourceDuty?.id === dutyId ? sourceDuty : undefined} dutyId={dutyId} dutyAttachmentApi={dutyAttachmentApi} />
    <PriorTimeline details={details} />
    {!!files?.length && <details className="copy-archive-group">
      <summary>단계·점 업무와 결과 자료 {files.length}개</summary>
      <ArchiveFiles files={files} active={active} details={details} read={file => fileApi.download(sourceId, file)} />
    </details>}
    {(!!requests?.length || !!plans?.length) && <PriorConversations scope={props} requests={requests ?? []} plans={plans ?? []} />}
    {!files || !requests || !plans ? <p role="alert">자료 또는 대화 일부를 불러오지 못했습니다. {again}</p>
      : !requests.length && !plans.length && <small>내가 주고받은 협조 기록이 없습니다.</small>}
  </>;
}

export function CalendarCopyHistory(props: Props) {
  const [open, setOpen] = useState(false);
  if (!props.sourceId || !props.actorId || !props.active()) return null;
  return <details className="calendar-copy-history duty-disclosure" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><WorkflowActionIcon icon="archive" />과거 기록 보관함<small>읽기 전용</small></summary>
    {open && <div className="copy-archive-content">
      <SourceRecord key={props.sourceId + "/" + props.actorId + "/" + (props.sourceHasWorkflow ?? true)} {...props} />
    </div>}
  </details>;
}

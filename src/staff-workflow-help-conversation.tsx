import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EvidenceAccessControl } from "./staff-evidence-access-control";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { SharedStageFile, StaffStageHelpApi, StageHelpMessage, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { WorkflowActionButton, WorkflowActionIcon } from "./workflow-action-button";
import { SubmissionRecall } from "./workflow-submission-recall";
import "./staff-workflow-help-conversation.css";

const timeFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Seoul" });
function Time({ at }: { at: string }) { return <time dateTime={at}>{timeFormat.format(new Date(at))}</time>; }

type RoomProps = { api: StaffStageHelpApi; row: StageHelpRequest; locked: boolean; download: (file: StaffWorkflowFile) => void };
type Bubble = {
  id: string; at: string; body: string; sender?: string; mine?: boolean; file?: StaffWorkflowFile; event?: string;
};

function conversation(row: StageHelpRequest, api: StaffStageHelpApi, messages: StageHelpMessage[]) {
  const items: Bubble[] = [{ id: "request", at: row.requestedAt, body: row.note, sender: row.senderName, mine: api.isRequester(row), event: "요청" }];
  const files = new Map([...row.sharedFiles ?? [], ...row.files].map(file => [file.id, file]));
  for (const message of messages) {
    const file = message.fileId ? files.get(message.fileId) : undefined;
    if (message.fileId && !file) continue;
    items.push({ id: message.id, at: message.createdAt, body: message.body, sender: message.senderName, file,
      mine: (api.isRequester(row) && message.senderId === row.senderId) || (api.isSupplier(row) && message.senderId === row.recipientId) });
  }
  if (row.reviewedAt && row.reviewNote) items.push({ id: "review", at: row.reviewedAt, body: row.reviewNote,
    sender: row.senderName, mine: api.isRequester(row), event: "보완 요청" });
  if (row.answeredAt) items.push({ id: "answer", at: row.answeredAt, body: row.response || "자료 제출",
    sender: row.recipientName, mine: api.isSupplier(row), event: "답변" });
  if (row.lastRecalledAt) items.push({ id: "recall", at: row.lastRecalledAt, body: "최근 회수", sender: row.recipientName });
  if (row.resolvedAt) items.push({ id: "resolve", at: row.resolvedAt, body: row.answeredAt ? "확인 완료" : "답변 없이 종료", sender: row.resolverName ?? undefined });
  return items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function StageHelpConversation({ api, row, locked, download, refresh }: RoomProps & { refresh: () => void }) {
  const [data, setData] = useState<{ api: StaffStageHelpApi; row: StageHelpRequest; messages: StageHelpMessage[]; error?: string }>();
  const list = useRef<HTMLOListElement>(null);
  const [atLatest, setAtLatest] = useState(true);
  const top = useRef(0);
  const bottom = () => {
    const box = list.current;
    if (!box) return;
    box.scrollTop = box.scrollHeight;
    setAtLatest(true);
  };
  useEffect(() => {
    if (row.canPostMessage === undefined) return;
    let current = true;
    void api.messages(row).then(messages => {
      if (current) setData({ api, row, messages });
    }).catch(() => {
      if (current) setData({ api, row, messages: [], error: "대화 이력을 불러오지 못했습니다." });
    });
    return () => { current = false; };
  }, [api, row]);
  const snapshot = data?.api === api && data.row === row ? data : undefined;
  const entries = useMemo(() => conversation(row, api, snapshot?.messages ?? []), [row, api, snapshot]);
  const loading = row.canPostMessage !== undefined && !snapshot;
  useLayoutEffect(() => {
    // Keep the scroll position across a refresh without reusing data from an older access check.
    const box = list.current;
    if (!box || loading) return;
    box.scrollTop = atLatest ? box.scrollHeight : top.current;
    if (!atLatest && box.scrollHeight - box.clientHeight - box.scrollTop < 32) setAtLatest(true);
  }, [entries, loading, atLatest]);
  return <section className="stage-help-conversation" aria-label="현재 요청 대화">
    <div className="stage-help-room-heading"><h4><WorkflowActionIcon icon="help" />현재 요청 대화</h4>
      {!atLatest && !loading && <button className="stage-help-latest" type="button" onClick={() => {
        bottom(); list.current?.focus({preventScroll:true});
      }}>최근 메시지 ↓</button>}
      <WorkflowActionButton icon="refresh" label="대화 새로고침" disabled={locked} onClick={refresh} /></div>
    <ol ref={list} aria-busy={loading} tabIndex={0} aria-label="대화 이력" onScroll={event => {
      const box = event.currentTarget;
      if (loading) return;
      top.current = box.scrollTop;
      setAtLatest(box.scrollHeight - box.scrollTop - box.clientHeight < 32);
    }}>
      {entries.map(entry => <li key={entry.id} data-mine={entry.mine || undefined} data-event={entry.mine === undefined || undefined}>
        <div className="stage-help-message-meta">{entry.sender && <strong>{entry.sender}</strong>}
          {entry.event && <span>{entry.event}</span>}<Time at={entry.at} /></div>
        <div className="stage-help-bubble"><p>{entry.body}</p>{entry.file && <button type="button"
          disabled={locked} aria-label={entry.file.name + " 다운로드"} onClick={() => download(entry.file!)}>
          <WorkflowActionIcon icon="attach" />{entry.file.name}</button>}</div>
      </li>)}
    </ol>
    {snapshot?.error && <p role="alert">{snapshot.error} <button type="button" disabled={locked}
      onClick={refresh}>대화 다시 조회</button></p>}
  </section>;
}

export function StageHelpAttachments({ api, row, locked, download, comment, recall }: RoomProps & {
  comment?: (file: StaffWorkflowFile) => void; recall: (fileId: string | null) => Promise<boolean>;
}) {
  const received = api.isSupplier(row);
  function actions(file: SharedStageFile, submitted: boolean) {
    return <li key={file.id}><div className="stage-help-file-heading"><button type="button" disabled={locked}
      onClick={() => download(file)}><WorkflowActionIcon icon="attach" />{file.name}</button>
      {comment && <WorkflowActionButton icon="memo" label={file.name + " 메모 작성"} disabled={locked} onClick={() => comment(file)} />}</div>
      {submitted ? <>
        {file.acceptedForOutcome && <strong>협조 결과로 확인한 원본</strong>}
        <small>{file.uploaderName} · <Time at={file.uploadedAt} /></small>
        <div className="stage-help-file-actions"><EvidenceAccessControl api={api.access} source="workflow" parentId={file.caseId} fileId={file.id}
          fileName={file.name} file={file} disabled={locked} responseOriginal />
          {received && file.canRecallSubmission && <SubmissionRecall fileName={file.name} disabled={locked} recall={() => recall(file.id)} />}</div>
      </> : <small>{file.dotKey ? "점 업무 · " + (file.dotTitle || row.dotTitle || "제출 자료") : "단계 제출 자료"}</small>}
    </li>;
  }
  return <>
    {!!row.sharedFiles?.length && <section className="stage-help-files" tabIndex={-1} aria-label="요청자가 공유한 자료">
      <h4><WorkflowActionIcon icon="attach" />요청자가 공유한 자료 <small>{row.sharedFiles.length}</small></h4>
      <ul>{row.sharedFiles.map(file => actions(file, false))}</ul></section>}
    {row.files.length > 0 && <section className="stage-help-files" tabIndex={-1} aria-label="제출한 원본">
      <h4><WorkflowActionIcon icon="folder" />제출한 원본 <small>{row.files.length}</small></h4><ul>{row.files.map(file => actions(file, true))}</ul></section>}
    {received && row.lastRecalledAt && row.answeredAt && !row.response && row.files.length === 0 &&
      <p>자료를 교체하려면 제출 전체를 회수한 뒤 요청이 다시 열렸는지 확인하세요.</p>}
    {received && row.replyRevision !== undefined && (row.answeredAt || row.files.some(file => file.canRecallSubmission)) &&
      <SubmissionRecall disabled={locked} recall={() => recall(null)} />}
  </>;
}

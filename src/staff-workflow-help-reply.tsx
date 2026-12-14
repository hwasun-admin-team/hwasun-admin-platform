import { useRef, useState, type DragEvent } from "react";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { WorkflowActionButton } from "./workflow-action-button";
import { WorkflowFilePicker } from "./staff-workflow-file-picker";
import { staffWorkflowFileAccept, staffWorkflowFileMaxBytes, type StaffWorkflowFile } from "./staff-workflow-files-api";
import type { StaffStageHelpApi, StageHelpRequest } from "./staff-workflow-stage-help-api";

type ReplyOptions = {
  api: StaffStageHelpApi; row?: StageHelpRequest; locked: boolean;
  act: (action: () => Promise<void>, success?: string) => Promise<boolean>;
};

export function useStageHelpReply({ api, row, locked, act }: ReplyOptions) {
  const [text, setText] = useState("");
  const [upload, setUpload] = useState<{ file: File; key: string }>();
  const [reference, setReference] = useState<string>();
  const [version, setVersion] = useState<number>();
  const messageKey = useRef<string | undefined>(undefined);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const file = upload?.file;
  const linked = reference && [...row?.files ?? [], ...row?.sharedFiles ?? []].find(entry => entry.id === reference);
  const canDiscuss = !!row?.canPostMessage && row.state !== "resolved" && (api.isRequester(row) || api.isSupplier(row));
  const legacyAnswer = !!row?.canAnswer && row.canPostMessage === undefined;
  const editable = canDiscuss || legacyAnswer;
  const stale = (version !== undefined && version !== row?.replyRevision) || (!!reference && !linked);
  const hasText = !!text.trim();
  const privateMemo = canDiscuss && !!row?.canAnswer && (!!file || row.files.some(original => original.id === reference));
  const chatLabel = privateMemo ? "파일 메모 저장" : "대화 보내기";
  const canChat = canDiscuss && !stale && hasText && (!file || !!row?.canAnswer);
  const canUpload = editable && !!row?.canAnswer && !stale && !!file;
  const sharedReference = !!reference && !!row?.sharedFiles?.some(original => original.id === reference);
  const canAnswer = editable && !!row?.canAnswer && !stale && !sharedReference && !(legacyAnswer && file) && (hasText || !!file || row.files.length > 0);
  const dirty = !!text || !!file || !!reference;

  function reset() {
    setText(""); setUpload(undefined); setReference(undefined); setVersion(undefined);
    messageKey.current = undefined;
  }
  function edit(value: string) {
    if (!dirty) setVersion(row?.replyRevision);
    setText(value); messageKey.current = undefined;
  }
  function chooseFile(next: File | null) {
    if (!next) return;
    if (!dirty) setVersion(row?.replyRevision);
    setUpload({ file: next, key: crypto.randomUUID() }); setReference(undefined);
    messageKey.current = undefined;
  }
  function chooseReference(original: StaffWorkflowFile) {
    if (!dirty) setVersion(row?.replyRevision);
    setReference(original.id); setUpload(undefined); messageKey.current = undefined;
    textarea.current?.focus();
  }
  function detach() {
    setReference(undefined); setUpload(undefined); messageKey.current = undefined;
  }
  const permitted = { chat: canChat, answer: canAnswer, upload: canUpload };
  const confirmation = {
    chat: privateMemo ? "파일 메모를 저장했습니다. 답변을 보내면 요청자가 볼 수 있습니다." : "대화를 보냈습니다.",
    answer: "요청한 담당자에게 답변을 보냈습니다.",
    upload: "이 단계에 원본 자료를 저장했습니다.",
  };
  async function send(kind: keyof typeof permitted) {
    if (!row || locked || !permitted[kind]) return false;
    return act(async () => {
      // Keep the file and message IDs through a retry, including a lost acknowledgement.
      let fileId = reference;
      if (upload) {
        fileId = (await api.upload(row, upload.file, upload.key)).id;
        // The uploader can resume a prior reservation with a different canonical ID.
        // Follow-up actions retry against this stored original without uploading again.
        setReference(fileId); setUpload(undefined);
      }
      if (kind === "upload") { detach(); return; }
      if (kind === "chat" || (kind === "answer" && fileId && hasText && canDiscuss)) {
        messageKey.current ??= crypto.randomUUID();
        await api.postMessage(row, text.trim(), fileId, messageKey.current);
      }
      if (kind === "answer") {
        // File-specific text lives only on the protected message so recall can hide it.
        const note = fileId && hasText ? "첨부 자료에 답변했습니다." : text.trim();
        await api.command({ op: "answer", id: row.id, note, expectedRevision: row.replyRevision });
      }
      reset();
    }, confirmation[kind]);
  }
  const closeAction = legacyAnswer && !file ? "answer" : hasText && canDiscuss ? "chat" : "upload";
  const actionLabels = { answer: "답변 보내기", chat: chatLabel, upload: "자료 제출" };
  useCalendarDrawerDraft({ dirty, busy: locked, canSave: permitted[closeAction], discard: reset,
    label: actionLabels[closeAction], save: async () => (await send(closeAction)) && !(closeAction === "upload" && hasText) });
  return { text, edit, file, linked, sharedReference, privateMemo, chatLabel, chooseFile, chooseReference, detach, textarea, dirty,
    editable, stale, reset, canDiscuss, canChat, canUpload, canAnswer, send };
}

type Reply = ReturnType<typeof useStageHelpReply>;

export function StageHelpReply({ row, reply, locked }: { row: StageHelpRequest; reply: Reply; locked: boolean }) {
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState("");
  if (!reply.editable && !reply.dirty) return null;
  function selectFile(file: File | null) {
    if (!file) return;
    const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
    if (!staffWorkflowFileAccept.split(",").includes(extension)) {
      setFileError("지원하는 문서나 이미지 파일을 선택해 주세요."); return;
    }
    if (!file.size || file.size > staffWorkflowFileMaxBytes) {
      setFileError("1바이트 이상, 20 MB 이하의 파일을 선택해 주세요."); return;
    }
    setFileError(""); reply.chooseFile(file);
  }
  const dropFiles = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault(); setDragging(false);
    if (locked || !row.canAnswer || reply.stale) return;
    const files = event.dataTransfer.files;
    if (files.length !== 1) { setFileError("메모를 연결할 파일을 하나씩 선택해 주세요."); return; }
    selectFile(files[0]);
  };
  return <fieldset className="stage-help-reply" disabled={locked}><legend>{row.canAnswer ? "요청에 답변" : "대화 작성"}</legend>
    <div className="stage-help-reply-input">
      {reply.linked && <div className="stage-help-reply-reference"><span>연결 자료 · {reply.linked.name}</span>
        <WorkflowActionButton icon="close" label="연결 자료 해제" onClick={reply.detach} /></div>}
      <label><span>{row.canAnswer ? "답변 내용" : "대화 내용"}</span>
        <textarea ref={reply.textarea} rows={2} maxLength={2000} value={reply.text} readOnly={reply.stale || !reply.editable}
          placeholder={reply.file || reply.linked ? "이 자료에 대한 메모를 입력하세요" : undefined}
          onChange={event => reply.edit(event.currentTarget.value)} /></label>
      {row.canAnswer && <div className="stage-help-dropzone" data-stage-help-dropzone="" data-dragging={dragging || undefined}
        onDragOver={event => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault(); event.dataTransfer.dropEffect = locked || reply.stale ? "none" : "copy"; setDragging(!locked && !reply.stale);
        }} onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
        onDrop={dropFiles}>
        <WorkflowFilePicker externalDrop label="응답 자료 파일" selected={reply.file?.name ?? null} disabled={locked || reply.stale}
          onChange={selectFile} />
        {reply.file ? <WorkflowActionButton icon="remove" label="선택한 파일 해제" onClick={reply.detach} /> : <small>또는 여기로 끌어놓기</small>}
      </div>}
    </div>
    {reply.privateMemo && <small className="stage-help-memo-visibility">답변을 보내면 요청자가 파일과 메모를 볼 수 있습니다.</small>}
    {fileError && <p role="alert">{fileError}</p>}
    {reply.stale || !reply.editable ? <p role="alert">요청 상태가 변경되었습니다. <button type="button" onClick={reply.reset}>최신 요청에서 다시 작성</button></p> :
      <div className="stage-help-reply-actions">
        {reply.file && (!reply.canDiscuss || !reply.text.trim()) && <button type="button" disabled={!reply.canUpload} onClick={() => void reply.send("upload")}>자료 제출</button>}
        {reply.canDiscuss && <button type="button" className={row.canAnswer ? undefined : "workflow-primary"} disabled={!reply.canChat}
          onClick={() => void reply.send("chat")}>{reply.chatLabel}</button>}
        {row.canAnswer && !reply.sharedReference && <button type="button" className="workflow-primary" disabled={!reply.canAnswer}
          onClick={() => void reply.send("answer")}>답변 보내기</button>}
      </div>}
  </fieldset>;
}

import { useId, useRef, useState, type DragEvent } from "react";
import { useWorkReceipts } from "./work-receipts";
import { workingReceipt } from "./receipt-action";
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
  const [question, setQuestion] = useState(false);
  const [revising, setRevising] = useState(false);
  const [upload, setUpload] = useState<{ file: File; key: string }>();
  const [reference, setReference] = useState<string>();
  const [version, setVersion] = useState<string>();
  const revision = row && [row.state, row.replyRevision, row.canAnswer, row.canPostMessage, row.canRevise].join("/");
  const messageKey = useRef<string | undefined>(undefined);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const file = upload?.file;
  const linked = reference && [...row?.files ?? [], ...row?.sharedFiles ?? []].find(entry => entry.id === reference);
  const canDiscuss = !!row?.canPostMessage && row.state !== "resolved" && (api.isRequester(row) || api.isSupplier(row));
  const legacyAnswer = !!row?.canAnswer && row.canPostMessage === undefined;
  const editable = canDiscuss || legacyAnswer;
  const stale = !!reference && !linked || (!!text || !!upload || !!reference) && version !== undefined && version !== revision;
  const hasText = !!text.trim();
  const privateMemo = canDiscuss && !!row?.canAnswer && (!!file || row.files.some(original => original.id === reference));
  const canReview = !!row?.canRevise && api.isRequester(row) && row.state === "answered" && row.replyRevision !== undefined && canDiscuss && !linked;
  const canRevise = canReview && !stale && hasText && text.trim().length <= 1000;
  const canChat = canDiscuss && !stale && hasText && (!file || !!row?.canAnswer);
  const canUpload = editable && !!row?.canAnswer && !stale && !!file;
  const sharedReference = !!reference && !!row?.sharedFiles?.some(original => original.id === reference);
  const canAnswer = editable && !!row?.canAnswer && !stale && !sharedReference && !(legacyAnswer && file) && (hasText || !!file || row.files.length > 0);
  const dirty = !!text || !!file || !!reference;
  // A clarification must never submit a draft attachment or close the request.
  const canAsk = !!row?.canAnswer && canDiscuss && !privateMemo && !sharedReference;
  const asking = canAsk && question;
  const action = revising && canReview ? "revise" : legacyAnswer && file ? "upload" : row?.canAnswer && !sharedReference && !asking ? "answer" : "chat";

  function reset() {
    setRevising(false); setQuestion(false); setText(""); setUpload(undefined); setReference(undefined); setVersion(undefined);
    messageKey.current = undefined;
  }
  function startDraft() {
    if (!dirty) setVersion(revision);
    messageKey.current = undefined;
  }
  function edit(value: string) {
    startDraft();
    setText(value);
  }
  function chooseFile(next: File | null) {
    if (!next) return;
    startDraft();
    setQuestion(false);
    setUpload({ file: next, key: crypto.randomUUID() }); setReference(undefined);
  }
  function chooseReference(original: StaffWorkflowFile) {
    startDraft();
    setQuestion(false);
    setRevising(false); setReference(original.id); setUpload(undefined);
    textarea.current?.focus();
  }
  function detach() {
    setReference(undefined); setUpload(undefined); messageKey.current = undefined;
  }
  const permitted = { revise: canRevise, chat: canChat, answer: canAnswer, upload: canUpload };
  const confirmation = {
    revise: "같은 요청에서 보완을 요청했습니다. 다시 제출하면 확인할 수 있습니다.",
    chat: privateMemo ? "파일 메모를 저장했습니다. 답변을 보내면 요청자가 볼 수 있습니다." : "메시지를 보냈습니다.",
    answer: "요청한 담당자에게 답변을 보냈습니다.",
    upload: "자료를 저장했습니다. 보내기를 누르면 요청자에게 전달됩니다.",
  };
  async function send(kind: keyof typeof permitted) {
    if (!row || locked || !permitted[kind]) return false;
    return act(async () => {
      if (kind === "revise" && row.replyRevision !== undefined) {
        await api.command({op:"revise", id:row.id, note:text.trim(), expectedRevision:row.replyRevision});
        reset();
        return;
      }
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
  const submit = () => send(action);
  useCalendarDrawerDraft({ dirty, busy: locked, canSave: permitted[action], discard: reset,
    label: action === "revise" ? "보완 요청 보내기" : action === "upload" ? "자료 저장" : "보내기",
    saveHint: stale ? "요청 상태가 바뀌었습니다. 최신 요청을 확인해 주세요."
      : !permitted[action] ? "메시지 내용을 확인해 주세요." : undefined,
    save: async () => (await submit()) && !(action === "upload" && hasText) });
  return { text, edit, file, linked, sharedReference, privateMemo, chooseFile, chooseReference, detach, textarea, dirty,
    editable, stale, reset, canReview, revising:revising && canReview, setRevising, canDiscuss, canChat, canUpload, canAsk, asking, setQuestion, action, submit, canSend: permitted[action], send };
}

type Reply = ReturnType<typeof useStageHelpReply>;

export function StageHelpReply({ row, reply, locked }: { row: StageHelpRequest; reply: Reply; locked: boolean }) {
  const hint = useId();
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState("");
  const receipts = useWorkReceipts();
  const working = row.state === "requested" && row.canAnswer && reply.action === "answer" && !reply.stale &&
    !!workingReceipt(receipts, "stage", row.id, null, row.recipientId);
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
    if (locked || !row.canAnswer || reply.stale || reply.asking) return;
    const files = event.dataTransfer.files;
    if (files.length !== 1) { setFileError("메모를 연결할 파일을 하나씩 선택해 주세요."); return; }
    selectFile(files[0]);
  };
  const caution = reply.stale || !reply.editable;
  const help = reply.revising ? "같은 요청을 다시 엽니다. 기존 제출 자료는 보완 답변이 올 때까지 제출자만 볼 수 있습니다."
    : reply.action === "upload" ? "자료를 먼저 저장한 뒤 보내기를 눌러 주세요."
    : reply.asking ? "이번 메시지만 대화로 보냅니다. 답변과 첨부 자료는 나중에 보낼 수 있습니다."
    : reply.sharedReference ? "공유한 자료에 대한 메시지를 보냅니다. 요청 상태는 유지됩니다."
    : reply.action === "answer" ? reply.file || row.files.length
      ? "보내기를 누르면 답변과 함께 저장한 자료와 메모가 전달됩니다."
      : "보내기를 누르면 요청자에게 답변이 전달됩니다."
    : row.state === "answered" ? "이미 보낸 답변은 유지되고 대화가 이어집니다." : "";
  async function submit() {
    if (!reply.canSend || locked || caution) return;
    if (await reply.submit()) {
      requestAnimationFrame(() => {
        const field = reply.textarea.current;
        // Don't pull the user back if they have already moved elsewhere.
        if (field && document.activeElement === document.body) field.focus({preventScroll:true});
      });
    }
  }
  return <fieldset className="stage-help-reply" disabled={locked} data-receipt-working={working || undefined}>
    <legend>{working ? "답변 제출" : "메시지"}</legend>
    {reply.canReview && !caution && <div className="stage-help-review-mode" role="group" aria-label="답변 검토">
      <button type="button" aria-pressed={!reply.revising} onClick={()=>reply.setRevising(false)}>대화</button>
      <button type="button" aria-pressed={reply.revising} onClick={()=>reply.setRevising(true)}>보완 요청</button>
    </div>}
    <div className="stage-help-reply-input">
      {reply.linked && <div className="stage-help-reply-reference"><span>연결 자료 · {reply.linked.name}</span>
        <WorkflowActionButton icon="close" label="연결 자료 해제" onClick={reply.detach} /></div>}
      <textarea ref={reply.textarea} rows={2} maxLength={2000} value={reply.text} readOnly={caution}
        aria-label={reply.revising ? "보완 사유" : "메시지 내용"} aria-describedby={help && !caution ? hint : undefined}
        placeholder={reply.revising ? "보완할 내용을 적어 주세요 (1,000자 이내)" : reply.file || reply.linked ? "자료에 대한 메모를 입력하세요" : reply.asking ? "먼저 확인할 내용을 입력하세요" : "메시지를 입력하세요"}
        onKeyDown={event => {
          if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing || event.repeat) return;
          event.preventDefault();
          void submit();
        }}
        onChange={event => reply.edit(event.currentTarget.value)} />
      {reply.canAsk && !caution && <label className="stage-help-question">
        <input type="checkbox" checked={reply.asking} onChange={event=>reply.setQuestion(event.currentTarget.checked)} />
        답변 전 대화
      </label>}
      {row.canAnswer && !reply.asking && <div className="stage-help-dropzone" data-stage-help-dropzone="" data-dragging={dragging || undefined}
        onDragOver={event => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault(); event.dataTransfer.dropEffect = locked || reply.stale ? "none" : "copy"; setDragging(!locked && !reply.stale);
        }} onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
        onDrop={dropFiles}>
        <WorkflowFilePicker externalDrop label="응답 자료 파일" selected={reply.file?.name ?? null} disabled={locked || reply.stale}
          onChange={selectFile} />
        {reply.file ? <WorkflowActionButton icon="remove" label="선택한 파일 해제" onClick={reply.detach} /> : <small>여기에 끌어놓기 · 한 번에 파일 1개, 최대 20 MB</small>}
      </div>}
    </div>
    {help && !caution && <small id={hint} className="stage-help-memo-visibility">{help}</small>}
    {reply.revising && reply.text.trim().length > 1000 && <p role="alert">보완 사유를 1,000자 이내로 줄여 주세요.</p>}
    {fileError && row.canAnswer && !reply.asking && <p role="alert">{fileError}</p>}
    {caution ? <p role="alert">요청 상태가 변경되었습니다. <button type="button" onClick={reply.reset}>최신 요청에서 다시 작성</button></p> :
      <div className="stage-help-reply-actions">
        {reply.action !== "upload" && reply.file && !reply.text.trim() &&
          <button type="button" disabled={!reply.canUpload} onClick={() => void reply.send("upload")}>자료 저장</button>}
        {reply.privateMemo && !!reply.text.trim() && <button type="button" disabled={!reply.canChat}
          onClick={() => void reply.send("chat")}>파일 메모 저장</button>}
        <button type="button" className="workflow-primary" disabled={!reply.canSend}
          aria-keyshortcuts="Control+Enter Meta+Enter" title="Ctrl 또는 ⌘ + Enter" onClick={() => void submit()}>
          {reply.revising ? "보완 요청 보내기" : reply.action === "upload" ? "자료 저장" : working ? "답변 보내기" : "보내기"}
        </button>
      </div>}
  </fieldset>;
}

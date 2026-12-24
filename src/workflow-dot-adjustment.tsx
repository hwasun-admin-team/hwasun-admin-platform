import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { createWorkflowDotPlansApi, DotAdjustment, WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { WorkflowActionIcon } from "./workflow-action-button";
import { dotDateSummary, validDotDates } from "./workflow-dot-plan-dates";
import { nudgeWork, refreshWorkReceipts, useWorkReceipts } from "./work-receipts";
import "./workflow-dot-adjustment.css";

type Api = ReturnType<typeof createWorkflowDotPlansApi>;
type Candidate = Awaited<ReturnType<Api["candidates"]>>[number];
type Kind = DotAdjustment["kind"];
const proposalEvent = "staff-dot-open-proposal";
export function openDotProposal(planId:string, kind:Kind) {
  window.dispatchEvent(new CustomEvent(proposalEvent, { detail:{planId,kind} }));
}
type Props = {
  row: WorkflowDotPlan; actorId: string; api: Api; busy: boolean; hasSubmission: boolean;
  fanEnabled?: boolean; turnKey?: string;
  onDraft: (dirty: boolean) => void;
  act: (operation: () => Promise<unknown>, feedback: string) => Promise<boolean>;
};
const kinds = {
  schedule: { name: "일정 조정", icon: "calendar", reasons: ["다른 일정과 겹칩니다.", "자료를 기다리는 중입니다."] },
  transfer: { name: "담당자 변경", icon: "share", reasons: ["담당 분야가 다릅니다.", "부재로 인수인계가 필요합니다."] },
  help: { name: "처리 어려움", icon: "help", reasons: ["처리 방법을 알려 주세요.", "필요한 자료가 없습니다."] },
} as const;
const states = {
  pending: "검토 중", offered: "동료 수락 대기", approved: "승인", refused: "인계 거절",
  declined: "반려", withdrawn: "철회", closed: "종료",
};
const localDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
const isIncomingTransfer = (entry: DotAdjustment, actor: string) =>
  entry.kind === "transfer" && entry.status === "approved" && entry.candidateId === actor;

function AdjustmentRecord({ entry, actor }: { entry: DotAdjustment; actor: string }) {
  const help = entry.kind === "help";
  const transfer = entry.kind === "transfer";
  const status = entry.status === "approved" && transfer ? "인계 완료"
    : help && entry.status === "approved" ? "답변 완료" : states[entry.status];
  if (isIncomingTransfer(entry, actor)) {
    return <p>{entry.initiatedByReviewer && <>요청자 {entry.offeredByName || entry.reviewerName}님의 제안으로 </>}
      <strong>{entry.senderName}</strong>님에게서 이 점 업무를 이어받았습니다.</p>;
  }
  return <div className="dot-adjust-record">
    <div><strong>{kinds[entry.kind].name}</strong> <b data-status={entry.status}>{status}</b>
      <time dateTime={entry.createdAt}>{localDate.format(new Date(entry.createdAt))} 요청</time>
    </div>
    {entry.initiatedByReviewer && <span>요청자 <strong>{entry.offeredByName || entry.reviewerName}</strong>님의 인계 제안</span>}
    <span>{entry.initiatedByReviewer && "기존 담당 "}{entry.senderName} → {transfer && entry.candidateName ? entry.candidateName : entry.reviewerName}
      {transfer && !entry.offeredAt && " · 검토자 " + entry.reviewerName}
      {entry.kind === "schedule" && " · 제안일 " + dotDateSummary(entry)}</span>
    {entry.reason && <p><strong>요청 사유</strong> {entry.reason}</p>}
    {entry.offeredAt && !entry.initiatedByReviewer &&
      <small>{localDate.format(new Date(entry.offeredAt))} · {entry.offeredByName || entry.reviewerName}님 승인</small>}
    {entry.message && <p><strong>{transfer ? "검토 의견" : "답변"}</strong> {entry.message}</p>}
    {entry.status === "refused" && entry.declineReason &&
      <p className="dot-refusal"><strong>거절 사유</strong> {entry.declineReason}</p>}
    {entry.decidedAt && entry.status !== "offered" && <small>{localDate.format(new Date(entry.decidedAt))} · {status}</small>}
  </div>;
}

function TransferPreview({ row, candidate, reviewing = false }: {
  row: WorkflowDotPlan; candidate: string; reviewing?: boolean;
}) {
  return <div className="dot-adjust-effect">
    <strong>{reviewing ? "승인하면" : "검토자가 승인하면"} {candidate}님에게 수락을 요청합니다.</strong>
    <p>동료가 수락할 때까지 {row.assigneeName || "기존 담당자"}님이 계속 담당합니다. 거절해도 담당자는 그대로입니다.</p>
    <p>동료는 업무명과 일정을 먼저 확인합니다. 수락 후 요청 내용{row.sharedFiles.length ? "과 원본 파일 " + row.sharedFiles.length + "개가" : "이"} 전달됩니다.</p>
    {row.sharedFiles.length > 0 && <ul aria-label="전달할 원본 파일">
      {row.sharedFiles.map(file => <li key={file.id}>{file.name}</li>)}
    </ul>}
    <p>현재 담당자 이름은 표시되며 요청 사유와 검토 의견은 동료에게 공개되지 않습니다.</p>
  </div>;
}

type RequestKind = "schedule" | "transfer";
type ProposalDraft = { reason: string; candidate: string; start: string; end: string; revision: number };
type Editor = {
  kind: RequestKind; draft?: ProposalDraft;
  persist: (draft?: ProposalDraft) => void;
  close: () => void;
};
function readDraft(key: string): ProposalDraft | undefined {
  const data = JSON.parse(sessionStorage.getItem(key) ?? "null");
  if (data && typeof data.reason === "string" && data.reason.length <= 500 &&
    typeof data.candidate === "string" && data.candidate.length <= 64 && Number.isSafeInteger(data.revision) &&
    [data.start,data.end].every(date => typeof date === "string" && /^(?:\d{4}-\d{2}-\d{2})?$/.test(date))) {
    return data;
  }
}

function ProposalLauncher(props: Props) {
  const { row, fanEnabled, turnKey, busy } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [editor, setEditor] = useState<Editor>();
  const drafts = useRef<Partial<Record<RequestKind, ProposalDraft>>>({});
  const [storageError, setStorageError] = useState(false);
  const open = useCallback((kind: RequestKind) => {
    if (busy || (kind === "schedule" && row.daily) || editor) return;
    // turnKey includes project, actor, plan, occurrence, recipient and assignment turn.
    // Legacy rows without a verified scope only keep edits in the mounted panel.
    const key = turnKey && "hwasun.dot.adjustment.v1:" + turnKey + ":" + kind;
    const memory = drafts.current;
    if (key && !(kind in memory)) {
      try { memory[kind] = readDraft(key); }
      catch { setStorageError(true); }
    }
    setEditor({
      kind, draft:memory[kind], close:() => setEditor(undefined),
      persist(draft) {
        memory[kind] = draft;
        if (!key) return;
        try {
          if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
          else sessionStorage.removeItem(key);
        } catch { setStorageError(true); }
      },
    });
  }, [busy, row.daily, turnKey, editor]);

  useEffect(() => {
    function reveal(event: Event) {
      if (!(event instanceof CustomEvent) || event.detail?.planId !== row.id) return;
      const { kind } = event.detail;
      if (kind === "schedule" || kind === "transfer") open(kind);
    }
    window.addEventListener(proposalEvent, reveal);
    return () => window.removeEventListener(proposalEvent, reveal);
  }, [row.id, open]);

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el || !editor) return;
    el.showModal();
    el.querySelector("h3")?.focus();
    return () => el.close();
  }, [editor]);

  return <>
    {!fanEnabled && <details className="dot-adjust-fallback">
      <summary>{row.daily ? "담당 조정" : "일정·담당 조정"}</summary>
      {row.daily && <small>이 날짜에 대해서만 요청합니다.</small>}
      <div className="dot-adjust-choices">
        {(["schedule", "transfer"] as const).map(kind => row.daily && kind === "schedule" ? null :
          <button key={kind} type="button" aria-haspopup="dialog" disabled={busy} onClick={() => open(kind)}>
            <WorkflowActionIcon icon={kinds[kind].icon}/>{kinds[kind].name}
          </button>)}
      </div>
    </details>}
    {editor && createPortal(<dialog className="dot-adjust dot-adjust-modal" ref={dialog} aria-labelledby={title}
      onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}
      onCancel={e => { e.preventDefault(); e.stopPropagation(); if (!busy) editor.close(); }}
      onKeyDown={e => { if (e.key === "Escape") e.stopPropagation(); }}>
      <header>
        <h3 tabIndex={-1} id={title}>{editor.kind === "schedule" ? "일정 연장 요청" : "인계 요청"}</h3>
        <button type="button" aria-label="닫기" disabled={busy} onClick={editor.close}><WorkflowActionIcon icon="close"/></button>
      </header>
      <div className="dot-adjust-context">
        <strong>{row.dotTitle}</strong>
        <small>{row.daily && row.occurrenceOn ? row.occurrenceOn + " 하루만 요청합니다." : "현재 일정 · " + dotDateSummary(row)}</small>
        {storageError ? <small role="alert">이 탭에 초안을 저장할 수 없습니다. 화면을 닫기 전에 내용을 복사해 두세요.</small>
          : editor.draft && <small role="status">작성하던 내용을 불러왔어요.</small>}
      </div>
      <Proposal {...props} editor={editor}/>
    </dialog>,document.body)}
  </>;
}

type ReplaceOffer = { old: DotAdjustment; direct: boolean; cancel: () => void };
function Proposal({ row, api, busy, hasSubmission, act, onDraft, replace, editor }: Props & { replace?: ReplaceOffer; editor?: Editor }) {
  const kind = editor?.kind ?? "transfer";
  const [confirmed, setConfirmed] = useState(false);
  const direct = !!replace?.direct;
  const checkFiles = direct && row.sharedFiles.length > 0;
  const [revision, setRevision] = useState(editor?.draft?.revision ?? row.revision);
  const [reason, setReason] = useState(editor?.draft?.reason ?? "");
  const [start, setStart] = useState(editor?.draft?.start ?? row.startOn ?? "");
  const [end, setEnd] = useState(editor?.draft?.end ?? row.dueOn ?? row.startOn ?? "");
  const [candidate, setCandidate] = useState(editor?.draft?.candidate ?? "");
  const [sendError, setSendError] = useState(false);
  const [choices, setChoices] = useState<Candidate[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const body = useId();
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const chosen = choices?.find(p => p.id === candidate);
  const schedule = kind === "schedule";
  const transfer = kind === "transfer";
  const changedDates = start !== (row.startOn ?? "") || end !== (row.dueOn ?? row.startOn ?? "");
  const dirty = !!(reason.trim() || candidate || (schedule && changedDates) || confirmed);
  const stale = revision !== row.revision;
  const reviewer = [row.requesterName, row.requestedBy?.id !== row.requesterId && row.requestedBy?.name].filter(Boolean).join(" · ");
  const dates = { mode: "period" as const, startOn: start, dueOn: end };
  const dateIssue = !validDotDates(dates) ? "시작일과 종료일을 날짜 순서대로 선택하세요." :
    !changedDates ? "현재 일정과 다른 날짜를 선택하세요." : "";
  useLayoutEffect(() => {
    editor?.persist(dirty ? { revision, reason, start, end, candidate } : undefined);
  }, [editor, dirty, revision, reason, start, end, candidate]);
  // Suggestions use the assignment-specific directory, never the private parent workflow.
  useEffect(() => {
    if (!transfer || stale || hasSubmission) return;
    let active = true;
    setFailed(false);
    setChoices(undefined);
    void api.candidates(row).then(list => { if (active) setChoices(list); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [transfer, attempt, api, row.id, row.revision, stale, hasSubmission]);
  useEffect(() => { onDraft(dirty); return () => onDraft(false); }, [dirty, onDraft]);
  useCalendarDrawerDraft({ dirty, label: "조정 요청 작성 중", saveHint: "전달 대상을 확인한 뒤 직접 요청을 보내세요." });
  function clear() {
    if (replace) { replace.cancel(); return; }
    editor?.persist(undefined);
    editor?.close();
  }
  const ready = !stale && (direct || reason.trim() !== "") && reason.length <= 500 && (!checkFiles || confirmed) &&
    (!transfer || !!chosen && !hasSubmission) && (!schedule || !row.daily && !dateIssue);
  async function propose() {
    if (!ready) return;
    setSendError(false);
    if (replace) {
      const success = await act(() => api.replaceOffer(row,candidate,direct ? "" : reason.trim()),
        direct ? "이전 제안을 철회하고 새 동료에게 수락을 요청했습니다." : "이전 제안을 철회하고 새 후보의 검토를 요청했습니다.");
      if (success) { clear(); refreshWorkReceipts(); }
      return;
    }
    const success = await act(() => api.propose(row, {
      kind, reason: reason.trim(), candidateId: transfer ? candidate : null,
      startOn: schedule ? start : null, dueOn: schedule ? end : null,
    }), kinds[kind].name + " 요청을 보냈습니다.");
    if (success) { clear(); refreshWorkReceipts(); }
    else setSendError(true);
  }
  return <fieldset disabled={busy} className="dot-adjust-proposal">
    {replace && <h4>{direct ? "다른 동료에게 인계 제안" : "다른 동료 추천"}</h4>}
    <div id={body}>
      {replace && <p>보내면 {replace.old.candidateName}님에게 철회를 알립니다. 이전 요청은 더 이상 수락할 수 없습니다.</p>}
      {!direct && <p className="dot-adjust-target">검토 요청 대상 <strong>{reviewer}</strong></p>}
      {schedule && <>
        <div className="dot-adjust-dates">
          <label>희망 시작일<input type="date" value={start} required onChange={e => {
            if (start === end || !end) setEnd(e.target.value);
            setStart(e.target.value);
          }} /></label>
          <label>희망 종료일<input type="date" min={start} value={end} required onChange={e => setEnd(e.target.value)}/></label>
        </div>
        <small>{dateIssue || "승인 후 이 점 업무에만 적용됩니다. 변경 일정 " + dotDateSummary(dates)}</small>
      </>}
      {transfer && (hasSubmission ? <p>제출한 내용과 파일을 회수한 뒤 담당자 변경을 요청하세요.</p>
        : failed ? <p role="alert">동료 목록을 불러오지 못했습니다. <button type="button" onClick={() => setAttempt(n => n + 1)}>다시 조회</button></p>
        : !choices ? <p role="status">동료를 확인하고 있습니다.</p>
        : !choices.length ? <p>지정 가능한 다른 동료가 없습니다.{!replace && " ‘질문 하기’에서 요청자와 상의하세요."}</p>
        : <><label>새 담당자 제안<select value={candidate} required onChange={e => { setCandidate(e.target.value); setConfirmed(false); }}>
          <option value="">동료 선택</option>
          {choices.map(p => <option key={p.id} value={p.id}>{p.name}{p.team && " · " + p.team}</option>)}
        </select></label>
        {chosen && <TransferPreview row={row} candidate={chosen.name} reviewing={direct}/>}
        {checkFiles && chosen && <label className="dot-adjust-check"><input type="checkbox" checked={confirmed && !stale}
          disabled={stale} onChange={e => setConfirmed(e.target.checked)}/>동료가 수락하면 전달할 요청 내용과 원본 파일을 확인했습니다.</label>}</>)}
      {!direct && !(transfer && (hasSubmission || !choices?.length)) && <>
        <div className="dot-quick-reasons" role="group" aria-label="자주 쓰는 사유">
          {kinds[kind].reasons.map(text => <button key={text} type="button" disabled={reason.length + text.length + 1 > 500}
            onClick={() => { setReason(v => v.trim() ? v.trimEnd() + " " + text : text); reasonInput.current?.focus(); }}>{text}</button>)}
        </div>
        <label>요청 사유 (필수)<textarea ref={reasonInput} rows={2} maxLength={500} required placeholder="어떤 점이 어려운지 적어 주세요."
          value={reason} onChange={e => setReason(e.target.value)} /></label>
      </>}
      {stale && <p role="alert">업무가 변경되었습니다. 최신 일정과 담당자를 확인하세요.
        <button type="button" onClick={() => { setRevision(row.revision); setConfirmed(false); }}>현재 내용으로 다시 검토</button></p>}
      {sendError && <p role="alert">요청 결과를 확인하지 못했습니다. 입력 내용을 확인하고 다시 시도하세요.</p>}
      {editor && dirty && <small>닫으면 초안이 남습니다. 요청은 보내기 버튼을 눌러야 전달됩니다.</small>}
      <div className="dot-adjust-actions">
        <button type="button" onClick={clear}>{editor && dirty ? "초안 삭제" : "작성 취소"}</button>
        <button type="button" className="dot-confirm" disabled={!ready} onClick={() => void propose()}>
          {replace ? direct ? "철회 후 수락 요청" : "철회 후 검토 요청" : kinds[kind].name + " 요청 보내기"}</button>
      </div>
    </div>
  </fieldset>;
}

function OfferReceipt({ entry, busy, act }: Pick<Props,"busy"|"act"> & { entry: DotAdjustment }) {
  const receipt = useWorkReceipts().find(item => item.kind === "offer" && item.id === entry.id && item.recipientId === entry.candidateId);
  if (!receipt || receipt.done) return null;
  const pending = receipt.remindAt && Date.parse(receipt.remindAt) > Date.now();
  return <div className="dot-offer-receipt">
    <strong>{entry.candidateName}님 · {receipt.seenAt ? "확인 후 응답 대기" : "미확인"}</strong>
    {receipt.seenAt && <small><time dateTime={receipt.seenAt}>{localDate.format(new Date(receipt.seenAt))}</time> 확인</small>}
    {receipt.remindAt && <small><time dateTime={receipt.remindAt}>{localDate.format(new Date(receipt.remindAt))}</time>
      {pending ? " 다시 알릴 예정" : " 응답 시각 지남"}</small>}
    {receipt.canNudge && <button type="button" disabled={busy}
      onClick={() => void act(() => nudgeWork(receipt), "동료에게 다시 알려 드렸습니다.")}>
      {receipt.seenAt ? "수락 여부 물어보기" : "확인만 요청"}</button>}
  </div>;
}

function Review(props: Props & { entry: DotAdjustment }) {
  const { row, actorId, busy, api, act, hasSubmission, entry, onDraft } = props;
  const [replacing, setReplacing] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [withdraw, setWithdraw] = useState(false);
  const [revision, setRevision] = useState(row.revision);
  const stale = revision !== row.revision;
  const help = entry.kind === "help";
  const transfer = entry.kind === "transfer";
  const offered = entry.status === "offered";
  const reviewer = entry.canReview && actorId !== row.assigneeId;
  const reviewing = reviewer && !offered;
  const outgoing = row.canWork && actorId === entry.senderId && actorId === row.assigneeId;
  const canWithdraw = outgoing || (reviewer && offered);
  const blocked = transfer && hasSubmission;
  const needsCheck = transfer && row.sharedFiles.length > 0;
  const dirty = reviewing && !!message.trim();
  useEffect(() => { onDraft(dirty); return () => onDraft(false); }, [dirty, onDraft]);
  useCalendarDrawerDraft({ dirty, label: "검토 의견 작성 중", saveHint: "결과를 직접 선택해 주세요." });
  async function decide(action: "approve" | "decline" | "withdraw") {
    if (stale || (action === "withdraw" ? !canWithdraw : !reviewing)) return;
    const feedback = action === "withdraw" ? "요청을 철회했습니다." : action === "decline" ? "사유와 함께 반려했습니다."
      : transfer ? "승인하고 동료에게 수락을 요청했습니다." : help ? "답변을 보냈습니다." : "요청을 승인했습니다.";
    await act(() => api.decide(row, action, action === "withdraw" ? "" : message.trim()), feedback);
  }
  return <fieldset disabled={busy} className="dot-adjust-review">
    <AdjustmentRecord entry={entry} actor={actorId}/>
    {offered && <div className="dot-adjust-effect" role="status" data-status-toast="inline">
      <strong>{entry.candidateName}님이 수락할 때까지 {entry.senderName}님이 계속 담당합니다.</strong>
      <OfferReceipt entry={entry} busy={busy} act={act}/>
      {blocked ? <p>수락이 보류되었습니다. {outgoing ? "인계하려면 제출한 내용과 파일을 회수하세요." : "현재 담당자가 제출한 내용과 파일을 회수해야 인계할 수 있습니다."}</p>
        : <p>동료가 거절하면 현재 담당자와 요청자에게 사유가 전달됩니다.</p>}
    </div>}
    {outgoing && transfer && !offered && <p>검토자가 승인하고 동료가 수락할 때까지 내가 계속 담당합니다.</p>}
    {reviewing && <>
      {transfer && (blocked ? <p role="alert">제출 기록이 있어 변경할 수 없습니다. 제출자가 내용과 파일을 회수해야 합니다.</p>
        : <><TransferPreview row={row} candidate={entry.candidateName ?? "제안한 동료"} reviewing/>
          {needsCheck && <label className="dot-adjust-check"><input type="checkbox" checked={confirmed && !stale} disabled={stale}
            onChange={e => setConfirmed(e.target.checked)}/>동료가 수락한 뒤 전달할 요청 내용과 원본 파일을 확인했습니다.</label>}</>)}
      {entry.kind === "schedule" && <p>승인하면 이 점 업무의 일정만 바뀝니다. 담당자와 제출 자료는 유지됩니다.</p>}
      <label>{help ? "답변 (필수)" : "검토 의견 (반려 시 필수)"}<textarea rows={2} value={message} required={help} maxLength={500}
        onChange={e => setMessage(e.target.value)} placeholder={entry.senderName + "님에게 전달됩니다."}/></label>
      <div className="dot-adjust-actions">
        <button type="button" disabled={stale || !message.trim()} onClick={() => void decide("decline")}>반려하기</button>
        <button type="button" className="dot-confirm" disabled={stale || (help && !message.trim()) || blocked || (needsCheck && !confirmed)}
          onClick={() => void decide("approve")}>{help ? "답변 보내기" : transfer ? "승인 후 수락 요청" : kinds[entry.kind].name + " 승인"}</button>
      </div>
    </>}
    {offered && canWithdraw && !withdraw && (replacing
      ? <Proposal {...props} replace={{ old:entry, direct:reviewer, cancel:() => setReplacing(false) }}/>
      : !blocked && <button type="button" disabled={stale} onClick={() => setReplacing(true)}>
        {reviewer ? "다른 동료에게 제안" : "다른 동료 추천"}</button>)}
    {canWithdraw && !replacing && (withdraw ? <>
      <p>{offered ? "동료에게 보낸 수락 요청을 철회합니다." : "요청만 철회합니다."} 현재 일정과 배정은 유지됩니다.</p>
      <div className="dot-adjust-actions">
        <button type="button" onClick={() => setWithdraw(false)}>유지</button>
        <button type="button" disabled={stale} onClick={() => void decide("withdraw")}>철회 확인</button>
      </div>
    </> : <button type="button" onClick={() => setWithdraw(true)}>{offered ? "인계 요청 철회" : "요청 철회"}</button>)}
    {stale && (reviewing || canWithdraw) && <p role="alert">업무가 변경되었습니다.
      <button type="button" onClick={() => { setRevision(row.revision); setConfirmed(false); }}>현재 내용으로 다시 검토</button></p>}
  </fieldset>;
}

export function DotAdjustmentPanel(props: Props) {
  const { row, actorId } = props;
  const current = row.adjustment;
  const pending = (current?.status === "pending" || current?.status === "offered") && !row.done;
  const history = (row.adjustmentHistory ?? []).filter(entry => entry.id !== current?.id);
  const canAsk = !row.done && row.canWork && row.assigneeId === actorId && actorId !== row.requesterId && !pending;
  if (!current && !canAsk && !history.length) return null;
  const proposal = canAsk && <ProposalLauncher key={props.turnKey ?? [row.id, actorId, row.occurrenceOn].join(":")} {...props}/>;
  if (!current && !history.length && props.fanEnabled) return proposal;
  return <section className="dot-adjust" aria-label="협조 조정">
    {pending ? <Review {...props} entry={current} key={current.id + current.status} />
      : current && <AdjustmentRecord entry={current} actor={actorId}/>}
    {current?.status === "refused" && row.assigneeId === current.senderId && !row.done &&
      <p>{current.senderName}님이 계속 담당합니다.{canAsk && " 다른 동료를 제안하거나 일정을 조정할 수 있습니다."}</p>}
    {proposal}
    {!!history.length && <details><summary>이전 조정 내역 {history.length}건</summary>
      {history.map(entry => <AdjustmentRecord entry={entry} actor={actorId} key={entry.id}/>)}
    </details>}
  </section>;
}

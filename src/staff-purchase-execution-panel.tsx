import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { inventoryOrders } from "./inventory-navigation";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { WorkflowEvidenceBundleDownload } from "./staff-workflow-evidence-bundle-download";
import { seoulToday } from "./directory-presentation";
import { opsUUID } from "./operations-model";
import { purchaseActionLabels, purchaseStateLabels, type StaffPurchaseApi, type StaffPurchaseExecution, type StaffPurchaseFinanceItem,
  type StaffPurchaseExecutionCommand, type StaffPurchaseRequestCandidate } from "./staff-purchase-execution-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi, StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowHandoff } from "./staff-workflow-flow";
import "./staff-purchase-execution-panel.css";

type Common = { api: StaffPurchaseApi; flowApi: Pick<ReturnType<typeof createStaffWorkflowApi>, "flow">;
  fileApi: Pick<ReturnType<typeof createStaffWorkflowFilesApi>, "list" | "downloadHandoff">; active: () => boolean; actorId: string;
  reloadToken?: number; onChanged?: () => void };
type Command = StaffPurchaseExecutionCommand;
const errText = (error: unknown) => error instanceof Error ? error.message : "구매·지출 원장을 조회하지 못했습니다.";
const dateText = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
const financeTasks = {
  payment: {
    title: "카드결제일 기록",
    summary: "구입신청서와 실제 카드 승인 내역을 대조합니다.",
    guide: "구입처와 품목, 신청 예상금액을 카드 승인 내역과 대조하세요. 이미 결제한 건만 실제 결제일을 기록하세요.",
  },
  evidence: {
    title: "지출 증빙 검토",
    summary: "내게 제출된 영수증 또는 거래명세서와 검수 사진을 확인합니다.",
    guide: "영수증 또는 거래명세서의 품목·수량·금액을 구입신청서와 대조하고, 검수 사진에서 실제 받은 물품을 확인하세요.",
  },
};

export function purchaseFinanceTask(row: StaffPurchaseFinanceItem) {
  if (row.state === "requested" && row.canPay) return financeTasks.payment;
  if (row.state === "submitted" && row.canReview) return financeTasks.evidence;
  return null;
}

function PurchaseNextStep({ row, finance }: { row: StaffPurchaseExecution; finance: boolean }) {
  const task = purchaseFinanceTask(row);
  if (task) return <section className="purchase-next" aria-label="지금 할 일">
    <strong>{task.title}</strong>
    <p>{task.guide}</p>
  </section>;
  const editing = !finance && row.canEdit;
  const message = {
    requested: "행정 담당자가 카드 승인 내역을 확인한 뒤 실제 결제일을 기록합니다.",
    paid: editing ? null : "물품 담당자가 입고·검수 후 증빙을 제출하면 지정된 행정 담당자가 검토합니다.",
    submitted: "증빙을 받은 행정 담당자가 검토 중입니다.",
    returned: editing ? "보완 요청을 확인하고 수정한 파일철을 다시 인계한 뒤 보완 증빙을 재제출하세요."
      : "물품 담당자가 보완한 증빙을 다시 제출하면 검토할 수 있습니다.",
    approved: "지출 증빙 검토가 끝났습니다. 검토 결과와 처리 이력을 확인할 수 있습니다.",
    cancelled: null,
  }[row.state];
  return message ? <p className="purchase-next">{message}</p> : null;
}
function useRead<T>(load: () => Promise<T>, reload: number, enabled = true) {
  const [read, setRead] = useState<{ load: typeof load; reload: number; data?: T; error?: string }>();
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void load().then(data => { if (current) setRead({ load, reload, data }); })
      .catch(error => { if (current) setRead({ load, reload, error: errText(error) }); });
    return () => { current = false; };
  }, [load, reload, enabled]);
  return enabled && read?.load === load && read.reload === reload ? read : undefined;
}
function Loading({ error, retry }: { error?: string; retry: () => void }) {
  return error ? <div role="alert" className="workflow-error">{error} <button type="button" onClick={retry}>다시 조회</button></div>
    : <p role="status">조회 중…</p>;
}
function RequestPicker({ api, caseId, current, busy, save }: {
  api: StaffPurchaseApi; caseId: string; current?: StaffPurchaseExecution; busy: boolean; save: (c: Command) => Promise<void>;
}) {
  const [text, setText] = useState(""), [query, setQuery] = useState(""), [retry, setRetry] = useState(0);
  const activeRequest = current?.state === "requested" ? current.requestId : null;
  const [channel, setChannel] = useState<"online" | "offline">(current?.channel ?? "online"), [id, setId] = useState(activeRequest ?? "");
  useCalendarDrawerDraft({dirty: id !== (activeRequest ?? "") || channel !== (current?.channel ?? "online"), label: "구입신청 연결",
    discard: () => { setId(activeRequest ?? ""); setChannel(current?.channel ?? "online"); }});
  const search = useCallback(() => api.findRequests(query), [api, query]);
  const result = useRead(search, retry);
  const rows = result?.data;
  const same = !!activeRequest && id === activeRequest;
  const selected = rows?.find(row => row.requestId === id);
  const eligible = same ? channel !== current?.channel : !!selected && selected.availableCount === selected.lineCount;
  const label = (r: StaffPurchaseRequestCandidate) => r.label + " · " + r.requestedOn + " · " + r.availableCount + "/" + r.lineCount + "행";
  return <div>
    <a href={inventoryOrders(caseId)}>물품관리에서 새 구입신청 등록</a>
    <form onSubmit={e => { e.preventDefault(); setId(activeRequest ?? ""); setQuery(text.trim()); setRetry(n => n + 1); }}>
      <label>기존 구입신청 검색<input value={text} maxLength={100} onChange={e => setText(e.currentTarget.value)} /></label>
      <button type="submit" disabled={busy}>검색</button>
    </form>
    {rows ? (rows.length || activeRequest ? <form onSubmit={e => {
      e.preventDefault();
      if (!eligible) return;
      void save(current ? { op: "replace", caseId, requestId: id, channel, expectedRevision: current.revision }
        : { op: "link", caseId, requestId: id, channel });
    }}>
      <label>구입신청서<select required value={id} onChange={e => setId(e.currentTarget.value)}>
        <option value="">선택</option>
        {activeRequest && <option value={activeRequest}>현재 구입신청서{current?.purchaseDocument && " · " + current.purchaseDocument.requestedOn}</option>}
        {rows.filter(r => r.requestId !== activeRequest).map(r => <option key={r.requestId} value={r.requestId}>{label(r)}</option>)}</select></label>
      <label>구입 경로<select value={channel} onChange={e => setChannel(e.currentTarget.value === "offline" ? "offline" : "online")}>
        <option value="online">온라인</option><option value="offline">오프라인</option></select></label>
      <button type="submit" disabled={busy || !eligible}>{current?.state === "requested" ? "연결 변경 저장" : "구입신청 연결"}</button>
    </form> : <p>연결할 구입신청서가 없습니다.</p>) : <Loading error={result?.error} retry={() => setRetry(n => n + 1)} />}
  </div>;
}

function CorrectRequest({ api, row, busy, save }: {
  api: StaffPurchaseApi; row: StaffPurchaseExecution; busy: boolean; save: (command: Command) => Promise<void>;
}) {
  const [mode, setMode] = useState<"replace" | "cancel" | null>(null), [note, setNote] = useState("");
  useCalendarDrawerDraft({dirty: mode === "cancel" && !!note, label: "구입신청 연결 취소 사유", discard: () => { setMode(null); setNote(""); }});
  if (row.state === "cancelled") return <RequestPicker api={api} caseId={row.caseId} current={row} busy={busy} save={save} />;
  return <div>
    <div className="workflow-controls">
      <button type="button" aria-expanded={mode === "replace"} disabled={busy}
        onClick={() => setMode(mode === "replace" ? null : "replace")}>연결 변경</button>
      <button type="button" aria-expanded={mode === "cancel"} disabled={busy}
        onClick={() => setMode(mode === "cancel" ? null : "cancel")}>연결 취소</button>
    </div>
    {mode === "replace" && <RequestPicker api={api} caseId={row.caseId} current={row} busy={busy} save={save} />}
    {mode === "cancel" && <form onSubmit={e => {
      e.preventDefault();
      if (note.trim()) void save({ op: "cancel", caseId: row.caseId, expectedRevision: row.revision, note: note.trim() });
    }}>
      <label>연결 취소 사유<textarea required rows={2} maxLength={2000} value={note} onChange={e => setNote(e.currentTarget.value)} /></label>
      <button type="submit" disabled={busy || !note.trim()}>구입신청 연결 취소 확정</button>
    </form>}
  </div>;
}
function DeliveryFiles({ handoff, fileApi, inbox, active, row, refreshFiles }: Pick<Common, "fileApi" | "active"> & {
  handoff: WorkflowHandoff; inbox: boolean; row: StaffPurchaseExecution; refreshFiles: () => Promise<StaffWorkflowFile[]>;
}) {
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  return <div><strong>제출된 증빙 파일철</strong><p>{handoff.senderName} · {dateText.format(new Date(handoff.sentAt))} 인계 · {handoff.recipientName} 수신</p>
    <WorkflowEvidenceBundleDownload files={handoff.files} title={handoff.caseTitle} active={active} refreshFiles={refreshFiles}
      loadFile={file => fileApi.downloadHandoff(handoff.id, file, inbox ? null : handoff.caseId)} />
    <ul>{handoff.files.map(file => <li key={file.caseId + file.id}><button type="button" disabled={busy} onClick={async () => {
      if (busy || !active()) return;
      setBusy(true); setError("");
      try {
        const blob = await fileApi.downloadHandoff(handoff.id, file, inbox ? null : handoff.caseId);
        if (!live.current || !active()) return;
        const url = URL.createObjectURL(blob), a = document.createElement("a");
        a.href = url; a.download = file.name; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (reason) { if (live.current && active()) setError(errText(reason)); }
      finally { if (live.current && active()) setBusy(false); }
    }}>{file.name}</button> {[file.id === row.receiptFileId && "영수증", file.id === row.statementFileId && "거래명세서",
      file.id === row.photoFileId && "검수 사진"].filter(Boolean).join(" · ")}</li>)}</ul>{error && <p role="alert">{error}</p>}
  </div>;
}
function EvidenceSubmission({ row, options, busy, save }: {
  row: StaffPurchaseExecution; options: WorkflowHandoff[]; busy: boolean; save: (c: Command) => Promise<void>;
}) {
  const [id, setId] = useState(""), [receiptId, setReceipt] = useState<string | null>(null), [statementId, setStatement] = useState<string | null>(null);
  useCalendarDrawerDraft({dirty: !!id || receiptId !== null || statementId !== null, label: "지출 증빙 제출",
    discard: () => { setId(""); setReceipt(null); setStatement(null); }});
  const handoff = options.find(h => h.id === id) ?? (options.length === 1 ? options[0] : undefined);
  const documents = handoff?.files.filter(f => f.id !== row.photoFileId) ?? [];
  const preregistered = documents.find(f => f.id === row.preregistrationFileId);
  const receipt = documents.find(f => f.id === (receiptId ?? (preregistered?.dotKey === "purchase-paperwork-receipt" ? preregistered.id : null)))?.id ?? null;
  const statement = documents.find(f => f.id === (statementId ?? (preregistered?.dotKey === "purchase-paperwork-statement" ? preregistered.id : null)))?.id ?? null;
  const photoIncluded = !!handoff?.files.some(f => f.id === row.photoFileId);
  if (!options.length) return <p>‘증빙 파일철 인계’에서 검수 사진과 영수증 또는 거래명세서를 행정 담당자에게 보내세요.</p>;
  return <form onSubmit={event => { event.preventDefault();
    if (handoff && row.canSubmit && photoIncluded && (receipt || statement)) void save({ op: "submit", caseId: row.caseId,
      expectedRevision: row.revision, handoffId: handoff.id, receiptFileId: receipt, statementFileId: statement });
  }}>
    <label>행정팀에 보낸 증빙 파일철<select value={handoff?.id ?? ""} required onChange={e => {
      setId(e.currentTarget.value); setReceipt(null); setStatement(null);
    }}><option value="">파일철 선택</option>{options.map(h => <option key={h.id} value={h.id}>
      {h.recipientName} · {dateText.format(new Date(h.sentAt))} · 자료 {h.files.length}건</option>)}</select></label>
    {handoff && <>
      {preregistered && !receipt && !statement && <div>
        <strong>사전등록 자료 · {preregistered.name}</strong>
        <div className="workflow-controls"><button type="button" onClick={() => setReceipt(preregistered.id)}>영수증으로 지정</button>
          <button type="button" onClick={() => setStatement(preregistered.id)}>거래명세서로 지정</button></div></div>}
      {!photoIncluded && <p>이 파일철에 실물 검수 때 지정한 사진이 없습니다.</p>}
      {[{label:"영수증", value:receipt ?? "", change:setReceipt},{label:"거래명세서",value:statement ?? "",change:setStatement}].map(field =>
        <label key={field.label}>{field.label}<select value={field.value} onChange={e => field.change(e.currentTarget.value)}>
          <option value="">자료 선택</option>{documents.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>)}
      {!receipt && !statement && <p>영수증 또는 거래명세서 중 제출한 원본을 지정하세요.</p>}
    </>}
    <button type="submit" disabled={busy || !row.canSubmit || !handoff || !photoIncluded || !(receipt || statement)}>
      {row.state === "returned" ? "보완 증빙 재제출" : "지출 증빙 제출"}</button>
  </form>;
}

function PhysicalRecord({ row, files, stockReady, save, busy }: {
  row: StaffPurchaseExecution; files: StaffWorkflowFile[]; stockReady: boolean | null;
  save: (c: Command) => Promise<void>; busy: boolean;
}) {
  const [photo, setPhoto] = useState(""), [location, setLocation] = useState(row.location), [doc, setDoc] = useState("");
  const [correct, setCorrect] = useState<"photo" | "location" | null>(null);
  useCalendarDrawerDraft({dirty: !!doc || (correct === "photo" || !row.inspectedAt) && !!photo
    || (correct === "location" || !row.placedAt) && location !== row.location, label: "물품 입고·검수",
    discard: () => { setDoc(""); setPhoto(""); setLocation(row.location); setCorrect(null); }});
  const base = { caseId: row.caseId, expectedRevision: row.revision };
  if (!row.preregisteredAt) {
    const originals = [...new Map(files.filter(f => f.kind === "material").map(f => [f.id, f])).values()];
    const suggestions = originals.filter(f => f.dotKey === "purchase-paperwork-receipt" || f.dotKey === "purchase-paperwork-statement");
    const selected = originals.find(f => f.id === doc) ?? (suggestions.length === 1 ? suggestions[0] : originals.length === 1 ? originals[0] : undefined);
    return <form onSubmit={e => { e.preventDefault(); if (selected) void save({ op:"preregister", ...base, documentFileId:selected.id }); }}>
      <label>사전등록 근거 · 영수증 또는 거래명세서<select value={selected?.id ?? ""} required onChange={e => setDoc(e.currentTarget.value)}>
        <option value="">원본 자료 선택</option>{originals.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      {!originals.length && <p>구매 단계 또는 연결한 DOT에 영수증이나 거래명세서를 저장하세요.</p>}
      <button type="submit" disabled={busy || !selected}>{row.lines.some(l => l.received > 0) ? "기존 입고와 물품대장 연결 확인" : "물품관리 사전등록 확인"}</button>
    </form>;
  }
  if (!row.inspectedAt || correct === "photo") {
    const candidates = [...new Map(files.filter(f => f.kind === "material" && f.mime.startsWith("image/") && f.id !== row.preregistrationFileId).map(f => [f.id, f])).values()];
    const suggestions = candidates.filter(f => f.dotKey === "purchase-inspection-photo");
    const selected = candidates.find(f => f.id === photo) ?? (suggestions.length === 1 ? suggestions[0] : candidates.length === 1 ? candidates[0] : undefined);
    return <form onSubmit={e => { e.preventDefault(); if (selected && stockReady !== false)
      void save({ op:"inspect", ...base, photoFileId:selected.id }); }}>
      <label>실물 검수 사진<select required value={selected?.id ?? ""} onChange={e => setPhoto(e.currentTarget.value)}>
        <option value="">검수 사진 선택</option>{candidates.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      {!candidates.length && <p>실물 검수 단계 또는 연결한 DOT에 사진 한 장을 저장하세요.</p>}
      {correct && <button type="button" onClick={() => setCorrect(null)}>취소</button>}
      <button type="submit" disabled={busy || !selected || stockReady === false || selected.id === row.photoFileId}>
        {correct === "photo" ? "검수 사진 정정 저장" : "실물 검수 기록"}</button></form>;
  }
  const placementForm = (!row.placedAt || correct === "location") && <form onSubmit={e => { e.preventDefault(); if (location.trim())
    void save({ op:"place", ...base, location:location.trim() }); }}>
    <label>QR을 부착한 보관 위치<input required maxLength={120} value={location} onChange={e => setLocation(e.currentTarget.value)} /></label>
    {correct && <button type="button" onClick={() => setCorrect(null)}>취소</button>}
    <button type="submit" disabled={busy || !location.trim() || !!row.placedAt && location.trim() === row.location}>{correct === "location" ? "보관 위치 정정 저장" : "QR 출력·부착 및 물품 배치 확인"}</button></form>;
  return <>{placementForm}{!correct && <div className="workflow-controls">
    <button type="button" disabled={busy} onClick={() => { setPhoto(""); setCorrect("photo"); }}>검수 사진 정정</button>
    {row.placedAt && <button type="button" disabled={busy} onClick={() => setCorrect("location")}>보관 위치 정정</button>}
  </div>}</>;
}

function ExecutionFields({ row, canLink, common, finance, busy, save, reload }: {
  row: StaffPurchaseExecution; canLink: boolean; common: Common; finance: boolean; busy: boolean;
  save: (c: Command) => Promise<void>; reload: number;
}) {
  const initialDate = useRef(seoulToday());
  const actionHint = useId();
  const [when, setWhen] = useState(initialDate.current), [note, setNote] = useState("");
  useCalendarDrawerDraft({dirty: !!note || when !== initialDate.current, label: "지출 원장", discard: () => { setWhen(initialDate.current); setNote(""); }});
  const [retry, setRetry] = useState(0);
  const load = useCallback(() => common.flowApi.flow(finance ? null : row.caseId), [common.flowApi, finance, row.caseId]);
  const maySubmit = !finance && row.canEdit && (row.state === "paid" || row.state === "returned");
  const needHandoffs = maySubmit || !!row.handoffId;
  const flow = useRead(load, reload + retry, needHandoffs);
  const loadFiles = useCallback(() => common.fileApi.list(row.caseId), [common.fileApi,row.caseId]);
  const needMaterials = maySubmit;
  const sourceFiles = useRead(loadFiles, reload + retry, needMaterials);
  const linked = flow?.data?.handoffs.find(h => h.id === row.handoffId);
  const sent = (flow?.data?.handoffs ?? []).filter(h => row.eligibleHandoffIds.includes(h.id) && row.eligibleRecipientIds.includes(h.recipientId));
  const total = row.lines.length, complete = row.lines.filter(l => l.received === l.quantity).length;
  const received = row.lines.some(l => l.received > 0), closedRemainder = row.lines.filter(l => l.received < l.quantity && l.closed).length;
  const stockReady = row.inventoryVisible ? received && complete + closedRemainder === total : null;
  const base = { caseId: row.caseId, expectedRevision: row.revision };
  const delivery = !row.inventoryVisible ? "원장 열람 권한 필요" : !total ? "확인할 입고 내역 없음" : !received ? "입고 전"
    : complete === total ? "전체 입고" : closedRemainder && stockReady ? "일부 입고·잔량 종결" : "일부 입고";
  const uploaded = (sourceFiles?.data ?? []).filter(file => !file.originalFileId);
  const receivedFiles = [...uploaded, ...(flow?.data?.links.filter(l => l.canShareFiles).flatMap(l => l.files) ?? [])];
  const history = row.history.length > 0 && <details><summary>구매 처리 이력 {row.history.length}건</summary><ol>{row.history.map((h, index) =>
    <li key={index}>{purchaseActionLabels[h.action]} · {h.actorName} · {dateText.format(new Date(h.at))}{h.note && " · " + h.note}</li>)}</ol></details>;
  const correction = !finance && canLink && (row.state === "requested" || row.state === "cancelled")
    && <CorrectRequest api={common.api} row={row} busy={busy} save={save} />;
  if (row.state === "cancelled") {
    const lastCancellation = row.history.at(-1);
    return <><p><strong>구입신청 연결 취소</strong>{lastCancellation?.note && " · " + lastCancellation.note}</p>{correction}{history}</>;
  }
  return <>
    <PurchaseNextStep row={row} finance={finance} />
    <dl className="purchase-states"><div><dt>카드결제</dt><dd>{row.paidOn ? row.paidOn + " 확정" : "확정 전"}</dd></div>
      <div><dt>실물 입고</dt><dd>{delivery}{row.inventoryVisible && total > 0 ? " · " + complete + "/" + total + "품목 전량 입고" : ""}</dd></div>
      <div><dt>지출 증빙</dt><dd>{({ requested: "제출 전", paid: "제출 전", submitted: "행정 검토 중", returned: "보완 요청", approved: "확인 완료" })[row.state]}</dd></div></dl>
    <p>{row.channel === "online" ? "온라인 구매" : "오프라인 구매"}{row.paidByName && " · 결제 확인 " + row.paidByName}
      {row.paymentNote && " · " + row.paymentNote}</p>
    {row.preregisteredAt && <p>{row.preregistration === "retrospective" ? "기존 입고 사후 연결" : "물품관리 사전등록"} · {dateText.format(new Date(row.preregisteredAt))}</p>}
    {row.inspectedAt && <p>실물 검수·사진 확인 · {dateText.format(new Date(row.inspectedAt))}</p>}
    {row.placedAt && <p>QR 부착·배치 완료 · {row.location} · {dateText.format(new Date(row.placedAt))}</p>}
    {row.reviewNote && <p><strong>{row.state === "returned" ? "보완 요청" : "검토 메모"}</strong> · {row.reviewNote}</p>}
    {row.inventoryVisible && <ul className="purchase-lines">{row.lines.map(line => <li key={line.orderId}>
      <a href={inventoryOrders(row.caseId, line.orderId)}>{line.itemName} · 발주·입고 열기</a> <span>{line.received}/{line.quantity} 입고{line.closed && line.received < line.quantity && " · 잔량 종결"}</span></li>)}</ul>}
    {row.purchaseDocument && <details open={!!purchaseFinanceTask(row) || undefined}>
      <summary>연결한 구입신청서 · {row.purchaseDocument.requestedOn}</summary>
      <ul>{row.purchaseDocument.lines.map((item, index) => <li key={index}>
        <strong>{item.itemName}</strong> · {item.vendor} · 수량 {item.quantity.toLocaleString("ko-KR")} × 단가 {item.unitPrice.toLocaleString("ko-KR")}원
      </li>)}</ul>
      <p>신청 예상금액 <strong>{row.purchaseDocument.lines.reduce((sum,l) => sum + BigInt(l.quantity) * BigInt(l.unitPrice), 0n).toLocaleString("ko-KR")}원</strong></p>
    </details>}
    {correction}
    {row.state === "requested" && row.canPay && <form className="purchase-decision" onSubmit={e => { e.preventDefault(); if (when) void save({ op: "pay", ...base, paidOn: when, note: note.trim() }); }}>
      <label>실제 카드결제일<input required type="date" value={when} max={seoulToday()} onChange={e => setWhen(e.currentTarget.value)} /></label>
      <label>결제 메모<input maxLength={500} value={note} onChange={e => setNote(e.currentTarget.value)} /></label>
      <small id={actionHint}>확인하면 구매·지출 원장에 결제일과 메모가 저장됩니다. 카드 결제나 물품 입고는 실행되지 않습니다.</small>
      <button type="submit" className="shared-duty-primary" aria-describedby={actionHint} disabled={busy || !when}>실제 카드결제 확인</button></form>}
    {needHandoffs && !flow?.data && <Loading error={flow?.error} retry={() => setRetry(n => n + 1)} />}
    {needMaterials && !sourceFiles?.data && <Loading error={sourceFiles?.error} retry={() => setRetry(n => n + 1)} />}
    {maySubmit && <>
      {stockReady === false && <p>물품관리에서 실입고를 기록하고 남은 수량을 입고하거나 잔량을 종결하세요.</p>}
      {stockReady === null && row.placedAt && !row.canSubmit && <p>입고 수량 또는 잔량 종결을 물품 담당자에게 확인해 주세요.</p>}
      <PhysicalRecord row={row} stockReady={stockReady} files={receivedFiles} save={save} busy={busy} />
    </>}
    {linked && <DeliveryFiles key={linked.id} handoff={linked} row={row} fileApi={common.fileApi} active={common.active} inbox={finance}
      refreshFiles={async () => {
        const [current, flow] = await Promise.all([common.api.byCase(row.caseId), load()]);
        if (current.execution?.handoffId !== linked.id) return [];
        return flow.handoffs.find(handoff => handoff.id === linked.id && handoff.fileScope === "case")?.files ?? [];
      }} />}
    {maySubmit && !!flow?.data && <EvidenceSubmission row={row} busy={busy} options={sent} save={save} />}
    {row.state === "submitted" && row.canReview && <div className="purchase-decision">
      {flow?.data && !linked && <p role="status">제출된 파일철을 찾을 수 없습니다. 파일철을 확인한 뒤 검토를 완료할 수 있습니다.</p>}
      <label>행정 검토 의견<textarea aria-describedby={actionHint} maxLength={500} rows={2} value={note}
        placeholder="예) 거래명세서에 누락된 수량을 기재해 주세요." onChange={e => setNote(e.currentTarget.value)} /></label>
      <small id={actionHint}>자료가 맞으면 확인을 완료하세요. 보완이 필요하면 의견에 사유를 적고 보완을 요청하세요.</small>
      <div className="workflow-controls"><button type="button" disabled={busy || !note.trim()}
        onClick={() => void save({ op: "return", ...base, note: note.trim() })}>보완 요청</button>
        <button type="button" className="shared-duty-primary" disabled={busy || !linked} onClick={() => void save({ op: "approve", ...base, note: note.trim() })}>지출 증빙 확인 완료</button></div></div>}
    {history}
  </>;
}

function CasePurchase({ caseId, common, finance, locked = false, onPending }: { caseId: string; common: Common; finance: boolean; locked?: boolean; onPending?: (value: boolean) => void }) {
  const [refresh, setRefresh] = useState(0), [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  const flight = useRef(false), mounted = useRef(true);
  useCalendarDrawerDraft({dirty: false, busy, label: "구매 원장 저장"});
  const reload = refresh + (common.reloadToken ?? 0);
  const load = useCallback(() => common.api.byCase(caseId), [common.api, caseId]);
  const result = useRead(load, reload);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function save(command: Command) {
    if (flight.current || locked || !common.active()) return;
    flight.current = true; setBusy(true); onPending?.(true); setError(""); setMessage("");
    try {
      await common.api.command(command);
      if (mounted.current && common.active()) { setMessage("구매 원장에 저장했습니다."); setRefresh(n => n + 1); common.onChanged?.(); }
    } catch (reason) { if (mounted.current && common.active()) setError(errText(reason)); }
    finally { flight.current = false; if (mounted.current && common.active()) { setBusy(false); onPending?.(false); } }
  }
  return <div>{message && <p role="status">{message}</p>}
    {error && <p role="alert" className="workflow-error">{error} <button type="button" onClick={() => { setError(""); setRefresh(n => n+1); }}>최신 상태 조회</button></p>}
    {result?.data ? result.data.execution
      ? <ExecutionFields key={caseId + "/" + result.data.execution.revision} row={result.data.execution} canLink={result.data.canLink} common={common} finance={finance} busy={busy || locked} save={save} reload={reload} />
      : result.data.canLink && !finance ? <RequestPicker api={common.api} caseId={caseId} busy={busy || locked} save={save} />
        : <p>연결된 구입신청이 없습니다. 업무와 구매 원장을 사용할 수 있는 담당자가 연결할 수 있습니다.</p>
      : <Loading error={result?.error} retry={() => setRefresh(n => n + 1)} />}</div>;
}

export function StaffPurchaseExecutionPanel(props: Common & {caseId: string; initialOpen?: boolean; locked?: boolean}) {
  const [open, setOpen] = useState(!!props.initialOpen);
  useEffect(() => { if (props.initialOpen) setOpen(true); }, [props.initialOpen]);
  return <details className="staff-purchase-execution" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>구매·지출 원장</summary>{open && <CasePurchase key={props.caseId} caseId={props.caseId} common={props} locked={props.locked} finance={false} />}
  </details>;
}

function setFinanceAddress(caseId: string | null) {
  const url = new URL(window.location.href);
  if (url.searchParams.get("view") !== "common-staff-duties") return;
  if (caseId) url.searchParams.set("purchaseExecution", caseId);
  else url.searchParams.delete("purchaseExecution");
  if (url.href !== window.location.href) history.replaceState(history.state, "", url);
}

export function StaffPurchaseFinanceQueue(props: Common) {
  const requested = useRef(new URLSearchParams(window.location.search).get("purchaseExecution"));
  const [selected, setSelected] = useState<{ api: StaffPurchaseApi; row: StaffPurchaseFinanceItem } | null>(null);
  const [fromFinance] = useState(() => !requested.current && window.history.state?.openPurchaseQueue === true &&
    new URLSearchParams(window.location.search).get("dutyPanel") === "archive");
  const [open, setOpen] = useState(!!requested.current || fromFinance), [retry, setRetry] = useState(0), [pending, setPending] = useState(false);
  const [absent, setAbsent] = useState(false);
  const opener = useRef<HTMLElement | null>(null), summary = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!fromFinance || !window.history.state?.openPurchaseQueue || !props.active()) return;
    const frame = requestAnimationFrame(() => {
      const target = summary.current;
      if (!target?.isConnected || !props.active() || !window.history.state?.openPurchaseQueue) return;
      // Consume the one-shot navigation intent. A subsequent visit is collapsed as before.
      const state = { ...window.history.state };
      delete state.openPurchaseQueue;
      window.history.replaceState(state, "");
      if (document.activeElement !== document.body && document.activeElement?.id !== "main") return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [fromFinance, props.active]);
  const load = useCallback(() => props.api.queue(), [props.api]);
  const result = useRead(load, retry + (props.reloadToken ?? 0), open);
  useEffect(() => {
    const id = requested.current;
    if (!id || !result?.data) return;
    if (!opsUUID(id)) { requested.current = null; setAbsent(true); return; }
    const row = result.data.find(r => r.caseId === id);
    if (row) { requested.current = null; setSelected({ api: props.api, row }); return; }
    // The work queue excludes finished items; the source still authorizes its
    // original payment officer or reviewer to revisit the saved case.
    let valid = true;
    void props.api.byCase(id).then(snapshot => {
      if (!valid || !props.active() || requested.current !== id) return;
      requested.current = null;
      if (snapshot.execution) setSelected({ api: props.api, row: snapshot.execution });
      else setAbsent(true);
    }).catch(() => {
      if (valid && props.active() && requested.current === id) { requested.current = null; setAbsent(true); }
    });
    return () => { valid = false; };
  }, [result, props.api, props.active]);
  const current = selected?.api === props.api && props.active() ? selected.row : null;
  const close = () => {
    if (pending) return;
    setSelected(null); setFinanceAddress(null);
    requestAnimationFrame(() => { if (opener.current?.isConnected) opener.current.focus(); else summary.current?.focus(); });
  };
  const groups = [financeTasks.evidence, financeTasks.payment].map(task => ({
    task, rows: result?.data?.filter(row => purchaseFinanceTask(row) === task) ?? [],
  })).filter(group => group.rows.length);
  return <details className="staff-purchase-execution purchase-finance" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary ref={summary}><span>행정팀 구매 확인</span><small>카드결제일 기록 · 지출 증빙 검토</small></summary>
    {open && (result?.data ? groups.length ? groups.map(({task, rows}) =>
      <section key={task.title} className="purchase-finance-group" aria-label={task.title}>
        <h4>{task.title} <span>{rows.length}건</span></h4>
        <p>{task.summary}</p>
        <ul className="purchase-finance-items">{rows.map(row => <li key={row.caseId}>
          <button type="button" aria-haspopup="dialog" onClick={e => {
            requested.current = null;
            opener.current=e.currentTarget; setSelected({ api:props.api, row }); setAbsent(false); setFinanceAddress(row.caseId);
          }}><strong>{row.caseTitle}</strong> <span>· {purchaseStateLabels[row.state]}</span></button>
        </li>)}</ul>
      </section>)
      : <p>지금 처리할 구매 건이 없습니다. 결제일을 기록할 구입신청서와 내게 검토를 맡긴 지출 증빙이 여기에 표시됩니다.</p>
      : <Loading error={result?.error} retry={() => setRetry(n => n + 1)} />)}
    {absent && <p role="status">요청한 건을 현재 구매 확인 목록에서 찾을 수 없습니다.</p>}
    {current && <CalendarDrawerShell title={"구매 처리 · " + current.caseTitle} blocked={pending} onClose={close}>
      <section className="staff-purchase-execution" aria-label={"구매 처리 · " + current.caseTitle}>
        <CasePurchase key={current.caseId} caseId={current.caseId} onPending={setPending}
          common={{...props,onChanged: () => { setRetry(n => n + 1); props.onChanged?.(); }}} finance />
      </section></CalendarDrawerShell>}
  </details>;
}

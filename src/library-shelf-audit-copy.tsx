import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { libraryBookNumber } from "./library-api";
import type { LibraryApi, LibraryBook, LibraryCommand, LibraryCopyCondition } from "./library-api";
import type { ShelfAuditCopy, ShelfAuditScanResult } from "./library-shelf-audit";
import { LibraryScanner, physicalBarcodeError, type LibraryScannerHandle } from "./library-field";
import { LibrarySharedBarcodeDialog } from "./library-shared-barcode-dialog";
import "./library-shelf-audit-copy.css";

type Props = {
  copy: ShelfAuditCopy; api: LibraryApi; editable: boolean; location: string; close: (showReview: boolean) => void;
  onScan: (copyId: string, barcode: string, allowShared: boolean, requestId: string) => Promise<ShelfAuditScanResult>;
  onEdit: (copyId: string, note: string, command: LibraryCommand | undefined, requestId: string) => Promise<void>;
};
type Scan = { kind: "scan"; copyId: string; requestId: string; barcode: string; allowShared: boolean };
type Edit = { kind: "edit"; copyId: string; requestId: string; note: string; command: LibraryCommand | undefined };
type Intent = Scan | Edit;
type Decision =
  | { kind: "shared"; intent: Scan; held: boolean; matches: LibraryBook[] }
  | { kind: "retry"; intent: Intent; message: string }
  | { kind: "error"; copyId: string; message: string; stale?: boolean };
type Draft = {
  copyId: string; title: string; author: string; publisher: string; storageLocation: string; note: string;
  condition: LibraryCopyCondition;
};

const labels = { confirmed: "확인 완료", unverified: "미확인", mismatch: "위치 불일치" } as const;
const conditionLabels = { ok: "정상", missing: "분실 의심", damaged: "훼손" } as const;
const time = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : "처리 결과를 확인하지 못했습니다.";
const errorCode = (reason: unknown) => reason && typeof reason === "object" && "code" in reason ? reason.code : null;

export function LibraryShelfAuditCopyDialog({ copy, api, editable, location, close, onScan, onEdit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const scanner = useRef<LibraryScannerHandle>(null);
  const mounted = useRef(false);
  const writing = useRef(false);
  const target = useRef(copy.id);
  const lastVerified = useRef<{ copyId: string; barcode: string } | null>(null);
  const id = useId();
  const [lookup, setLookup] = useState<{ copyId: string; book: LibraryBook } | { copyId: string; error: string } | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [finishedCopy, setFinishedCopy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const view = lookup?.copyId === copy.id ? lookup : null;
  const book = view && "book" in view ? view.book : null;
  const choice = decision && ("intent" in decision ? decision.intent.copyId : decision.copyId) === copy.id ? decision : null;
  const shared = choice?.kind === "shared" ? choice : null;
  const retry = choice?.kind === "retry" ? choice : null;
  const error = choice?.kind === "error" ? choice : null;
  const initial: Draft | null = book && { copyId: copy.id, title: book.title, author: book.author, publisher: book.publisher,
    storageLocation: book.storageLocation ?? "", note: copy.note ?? "", condition: book.condition ?? "ok" };
  const fields = draft?.copyId === copy.id ? draft : initial;
  const observedLocation = copy.observedAt ? copy.observed?.trim() : undefined;
  const metadataChanged = !!(initial && fields && (initial.title.trim() !== fields.title.trim() ||
    initial.author.trim() !== fields.author.trim() || initial.publisher.trim() !== fields.publisher.trim() ||
    initial.storageLocation.trim() !== fields.storageLocation.trim()));
  const conditionChanged = !!(initial && fields && initial.condition !== fields.condition);
  const dirty = metadataChanged || conditionChanged || (!!fields && fields.note.trim() !== (copy.note ?? ""));
  const sequenceComplete = finishedCopy === copy.id;
  const canScan = editable && !sequenceComplete && !!location.trim() && !(view && "error" in view);
  const locked = busy || !!retry || !!error?.stale;

  useLayoutEffect(() => { target.current = copy.id; }, [copy.id]);
  useEffect(() => {
    mounted.current = true;
    const element = dialog.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element?.showModal();
    return () => { mounted.current = false; element?.close(); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    let current = true;
    void api.book(copy.id).then(({ book }) => {
      if (!current) return;
      if (book.id !== copy.id || book.serial !== copy.serial) {
        setLookup({ copyId: copy.id, error: "점검 도서의 도서 번호를 확인할 수 없습니다." });
        return;
      }
      setLookup({ copyId: copy.id, book });
    }, reason => { if (current) setLookup({ copyId: copy.id, error: messageOf(reason) }); });
    return () => { current = false; };
  }, [api, copy.id, copy.serial, reload]);

  function requestClose(showReview = false) {
    if (writing.current) return;
    const warning = retry ? "저장 결과를 아직 확인하지 못했습니다. 창을 닫을까요?" :
      dirty ? "저장하지 않은 도서 정보와 메모를 닫을까요?" : "";
    if (warning && !window.confirm(warning)) return;
    close(showReview);
  }

  function showShared(intent: Scan, held = false) {
    setDecision({ kind: "shared", intent, held, matches: [] });
    void api.shared(intent.barcode).then(({ books }) => {
      if (!mounted.current) return;
      setDecision(current => current?.kind === "shared" && current.intent.requestId === intent.requestId
        ? { ...current, matches: books.filter(item => item.id !== intent.copyId).slice(0, 4) } : current);
    }).catch(() => {});
  }

  async function persist(intent: Intent) {
    if (!editable || writing.current || intent.copyId !== target.current) return;
    writing.current = true; setBusy(true); setNotice("");
    try {
      let acceptedScan = false;
      if (intent.kind === "scan") {
        const result = await onScan(intent.copyId, intent.barcode, intent.allowShared, intent.requestId);
        if (!mounted.current) return;
        acceptedScan = result.recorded;
        lastVerified.current = { copyId: intent.copyId, barcode: intent.barcode };
        if (result.sequenceComplete) setFinishedCopy(intent.copyId);
        if (book?.barcode !== intent.barcode && target.current === intent.copyId) setReload(value => value + 1);
        setNotice(acceptedScan ? `도서 번호 ${libraryBookNumber(copy)} 실물 확인을 저장했습니다.`
          : `이미 확인한 도서입니다. 기존 확인 위치는 ${result.observed}입니다.`);
      } else {
        await onEdit(intent.copyId, intent.note, intent.command, intent.requestId);
        if (!mounted.current) return;
        setDraft(null);
        setEditing(null);
        if (intent.command) { setLookup(null); setReload(value => value + 1); }
        setNotice("점검 메모를 저장했습니다.");
      }
      setDecision(null);
      return acceptedScan;
    } catch (reason) {
      if (!mounted.current || target.current !== intent.copyId) return;
      const code = errorCode(reason);
      if (intent.kind === "scan" && code === "shared_barcode") {
        showShared(intent);
      } else if (code === "invalid" || code === "conflict" || code === "access") {
        setDecision({ kind: "error", copyId: intent.copyId, message: messageOf(reason), stale: code === "conflict" });
      } else {
        setDecision({ kind: "retry", intent, message: messageOf(reason) });
      }
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function scan(barcode: string) {
    if (!canScan || dirty || locked || writing.current || (shared && !shared.held)) return;
    if (barcode === shared?.intent.barcode) return;
    const invalid = physicalBarcodeError(barcode);
    if (invalid) {
      if (!shared) setDecision({ kind: "error", copyId: copy.id, message: invalid });
      return;
    }
    setDecision(null);
    return persist({ kind: "scan", copyId: copy.id, barcode, allowShared: false, requestId: crypto.randomUUID() });
  }

  function repeatedBarcode(barcode: string) {
    const previous = lastVerified.current;
    if (!canScan || dirty || locked || choice || writing.current || previous?.barcode !== barcode || previous.copyId === copy.id) return;
    showShared({ kind: "scan", copyId: copy.id, barcode, allowShared: false, requestId: crypto.randomUUID() }, true);
  }

  function change(values: Partial<Draft>) {
    if (initial) setDraft(previous => ({ ...(previous?.copyId === copy.id ? previous : initial), ...values }));
  }

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!book || !fields || !dirty || locked || shared || !fields.title.trim() || (metadataChanged && conditionChanged)) return;
    const note = fields.note.trim();
    if (!note || note.length > 300) return;
    let command: LibraryCommand | undefined;
    if (metadataChanged) command = {
      op: "edit", id: book.id, revision: book.revision, title: fields.title.trim(), author: fields.author.trim(),
      publisher: fields.publisher.trim(), note: book.note,
      ...(fields.storageLocation.trim() !== (book.storageLocation ?? "").trim() ? { storageLocation: fields.storageLocation.trim() } : {}),
    };
    if (conditionChanged) command = { op: "condition", id: book.id, revision: book.revision, condition: fields.condition, reason: note };
    setDecision(null);
    void persist({ kind: "edit", copyId: copy.id, note, command, requestId: crypto.randomUUID() });
  }

  function reloadBook() {
    if (dirty && !window.confirm("저장하지 않은 변경을 지우고 최신 도서 정보를 다시 조회할까요?")) return;
    setDraft(null); setLookup(null); setDecision(null); setReload(value => value + 1);
  }

  return <dialog ref={dialog} className="lb-dialog lb-audit-copy-dialog" aria-labelledby={id}
    onCancel={event => { event.preventDefault(); requestClose(); }}>
    <header className="lb-dialog-head"><h2 id={id}>서가 점검 도서</h2>
      <button type="button" disabled={busy} onClick={() => requestClose()}>닫기</button>
    </header>
    <section className="lb-detail">
      <div className="lb-detail-meta">
        <h3>도서 번호 {libraryBookNumber(copy)} · {book?.title ?? copy.title}</h3>
        <span className={`lb-status ${copy.status === "confirmed" ? "lb-available" : "lb-unverified"}`}>{labels[copy.status]}</span>
      </div>
      <dl>
        <div><dt>장부 위치</dt><dd>{copy.expected || "미지정"}</dd></div>
        <div><dt>확인 위치</dt><dd>{copy.observed || "미확인"}</dd></div>
        {copy.observedAt && <div><dt>확인 기록</dt><dd>{time.format(new Date(copy.observedAt))}{copy.observedByName ? ` · ${copy.observedByName}` : ""}</dd></div>}
        {book && <>
          <div><dt>저장 바코드</dt><dd>{book.barcode || "미등록"}</dd></div>
          {book.isbn && <div><dt>ISBN</dt><dd>{book.isbn}</dd></div>}
          <div><dt>보관 위치</dt><dd>{book.storageLocation || "미지정"}</dd></div>
          <div><dt>실물 상태</dt><dd>{conditionLabels[book.condition ?? "ok"]}</dd></div>
        </>}
      </dl>
      {copy.loaned && <small>조사 시작 시 대여 중</small>}
      {copy.status === "mismatch" && <p className="lb-audit-location-hint">
        장부 위치와 실제 확인 위치를 대조하세요. 장부를 수정해도 이번 점검의 확인 위치는 기록에 남습니다.
      </p>}
    </section>
    {copy.note && <section className="lb-audit-copy-note" aria-label="저장된 점검 메모">
      <strong>저장된 점검 메모</strong><p>{copy.note}</p>
      {(copy.noteByName || copy.noteAt) && <small>{[copy.noteByName, copy.noteAt && time.format(new Date(copy.noteAt))].filter(Boolean).join(" · ")}</small>}
    </section>}
    {!view && <p role="status">도서 정보를 조회하고 있습니다.</p>}
    {view && "error" in view && <div className="lb-error" role="alert">
      <p>{view.error}</p><button type="button" onClick={reloadBook}>도서 다시 조회</button>
    </div>}
    {notice && <p role="status" data-status-toast="" className="lb-feedback">{notice}</p>}
    {editable && <>
      <section className="lb-audit-copy-scan" aria-label="실물 확인">
        <p>현재 서가 위치 <strong>{location.trim() || "지정 필요"}</strong></p>
        {copy.loaned && copy.status === "unverified" && <p>실물이 서가로 돌아온 것을 확인했다면 스캔할 수 있습니다.</p>}
        {dirty && <p>메모와 도서 정보를 저장한 뒤 다음 책을 스캔할 수 있습니다.</p>}
        {sequenceComplete ? <div className="lb-detail-actions">
          <p>연속 점검할 현장 미확인 도서가 없습니다.</p>
          <button type="button" onClick={() => requestClose(true)}>점검 결과로 돌아가기</button>
        </div> : <LibraryScanner label="실물 바코드" continuous disabled={!editable || !location.trim()}
            paused={!canScan || locked || dirty || (!!shared && !shared.held)} targetKey={copy.id} controllerRef={scanner}
            onScan={scan} onRepeatedCameraCode={repeatedBarcode} />}
      </section>
      {fields && book && <form className="lb-editor lb-audit-copy-edit" onSubmit={save}>
        <div className="lb-detail-actions">
          <button type="button" disabled={locked || !!shared} aria-expanded={editing === copy.id}
            onClick={() => setEditing(previous => previous === copy.id ? null : copy.id)}>도서 정보 수정</button>
          {observedLocation && observedLocation !== (book.storageLocation ?? "").trim() &&
            <button type="button" disabled={locked || !!shared || conditionChanged || (editing === copy.id && observedLocation === fields.storageLocation.trim())}
              onClick={() => {
                if (writing.current) return;
                setEditing(copy.id);
                change({ storageLocation: observedLocation });
              }}>확인 위치로 채우기</button>}
        </div>
        {editing === copy.id && <>
          <label className="lb-field">도서명<input value={fields.title} maxLength={300}
            required disabled={locked || conditionChanged} onChange={event => change({ title: event.target.value })} /></label>
          <div className="lb-two-fields">
            <label className="lb-field">저자<input value={fields.author} maxLength={200} disabled={locked || conditionChanged}
              onChange={event => change({ author: event.target.value })} /></label>
            <label className="lb-field">출판사<input value={fields.publisher} maxLength={200} disabled={locked || conditionChanged}
              onChange={event => change({ publisher: event.target.value })} /></label>
          </div>
          <label className="lb-field">보관 위치<input value={fields.storageLocation} maxLength={120} disabled={locked || conditionChanged}
            onChange={event => change({ storageLocation: event.target.value })} /></label>
          <label className="lb-field">실물 상태<select value={fields.condition} disabled={locked || metadataChanged}
            onChange={event => change({ condition: event.target.value as LibraryCopyCondition })}>
            {Object.entries(conditionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          {(metadataChanged || conditionChanged) && <p>도서 정보와 실물 상태 변경은 각각 저장할 수 있습니다.</p>}
        </>}
        <label className="lb-field">점검 메모 <textarea value={fields.note} maxLength={300} rows={2} required disabled={locked}
          onChange={event => change({ note: event.target.value })} /></label>
        <div className="lb-form-actions">
          {dirty && <button type="button" disabled={locked} onClick={() => setDraft(null)}>수정 취소</button>}
          <button type="submit" className="lb-primary" disabled={locked || !!shared || !dirty || !fields.note.trim() || !fields.title.trim()}>
            메모·변경 저장</button>
        </div>
      </form>}
    </>}
    {busy && <p role="status">저장 중…</p>}
    {error && <div role="alert" className="lb-error">
      <p>{error.message}</p>
      {error.stale && <button type="button" onClick={reloadBook}>도서 다시 조회</button>}
    </div>}
    {retry && <div role="alert" className="lb-error">
      <p>{retry.message}</p><button type="button" disabled={busy || !editable}
        onClick={() => void persist(retry.intent)}>같은 요청 다시 보내기</button>
    </div>}
    {editable && shared && <LibrarySharedBarcodeDialog key={shared.intent.requestId} bookNumber={libraryBookNumber(copy)} title={book?.title ?? copy.title}
      barcode={shared.intent.barcode} matches={shared.matches} busy={busy}
      rescan={() => {
        if (writing.current) return;
        scanner.current?.restartForRescan(shared.intent.barcode); setDecision(null);
      }}
      approve={() => void persist({ ...shared.intent, allowShared: true, requestId: crypto.randomUUID() })} />}
  </dialog>;
}

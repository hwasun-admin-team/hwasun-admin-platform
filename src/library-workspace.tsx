import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createLibraryApi, createLibraryReferenceApi, libraryRecheckReasons, loadLibraryCatalogSource } from "./library-api";
import type { LibraryApi, LibraryBook, LibraryCatalogApi, LibraryCommand, LibraryCopyCondition, LibraryList, LibraryStatus } from "./library-api";
import { LibraryScanner, downloadLibraryInspectionLabel, downloadLibraryLabels, encodeLibraryQR, isbnFromBookBarcode, parseLibraryQR, physicalBarcodeError } from "./library-field";
import type { LibraryScannerHandle } from "./library-field";
import { LibraryCirculation } from "./library-circulation";
import { LibraryLabelPreview } from "./library-label-preview";
import { LibraryRecheckControl } from "./library-recheck";
import { LibraryShelfAudit } from "./library-shelf-audit";
import { libraryBookFormats, libraryClassification, libraryShelfCategories } from "./library-label-layout";
import { useLibraryTitleDictation } from "./library-title-dictation";
import "./library-workspace.css";

type LibraryPermissions = { projectId: string; canWrite: boolean; canDelete: boolean; canBorrow: boolean };
type WorkspaceProps = LibraryPermissions & { client: SupabaseClient; userId: string; scopedTester: boolean; active: () => boolean; onReadDenied: () => void };
type Stage = "ledger" | "labels" | "circulation" | "audit";
type Target = { book: LibraryBook | null; edit?: boolean };
const pageSize = 20;
const maxLabels = 100;
const filters = [
  ["all", "전체 도서"], ["unverified", "실물 미확인"], ["available", "대출 가능"], ["loaned", "대출 중"],
] as const;
const stages = [["ledger", "도서대장"], ["labels", "QR 라벨"], ["circulation", "대출·반납"], ["audit", "서가 점검"]] as const;
const messageOf = (error: unknown) => error instanceof Error ? error.message : "요청을 처리하지 못했습니다. 다시 시도해 주세요.";
const copyConditions: Record<LibraryCopyCondition, string> = { ok: "정상", missing: "분실 의심", damaged: "훼손" };
const bookStatus = (book: LibraryBook) => book.loaned ? "대출 중" : book.condition === "missing" ? "위치 확인 필요" :
  book.condition === "damaged" ? "훼손 · 대출 보류" : !book.verified ? "실물 미확인" : "대출 가능";

function Status({ book, inspection = false }: { book: LibraryBook; inspection?: boolean }) {
  if (book.recheckReason) return <span className="lb-status lb-needs-recheck">재확인 필요</span>;
  return <span className={'lb-status ' + (book.loaned ? 'lb-loaned' : !book.verified || (book.condition ?? "ok") !== "ok" ? 'lb-unverified' : 'lb-available')}>
    {inspection && book.verified && "실물 확인 · "}{bookStatus(book)}</span>;
}

function QuickMark() {
  return <span className="lb-quick-mark" title="저자 또는 출판사 입력이 필요한 간단 등록 도서">간단</span>;
}

function BookSummary({ book, showDetails = true, reference = false, inspection = false }: {book: LibraryBook; showDetails?: boolean; reference?: boolean; inspection?: boolean}) {
  const classification = libraryClassification(book.classificationCode);
  return <div className="lb-detail">
      <div className="lb-detail-meta"><strong>소장번호 {book.serial}</strong><Status book={book} inspection={inspection} /></div>
      <h3>{book.title} {book.quick && <QuickMark />}</h3>
      {!reference && book.recheckReason && <p className="lb-recheck-summary">
        <strong>재확인할 항목</strong> {libraryRecheckReasons[book.recheckReason]}{book.recheckNote && ` · ${book.recheckNote}`}
        {bookStatus(book) !== "대출 가능" && ` · ${bookStatus(book)}`}
      </p>}
      {showDetails && <dl>{([["저자", book.author], ["출판사", book.publisher], ["ISBN", book.isbn], ["보관 위치", reference ? null : book.storageLocation || "확인 필요"],
        ["실물 상태", book.condition && book.condition !== "ok" ? copyConditions[book.condition] : null],
        ["분류번호", classification ? `${book.classificationCode} · ${classification.format}${classification.steady ? " · ★ 스테디" : ""}` : null],
        ["비고", reference ? null : book.note], ["실물 바코드", book.barcode]] as const)
        .filter(([,value]) => !!value).map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
  </div>;
}

function ReferenceBook({ api, id, inspectionProjectId, close }: { api: LibraryCatalogApi; id: string; inspectionProjectId: string | null; close: () => void }) {
  const [book, setBook] = useState<LibraryBook | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [printing, setPrinting] = useState(false);
  const printJob = useRef<AbortController | null>(null);
  useEffect(() => () => printJob.current?.abort(), []);
  async function printLabel() {
    if (!inspectionProjectId || !book || printJob.current) return;
    const job = new AbortController();
    printJob.current = job;
    setPrinting(true); setError("");
    try {
      await downloadLibraryInspectionLabel(inspectionProjectId, book, job.signal);
    } catch (reason) {
      if (!job.signal.aborted) setError(messageOf(reason));
    } finally {
      if (!job.signal.aborted) setPrinting(false);
      printJob.current = null;
    }
  }
  useEffect(() => {
    let current = true;
    void api.book(id).then(result => {
      if (current) setBook(result.book);
    }, reason => { if (current) setError(messageOf(reason)); });
    return () => { current = false; };
  }, [api, id, attempt]);
  return <BookDialog title="도서 확인" close={close} busy={false} dirty={false}>
    {book ? <>
      <BookSummary book={book} reference inspection={!!inspectionProjectId} />
      {inspectionProjectId && <>
        <p>이 책에 QR이 없으면 연번과 표지를 대조한 뒤 라벨을 붙여 스캔하세요.</p>
        <button type="button" disabled={printing} onClick={() => void printLabel()}>{printing ? "라벨 준비 중…" : "검수용 QR 라벨 받기"}</button>
        {error && <p role="alert" className="lb-error">{error}</p>}
      </>}
    </> : error ? <>
      <p role="alert" className="lb-error">{error}</p>
      <button type="button" onClick={() => { setError(""); setAttempt(value => value + 1); }}>도서 다시 조회</button>
    </> : <p role="status">도서 정보를 조회하고 있습니다.</p>}
  </BookDialog>;
}

function InspectionDialog({ api, projectId, close }: { api: LibraryCatalogApi; projectId: string; close: (scanned: boolean) => void }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const scanned = useRef(false);
  async function inspect(raw: string) {
    setMessage("");
    const bookId = parseLibraryQR(raw, projectId);
    setBusy(true);
    try {
      const result = await api.inspectQR(raw, bookId);
      scanned.current = true;
      setMessage(`연번 ${result.serial} ‘${result.title}’ · ${result.alreadyVerified ? "이미 실물 확인된 도서입니다." : "실물 확인을 저장했습니다."}`);
    } finally {
      setBusy(false);
    }
  }
  return <BookDialog title="QR 실물 검수" close={() => close(scanned.current)} busy={busy} dirty={false}>
    <p>책에 붙인 교육원 도서 QR을 읽으면 실물 확인이 저장됩니다. 다음 책도 이어서 스캔하세요.</p>
    <LibraryScanner label="도서 QR" continuous onScan={inspect} />
    {message && <p role="status" className="lb-feedback">{message}</p>}
  </BookDialog>;
}

function BookDialog({ title, children, close, busy, dirty }: {
  title: string; children: ReactNode; close: () => void; busy: boolean; dirty: boolean | string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element?.showModal();
    if (window.matchMedia("(pointer: fine)").matches) {
      element?.querySelector<HTMLInputElement>(".lib-field-input-row input:not(:disabled)")?.focus();
    }
    return () => {
      element?.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  function requestClose() {
    if (!busy && (!dirty || window.confirm(typeof dirty === "string" ? dirty : "저장하지 않은 도서 입력을 닫을까요?"))) close();
  }
  return <dialog ref={dialog} aria-labelledby="lb-dialog-title" className="lb-dialog" onCancel={event => { event.preventDefault(); requestClose(); }}>
    <header className="lb-dialog-head"><h2 id="lb-dialog-title">{title}</h2><button type="button" disabled={busy} onClick={requestClose}>닫기</button></header>
    {children}
  </dialog>;
}

function DeleteBookDialog({ api, book, onCancel, onReload, onDeleted }: {
  api: LibraryApi; book: LibraryBook; onCancel: () => void; onReload: () => void; onDeleted: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  const [requestId] = useState(() => crypto.randomUUID());
  const [phase, setPhase] = useState<"confirm" | "saving" | "retry" | "reload">("confirm");
  const [error, setError] = useState("");
  useEffect(() => {
    mounted.current = true;
    const element = dialog.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element?.showModal();
    cancelButton.current?.focus();
    return () => {
      mounted.current = false;
      element?.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  function dismiss() {
    if (pending.current) return;
    if (phase === "confirm") onCancel();
    else onReload();
  }
  async function remove() {
    if (pending.current || phase === "reload") return;
    pending.current = true; setPhase("saving"); setError("");
    try {
      const result = await api.command({ op: "delete", id: book.id, revision: book.revision }, requestId);
      if (result.id !== book.id) throw new Error("삭제 결과를 확인하지 못했습니다. 같은 요청으로 다시 시도해 주세요.");
      if (mounted.current) onDeleted();
    } catch (reason) {
      if (!mounted.current) return;
      const code = reason && typeof reason === "object" && "code" in reason ? reason.code : undefined;
      setPhase(code === "conflict" || code === "invalid" || code === "access" ? "reload" : "retry");
      setError(messageOf(reason));
    } finally { pending.current = false; }
  }
  return <dialog ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby="lb-delete-title" aria-describedby="lb-delete-book lb-delete-prompt"
    className="lb-dialog lb-delete-dialog" onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss(); }}>
    <h3 id="lb-delete-title">도서 삭제 확인</h3>
    <p id="lb-delete-book"><strong>연번 {book.serial} · {book.title}</strong></p>
    <p id="lb-delete-prompt">이 책을 도서대장에서 삭제할까요? 삭제하면 이 책의 QR로 대출할 수 없습니다.</p>
    {error && <p role="alert" className="lb-error">{error}</p>}
    <div className="lb-form-actions">
      <button ref={cancelButton} type="button" disabled={phase === "saving"} onClick={dismiss}>{phase === "retry" || phase === "reload" ? "X 목록에서 확인" : "X 삭제 취소"}</button>
      <button type="button" className="lb-danger" disabled={phase === "saving" || phase === "reload"} onClick={() => void remove()}>
        {phase === "saving" ? "삭제 중…" : phase === "retry" ? "O 삭제 재시도" : "O 삭제 확정"}
      </button>
    </div>
  </dialog>;
}

function BookEditor({ api, book, canWrite, canDelete, circulation, edit = false, onClose, onSaved, onDeleted }: {
  api: LibraryApi; book: LibraryBook | null; canWrite: boolean; canDelete: boolean; edit?: boolean;
  circulation: { projectId: string; userId: string; onChange: () => void } | null;
  onClose: (stale: boolean) => void; onSaved: (message: string) => void; onDeleted: (book: LibraryBook) => void;
}) {
  const [editing, setEditing] = useState(edit);
  const [showCirculation, setShowCirculation] = useState(false);
  const [undo, setUndo] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [title, setTitle] = useState(book?.title ?? "");
  const voice = useLibraryTitleDictation(setTitle);
  const [author, setAuthor] = useState(book?.author ?? "");
  const [publisher, setPublisher] = useState(book?.publisher ?? "");
  const [classificationCode, setClassificationCode] = useState(book?.classificationCode ?? null);
  const [storageLocation, setStorageLocation] = useState(book?.storageLocation ?? "");
  const [isbnOverride, setIsbnOverride] = useState<string | null>(book?.isbn ?? null);
  const [copyCount, setCopyCount] = useState("1");
  const [condition, setCondition] = useState<LibraryCopyCondition>(book?.condition ?? "ok");
  const [conditionReason, setConditionReason] = useState("");
  const [note, setNote] = useState(book?.note ?? "");
  const [barcode, setBarcode] = useState("");
  const [shared, setShared] = useState({ total: 0, books: [] as LibraryBook[] });
  const [allowShared, setAllowShared] = useState(false);
  const [check, setCheck] = useState<"idle" | "pending" | "ready" | "error">("idle");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const [recheckError, setRecheckError] = useState("");
  const busy = useRef(false);
  const bookTitle = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const sequence = useRef(0);
  const request = useRef({ payload: "", id: "" });
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; sequence.current++; };
  }, []);
  const savedBarcode = book?.barcode ?? "";
  const isbn = isbnOverride ?? (isbnFromBookBarcode(barcode) || isbnFromBookBarcode(savedBarcode));
  const changingBarcode = editing && !!barcode && barcode !== savedBarcode;
  const barcodeBlocked = (!editing || check !== "idle") && (check !== "ready" || (shared.total > 0 && !allowShared));
  const canRescan = editing && book?.verified && !book.loaned;
  const dirty = (!editing && !!barcode) || changingBarcode || title !== (book?.title ?? "") || author !== (book?.author ?? "") ||
    publisher !== (book?.publisher ?? "") || note !== (book?.note ?? "") || classificationCode !== (book?.classificationCode ?? null) ||
    storageLocation !== (book?.storageLocation ?? "") || isbn !== (book?.isbn ?? isbnFromBookBarcode(savedBarcode)) || !!conditionReason;

  async function readBarcode(input: string) {
    if (!canWrite || busy.current || (editing && !canRescan)) return;
    const value = input.trim(), ticket = ++sequence.current;
    const voiceTurn = !book ? voice.beginScan(!title.trim()) : null;
    setAllowShared(false); setShared({ total: 0, books: [] }); setError("");
    const invalid = physicalBarcodeError(value);
    if (invalid) { setBarcode(""); setCheck("error"); setError(invalid); return; }
    setBarcode(value);
    if (editing && value === savedBarcode) { setCheck("ready"); return; }
    setCheck("pending");
    if (!book && !title.trim()) bookTitle.current?.focus();
    try {
      const matches = await api.shared(value);
      if (!active.current || ticket !== sequence.current) return;
      if (book && matches.books.some(match => match.id === book.id))
        setShared({ total: Math.max(0, matches.total - 1), books: matches.books.filter(match => match.id !== book.id) });
      else setShared(matches);
      setCheck("ready");
      void voice.listen(voiceTurn);
    } catch (e) {
      if (active.current && ticket === sequence.current) { setCheck("error"); setError(messageOf(e)); }
    }
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canWrite || busy.current || stale || voice.listening || !title.trim() || barcodeBlocked) return;
    const editionCode = isbn.replace(/[\s-]/gu, "").toUpperCase();
    if (editionCode && !/^([0-9]{9}[0-9X]|(978|979)[0-9]{10})$/.test(editionCode)) {
      setError("ISBN 10자리 또는 13자리를 확인해 주세요.");
      return;
    }
    const metadata = {
      ...(storageLocation.trim() === (book?.storageLocation ?? "") ? {} : { storageLocation: storageLocation.trim() }),
      ...(editionCode === (book?.isbn ?? "") ? {} : { isbn: editionCode || null }),
    };
    const command: LibraryCommand = editing && book
      ? { op: "edit", id: book.id, revision: book.revision, title: title.trim(), author: author.trim(), publisher: publisher.trim(), note: note.trim(),
          ...metadata, ...(classificationCode === (book.classificationCode ?? null) ? {} : { classificationCode }),
          ...(changingBarcode ? { barcode, allowShared } : {}) }
      : { op: "create", title: title.trim(), barcode, allowShared, ...metadata };
    await commit(command, editing ? "도서 정보를 수정했습니다." : `‘${title.trim()}’을 도서대장에 등록했습니다.`);
  }

  async function commit(command: LibraryCommand, success: string) {
    if (!canWrite || busy.current || stale) return;
    const payload = JSON.stringify(command);
    if (request.current.payload !== payload) request.current = { payload, id: crypto.randomUUID() };
    busy.current = true; setSaving(true); setError(""); setRecheckError("");
    try {
      await api.command(command, request.current.id);
      if (active.current) onSaved(success);
    } catch (e) {
      if (!active.current) return;
      const code = e && typeof e === "object" && "code" in e ? e.code : "";
      if (command.op === "recheck") {
        setStale(code === "conflict");
        setRecheckError(messageOf(e));
      } else if (code === "shared_barcode") {
        setShared(previous => ({ ...previous, total: Math.max(1, previous.total) }));
        setAllowShared(false); setError("같은 바코드가 새로 확인됐습니다. 복본 여부를 확인해 주세요.");
      } else {
        setStale(code === "conflict"); setError(messageOf(e));
      }
    } finally {
      busy.current = false;
      if (active.current) setSaving(false);
    }
  }

  if (book && circulation && showCirculation) {
    return <BookDialog title={book.loaned ? "도서 대출 이력" : "도서 대출"} close={() => onClose(stale)} busy={saving} dirty={false}>
      <LibraryCirculation api={api} projectId={circulation.projectId} userId={circulation.userId} canWrite={canWrite} canBorrow historyOnly={book.loaned}
        selectedBookId={book.id} onChange={circulation.onChange} onSaving={setSaving} />
    </BookDialog>;
  }
  return <BookDialog title={book ? "도서 확인" : "새 도서 간단 등록"} close={() => onClose(stale)} busy={saving} dirty={dirty}>
    {book && <BookSummary book={book} showDetails={!editing} />}
    {canWrite && book && !undo && <LibraryRecheckControl book={book} saving={saving} stale={stale} blocked={editing && dirty} error={recheckError}
      onSave={(reason, note) => void commit({ op: "recheck", id: book.id, revision: book.revision, reason, note },
        reason ? "재확인할 항목을 기록했습니다." : "재확인을 완료했습니다.")} />}
    {canWrite && !editing && book && <div className="lb-detail-actions">
      {book.verified && !undo && circulation && <button type="button" className="lb-primary" disabled={saving || stale}
        onClick={() => setShowCirculation(true)}>{book.loaned || (book.condition ?? "ok") !== "ok" ? "대출 이력" : "대출하기"}</button>}
      <button type="button" disabled={saving || undo} onClick={() => { setEditing(true); setError(""); }}>도서 정보 수정</button>
      {book.verified && !book.loaned && !undo && <button type="button" disabled={saving} onClick={() => setUndo(true)}>실물 확인 취소</button>}
    </div>}
    {undo && book && <div className="lb-shared">
      <p>연번 {book.serial}의 바코드 연결을 해제할까요? 실물을 다시 확인할 때까지 이 책의 대출은 중지됩니다.</p>
      {error && <p role="alert" className="lb-error">{error}</p>}
      <div className="lb-form-actions"><button type="button" disabled={saving} onClick={() => { setUndo(false); setError(""); }}>돌아가기</button>
        <button type="button" className="lb-primary" disabled={saving || stale} onClick={() => void commit({op:"unverify",id:book.id,revision:book.revision},`연번 ${book.serial}의 실물 확인을 취소했습니다.`)}>실물 확인 취소 확정</button>
      </div>
    </div>}
    {canWrite && (editing || !book) && <div className="lb-editor">
      {!editing && <section aria-label="바코드 대조">
        {!book && voice.control}
        <LibraryScanner label="실물 바코드" disabled={saving || stale} onScan={readBarcode} />
        {barcode && <p className="lb-code" role="status">읽은 바코드 <strong>{barcode}</strong>{check === "pending" && " · 대조 중…"}</p>}
        {check === "error" && barcode && <button type="button" onClick={() => void readBarcode(barcode)}>바코드 다시 대조</button>}
      </section>}
      <form onSubmit={save}>
        {(editing || !book) && <label className="lb-field">도서명<input ref={bookTitle} value={title} onChange={e => { voice.cancel(); setTitle(e.target.value); }} maxLength={300} required disabled={saving} /></label>}
        <label className="lb-field">보관 위치<input value={storageLocation} onChange={e => setStorageLocation(e.target.value)} maxLength={120} disabled={saving} /></label>
        {editing && <><div className="lb-two-fields">
          <label className="lb-field">저자<input value={author} onChange={e => setAuthor(e.target.value)} maxLength={200} disabled={saving} /></label>
          <label className="lb-field">출판사<input value={publisher} onChange={e => setPublisher(e.target.value)} maxLength={200} disabled={saving} /></label>
        </div>
          <label className="lb-field">도서 분류번호
            <select value={classificationCode ?? ""} onChange={event => setClassificationCode(event.target.value ? Number(event.target.value) : null)} disabled={saving}>
              <option value="">미지정</option>
              {libraryShelfCategories.map(({ digit, name }) => <optgroup key={digit} label={name}>
                {libraryBookFormats.flatMap((format, index) => {
                  const base = digit * 100 + index * 10;
                  return [
                    <option key={base} value={base}>{base} · {format}</option>,
                    <option key={base + 1} value={base + 1}>{base + 1} · {format} · ★ 스테디</option>,
                  ];
                })}
              </optgroup>)}
            </select>
          </label>
        </>}
        <label className="lb-field">ISBN<input value={isbn} onChange={e => setIsbnOverride(e.target.value)} maxLength={24} disabled={saving} /></label>
        {editing && <section className="lb-book-barcode" aria-label="실물 바코드 관리">
          <div className="lb-field"><span>저장된 실물 바코드</span><strong>{savedBarcode || "미등록"}</strong></div>
          {canRescan && <LibraryScanner label="새 실물 바코드" cameraLabel="바코드 다시 찍기" disabled={saving || stale} onScan={readBarcode} />}
          {book?.verified && book.loaned && <p>반납 후 바코드를 변경할 수 있습니다.</p>}
          {barcode && <p className="lb-code" role="status">
            {changingBarcode ? <>저장할 바코드 <strong>{barcode}</strong></> : "등록된 바코드와 같습니다."}
            {check === "pending" && " · 대조 중…"}
          </p>}
          {check === "error" && barcode && <button type="button" disabled={saving || stale} onClick={() => void readBarcode(barcode)}>바코드 다시 대조</button>}
          {check !== "idle" && <button type="button" disabled={saving} onClick={() => {
            sequence.current++; setBarcode(""); setShared({ total: 0, books: [] }); setAllowShared(false); setCheck("idle"); setError("");
          }}>바코드 변경 취소</button>}
        </section>}
        {editing && <label className="lb-field">비고<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={1000} rows={2} disabled={saving} /></label>}
        {shared.total > 0 && <div className="lb-shared">
          <strong>같은 바코드의 도서 {shared.total}권</strong>
          {shared.books.length > 0 && <ul>{shared.books.slice(0,4).map(other => <li key={other.id}>연번 {other.serial} · {other.title}</li>)}</ul>}
          <label><input type="checkbox" checked={allowShared} onChange={e => setAllowShared(e.target.checked)} disabled={saving} />같은 바코드를 사용하는 다른 실물 도서임을 확인했습니다.</label>
        </div>}
        {error && <p role="alert" className="lb-error">{error}</p>}
        <div className="lb-form-actions">
          {editing && canDelete && book?.manuallyAdded && <button type="button" className="lb-delete-trigger"
            disabled={saving || stale || book.loaned} aria-describedby={book.loaned ? "lb-delete-reason" : undefined} onClick={() => setConfirmDelete(true)}>도서 삭제</button>}
          <button className="lb-primary" disabled={saving || stale || voice.listening || !title.trim() || barcodeBlocked}>
          {saving ? "저장 중…" : editing ? "변경 저장" : "도서 등록"}
        </button></div>
        {editing && canDelete && book?.manuallyAdded && book.loaned && <p id="lb-delete-reason">대출 중인 책은 반납한 뒤 삭제할 수 있습니다.</p>}
      </form>
    </div>}
    {canWrite && book && !undo && <details className="lb-copy-actions">
      <summary>복본 등록 및 실물 상태</summary>
      <form onSubmit={event => {
        event.preventDefault();
        const count = Number(copyCount);
        if (!Number.isInteger(count) || count < 1 || count > 20) return;
        void commit({ op: "copy", id: book.id, revision: book.revision, count },
          `같은 서지 정보로 복본 ${count}권을 등록했습니다. 새 소장번호를 확인해 주세요.`);
      }}>
        <p>도서명·저자·출판사·ISBN·분류를 가져옵니다. 복본마다 새 소장번호가 생기며 실물은 각각 대조합니다.</p>
        <label className="lb-field">복본 수량<input type="number" min={1} max={20} required value={copyCount} onChange={event => setCopyCount(event.target.value)} disabled={saving} /></label>
        <button type="submit" disabled={saving || stale || (editing && dirty)}>복본 등록</button>
      </form>
      <form onSubmit={event => {
        event.preventDefault();
        if (conditionReason.trim() && condition !== (book.condition ?? "ok"))
          void commit({ op: "condition", id: book.id, revision: book.revision, condition, reason: conditionReason.trim() }, "실물 상태 변경과 사유를 기록했습니다.");
      }}>
        <label className="lb-field">실물 상태<select value={condition} onChange={event => setCondition(event.target.value as LibraryCopyCondition)} disabled={saving}>
          {Object.entries(copyConditions).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select></label>
        <label className="lb-field">상태 변경 사유<input required maxLength={300} value={conditionReason} onChange={event => setConditionReason(event.target.value)} disabled={saving} /></label>
        <button type="submit" disabled={saving || stale || !conditionReason.trim() || condition === (book.condition ?? "ok")}>실물 상태 기록</button>
      </form>
      {!editing && error && <p className="lb-error" role="alert">{error}</p>}
    </details>}
    {confirmDelete && canDelete && book?.manuallyAdded && !book.loaned &&
      <DeleteBookDialog api={api} book={book} onCancel={() => setConfirmDelete(false)} onReload={() => onClose(true)} onDeleted={() => onDeleted(book)} />}
  </BookDialog>;
}

type ShelfVerification = NonNullable<Parameters<LibraryApi["walk"]>[1]>;
type ShelfGate =
  | { kind: "shared"; held: boolean; attempt: ShelfVerification; matches: { books: LibraryBook[]; total: number } | null }
  | { kind: "retry"; attempt: ShelfVerification }
  | { kind: "conflict" | "invalid" | "access" };

function SharedBarcodeDialog({ book, gate, working, rescan, confirm }: {
  book: LibraryBook; gate: Extract<ShelfGate, { kind: "shared" }>; working: boolean;
  rescan: () => void; confirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reset = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [consent, setConsent] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    reset.current?.focus();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="lb-dialog lb-duplicate-barcode" role="alertdialog" aria-modal="true"
    aria-labelledby={`${id}-title`} aria-describedby={`${id}-book ${id}-prompt`} onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      if (!working) rescan();
    }}>
    <header className="lb-dialog-head"><h2 id={`${id}-title`}>같은 바코드가 읽혔습니다</h2></header>
    <p id={`${id}-book`}><strong>소장번호 {book.serial}</strong> · {book.title}</p>
    <div className="lb-shared">
      <p id={`${id}-prompt`}>이미 등록된 바코드입니다. 이전 바코드를 카메라에서 치운 뒤 현재 책을 다시 스캔하세요.</p>
      <p className="lb-code">{gate.attempt.barcode}</p>
      {!!gate.matches?.books.length && <ul aria-label="이 바코드가 등록된 도서">
        {gate.matches.books.slice(0, 4).map(other => <li key={other.id}>소장번호 {other.serial} · {other.title}</li>)}
      </ul>}
      <label><input type="checkbox" checked={consent} disabled={working} onChange={e => setConsent(e.target.checked)} />같은 바코드를 사용하는 다른 실물 도서임을 확인했습니다.</label>
      <div className="lb-form-actions">
        <button ref={reset} type="button" disabled={working} onClick={rescan}>초기화하고 다시 스캔</button>
        <button type="button" disabled={!consent || working} className="lb-primary" onClick={confirm}>실물 확인 저장</button>
      </div>
    </div>
  </dialog>;
}

function ShelfCheck({ api, first, onClose, onEdit }: {
  api: LibraryApi; first: LibraryBook; onClose: () => void; onEdit: (book: LibraryBook) => void;
}) {
  const [book, setBook] = useState<LibraryBook | null>(first);
  const [gate, setGate] = useState<ShelfGate | null>(null);
  const [feedback, setFeedback] = useState("");
  const [scanNotice, setScanNotice] = useState<{ serial: number } | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(true);
  const scanner = useRef<LibraryScannerHandle>(null);
  const lastVerified = useRef<{ id: string; barcode: string } | null>(null);
  const heldGate = gate?.kind === "shared" && gate.held ? gate : null;
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    if (!scanNotice) return;
    const timer = window.setTimeout(() => setScanNotice(null), 2200);
    return () => window.clearTimeout(timer);
  }, [scanNotice]);

  function display(next: LibraryBook | null, message: string) {
    setBook(next); setGate(null); setError(""); setFeedback(message);
  }
  function showSharedBarcode(attempt: ShelfVerification, held = false) {
    setGate({ kind: "shared", held, attempt, matches: null });
    void api.shared(attempt.barcode).then(matches => {
      if (active.current) setGate(current => current?.kind === "shared" &&
        current.attempt.requestId === attempt.requestId ? { ...current, matches } : current);
    }).catch(() => {});
  }
  async function advance(verification?: ShelfVerification) {
    if (!book || inFlight.current) return;
    inFlight.current = true; setWorking(true); setError("");
    try {
      const next = await api.walk(book.serial, verification);
      if (active.current) {
        display(next, verification ? "" : `연번 ${book.serial}을 건너뛰었습니다.`);
        if (verification) {
          lastVerified.current = { id: book.id, barcode: verification.barcode };
          setScanNotice({ serial: book.serial });
        }
      }
    } catch (reason) {
      if (!active.current) return;
      const code = reason && typeof reason === "object" && "code" in reason ? reason.code : undefined;
      if (verification && code === "shared_barcode") {
        showSharedBarcode(verification);
      } else {
        setError(messageOf(reason));
        if (code === "access") setGate({ kind: "access" });
        else if (code === "conflict") setGate({ kind: "conflict" });
        else if (verification) setGate(code === "invalid" ? { kind: "invalid" } : { kind: "retry", attempt: verification });
      }
    } finally {
      inFlight.current = false;
      if (active.current) setWorking(false);
    }
  }
  async function scan(raw: string) {
    if (!book || inFlight.current || (gate && !heldGate)) return;
    const barcode = raw.trim(), invalid = physicalBarcodeError(barcode);
    if (barcode === heldGate?.attempt.barcode) return;
    if (invalid) { if (!heldGate) setError(invalid); return; }
    // A held label prompted the operator before any write. Moving to a different
    // readable label can resume the ordinary verification for this same book.
    if (heldGate) setGate(null);
    await advance({ id: book.id, revision: book.revision, barcode, allowShared: false, requestId: crypto.randomUUID() });
  }
  function heldBarcode(barcode: string) {
    const previous = lastVerified.current;
    if (!book || gate || inFlight.current || previous?.barcode !== barcode || previous.id === book.id) return;
    showSharedBarcode({ id: book.id, revision: book.revision, barcode, allowShared: false, requestId: crypto.randomUUID() }, true);
  }
  async function reloadBook() {
    if (!book || inFlight.current) return;
    inFlight.current = true; setWorking(true); setError("");
    try {
      const { book: latest } = await api.book(book.id);
      if (!active.current) return;
      if (!latest.verified) display(latest, "도서 정보를 갱신했습니다. 실물 바코드를 다시 읽어 주세요.");
      else {
        const next = await api.walk(latest.serial);
        if (active.current) display(next, `연번 ${latest.serial}은 이미 실물 확인됐습니다.`);
      }
    } catch (reason) {
      if (active.current) setError(messageOf(reason));
    } finally {
      inFlight.current = false;
      if (active.current) setWorking(false);
    }
  }
  function rescan() {
    if (inFlight.current) return;
    if (gate?.kind === "shared") scanner.current?.restartForRescan(gate.attempt.barcode);
    setGate(null); setError("");
  }
  const attemptUncertain = gate?.kind === "retry";
  return <BookDialog title="도서 확인" busy={working} dirty={attemptUncertain && "저장 결과를 아직 받지 못했습니다. 이 창을 닫고 대장에서 확인할까요?"} close={onClose}>
    <div className="lb-shelf-check">
      <div className="lb-scan-notice" role="status" aria-atomic="true">
        {scanNotice && <div className="lb-scan-success" key={scanNotice.serial}>
          <span aria-hidden="true">✓</span>
          <div><strong>스캔이 완료되었습니다.</strong><small>연번 {scanNotice.serial} 실물 확인 저장</small></div>
        </div>}
      </div>
      <div aria-live="polite" aria-atomic="true">
        {feedback && <p className="lb-feedback">{feedback}</p>}
        {book ? <BookSummary book={book} /> : <p className="lb-shelf-end">이후 미확인 도서가 없습니다.</p>}
      </div>
      {book && <>
        <div className="lb-shelf-actions">
          <button type="button" disabled={working || !!gate} onClick={() => onEdit(book)}>도서 정보 수정</button>
          <button type="button" disabled={working || attemptUncertain || gate?.kind === "access"} onClick={() => void advance()}>건너뛰기</button>
        </div>
        <p className="lb-shelf-hint">바코드를 읽으면 저장 후 다음 미확인 연번으로 이동합니다.</p>
        <LibraryScanner label="실물 바코드" continuous paused={working || (!!gate && !heldGate)} targetKey={book.id}
          controllerRef={scanner} onScan={scan} onRepeatedCameraCode={heldBarcode} />
        {working && <p role="status">처리 중…</p>}
        {gate?.kind === "shared" && <SharedBarcodeDialog key={gate.attempt.requestId} book={book} gate={gate} working={working}
          rescan={rescan} confirm={() => void advance({ ...gate.attempt, allowShared: true, requestId: crypto.randomUUID() })} />}
        {error && <p role="alert" className="lb-error">{error}</p>}
        {gate?.kind === "retry" && <button type="button" className="lb-primary" disabled={working} onClick={() => void advance(gate.attempt)}>같은 요청 다시 보내기</button>}
        {gate?.kind === "conflict" && <button type="button" disabled={working} onClick={() => void reloadBook()}>도서 다시 조회</button>}
        {gate?.kind === "invalid" && <button type="button" disabled={working} onClick={rescan}>다시 스캔</button>}
      </>}
    </div>
  </BookDialog>;
}

type PageControl = "first" | "current" | "last";

function BookPages({ page, total, navRef, onChange }: {
  page: number; total: number; navRef: RefObject<HTMLElement | null>; onChange: (page: number, focus: PageControl | null) => void;
}) {
  function change(target: number, control: PageControl, click: React.MouseEvent) {
    if (target !== page) onChange(target, click.detail === 0 ? control : null);
  }
  const count = Math.min(5, total);
  const first = Math.max(1, Math.min(page - 2, total - count + 1));
  const numbers = Array.from({ length: count }, (_, index) => first + index);
  return <nav className="lb-pages" aria-label="도서 목록 페이지" ref={navRef}>
    <span className="lb-page-count">{page} / {total}쪽</span>
    <div className="lb-page-controls">
      <button type="button" data-page-control="first" disabled={page === 1} onClick={e => change(1, "first", e)}>처음</button>
      {numbers.map(number => <button key={number} type="button" aria-label={`${number}쪽`}
        aria-current={number === page ? "page" : undefined} onClick={e => change(number, "current", e)}>{number}</button>)}
      <button type="button" data-page-control="last" disabled={page === total} onClick={e => change(total, "last", e)}>끝</button>
    </div>
  </nav>;
}

type CatalogProps =
  | { reference: true; api: LibraryCatalogApi; recheck: () => Promise<boolean>; inspectionProjectId: string | null; openInspector: () => void; refresh: number; onRefresh?: never; projectId?: never; userId?: never; canWrite?: never; canDelete?: never; canBorrow?: never; labels?: never }
  | { reference?: false; api: LibraryApi; projectId: string; userId: string; canWrite: boolean; canDelete: boolean; canBorrow: boolean; labels: boolean; refresh: number; onRefresh: () => void; recheck?: never; inspectionProjectId?: never; openInspector?: never };

function Catalog({ api, projectId, userId, canWrite, canDelete, canBorrow, labels, refresh, onRefresh, recheck, reference, inspectionProjectId, openInspector }: CatalogProps) {
  const [status, setStatus] = useState<LibraryStatus>(labels ? "verified" : "all");
  const [sort, setSort] = useState<"serial" | "status">("serial");
  const [needsInfo, setNeedsInfo] = useState(false);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [list, setList] = useState<LibraryList | null>(null);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [target, setTarget] = useState<Target | null>(null);
  const [checking, setChecking] = useState(false);
  const checkPending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusAfterDeletion = useRef(false);
  const pager = useRef<HTMLElement>(null);
  const pageFocus = useRef<PageControl | null>(null);
  useEffect(() => {
    const control = pageFocus.current;
    if ((!list && !error) || !control) return;
    pageFocus.current = null;
    if (document.activeElement !== document.body && !pager.current?.contains(document.activeElement)) return;
    const requested = pager.current?.querySelector<HTMLButtonElement>(`[data-page-control="${control}"]:enabled`);
    const current = pager.current?.querySelector<HTMLButtonElement>('[aria-current="page"]');
    (requested ?? current ?? heading.current)?.focus();
  }, [list, error]);
  const [selected, setSelected] = useState<Map<string,LibraryBook>>(new Map());
  const [labelProof, setLabelProof] = useState<{ id: string; url: string | null } | null>(null);
  const [printing, setPrinting] = useState(false);
  const proofRequest = useRef(0);
  const printRequest = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; printRequest.current?.abort(); }; }, []);
  useEffect(() => {
    if (checking) return;
    let current = true;
    setList(null); setError("");
    api.list(search,status,offset,pageSize,{sort,needsInfo}).then(result => {
      if (!current) return;
      if (offset && offset >= result.total) { setOffset(Math.max(0, Math.floor((result.total - 1) / pageSize) * pageSize)); return; }
      setList(result);
    }).catch(e => { if (current) setError(messageOf(e)); });
    return () => { current = false; };
  }, [api,search,status,offset,sort,needsInfo,refresh,checking]);
  async function refreshCatalog() {
    if (!recheck) { onRefresh(); return; }
    if (checkPending.current) return;
    checkPending.current = true;
    setChecking(true); setList(null); setTarget(null); setError("");
    const allowed = await recheck();
    if (allowed && mounted.current) { checkPending.current = false; setChecking(false); }
  }
  useEffect(() => {
    if (!recheck) return;
    const onFocus = () => { void refreshCatalog(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [recheck]);
  useEffect(() => {
    if (!focusAfterDeletion.current || target || (!list && !error)) return;
    focusAfterDeletion.current = false;
    heading.current?.focus({ preventScroll: true });
  }, [target, list, error]);

  function clearLabelProof() {
    proofRequest.current++;
    setLabelProof(null);
  }
  function changeSelected(books: LibraryBook[], checked: boolean) {
    const updated = new Map(selected);
    for (const book of books) {
      if (checked && book.verified) updated.set(book.id,book);
      else updated.delete(book.id);
    }
    if (updated.size > maxLabels) {
      setFeedback("라벨은 한 번에 100권까지 받을 수 있습니다."); return;
    }
    setSelected(updated); setFeedback("");
    if (labelProof && !updated.has(labelProof.id)) clearLabelProof();
  }
  async function inspectLabel(book: LibraryBook) {
    if (!projectId) return;
    const request = ++proofRequest.current;
    setLabelProof({ id: book.id, url: null });
    try {
      const { libraryQrProof } = await import("./library-print-qr");
      if (!mounted.current || request !== proofRequest.current) return;
      const url = libraryQrProof(encodeLibraryQR(projectId, book.id));
      setLabelProof({ id: book.id, url });
    } catch (error) {
      if (!mounted.current || request !== proofRequest.current) return;
      clearLabelProof();
      setFeedback(messageOf(error));
    }
  }
  async function print() {
    if (reference || printRequest.current || !selected.size) return;
    const controller = new AbortController();
    printRequest.current = controller; setPrinting(true); setFeedback("");
    try {
      const current = await api.labelBooks(Array.from(selected.keys()));
      if (controller.signal.aborted) return;
      if (current.some(book => book.revision !== selected.get(book.id)?.revision)) {
        clearLabelProof();
        setSelected(new Map(current.map(book => [book.id, book])));
        setFeedback("선택한 책의 정보가 바뀌었습니다. 아래 제목·소장번호를 확인한 뒤 다시 출력해 주세요.");
        return;
      }
      await downloadLibraryLabels(projectId,current.sort((a,b) => a.serial - b.serial),controller.signal);
      if (mounted.current) setFeedback(`선택한 도서 ${selected.size}권의 QR 라벨 PDF를 준비했습니다.`);
    } catch (e) {
      if (mounted.current) {
        setFeedback(messageOf(e));
        if (e && typeof e === "object" && "code" in e && e.code === "conflict") { clearLabelProof(); setSelected(new Map()); onRefresh(); }
      }
    } finally {
      printRequest.current = null;
      if (mounted.current) setPrinting(false);
    }
  }

  const books = list?.books ?? [];
  const allPicked = books.length > 0 && books.every(book => selected.has(book.id));
  function submittedSearch(e: React.FormEvent) {
    e.preventDefault(); setSearch(input.trim()); setOffset(0);
  }
  if (checking) return <p role="status">도서대장 접근 권한을 확인하고 있습니다.</p>;
  return <section className="lb-catalog" aria-label={labels ? "도서 QR 라벨" : "도서대장"}>
    <div className="lb-section-head"><div><h2 ref={heading} tabIndex={-1}>{reference ? "운영 도서대장" : labels ? "도서 QR 라벨" : "도서대장"}</h2>
      <p>{inspectionProjectId ? "책에 붙인 QR을 스캔해 실물을 확인하세요. QR이 없는 책은 목록에서 선택해 라벨을 받을 수 있습니다." :
        reference ? "책을 선택하면 서지 정보와 현재 대출 상태를 확인할 수 있습니다." :
        labels ? "선택한 실물 도서의 QR만 출력합니다. 인쇄 설정에서 실제 크기 100%를 선택하세요." : "소장번호·도서명·저자·ISBN으로 책을 찾을 수 있습니다."}</p>
    </div>{inspectionProjectId && <button type="button" className="lb-primary" onClick={openInspector}>QR 실물 검수</button>}
      {!reference && !labels && canWrite && <div className="lb-form-actions">
        <button type="button" className="lb-primary" onClick={() => setTarget({book:null})}>새 도서 간단 등록</button>
      </div>}</div>
    {!labels && <div className={`lb-filters${reference ? "" : " lb-filters-operations"}`} role="group" aria-label="도서 상태">{filters.map(([value,label]) =>
      <button key={value} type="button" aria-pressed={status === value} onClick={() => { setStatus(value); setOffset(0); }}>
        <span>{label}</span><strong>{list?.counts[value]?.toLocaleString("ko-KR") ?? "—"}<small>권</small></strong>
      </button>)}{!reference && <>
        <button type="button" className="lb-recheck-filter" aria-pressed={status === "recheck"} onClick={() => { setStatus("recheck"); setOffset(0); }}>
          <span>재확인 필요</span><strong>{list?.counts.recheck?.toLocaleString("ko-KR") ?? "—"}<small>권</small></strong>
        </button>
        <button type="button" aria-pressed={status === "location-needed"} onClick={() => { setStatus("location-needed"); setOffset(0); }}>
          <span>위치 확인 필요</span><strong>{list?.counts.locationNeeded?.toLocaleString("ko-KR") ?? "—"}<small>권</small></strong>
        </button>
      </>}</div>}
    <div className="lb-searchbar"><form role="search" onSubmit={submittedSearch}>
      <label className="lb-field"><span>도서 찾기</span><input type="search" maxLength={160} placeholder="소장번호·도서명·저자·ISBN·바코드" value={input} onChange={e => {
        setInput(e.target.value); if (!e.target.value) { setSearch(""); setOffset(0); }
      }} /></label><button type="submit">검색</button>
    </form><button type="button" onClick={() => void refreshCatalog()}>새로고침</button></div>
    {!labels && <div className="lb-catalog-options">
      <button type="button" aria-label="정보 추가 필요" aria-pressed={needsInfo} title="저자 또는 출판사가 비어 있는 도서"
        onClick={() => { setNeedsInfo(!needsInfo); setOffset(0); }}>정보 추가 필요 <strong>{list?.counts.needsInfo?.toLocaleString("ko-KR") ?? "—"}권</strong></button>
      <label>정렬 <select aria-label="도서 정렬" value={sort} onChange={e => {
        setSort(e.target.value === "status" ? "status" : "serial"); setOffset(0);
      }}><option value="serial">연번순</option><option value="status">상태순</option></select></label>
    </div>}
    {labels && selected.size > 0 && <section className="lb-label-proof" aria-label="실제 도서 인쇄 대조">
      <h3>실제 도서 인쇄 대조</h3>
      <ul>{Array.from(selected.values()).sort((a,b) => a.serial-b.serial).map(book => <li key={book.id}>
        <strong>소장번호 {book.serial} · {book.title}</strong>
        <button type="button" aria-expanded={labelProof?.id === book.id}
          onClick={() => {
            if (labelProof?.id === book.id) clearLabelProof();
            else void inspectLabel(book);
          }}>연결 QR 확인</button>
        {labelProof?.id === book.id && (labelProof.url
          ? <img src={labelProof.url} alt={`소장번호 ${book.serial}에 연결된 실제 도서 QR`} width={178} height={178} />
          : <span role="status">QR 준비 중…</span>)}
      </li>)}</ul>
    </section>}
    {labels && <div className="lb-print-actions"><strong>라벨 선택 {selected.size}권</strong>
      <button type="button" disabled={!selected.size || printing} onClick={() => { setSelected(new Map()); clearLabelProof(); }}>선택 해제</button>
      <button type="button" className="lb-primary" disabled={!selected.size || printing} onClick={() => void print()}>{printing ? "PDF 준비 중…" : "QR 라벨 PDF 받기"}</button>
    </div>}
    {feedback && <p role="status" className="lb-feedback">{feedback}</p>}
    {error && <p role="alert" className="lb-error">{error}</p>}
    {!list && !error && <p role="status" className="lb-empty">도서대장을 불러오는 중입니다.</p>}
    {list && <div className="lb-results">
      <div className="lb-list-head"><strong>검색 결과 {list.total.toLocaleString("ko-KR")}권</strong>
        {labels && books.length > 0 && <label className="lb-batch"><input type="checkbox" checked={allPicked} disabled={printing} onChange={e => changeSelected(books,e.target.checked)} />이 페이지 모두 선택</label>}
      </div>
      {books.length === 0 ? <p className="lb-empty">{labels && !search ? "라벨을 출력할 도서가 없습니다. 도서대장에서 먼저 실물을 확인하세요." : "조건에 맞는 도서가 없습니다."}</p> :
        <ul className="lb-books">{books.map(book => {
          const text = <><span className="lb-serial"><span>소장번호 </span>{book.serial}</span><span className="lb-book-info">
            <strong>{book.title} {book.quick && <QuickMark />}</strong>{(book.author || book.publisher) && <span>{[book.author,book.publisher].filter(Boolean).join(" · ")}</span>}
            {!reference && <span>{book.storageLocation ? `위치 ${book.storageLocation}` : "위치 확인 필요"}{book.isbn ? ` · ISBN ${book.isbn}` : ""}</span>}
            {!reference && book.recheckReason && <span>재확인 · {libraryRecheckReasons[book.recheckReason]}
              {bookStatus(book) !== "대출 가능" && ` · ${bookStatus(book)}`}</span>}
          </span><Status book={book} inspection={!!inspectionProjectId} /></>;
          return <li key={book.id}>{labels ? <label className="lb-book-row lb-selectable">
            <input type="checkbox" aria-label={`연번 ${book.serial} ${book.title} 라벨 선택`} checked={selected.has(book.id)} disabled={!book.verified || printing} onChange={e => changeSelected([book],e.target.checked)} />{text}
          </label> : <button type="button" className="lb-book-row" aria-label={`연번 ${book.serial} ${book.title}`} aria-description={book.quick ? "간단 등록, 정보 추가 필요" : undefined} onClick={() => setTarget({ book })}>{text}</button>}</li>;
        })}</ul>}
      {list.total > pageSize && <BookPages page={Math.floor(offset / pageSize) + 1} total={Math.ceil(list.total / pageSize)} navRef={pager}
        onChange={(page, focus) => { pageFocus.current = focus; setOffset((page - 1) * pageSize); }} />}
    </div>}
    {target && reference && target.book && <ReferenceBook key={target.book.id} api={api} id={target.book.id} inspectionProjectId={inspectionProjectId} close={() => setTarget(null)} />}
    {target && !reference && (canWrite && target.book && !target.book.verified && !target.edit ?
      <ShelfCheck api={api} first={target.book} onEdit={book => setTarget({ book, edit: true })} onClose={() => { setTarget(null); onRefresh(); }} /> :
      <BookEditor key={(target.book?.id ?? "new") + canWrite} api={api} book={target.book} canWrite={canWrite} canDelete={canDelete} edit={target.edit}
        circulation={canBorrow ? { projectId, userId, onChange: onRefresh } : null}
        onClose={stale => { setTarget(null); if (stale || target.edit) onRefresh(); }}
        onDeleted={book => {
          focusAfterDeletion.current = true;
          setTarget(null);
          setFeedback(`연번 ${book.serial} ‘${book.title}’을 도서대장에서 삭제했습니다.`);
          onRefresh();
        }}
        onSaved={message => {setTarget(null); setFeedback(message); onRefresh();}} />)}
  </section>;
}

function LibrarySession({ api, client, projectId, userId, active, onReadDenied, canWrite, canDelete, canBorrow }: WorkspaceProps & { api: LibraryApi }) {
  const [stage, setStage] = useState<Stage>("ledger");
  const [preview, setPreview] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh(value => value + 1);
  return <>
    <nav className="lb-stages" aria-label="도서 업무">{stages.map(([value,name]) =>
      <button type="button" key={value} aria-current={stage === value ? "page" : undefined} onClick={() => setStage(value)}>{name}</button>)}</nav>
    {stage === "labels" && <div className="lb-proof-switch" role="group" aria-label="QR 라벨 작업">
      <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>도서 선택</button>
      <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>양식 미리보기</button>
    </div>}
    {stage === "audit" ? <LibraryShelfAudit client={client} projectId={projectId} userId={userId} active={active} onReadDenied={onReadDenied} canWrite={canWrite} /> :
      stage === "circulation" ? <LibraryCirculation api={api} projectId={projectId} userId={userId} canWrite={canWrite} canBorrow={canBorrow} onChange={reload} /> :
      <div hidden={stage === "labels" && preview}><Catalog key={stage} api={api} projectId={projectId} userId={userId} canWrite={canWrite} canDelete={canDelete}
        canBorrow={canBorrow} labels={stage === "labels"} refresh={refresh} onRefresh={reload} /></div>}
    {stage === "labels" && preview && <LibraryLabelPreview />}
  </>;
}

type ReferenceAccess = { api: LibraryCatalogApi; inspectionProjectId: string | null; recheck: () => Promise<boolean> };

function ReferenceSession({ api, inspectionProjectId, recheck }: ReferenceAccess) {
  const [inspecting, setInspecting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  return <>
    <Catalog reference api={api} recheck={recheck} inspectionProjectId={inspectionProjectId} openInspector={() => setInspecting(true)} refresh={refresh} />
    {inspecting && inspectionProjectId && <InspectionDialog api={api} projectId={inspectionProjectId} close={scanned => {
      setInspecting(false);
      if (scanned) setRefresh(previous => previous + 1);
    }} />}
  </>;
}

type CatalogAccess =
  | { state: "checking" }
  | { state: "error"; message: string }
  | ({ state: "reference" } & ReferenceAccess)
  | { state: "practice"; api: LibraryApi };

function ScopedLibrary(props: WorkspaceProps) {
  const { client, active } = props;
  const [access, setAccess] = useState<CatalogAccess>({ state: "checking" });
  const generation = useRef(0);
  const destination = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  function load(focus = false) {
    restoreFocus.current = focus;
    const turn = ++generation.current;
    const current = () => turn === generation.current && active();
    const fail = (message: string) => {
      if (!current()) return;
      ++generation.current;
      setAccess({ state: "error", message });
    };
    setAccess({ state: "checking" });
    const discover = () => loadLibraryCatalogSource(client, props, current);
    const denied = () => {
      if (!current()) return;
      fail("도서대장 권한이 변경됐습니다. 현재 권한을 다시 확인해 주세요.");
    };
    void discover().then(({ enabled, inspectionProjectId }) => {
      if (!current()) return;
      if (enabled) {
        const recheck = async () => {
          try {
            const result = await discover();
            if (!result.enabled || result.inspectionProjectId !== inspectionProjectId) denied();
            return current();
          } catch (reason) { fail(messageOf(reason)); return false; }
        };
        setAccess({ state: "reference", api: createLibraryReferenceApi(client, props, current, denied), inspectionProjectId, recheck });
      } else {
        setAccess({ state: "practice", api: createLibraryApi(client, props, current, denied) });
      }
    }, reason => fail(messageOf(reason)));
  }
  useEffect(() => {
    load();
    return () => { ++generation.current; };
  }, [client, props.projectId, props.userId, active]);
  useEffect(() => {
    if (access.state === "checking" || !restoreFocus.current) return;
    restoreFocus.current = false;
    if (document.activeElement === document.body) destination.current?.querySelector<HTMLElement>(
      ".lb-catalog h2[tabindex], .lb-stages [aria-current=page], [data-library-retry]"
    )?.focus();
  }, [access]);
  if (access.state === "checking") return <p role="status">도서대장 접근 권한을 확인하고 있습니다.</p>;
  if (access.state === "error") return <div ref={destination}>
    <p role="alert" className="lb-error">{access.message}</p>
    <button type="button" data-library-retry onClick={() => load(true)}>도서대장 권한 다시 확인</button>
  </div>;
  return <div ref={destination}>
    {access.state === "reference" ? <ReferenceSession {...access} /> :
      <LibrarySession {...props} api={access.api} />}
  </div>;
}

function ProjectLibrary(props: WorkspaceProps) {
  const [api] = useState(() => createLibraryApi(props.client, props, props.active, props.onReadDenied));
  return <LibrarySession {...props} api={api} />;
}

export function LibraryWorkspace(props: WorkspaceProps) {
  return <div className="lb-workspace"><header className="lb-page-head"><h1>도서관리</h1></header>
    {props.scopedTester ? <ScopedLibrary {...props} /> : <ProjectLibrary {...props} />}
  </div>;
}

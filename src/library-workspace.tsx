import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { StatusToast } from "./status-toast-view";
import type { SupabaseClient } from "@supabase/supabase-js";
import { compareLibraryBookNumbers, createLibraryApi, createLibraryReferenceApi, LibraryError, libraryBookNumber, libraryBookStatus, libraryRecheckReasons, loadLibraryCatalogSource, parseLibraryBookNumber } from "./library-api";
import type { LibraryApi, LibraryBook, LibraryCatalogApi, LibraryCommand, LibraryCopyCondition, LibraryList, LibrarySort, LibraryStatus } from "./library-api";
import { LibraryScanner, downloadLibraryInspectionLabel, downloadLibraryLabels, encodeLibraryQR, isbnFromBookBarcode, parseLibraryQR, physicalBarcodeError } from "./library-field";
import type { LibraryScannerHandle } from "./library-field";
import { BookReviews } from "./library-book-reviews";
import { LibraryCirculation } from "./library-circulation";
import { readerReportEnabled } from "./library-report-release";
import { LibraryLabelPreview } from "./library-label-preview";
import { libraryLabelBand } from "./library-label-layout";
import { LibraryRecheckControl } from "./library-recheck";
import { LibraryBookNumberField } from "./library-book-number-field";
import type { BookNumberEdit } from "./library-book-number-field";
import { LibraryShelfAudit } from "./library-shelf-audit";
import { LibrarySharedBarcodeDialog } from "./library-shared-barcode-dialog";
import { levelNames, recommendationLevel, recommendationText, type RecommendationLevel } from "./library-recommendation";
import { LibraryClassificationField } from "./library-classification-field";
import { isLibraryKdcClassification, libraryKdcLabel, normalizeLibraryKdc } from "./library-kdc";
import { useLibraryBookDictation } from "./library-title-dictation";
import { LibraryIcon } from "./library-icons";
import { ScanDeskDetail, ScanDeskRow } from "./library-scan-desk";
import "./library-workspace.css";
import "./library-scan-desk.css";

const ReaderReport = readerReportEnabled
  ? lazy(() => import("./library-reader-report").then(module => ({ default: module.LibraryReaderReport })))
  : null;

type LibraryPermissions = { projectId: string; canWrite: boolean; canDelete: boolean; canBorrow: boolean };
type WorkspaceProps = LibraryPermissions & { canReport: boolean; client: SupabaseClient; userId: string; scopedTester: boolean; active: () => boolean; onReadDenied: () => void };
type Stage = "ledger" | "labels" | "circulation" | "audit" | "report";
type Target = { book: LibraryBook | null; edit?: boolean };
const pageSize = 20;
const maxLabels = 100;
const locationOptions = ["도서관", "강의실", "사무실", "기타"] as const;
const isbnLabel = "국제표준도서번호(ISBN)";
const filters = [
  ["all", "전체 도서"], ["unverified", "실물 미확인"], ["available", "대여 가능"], ["loaned", "대여 중"],
  ["recheck", "재확인 필요"], ["location-needed", "위치 확인 필요"],
] as const;
const stages = [["ledger", "도서대장"], ["labels", "QR 라벨"], ["circulation", "대여·반납"], ["audit", "서가 점검"]] as const;
const messageOf = (error: unknown) => error instanceof Error ? error.message : "요청을 처리하지 못했습니다. 다시 시도해 주세요.";
const copyConditions: Record<LibraryCopyCondition, string> = { ok: "정상", missing: "분실 의심", damaged: "훼손" };

function validIsbn(code: string) {
  if (/^[0-9]{9}[0-9X]$/.test(code)) {
    const sum = Array.from(code, (digit, position) => (digit === "X" ? 10 : Number(digit)) * (10 - position))
      .reduce((total, digit) => total + digit, 0);
    return sum % 11 === 0;
  }
  return !!isbnFromBookBarcode(code);
}

function Status({ book, inspection = false }: { book: LibraryBook; inspection?: boolean }) {
  if (book.recheckReason) return <span className="lb-status lb-needs-recheck">재확인 필요</span>;
  return <span className={'lb-status ' + (book.loaned ? 'lb-loaned' : !book.verified || (book.condition ?? "ok") !== "ok" ? 'lb-unverified' : 'lb-available')}>
    {inspection && book.verified && "실물 확인 · "}{libraryBookStatus(book)}</span>;
}

function QuickMark() {
  return <span className="lb-quick-mark" title="저자 또는 출판사 입력이 필요한 간단 등록 도서">간단</span>;
}

function BookSummary({ book, showDetails = true, reference = false, inspection = false, rating }: {
  book: LibraryBook; showDetails?: boolean; reference?: boolean; inspection?: boolean; rating?: ReactNode;
}) {
  const level = recommendationLevel(book);
  return <div className="lb-detail">
      <div className="lb-detail-meta">
        <strong>도서 번호 {libraryBookNumber(book)}</strong>
        <div className="lb-detail-state">
          {rating ?? (level > 0 && <strong className="lb-rating-label">{recommendationText(level)}</strong>)}
          <Status book={book} inspection={inspection} />
        </div>
      </div>
      <h3>{book.title} {book.quick && <QuickMark />}</h3>
      {!reference && book.recheckReason && <p className="lb-recheck-summary">
        <strong>재확인할 항목</strong> {libraryRecheckReasons[book.recheckReason]}{book.recheckNote && ` · ${book.recheckNote}`}
        {libraryBookStatus(book) !== "대여 가능" && ` · ${libraryBookStatus(book)}`}
      </p>}
      {showDetails && <dl>{([["지은이", book.author], ["출판사", book.publisher], [isbnLabel, book.isbn], ["보관 위치", reference ? null : book.storageLocation || "확인 필요"],
        ["실물 상태", book.condition && book.condition !== "ok" ? copyConditions[book.condition] : null],
        ["한국십진분류", libraryKdcLabel(book.kdcClassification)],
        ["비고", reference ? null : book.note], ["실물 바코드", book.barcode]] as const)
        .filter(([,value]) => !!value).map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
  </div>;
}

function labelChanged(original: LibraryBook, current: LibraryBook) {
  return original.id !== current.id || original.revision !== current.revision ||
    libraryBookNumber(original) !== libraryBookNumber(current) ||
    (original.kdcClassification ?? null) !== (current.kdcClassification ?? null) ||
    recommendationLevel(original) !== recommendationLevel(current) ||
    original.title !== current.title || original.author !== current.author || original.publisher !== current.publisher;
}

function LabelSummary({ book }: { book: LibraryBook }) {
  const { code, name, color } = libraryLabelBand(book.kdcClassification);
  return <div className="lb-label-summary">
    <strong>도서 번호 {libraryBookNumber(book)} · {book.title}</strong>
    <span><i aria-hidden="true" style={{ backgroundColor: color }} />{code} {name} · {recommendationText(recommendationLevel(book))}</span>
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
      const { book: current } = await api.book(id);
      if (job.signal.aborted) return;
      if (labelChanged(book, current)) {
        setBook(current);
        setError("도서 정보가 바뀌었습니다. 변경 내용을 확인한 뒤 다시 출력해 주세요.");
        return;
      }
      await downloadLibraryInspectionLabel(inspectionProjectId, current, job.signal);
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
        <p>이 책에 QR이 없으면 도서 번호와 표지를 대조한 뒤 라벨을 붙여 스캔하세요.</p>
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
      setMessage(`도서 번호 ${libraryBookNumber(result)} ‘${result.title}’ · ${result.alreadyVerified ? "이미 실물 확인된 도서입니다." : "실물 확인을 저장했습니다."}`);
      return !result.alreadyVerified;
    } finally {
      setBusy(false);
    }
  }
  return <BookDialog title="QR 실물 검수" close={() => close(scanned.current)} busy={busy} dirty={false}>
    <p>책에 붙인 교육원 도서 QR을 읽으면 실물 확인이 저장됩니다. 다음 책도 이어서 스캔하세요.</p>
    <LibraryScanner label="도서 QR" continuous onScan={inspect} />
    {message && <StatusToast message={message} />}
  </BookDialog>;
}

function BookDialog({ title, children, close, busy, dirty, createBook = false }: {
  title: string; children: ReactNode; close: () => void; busy: boolean; dirty: boolean | string; createBook?: boolean;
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
  return <dialog ref={dialog} aria-labelledby="lb-dialog-title" className={createBook ? "lb-dialog lb-create-dialog" : "lb-dialog"} onCancel={event => { event.preventDefault(); requestClose(); }}>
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
    <p id="lb-delete-book"><strong>도서 번호 {libraryBookNumber(book)} · {book.title}</strong></p>
    <p id="lb-delete-prompt">이 책을 도서대장에서 삭제할까요? 삭제하면 이 책의 QR로 대여할 수 없습니다.</p>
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
  onClose: (stale: boolean) => void; onSaved: (message: string, openCopy?: LibraryBook) => void; onDeleted: (book: LibraryBook) => void;
}) {
  const [editing, setEditing] = useState(edit);
  const [showCirculation, setShowCirculation] = useState(false);
  const [undo, setUndo] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [title, setTitle] = useState(book?.title ?? "");
  const [author, setAuthor] = useState(book?.author ?? "");
  const [publisher, setPublisher] = useState(book?.publisher ?? "");
  const voice = useLibraryBookDictation((field, value) => {
    const update = { title: setTitle, author: setAuthor, publisher: setPublisher }[field];
    update(value);
  });
  const originalLevel = recommendationLevel(book);
  const [level, setLevel] = useState(originalLevel);
  const nextLevel: RecommendationLevel = level === 2 ? 0 : level === 1 ? 2 : 1;
  const originalKdcClassification = book?.kdcClassification ?? "";
  const [kdcClassification, setKdcClassification] = useState(originalKdcClassification);
  const savedKdc = normalizeLibraryKdc(kdcClassification);
  const classificationReady = !savedKdc || isLibraryKdcClassification(savedKdc);
  const existingLocation = book?.storageLocation ?? "";
  const presetLocation = locationOptions.find(value => value === existingLocation);
  const [locationChoice, setLocationChoice] = useState(presetLocation ?? (existingLocation ? "기타" : ""));
  const [customLocation, setCustomLocation] = useState(presetLocation ? "" : existingLocation);
  const [isbnOverride, setIsbnOverride] = useState<string | null>(null);
  const originalNumber = book ? libraryBookNumber(book) : "";
  const [numberEdit, setNumberEdit] = useState<BookNumberEdit>({ value: originalNumber, slot: null });
  const [dismissQuick, setDismissQuick] = useState(false);
  const [copyCount, setCopyCount] = useState("1");
  const [note, setNote] = useState(book?.note ?? "");
  const [barcode, setBarcode] = useState("");
  const [unconfirmedBarcode, setUnconfirmedBarcode] = useState(false);
  const [shared, setShared] = useState({ total: 0, books: [] as LibraryBook[] });
  const [allowShared, setAllowShared] = useState(false);
  const [check, setCheck] = useState<"idle" | "pending" | "ready" | "error">("idle");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const [uncertainCopy, setUncertainCopy] = useState<number | null>(null);
  const [uncertainSave, setUncertainSave] = useState<{ command: LibraryCommand; success: string } | null>(null);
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
  const storageLocation = locationChoice === "기타" ? customLocation.trim() || "기타" : locationChoice;
  const existingIsbn = book?.isbn ?? "";
  const isbnCandidate = !existingIsbn && isbnFromBookBarcode(savedBarcode);
  const scannedIsbn = check === "ready" ? isbnFromBookBarcode(barcode) : "";
  const isbn = isbnOverride ?? (scannedIsbn || existingIsbn);
  const changingBarcode = editing && !!barcode && barcode !== savedBarcode;
  const barcodeBlocked = unconfirmedBarcode || ((!editing || check !== "idle") && (check !== "ready" || (shared.total > 0 && !allowShared)));
  const editorLocked = saving || stale || !!uncertainSave;
  const retryingNumberChange = uncertainSave?.command.op === "edit" && !!uncertainSave.command.numberChange;
  const canRescan = editing && book?.verified && !book.loaned;
  const numberChanged = editing && !!book && parseLibraryBookNumber(numberEdit.value) !== originalNumber;
  const numberConfirmed = !numberChanged || !!numberEdit.slot && numberEdit.slot.bookNumber === parseLibraryBookNumber(numberEdit.value);
  const dirty = unconfirmedBarcode || (!editing && !!barcode) || changingBarcode || title !== (book?.title ?? "") || author !== (book?.author ?? "") ||
    publisher !== (book?.publisher ?? "") || note !== (book?.note ?? "") || level !== originalLevel ||
    storageLocation !== existingLocation || isbn !== existingIsbn || numberChanged || dismissQuick || savedKdc !== originalKdcClassification;

  async function readBarcode(input: string) {
    if (!canWrite || editorLocked || busy.current || (editing && !canRescan)) return false;
    const value = input.trim(), ticket = ++sequence.current;
    const voiceTurn = voice.beginScan(!book && !title.trim());
    setAllowShared(false); setShared({ total: 0, books: [] }); setError("");
    const invalid = physicalBarcodeError(value);
    if (invalid) { setBarcode(""); setCheck("error"); setError(invalid); return false; }
    setBarcode(value);
    if (editing && value === savedBarcode) { setCheck("ready"); return false; }
    setCheck("pending");
    if (!book && !title.trim()) bookTitle.current?.focus();
    try {
      const matches = await api.shared(value);
      if (!active.current || ticket !== sequence.current) return false;
      const otherMatches = book && matches.books.some(match => match.id === book.id)
        ? { total: Math.max(0, matches.total - 1), books: matches.books.filter(match => match.id !== book.id) }
        : matches;
      setShared(otherMatches);
      setCheck("ready");
      if (otherMatches.total === 0) void voice.listen(voiceTurn);
      return otherMatches.total === 0;
    } catch (e) {
      if (active.current && ticket === sequence.current) { setCheck("error"); setError(messageOf(e)); }
      return false;
    }
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canWrite || busy.current || editorLocked || uncertainCopy || voice.listening || !title.trim() || barcodeBlocked || !numberConfirmed || !classificationReady) return;
    const editionCode = isbn === existingIsbn ? existingIsbn : isbn.replace(/[\s-]/gu, "").toUpperCase();
    if (editionCode && editionCode !== existingIsbn && !validIsbn(editionCode)) {
      setError("ISBN 10자리 또는 13자리의 숫자를 다시 확인해 주세요.");
      return;
    }
    const metadata = {
      ...(storageLocation.trim() === (book?.storageLocation ?? "") ? {} : { storageLocation: storageLocation.trim() }),
      ...(editionCode === existingIsbn ? {} : { isbn: editionCode || null }),
      ...(savedKdc === originalKdcClassification ? {} : { kdcClassification: savedKdc || null }),
    };
    const command: LibraryCommand = editing && book
      ? { op: "edit", id: book.id, revision: book.revision, title: title.trim(), author: author.trim(), publisher: publisher.trim(), note: note.trim(),
          ...metadata, ...(level === originalLevel ? {} : { recommendationLevel: level }),
          ...(book.quick && dismissQuick ? { dismissQuick: true as const } : {}),
          ...(numberChanged && numberEdit.slot ? { numberChange: { bookNumber: numberEdit.slot.bookNumber,
            expectedOccupant: numberEdit.slot.occupant ? { id: numberEdit.slot.occupant.id, revision: numberEdit.slot.occupant.revision } : null } } : {}),
          ...(changingBarcode ? { barcode, allowShared } : {}) }
      : { op: "create", title: title.trim(), ...(author.trim() ? { author: author.trim() } : {}),
          ...(publisher.trim() ? { publisher: publisher.trim() } : {}), barcode, allowShared, ...metadata };
    await commit(command, editing ? "도서 정보를 수정했습니다." : `‘${title.trim()}’을 도서대장에 등록했습니다.`);
  }

  async function commit(command: LibraryCommand, success: string) {
    if (!canWrite || busy.current || stale) return;
    const payload = JSON.stringify(command);
    if ((uncertainCopy || uncertainSave) && payload !== request.current.payload) return;
    if (request.current.payload !== payload) request.current = { payload, id: crypto.randomUUID() };
    busy.current = true; setSaving(true); setError(""); setRecheckError("");
    try {
      const result = await api.command(command, request.current.id);
      if (!active.current) return;
      if (command.op === "edit" && command.numberChange && result.id !== command.id) {
        throw new Error("번호 변경 결과의 도서를 확인하지 못했습니다.");
      }
      if (command.op === "copy" && command.count === 1) {
        // Registration has already succeeded. A lookup failure must not prompt another registration.
        const detail = await api.book(result.id).catch(() => null);
        if (active.current) {
          if (detail) onSaved(`도서 번호 ${libraryBookNumber(detail.book)}으로 복본을 등록했습니다.`, detail.book);
          else onSaved(success);
        }
      } else onSaved(success);
    } catch (e) {
      if (!active.current) return;
      const code = e && typeof e === "object" && "code" in e ? e.code : "unavailable";
      if (command.op === "recheck") {
        setStale(code === "conflict");
        setRecheckError(messageOf(e));
      } else if (code === "shared_barcode") {
        setUncertainSave(null);
        setShared(previous => ({ ...previous, total: Math.max(1, previous.total) }));
        setAllowShared(false); setError("같은 바코드가 새로 확인됐습니다. 복본 여부를 확인해 주세요.");
      } else if (command.op === "copy" && code === "unavailable") {
        setUncertainCopy(command.count);
        setError("");
      } else if ((command.op === "create" || command.op === "edit") && code === "unavailable") {
        setUncertainSave({ command, success });
        setError("");
      } else {
        setUncertainCopy(null); setUncertainSave(null);
        setStale(code === "conflict" || code === "access");
        setError(command.op === "edit" && command.numberChange && code === "conflict" ?
          "도서 정보 또는 번호의 사용 상태가 바뀌었습니다. 창을 닫고 다시 열어 두 번호를 확인해 주세요." : messageOf(e));
      }
    } finally {
      busy.current = false;
      if (active.current) setSaving(false);
    }
  }

  function registerCopies(count: number) {
    if (!book || editorLocked || dirty || voice.listening || !Number.isInteger(count) || count < 1 || count > 20) return;
    const message = count === 1 ? "복본 한 권을 등록했습니다. 도서대장에서 실물을 확인해 주세요." :
      `같은 서지 정보로 복본 ${count}권을 등록했습니다. 새 도서 번호를 확인해 주세요.`;
    void commit({ op: "copy", id: book.id, revision: book.revision, count }, message);
  }

  const sharedBarcodeNotice = shared.total > 0 && <div className="lb-shared">
    <strong>같은 바코드의 도서 {shared.total}권</strong>
    {shared.books.length > 0 && <ul>{shared.books.slice(0,4).map(other => <li key={other.id}>도서 번호 {libraryBookNumber(other)} · {other.title}</li>)}</ul>}
    <label><input type="checkbox" checked={allowShared} onChange={event => setAllowShared(event.target.checked)} disabled={saving} />같은 바코드를 사용하는 다른 실물 도서임을 확인했습니다.</label>
  </div>;

  if (book && circulation && showCirculation) {
    return <BookDialog title={book.loaned ? "도서 대여 이력" : "도서 대여"} close={() => onClose(stale)} busy={saving} dirty={false}>
      <LibraryCirculation api={api} projectId={circulation.projectId} userId={circulation.userId} canWrite={canWrite} canBorrow historyOnly={book.loaned}
        selectedBookId={book.id} onChange={circulation.onChange} onSaving={setSaving} />
    </BookDialog>;
  }
  return <BookDialog title={book ? "도서 확인" : "새 도서 간단 등록"} createBook={!book} close={() => onClose(stale || !!uncertainCopy || !!uncertainSave)} busy={saving}
    dirty={uncertainSave ? "저장 결과를 아직 받지 못했습니다. 창을 닫고 도서대장에서 최신 정보를 확인할까요?" :
      uncertainCopy ? "복본 등록 결과를 아직 받지 못했습니다. 창을 닫고 대장에서 도서 번호를 확인할까요?" : dirty}>
    {book && <BookSummary book={book} showDetails={!editing} rating={canWrite && !undo ?
      <button type="button" className="lb-rating" data-level={level} disabled={editorLocked || !!uncertainCopy}
        aria-label={levelNames[level] + " · " + levelNames[nextLevel] + "로 변경"}
        title={levelNames[nextLevel] + "로 변경한 뒤 ‘변경 저장’을 눌러 주세요."}
        onClick={() => { setLevel(nextLevel); setEditing(true); }}>
        {level > 0 && <span aria-hidden="true">{"★".repeat(level)}</span>}
        {levelNames[level]}
      </button> : undefined} />}
    {canWrite && !editing && book && <div className="lb-detail-actions">
      {book.verified && circulation && <button type="button" className="lb-primary" disabled={editorLocked || !!uncertainCopy}
        onClick={() => setShowCirculation(true)}>{book.loaned || (book.condition ?? "ok") !== "ok" ? "대여 이력" : "대여하기"}</button>}
      <button type="button" disabled={editorLocked || !!uncertainCopy} onClick={() => { setEditing(true); setError(""); }}>도서 정보 수정</button>
      <button type="button" disabled={editorLocked || dirty || voice.listening || (uncertainCopy !== null && uncertainCopy !== 1)}
        onClick={() => registerCopies(1)}>복본 1권 추가</button>
    </div>}
    {canWrite && book && !undo && <LibraryRecheckControl book={book} saving={saving} stale={stale} blocked={!!uncertainSave || !!uncertainCopy || dirty} error={recheckError}
      onSave={(reason, note) => void commit({ op: "recheck", id: book.id, revision: book.revision, reason, note },
        reason ? "재확인할 항목을 기록했습니다." : "재확인을 완료했습니다.")} />}
    {undo && book && <div className="lb-shared">
      <p>도서 번호 {libraryBookNumber(book)}의 바코드 연결을 해제할까요? 실물을 다시 확인할 때까지 이 책의 대여는 중지됩니다.</p>
      {error && <p role="alert" className="lb-error">{error}</p>}
      <div className="lb-form-actions"><button type="button" disabled={saving} onClick={() => { setUndo(false); setError(""); }}>돌아가기</button>
        <button type="button" className="lb-primary" disabled={saving || stale} onClick={() => void commit({op:"unverify",id:book.id,revision:book.revision},`도서 번호 ${libraryBookNumber(book)}의 실물 확인을 취소했습니다.`)}>실물 확인 취소 확정</button>
      </div>
    </div>}
    {canWrite && !undo && (editing || !book) && <div className="lb-editor">
      {!editing && <section aria-label="바코드 대조">
        <LibraryScanner label="실물 바코드" hideLabel={!book} disabled={editorLocked} onScan={readBarcode}
          onUnconfirmedChange={setUnconfirmedBarcode} />
        <details className="lb-scan-settings">
          <summary>스캔 설정</summary>
          {voice.control(editorLocked)}
        </details>
        {barcode && <p className="lb-code" role="status">읽은 바코드 <strong>{barcode}</strong>{check === "pending" && " · 대조 중…"}</p>}
        {check === "error" && barcode && <button type="button" disabled={editorLocked} onClick={() => void readBarcode(barcode)}>바코드 다시 대조</button>}
      </section>}
      <form onSubmit={save}>
        <fieldset className="lb-editor-fields" disabled={editorLocked || !!uncertainCopy}>
          {editing && book && <LibraryBookNumberField api={api} currentNumber={originalNumber} bookId={book.id}
            edit={numberEdit} disabled={saving || stale} onChange={setNumberEdit} />}
          <div className="lb-voice-field">
            <label className="lb-field">도서명<input ref={bookTitle} value={title} onChange={e => { voice.cancel(); setTitle(e.target.value); }} maxLength={300} required disabled={saving} /></label>
            {voice.button("title", saving || stale)}
          </div>
          <div className="lb-voice-field">
            <label className="lb-field">출판사<input value={publisher} onChange={e => { voice.cancel(); setPublisher(e.target.value); }} maxLength={200} disabled={saving} /></label>
            {voice.button("publisher", saving || stale)}
          </div>
          <div className="lb-voice-field">
            <label className="lb-field">{book ? "지은이" : "지은이(선택)"}<input value={author} onChange={e => { voice.cancel(); setAuthor(e.target.value); }} maxLength={200} disabled={saving} /></label>
            {voice.button("author", saving || stale)}
          </div>
          {voice.feedback}
          <fieldset className="lb-locations" disabled={saving}>
            <legend>보관 위치</legend>
            <div className="lb-location-options">
              {locationOptions.map(location => <button type="button" key={location} aria-pressed={locationChoice === location}
                onClick={() => setLocationChoice(current => current === location ? "" : location)}>{location}</button>)}
            </div>
            {locationChoice === "기타" && <label className="lb-field">기타 보관 위치
              <input value={customLocation} onChange={e => setCustomLocation(e.target.value)} maxLength={120} placeholder="위치 이름 (선택)" />
            </label>}
          </fieldset>
          <div className="lb-book-codes">
            <div className="lb-isbn-field">
              <label className="lb-field">{isbnLabel}
                <input value={isbn} onChange={event => setIsbnOverride(event.target.value)} maxLength={24} disabled={saving} />
              </label>
              {isbnCandidate && !isbn && <button type="button" onClick={() => setIsbnOverride(isbnCandidate)}>
                기존 바코드 {isbnCandidate}를 ISBN에 입력
              </button>}
            </div>
            <LibraryClassificationField value={kdcClassification} onChange={setKdcClassification} />
          </div>
          {editing && book?.quick && <label className="lb-dismiss-quick">
            <input type="checkbox" checked={dismissQuick} disabled={saving || stale}
              onChange={event => setDismissQuick(event.target.checked)} />
            간단 등록 표시 해제
          </label>}
          {editing && <section className="lb-book-barcode" aria-label="실물 바코드 관리">
            <div className="lb-barcode-record"><span>저장된 실물 바코드</span><strong>{savedBarcode || "미등록"}</strong></div>
            {canRescan && <LibraryScanner label="새 실물 바코드" hideLabel cameraLabel="바코드 다시 찍기" disabled={editorLocked}
              onScan={readBarcode} onUnconfirmedChange={setUnconfirmedBarcode} />}
            {book?.verified && book.loaned && <p>반납 후 바코드를 변경할 수 있습니다.</p>}
            {barcode && <p className="lb-barcode-result" role="status">
              {check === "pending" ? <>대조 중… <strong>{barcode}</strong></> :
                check === "error" ? <>대조 실패 <strong>{barcode}</strong></> :
                changingBarcode ? <>저장할 바코드 <strong>{barcode}</strong></> : "등록된 바코드와 같습니다."}
            </p>}
            {sharedBarcodeNotice}
            {canRescan && <div className="lb-barcode-actions">
              {check === "error" && barcode && <button type="button" disabled={saving || stale} onClick={() => void readBarcode(barcode)}>바코드 다시 대조</button>}
              {check !== "idle" && <button type="button" disabled={saving} onClick={() => {
                sequence.current++; setBarcode(""); setShared({ total: 0, books: [] }); setAllowShared(false); setCheck("idle"); setError("");
              }}>바코드 변경 취소</button>}
              <button type="button" disabled={saving || stale || dirty}
                onClick={() => { setUndo(true); setError(""); }}>실물 확인 취소</button>
            </div>}
          </section>}
          {editing && <label className="lb-field">비고<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={1000} rows={2} disabled={saving} /></label>}
          {!editing && sharedBarcodeNotice}
        </fieldset>
        {error && <p role="alert" className="lb-error">{error}</p>}
        {uncertainSave && <div className="lb-save-recovery">
          <p role="alert">{retryingNumberChange ? "번호 변경 결과를 받지 못했습니다." : "서버에서 저장 결과를 받지 못했습니다."} 같은 요청으로 결과를 확인할 수 있습니다.</p>
          <button type="button" disabled={saving} onClick={() => void commit(uncertainSave.command, uncertainSave.success)}>
            {retryingNumberChange ? "번호 변경 결과 확인" : "같은 저장 요청 확인"}
          </button>
        </div>}
        <div className="lb-form-actions lb-editor-actions">
          {editing && canDelete && book && <button type="button" className="lb-delete-trigger"
            disabled={editorLocked || !!uncertainCopy || book.loaned} aria-describedby={book.loaned ? "lb-delete-reason" : undefined} onClick={() => setConfirmDelete(true)}>도서 삭제</button>}
          <button className="lb-primary" disabled={editorLocked || !!uncertainCopy || voice.listening || !title.trim() || barcodeBlocked || !numberConfirmed || !classificationReady}>
          {saving ? "저장 중…" : editing ? "변경 저장" : "도서 등록"}
        </button></div>
        {editing && canDelete && book?.loaned && <p id="lb-delete-reason">대여 중인 책은 반납한 뒤 삭제할 수 있습니다.</p>}
      </form>
      {editing && book && <details className="lb-copy-actions lb-copy-footer">
        <summary>복본 여러 권 추가</summary>
        <form onSubmit={event => { event.preventDefault(); registerCopies(Number(copyCount)); }}>
          {dirty && <p>변경을 저장한 뒤 복본을 추가할 수 있습니다.</p>}
          <div className="lb-copy-entry">
            <label className="lb-field">복본 수량
              <input type="number" min={1} max={20} required value={copyCount} onChange={event => setCopyCount(event.target.value)}
                disabled={editorLocked || !!uncertainCopy || dirty || voice.listening} />
            </label>
            <button type="submit" disabled={editorLocked || dirty || voice.listening || (uncertainCopy !== null && Number(copyCount) !== uncertainCopy)}>복본 등록</button>
          </div>
        </form>
      </details>}
    </div>}
    {!editing && book && !undo && error && <p className="lb-error" role="alert">{error}</p>}
    {uncertainCopy && <p className="lb-error" role="alert">복본 등록 결과를 받지 못했습니다. 다시 시도하려면 같은 버튼을 눌러 주세요.</p>}
    {confirmDelete && canDelete && book && !book.loaned &&
      <DeleteBookDialog api={api} book={book} onCancel={() => setConfirmDelete(false)} onReload={() => onClose(true)} onDeleted={() => onDeleted(book)} />}
  </BookDialog>;
}

type ShelfVerification = NonNullable<Parameters<LibraryApi["walk"]>[1]>;
type ShelfGate =
  | { kind: "shared"; held: boolean; attempt: ShelfVerification; matches: { books: LibraryBook[]; total: number } | null }
  | { kind: "retry"; attempt: ShelfVerification }
  | { kind: "manual"; requestId: string; uncertain: boolean }
  | { kind: "conflict" | "invalid" | "access" };

function ShelfCheck({ api, first, onClose, onEdit }: {
  api: LibraryApi; first: LibraryBook; onClose: () => void; onEdit: (book: LibraryBook) => void;
}) {
  const [book, setBook] = useState<LibraryBook | null>(first);
  const [gate, setGate] = useState<ShelfGate | null>(null);
  const [feedback, setFeedback] = useState("");
  const [scanNotice, setScanNotice] = useState<{ number: string } | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(true);
  const scanner = useRef<LibraryScannerHandle>(null);
  const lastVerified = useRef<{ id: string; barcode: string } | null>(null);
  const heldGate = gate?.kind === "shared" && gate.held ? gate : null;
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  function display(next: LibraryBook | null, message: string) {
    setBook(next); setGate(null); setError(""); setFeedback(message); setScanNotice(null);
  }
  function showSharedBarcode(attempt: ShelfVerification, held = false) {
    setGate({ kind: "shared", held, attempt, matches: null });
    void api.shared(attempt.barcode).then(matches => {
      if (active.current) setGate(current => current?.kind === "shared" &&
        current.attempt.requestId === attempt.requestId ? { ...current, matches } : current);
    }).catch(() => {});
  }
  async function advance(verification?: ShelfVerification) {
    if (!book || inFlight.current) return false;
    inFlight.current = true; setWorking(true); setError("");
    try {
      const next = await api.walk(book.serial, verification);
      if (active.current) {
        display(next, verification ? "" : `도서 번호 ${libraryBookNumber(book)}을 건너뛰었습니다.`);
        if (verification) {
          lastVerified.current = { id: book.id, barcode: verification.barcode };
          setScanNotice({ number: libraryBookNumber(book) });
        }
      }
      return !!verification;
    } catch (reason) {
      if (!active.current) return false;
      const code = reason && typeof reason === "object" && "code" in reason ? reason.code : undefined;
      if (verification && code === "shared_barcode") {
        showSharedBarcode(verification);
      } else {
        setError(messageOf(reason));
        if (code === "access") setGate({ kind: "access" });
        else if (code === "conflict") setGate({ kind: "conflict" });
        else if (verification) setGate(code === "invalid" ? { kind: "invalid" } : { kind: "retry", attempt: verification });
      }
      return false;
    } finally {
      inFlight.current = false;
      if (active.current) setWorking(false);
    }
  }
  async function scan(raw: string) {
    if (!book || inFlight.current || (gate && !heldGate)) return false;
    const barcode = raw.trim(), invalid = physicalBarcodeError(barcode);
    if (barcode === heldGate?.attempt.barcode) return false;
    if (invalid) { if (!heldGate) setError(invalid); return false; }
    // A held label prompted the operator before any write. Moving to a different
    // readable label can resume the ordinary verification for this same book.
    if (heldGate) setGate(null);
    return advance({ id: book.id, revision: book.revision, barcode, allowShared: false, requestId: crypto.randomUUID() });
  }
  async function verifyManually() {
    if (!book || gate?.kind !== "manual" || inFlight.current) return;
    inFlight.current = true; setWorking(true); setError("");
    let saved = false;
    const message = `도서 번호 ${libraryBookNumber(book)}의 실물을 바코드 없이 확인했습니다.`;
    try {
      const result = await api.command({ op: "verify_manually", id: book.id, revision: book.revision }, gate.requestId);
      if (!active.current) return;
      if (result.id !== book.id) throw new Error("실물 확인 결과를 받지 못했습니다.");
      saved = true;
      lastVerified.current = null;
      const next = await api.walk(book.serial);
      if (active.current) display(next, message);
    } catch (reason) {
      if (!active.current) return;
      const code = reason && typeof reason === "object" && "code" in reason ? reason.code : undefined;
      if (saved) {
        setFeedback(message);
        setGate({ kind: code === "access" ? "access" : "conflict" });
        setError("다음 도서를 조회하지 못했습니다. 도서대장에서 다시 확인해 주세요.");
      } else {
        setError(messageOf(reason));
        if (code === "access" || code === "conflict" || code === "invalid") setGate({ kind: code });
        else setGate({ ...gate, uncertain: true });
      }
    } finally {
      inFlight.current = false;
      if (active.current) setWorking(false);
    }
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
        if (active.current) display(next, `도서 번호 ${libraryBookNumber(latest)}은 이미 실물 확인됐습니다.`);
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
  const attemptUncertain = gate?.kind === "retry" || gate?.kind === "manual" && gate.uncertain;
  return <BookDialog title="도서 확인" busy={working} dirty={attemptUncertain && "저장 결과를 아직 받지 못했습니다. 이 창을 닫고 대장에서 확인할까요?"} close={onClose}>
    <div className="lb-shelf-check">
      {scanNotice && <StatusToast message={`스캔이 완료되었습니다. 도서 번호 ${scanNotice.number} 실물 확인 저장`} />}
      <div aria-live="polite" aria-atomic="true">
        {feedback && <p className="lb-feedback">{feedback}</p>}
        {book ? <BookSummary book={book} /> : <p className="lb-shelf-end">이후 미확인 도서가 없습니다.</p>}
      </div>
      {book && <>
        <div className="lb-shelf-actions">
          <button type="button" disabled={working || !!gate} onClick={() => onEdit(book)}>도서 정보 수정</button>
          <button type="button" disabled={working || attemptUncertain || gate?.kind === "access" || gate?.kind === "manual"} onClick={() => void advance()}>건너뛰기</button>
        </div>
        <p className="lb-shelf-hint">바코드를 읽으면 저장 후 다음 미확인 도서로 이동합니다.</p>
        <LibraryScanner label="실물 바코드" continuous paused={working || (!!gate && !heldGate)} targetKey={book.id}
          controllerRef={scanner} onScan={scan} onRepeatedCameraCode={heldBarcode} />
        {!gate && <button type="button" disabled={working} onClick={() => {
          setError(""); setGate({ kind: "manual", requestId: crypto.randomUUID(), uncertain: false });
        }}>바코드 없이 실물 확인</button>}
        {gate?.kind === "manual" && <section className="lb-shared" aria-label="바코드 없이 실물 확인">
          <p><strong>도서 번호 {libraryBookNumber(book)} · {book.title}</strong></p>
          <p>{gate.uncertain ? "저장 결과를 받지 못했습니다. 같은 요청으로 결과를 확인해 주세요." :
            "번호와 제목을 책과 대조했나요? 이 도서의 실물 확인을 기록합니다."}</p>
          <div className="lb-form-actions">
            {!gate.uncertain && <button type="button" disabled={working} onClick={rescan}>취소</button>}
            <button type="button" className="lb-primary" disabled={working} onClick={() => void verifyManually()}>
              {gate.uncertain ? "같은 요청 다시 보내기" : "실물 확인 확정"}
            </button>
          </div>
        </section>}
        {working && <p role="status">처리 중…</p>}
        {gate?.kind === "shared" && <LibrarySharedBarcodeDialog key={gate.attempt.requestId} bookNumber={libraryBookNumber(book)} title={book.title}
          barcode={gate.attempt.barcode} matches={gate.matches?.books ?? []} busy={working} rescan={rescan}
          approve={() => void advance({ ...gate.attempt, allowShared: true, requestId: crypto.randomUUID() })} />}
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
  const resultsHeadingId = useId();
  const desk = !labels && !reference;
  const [activeId, setActiveId] = useState("");
  const [reviewBook, setReviewBook] = useState<LibraryBook | null>(null);
  const [advance, setAdvance] = useState(true);
  const [transaction, setTransaction] = useState<LibraryBook | null>(null);
  const [reviewDirty, setReviewDirty] = useState(false);
  const [savingTransaction, setSavingTransaction] = useState(false);
  const focusAfterTransaction = useRef(false);
  useEffect(() => {
    if (transaction || !focusAfterTransaction.current) return;
    focusAfterTransaction.current = false;
    searchBox.current?.focus({ preventScroll: true });
    searchBox.current?.select();
  }, [transaction]);
  const pendingIndex = useRef<number | null>(null);
  const results = useRef<HTMLElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<LibraryStatus>(labels ? "verified" : "all");
  const [sort, setSort] = useState<LibrarySort>(desk ? "recommendations" : "serial");
  const recommended = sort === "recommendations";
  const initialRank = useRef(desk);
  const [rankCount, setRankCount] = useState<{ total: number; refresh: number } | null>(null);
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
  // Ordinary catalog requests don't carry the recommendation count. Only refresh
  // it after a change, never per keystroke, filter or page.
  useEffect(() => {
    if (!desk || sort === "recommendations" || sort === "loans" || rankCount?.refresh === refresh) return;
    let current = true;
    void api.list("", "all", 0, 1, { sort: "recommendations" }).then(({ counts }) => {
      if (current && counts.recommended != null) setRankCount({ total: counts.recommended, refresh });
    }, () => { /* The catalog remains usable when this auxiliary count fails. */ });
    return () => { current = false; };
  }, [api, desk, sort, rankCount, refresh]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; printRequest.current?.abort(); }; }, []);
  useEffect(() => {
    if (checking) return;
    let current = true;
    setList(null); setError("");
    async function requestList() {
      if (desk && projectId && /^hwasun:/i.test(search)) {
        const id = parseLibraryQR(search, projectId);
        const { book } = await api.book(id);
        if (book.id !== id) throw new Error("도서 QR과 조회 결과가 일치하지 않습니다.");
        const base = await api.list("", "all", 0, pageSize, { sort, needsInfo: false });
        return { books: [book], total: 1, counts: base.counts };
      }
      return api.list(search, status, offset, pageSize, { sort, needsInfo });
    }
    void requestList().then(result => {
      if (!current) return;
      if (desk && result.counts.recommended != null) {
        setRankCount({ total: result.counts.recommended, refresh });
        if (initialRank.current && sort === "recommendations" && !result.counts.recommended) {
          initialRank.current = false;
          setSort("serial");
          return;
        }
      }
      initialRank.current = false;
      if (offset && offset >= result.total) { setOffset(Math.max(0, Math.floor((result.total - 1) / pageSize) * pageSize)); return; }
      if (pendingIndex.current !== null) {
        const position = Math.min(result.books.length - 1, pendingIndex.current);
        setActiveId(result.books[position]?.id ?? "");
        pendingIndex.current = null;
      }
      setList(result);
    }).catch(e => {
      if (!current) return;
      if (initialRank.current && sort === "recommendations" && e instanceof LibraryError && e.code === "unavailable") {
        initialRank.current = false;
        setFeedback("추천 순위를 불러오지 못해 전체 도서를 표시합니다. ‘추천 도서’를 누르면 다시 시도합니다.");
        setSort("serial");
        return;
      }
      setError(messageOf(e));
    });
    return () => { current = false; };
  }, [api,search,status,offset,sort,needsInfo,refresh,checking,desk,projectId]);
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
    (searchBox.current ?? heading.current)?.focus({ preventScroll: true });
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
    const picks = selected;
    if (!labels || printRequest.current || !picks.size) return;
    const controller = new AbortController();
    printRequest.current = controller; setPrinting(true); setFeedback("");
    try {
      const current = await api.labelBooks(Array.from(picks.keys()));
      if (controller.signal.aborted) return;
      if (current.length !== picks.size || current.some(book => {
        const original = picks.get(book.id);
        return !original || labelChanged(original, book);
      })) {
        clearLabelProof();
        setSelected(new Map(current.map(book => [book.id, book])));
        setFeedback("선택한 책의 정보가 바뀌었습니다. 제목과 도서 번호, 분류와 별 등급을 확인한 뒤 다시 출력해 주세요.");
        return;
      }
      await downloadLibraryLabels(projectId,current.sort(compareLibraryBookNumbers),controller.signal);
      if (mounted.current) setFeedback(`선택한 도서 ${picks.size}권의 QR 라벨 PDF를 준비했습니다.`);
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
  const activeBook = books.find(item => item.id === activeId) ??
    books.find(item => search && libraryBookNumber(item) === search) ?? books[0];
  const currentIndex = books.indexOf(activeBook);
  const scanned = desk && /^hwasun:/i.test(search);
  function resetDesk() {
    pendingIndex.current = null; setActiveId(""); setFeedback("");
    if (scanned) { setSearch(""); setInput(""); }
  }
  function moveBook(step: number) {
    const next = currentIndex + step;
    if (books[next]) setActiveId(books[next].id);
    else if (list && offset + next >= 0 && offset + next < list.total) {
      pendingIndex.current = step > 0 ? 0 : pageSize - 1;
      setOffset(value => value + step * pageSize);
    }
  }
  function completed(message: string) {
    setTransaction(null); setFeedback(message);
    if (advance) {
      if (scanned) { setSearch(""); setInput(""); setActiveId(""); }
      else if (books[currentIndex + 1]) setActiveId(books[currentIndex + 1].id);
      else if (list && offset + currentIndex + 1 < list.total) moveBook(1);
      else pendingIndex.current = currentIndex;
      focusAfterTransaction.current = true;
    }
  }
  const allPicked = books.length > 0 && books.every(book => selected.has(book.id));
  function submittedSearch(e: React.FormEvent) {
    e.preventDefault();
    const query = input.trim();
    if (desk) {
      setFeedback(""); setActiveId(""); pendingIndex.current = null;
      if (recommended) setSort("serial");
      if (/^hwasun:/i.test(query)) { setStatus("all"); setNeedsInfo(false); setSort("serial"); }
      if (query === search && !offset) onRefresh();
    }
    setSearch(query); setOffset(0);
  }
  function showRecommendations() {
    initialRank.current = false;
    resetDesk(); setInput(""); setSearch(""); setNeedsInfo(false); setStatus("all"); setOffset(0);
    setSort("recommendations");
  }
  function clearConditions() {
    resetDesk(); setInput(""); setSearch(""); setOffset(0);
    setStatus(labels ? "verified" : "all");
    setNeedsInfo(false);
    searchBox.current?.focus();
  }
  const filtered = !!search || needsInfo || status !== (labels ? "verified" : "all");
  const resultsHeading = <h3 id={resultsHeadingId} aria-live="polite">
    검색 결과 <strong>{list ? list.total.toLocaleString("ko-KR") : "—"}권</strong>
  </h3>;
  if (checking) return <p role="status">도서대장 접근 권한을 확인하고 있습니다.</p>;
  return <section className={desk ? "lb-catalog lb-scan-desk" : "lb-catalog"} aria-label={labels ? "도서 QR 라벨" : "도서대장"}>
    <div className={reference || labels ? "lb-section-head" : "lb-visually-hidden"}><div><h2 ref={heading} tabIndex={-1}>{reference ? "운영 도서대장" : labels ? "도서 QR 라벨" : "도서대장"}</h2>
      {(inspectionProjectId || reference || labels) && <p>{inspectionProjectId ? "책에 붙인 QR을 스캔해 실물을 확인하세요. QR이 없는 책은 목록에서 선택해 라벨을 받을 수 있습니다." :
        reference ? "책을 선택하면 서지 정보와 현재 대여 상태를 확인할 수 있습니다." :
        "선택한 실물 도서의 QR만 출력합니다. 인쇄 설정에서 실제 크기 100%를 선택하세요."}</p>}
    </div>{inspectionProjectId && <button type="button" className="lb-primary" onClick={openInspector}>QR 실물 검수</button>}
    </div>
    <div className="lb-find">
      {desk && <strong className="lb-desk-brand"><LibraryIcon name="scan" />도서 찾기</strong>}
      <form className="lb-searchbar" role="search" aria-label="도서 찾기" onSubmit={submittedSearch}>
        <label className="lb-field">
          <span className="lb-visually-hidden">도서 찾기</span>
          <span className="lb-search-hint" aria-hidden="true">도서명·저자·번호</span>
          <LibraryIcon name="search" />
          <input ref={searchBox} type="search" maxLength={160} placeholder={desk ? "도서명, 저자, 번호, ISBN 또는 QR 스캔" : "도서명, 저자, 도서 번호, ISBN, 바코드"} value={input}
            onKeyDown={e => {
              if (!desk || e.nativeEvent.isComposing || !activeBook) return;
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault(); moveBook(e.key === "ArrowUp" ? -1 : 1);
              }
            }} onChange={e => {
            setInput(e.target.value); if (!e.target.value) { resetDesk(); setSearch(""); setOffset(0); }
          }} />
        </label>
        <button className="lb-primary" type="submit">검색</button>
        <button type="button" className="lb-refresh" aria-label="새로고침" title="새로고침" onClick={() => void refreshCatalog()}><LibraryIcon name="refresh" /></button>
      </form>
      {!reference && !labels && canWrite && <button type="button" className="lb-register" aria-label="새 도서 간단 등록" onClick={() => setTarget({book:null})}>
        <LibraryIcon name="add" />도서 등록
      </button>}
    </div>
    {!labels && <section className="lb-catalog-controls" aria-label="도서 상태 및 정렬">
      <div className={`lb-filters${reference ? "" : " lb-filters-operations"}`} role="group" aria-label="도서 상태">
        {desk && <button className="lb-recommended" type="button" aria-pressed={recommended} onClick={showRecommendations}
          title="별 두 개 추천도서, 권장도서와 독자가 추천한 책, 다른 도서 순입니다. 같은 그룹에서는 대여 횟수가 많은 책부터 표시합니다.">
          <span>추천 도서</span><strong>{rankCount?.refresh === refresh ? rankCount.total.toLocaleString("ko-KR") : "—"}<small>권</small></strong>
        </button>}
        {filters.map(([value,label]) => {
          if (reference && (value === "recheck" || value === "location-needed")) return null;
          const count = list?.counts[value === "location-needed" ? "locationNeeded" : value];
          return <button key={value} type="button" aria-pressed={!recommended && status === value}
            onClick={() => { resetDesk(); if (recommended) setSort("serial"); setStatus(value); setOffset(0); }}>
            <span>{label}</span><strong>{count?.toLocaleString("ko-KR") ?? "—"}<small>권</small></strong>
          </button>;
        })}
      </div>
      <div className="lb-catalog-control-head">
        {resultsHeading}
        {filtered && <button type="button" className="lb-clear" onClick={clearConditions}><LibraryIcon name="clear" />조건 초기화</button>}
        <div className="lb-catalog-options">
          <button type="button" aria-label="정보 추가 필요" aria-pressed={needsInfo} title="저자 또는 출판사가 비어 있는 도서"
            className="lb-info-filter" onClick={() => { resetDesk(); if (recommended) setSort("serial"); setNeedsInfo(!needsInfo); setOffset(0); }}>
            <span>정보 추가 필요</span><strong>{list?.counts.needsInfo?.toLocaleString("ko-KR") ?? "—"}권</strong>
          </button>
          <label><LibraryIcon name="sort" /><select aria-label="도서 정렬" value={sort} onChange={e => {
            const value = e.target.value;
            if (desk && value === "recommendations") return showRecommendations();
            resetDesk(); setSort(value === "loans" || value === "status" ? value : "serial"); setOffset(0);
          }}>
            {desk && <option value="recommendations">추천순</option>}
            <option value="serial">도서 번호순</option><option value="status">상태순</option>
            {desk && <option value="loans">대여 횟수순</option>}
          </select></label>
        </div>
      </div>
    </section>}
    {labels && selected.size > 0 && <section className="lb-label-proof" aria-label="실제 도서 인쇄 대조">
      <h3>실제 도서 인쇄 대조</h3>
      <ul>{Array.from(selected.values()).sort(compareLibraryBookNumbers).map(book => <li key={book.id}>
        <LabelSummary book={book} />
        <button type="button" aria-expanded={labelProof?.id === book.id}
          onClick={() => {
            if (labelProof?.id === book.id) clearLabelProof();
            else void inspectLabel(book);
          }}>연결 QR 확인</button>
        {labelProof?.id === book.id && (labelProof.url
          ? <img src={labelProof.url} alt={`도서 번호 ${libraryBookNumber(book)}에 연결된 실제 도서 QR`} width={178} height={178} />
          : <span role="status">QR 준비 중…</span>)}
      </li>)}</ul>
    </section>}
    {labels && <div className="lb-print-actions"><strong>라벨 선택 {selected.size}권</strong>
      <button type="button" disabled={!selected.size || printing} onClick={() => { setSelected(new Map()); clearLabelProof(); }}>선택 해제</button>
      <button type="button" className="lb-primary" disabled={!selected.size || printing} onClick={() => void print()}>{printing ? "PDF 준비 중…" : "QR 라벨 PDF 받기"}</button>
    </div>}
    {feedback && <StatusToast message={feedback} />}
    {error && <p role="alert" className="lb-error">{error}</p>}
    {!list && !error && <p role="status" className="lb-empty">도서대장을 불러오는 중입니다.</p>}
    {list && <section ref={results} className="lb-results" aria-labelledby={resultsHeadingId} data-reference={reference} data-labels={labels}>
      {labels && <div className="lb-list-head">{resultsHeading}
        {books.length > 0 && <label className="lb-batch"><input type="checkbox" checked={allPicked} disabled={printing} onChange={e => changeSelected(books,e.target.checked)} />이 페이지 모두 선택</label>}
      </div>}
      {!desk && books.length > 0 && <div className="lb-columns" aria-hidden="true">
        {labels && <span />}<span>도서 번호</span><span>도서 정보</span>{!reference && <span>보관 위치</span>}<span>상태</span>
      </div>}
      {books.length === 0 ? <p className="lb-empty">{labels && !search ? "라벨을 출력할 도서가 없습니다. 도서대장에서 먼저 실물을 확인하세요." : "조건에 맞는 도서가 없습니다."}</p> :
        <ul className="lb-books">{books.map((book, position) => {
          const number = libraryBookNumber(book);
          const details = [book.author, book.publisher, !reference && book.isbn && `ISBN ${book.isbn}`].filter(Boolean).join(" · ");
          const description = [
            book.quick && "간단 등록, 정보 추가 필요", details,
            !reference && (book.storageLocation ? `위치 ${book.storageLocation}` : "위치 확인 필요"),
            book.recheckReason && "재확인 필요", inspectionProjectId && book.verified && "실물 확인", libraryBookStatus(book),
          ].filter(Boolean).join(", ");
          if (desk) return <ScanDeskRow divider={recommended && offset + position === Math.max(offset, list.counts.recommended ?? 0)}
            key={book.id} book={book} description={description} active={book.id === activeBook.id}
            onSelect={() => {
              setActiveId(book.id);
              const detail = results.current?.querySelector(".lb-desk-detail");
              if (detail && detail.clientWidth >= (results.current?.clientWidth ?? Infinity) - 4)
                detail.scrollIntoView({ block: "nearest" });
            }} onOpen={() => setTarget({ book })} />;
          const text = <><span className="lb-serial"><span>도서 번호 </span>{number}</span><span className="lb-book-info">
            <strong>{book.title} {book.quick && <QuickMark />}</strong>{details && <span>{details}</span>}
            {!reference && book.recheckReason && <span>재확인 · {libraryRecheckReasons[book.recheckReason]}
              {libraryBookStatus(book) !== "대여 가능" && ` · ${libraryBookStatus(book)}`}</span>}
          </span>
          {!reference && <span className="lb-location">{book.storageLocation
            ? <><span className="lb-visually-hidden">위치 </span>{book.storageLocation}</>
            : "위치 확인 필요"}</span>}
          <Status book={book} inspection={!!inspectionProjectId} /></>;
          return <li key={book.id}>{labels ? <label className="lb-book-row lb-selectable">
            <input type="checkbox" aria-label={`도서 번호 ${number} ${book.title} 라벨 선택`} aria-description={description}
              checked={selected.has(book.id)} disabled={!book.verified || printing} onChange={e => changeSelected([book],e.target.checked)} />{text}
          </label> : <button type="button" className="lb-book-row" aria-label={`도서 번호 ${number} ${book.title}`}
            aria-description={description} onClick={() => setTarget({ book })}>{text}</button>}</li>;
        })}</ul>}
      {desk && activeBook && <ScanDeskDetail api={api} book={activeBook} projectId={projectId} canWrite={canWrite} canBorrow={canBorrow}
        index={offset + currentIndex} total={list.total} advance={advance} onAdvance={setAdvance} onMove={moveBook}
        onDetails={() => setTarget({ book: activeBook })} onAction={() => setTransaction(activeBook)}
        onReviews={() => setReviewBook(activeBook)} onRefresh={onRefresh} />}
      {list.total > pageSize && <BookPages page={Math.floor(offset / pageSize) + 1} total={Math.ceil(list.total / pageSize)} navRef={pager}
        onChange={(page, focus) => { resetDesk(); pageFocus.current = focus; setOffset((page - 1) * pageSize); }} />}
    </section>}
    {desk && reviewBook && <BookDialog title="책 소개·후기" close={() => setReviewBook(null)} busy={false} dirty={false}>
      <BookReviews api={api} book={reviewBook} />
    </BookDialog>}
    {transaction && desk && canWrite && (transaction.loaned || canBorrow) &&
      <BookDialog title={transaction.loaned ? "도서 반납" : "도서 대여"} close={() => setTransaction(null)} busy={savingTransaction} dirty={reviewDirty && "작성한 후기와 추천을 저장하지 않고 닫을까요?"}>
        <LibraryCirculation api={api} projectId={projectId} userId={userId} canWrite={canWrite} canBorrow={canBorrow}
          selectedBookId={transaction.loaned ? undefined : transaction.id}
          deskReturn={transaction.loaned ? { id: transaction.id, number: libraryBookNumber(transaction) } : undefined}
          onSaving={setSavingTransaction} onReviewDirty={setReviewDirty} onChange={onRefresh} onDeskCompleted={completed} />
      </BookDialog>}
    {target && reference && target.book && <ReferenceBook key={target.book.id} api={api} id={target.book.id} inspectionProjectId={inspectionProjectId} close={() => setTarget(null)} />}
    {target && !reference && (canWrite && target.book && !target.book.verified && !target.edit ?
      <ShelfCheck api={api} first={target.book} onEdit={book => setTarget({ book, edit: true })} onClose={() => { setTarget(null); onRefresh(); }} /> :
      <BookEditor key={(target.book?.id ?? "new") + canWrite} api={api} book={target.book} canWrite={canWrite} canDelete={canDelete} edit={target.edit}
        circulation={canBorrow ? { projectId, userId, onChange: onRefresh } : null}
        onClose={stale => { setTarget(null); if (stale || target.edit) onRefresh(); }}
        onDeleted={book => {
          focusAfterDeletion.current = true;
          setList(null); setTarget(null);
          setFeedback(`도서 번호 ${libraryBookNumber(book)} ‘${book.title}’을 도서대장에서 삭제했습니다.`);
          onRefresh();
        }}
        onSaved={(message, copy) => {setTarget(copy ? { book: copy } : null); setFeedback(message); onRefresh();}} />)}
  </section>;
}

function LibrarySession({ api, client, projectId, userId, active, onReadDenied, canWrite, canDelete, canBorrow, canReport }: WorkspaceProps & { api: LibraryApi }) {
  const [stage, setStage] = useState<Stage>("ledger");
  const [preview, setPreview] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh(value => value + 1);
  return <>
    <nav className="lb-stages" aria-label="도서 업무">{stages.map(([value,name]) =>
      <button type="button" key={value} aria-current={stage === value ? "page" : undefined} onClick={() => setStage(value)}><LibraryIcon name={value} />{name}</button>)}
      {canReport && (ReaderReport
        ? <button type="button" aria-current={stage === "report" ? "page" : undefined} onClick={() => setStage("report")}>
          <LibraryIcon name="report" />대여 분석</button>
        : <button type="button" disabled className="lb-report-pending" aria-label="대여 분석 준비중">
          <span>대여 분석</span><small>준비중</small>
        </button>)}
    </nav>
    {stage === "labels" && <div className="lb-proof-switch" role="group" aria-label="QR 라벨 작업">
      <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>도서 선택</button>
      <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>양식 미리보기</button>
    </div>}
    {stage === "report" && canReport && ReaderReport ?
      <Suspense fallback={<p role="status">대여 분석을 불러오고 있습니다.</p>}>
        <ReaderReport client={client} projectId={projectId} userId={userId} active={active}
          onDenied={() => { setStage("ledger"); onReadDenied(); }} />
      </Suspense> :
      stage === "audit" ? <LibraryShelfAudit api={api} client={client} projectId={projectId} userId={userId} active={active} onReadDenied={onReadDenied} canWrite={canWrite} /> :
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
  return <div className="library-workspace"><header className="lb-page-head">
    <div className="lb-masthead"><LibraryIcon name="ledger" /><h1>도서관리</h1></div>
  </header>
    {props.scopedTester ? <ScopedLibrary {...props} /> : <ProjectLibrary {...props} />}
  </div>;
}

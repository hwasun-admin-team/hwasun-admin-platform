import { useCallback, useEffect, useId, useRef, useState } from "react";
import { StatusToast } from "./status-toast-view";
import { seoulToday } from "./directory-presentation";
import { LibraryError, libraryBookNumber, libraryBookStatus, parseLibraryBookNumber } from "./library-api";
import type { BookSelection, LibraryApi, LibraryBorrower, LibraryCommand, LibraryHistory } from "./library-api";
import { LibraryRentalReceiptButton } from "./library-rental-receipt";
import { parseInventoryQR } from "./smart-inventory-model";
import { LibraryScanner, parseLibraryQR } from "./library-field";
import { receiptStoragePrefix, firstPendingReceipt, forgetPendingReceipt, rememberPendingReceipt } from "./pending-receipt-storage";
import "./library-return-review.css";

type Props = {
  api: LibraryApi; projectId: string; userId: string; canWrite: boolean; canBorrow: boolean; onChange: () => void;
  selectedBookId?: string; historyOnly?: boolean; onSaving?: (saving: boolean) => void;
  onReviewDirty?: (dirty: boolean) => void;
  deskReturn?: { id: string; number: string }; onDeskCompleted?: (message: string) => void;
};
type Detail = Awaited<ReturnType<LibraryApi["book"]>>;
type BookMatches = Awaited<ReturnType<LibraryApi["searchBooks"]>> & { offset: number };
type Roster = Awaited<ReturnType<LibraryApi["borrowers"]>>;
type Choice = { borrower: LibraryBorrower; token?: string };
type Recovery = { id: string; status: "pending" | "missing" | "unavailable" };
const pageSize = 12;
const reviewLimit = 200;
const emptyReturnDraft = { bookId: "", loanId: "", review: "", recommend: false };
const currentLoan = (detail: Detail) => detail.history.find(row => row.returnedAt === null && !row.cancelled);
const timeFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Seoul" });
const dateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });
const displayDate = (value: string) => dateFormat.format(new Date(value));
const rentalName = (loan: LibraryHistory) => loan.rentalKind === "manual" ? "임의대여" :
  loan.rentalKind === "qr" ? "QR 대여" : "";
const message = (error: unknown) => error instanceof Error ? error.message : "연결을 확인하고 다시 시도하세요.";

function BorrowerSearch({ api, disabled, chosen, onSelect }: {
  api: LibraryApi; disabled: boolean; chosen: LibraryBorrower | null; onSelect: (borrower: LibraryBorrower | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<Roster | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void api.borrowers(search.trim(), offset, pageSize).then(rows => { if (live) setData(rows); }, reason => { if (live) setError(message(reason)); });
    }, search.trim() ? 180 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [api, search, offset, refresh]);
  function clear() { setData(null); setError(""); onSelect(null); }
  function page(next: number) { clear(); setOffset(next); }
  return <div className="lib-field-roster">
    <label>이름·기관번호 검색<input type="search" autoComplete="off" maxLength={100} value={search} disabled={disabled}
      onChange={e => { clear(); setOffset(0); setSearch(e.target.value); }} /></label>
    {error ? <div role="alert"><p>{error}</p><button type="button" onClick={() => { setError(""); setRefresh(r => r + 1); }}>명부 다시 조회</button></div> :
      data ? <>
        {!!data.borrowers.length && <fieldset className="lib-field-options" disabled={disabled}><legend>대여자 한 명 선택</legend>
          {data.borrowers.map(person => <label key={person.id}><input type="radio" name="library-circulation-borrower" value={person.id}
            checked={chosen?.id === person.id} onChange={() => onSelect(person)} /><span>{person.name}</span><small>{person.institutionNumber}</small></label>)}
        </fieldset>}
        {data.total > pageSize && <div className="lib-field-paging"><button type="button" disabled={disabled || offset === 0} onClick={() => page(offset-pageSize)}>이전 명부</button>
          <span>{offset+1}–{Math.min(offset+pageSize, data.total)} / {data.total}명</span>
          <button type="button" disabled={disabled || offset+pageSize >= data.total} onClick={() => page(offset+pageSize)}>다음 명부</button></div>}
        {!data.borrowers.length && <p role="status">선택할 대여자가 없습니다.</p>}
      </> : <p role="status">명부를 조회하고 있습니다.</p>}
  </div>;
}

export function LibraryCirculation(props: Props) {
  const deskReturn = props.selectedBookId ? undefined : props.deskReturn;
  const target = deskReturn ? `return/${deskReturn.id}/${deskReturn.number}` : props.selectedBookId ?? "qr";
  return <CirculationPanel key={`${props.projectId}/${props.userId}/${props.canWrite}/${props.canBorrow}/${target}`}
    {...props} deskReturn={deskReturn} />;
}

function CirculationPanel({ api, projectId, userId, canWrite, canBorrow, onChange, selectedBookId, historyOnly, onSaving, deskReturn, onDeskCompleted, onReviewDirty }: Props) {
  const returnId = deskReturn?.id;
  const returnNumber = deskReturn?.number;
  const epoch = useRef(0);
  const saving = useRef(false);
  const intent = useRef<{ signature: string; id: string } | null>(null);
  const storagePrefix = useRef<string | null>(null);
  const [recoveryReady, setRecoveryReady] = useState(!canWrite);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [recovered, setRecovered] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [method, setMethod] = useState<"roster" | "qr">("roster");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const [bookQuery, setBookQuery] = useState("");
  const [matches, setMatches] = useState<BookMatches | null>(null);
  const [bookSelection, setBookSelection] = useState<BookSelection>(selectedBookId ? "ledger" : "qr");
  const [correctionReason, setCorrectionReason] = useState("");
  const [approver, setApprover] = useState("");
  const reviewId = useId();
  const [returnDraft, setReturnDraft] = useState(emptyReturnDraft);
  const reviewDirty = !!returnDraft.review.trim() || returnDraft.recommend;
  useEffect(() => {
    onReviewDirty?.(reviewDirty);
    return () => onReviewDirty?.(false);
  }, [onReviewDirty, reviewDirty]);
  useEffect(() => {
    if (!canWrite) return;
    let active = true;
    function update() {
      if (!active || saving.current || intent.current) return;
      const prior = firstPendingReceipt(storagePrefix.current);
      setRecovery(current => prior ? current?.id === prior ? current : { id: prior, status: "pending" } : null);
    }
    function onStorage(event: StorageEvent) {
      if (event.key === null || storagePrefix.current && event.key.startsWith(storagePrefix.current)) update();
    }
    void receiptStoragePrefix("circulation", { projectId, userId }).then(prefix => {
      if (!active) return;
      storagePrefix.current = prefix;
      update();
      setRecoveryReady(true);
    });
    window.addEventListener("storage", onStorage);
    return () => { active = false; window.removeEventListener("storage", onStorage); };
  }, [canWrite, projectId, userId]);

  const localRetry = !!recovery && intent.current?.id === recovery.id;
  const entryLocked = busy || !recoveryReady || localRetry;
  const newWriteLocked = busy || !recoveryReady || (!!recovery && !localRetry);
  const manual = bookSelection !== "qr" || method === "roster";

  const readBook = useCallback(async (identifier: string, selection: BookSelection, lookup: "id" | "number" = "id", expectedBookId?: string,
    keepBorrowerMethod = false) => {
    if (saving.current) return false;
    const turn = ++epoch.current;
    setDetail(null); setMatches(null); setChoice(null); setDone(""); setError(""); setBusy(true); intent.current = null;
    setCorrectionReason(""); setApprover(""); setBookSelection(selection);
    try {
      const result = lookup === "number" ? await api.bySerial(identifier) : await api.book(identifier);
      if (epoch.current !== turn) return false;
      if ((expectedBookId !== undefined && result.book.id !== expectedBookId) ||
          (returnId !== undefined && libraryBookNumber(result.book) !== parseLibraryBookNumber(identifier)))
        throw new LibraryError("conflict", "도서 번호가 변경되었습니다. 다시 검색해 책을 선택해 주세요.");
      if (returnId !== undefined) {
        if (!result.book.loaned) throw new LibraryError("conflict", "현재 대여 중인 도서가 아닙니다. 반납 기록을 확인해 주세요.");
        if (!result.book.verified) throw new LibraryError("conflict", "도서대장에서 먼저 실물을 확인하세요.");
      }
      if (!keepBorrowerMethod) {
        const offerBorrowerQr = selection === "qr" && canWrite && canBorrow && result.book.verified && !result.book.loaned;
        setMethod(offerBorrowerQr ? "qr" : "roster");
      }
      // A retry may re-read the same copy. Never reuse a review for another loan.
      const loanId = currentLoan(result)?.id ?? "";
      setReturnDraft(draft => !result.book.loaned ? emptyReturnDraft :
        draft.bookId === result.book.id && draft.loanId === loanId ? draft :
          { ...emptyReturnDraft, bookId: result.book.id, loanId });
      setDetail(result);
      return true;
    } catch (reason) {
      if (epoch.current === turn) setError(message(reason));
      return false;
    } finally { if (epoch.current === turn) setBusy(false); }
  }, [api, canBorrow, canWrite, returnId]);
  useEffect(() => {
    if (selectedBookId) void readBook(selectedBookId, "ledger");
    else if (returnNumber !== undefined) void readBook(returnNumber, "serial", "number", returnId);
    return () => { ++epoch.current; };
  }, [readBook, selectedBookId, returnNumber, returnId]);
  async function findBooks(offset: number) {
    const query = bookQuery.trim();
    if (!query || entryLocked || saving.current) return;
    const turn = ++epoch.current;
    setBusy(true); setDetail(null); setChoice(null); setDone(""); setError(""); setMatches(null);
    setApprover(""); setCorrectionReason(""); intent.current = null;
    try {
      const result = await api.searchBooks(query, offset, pageSize);
      if (epoch.current !== turn) return;
      const exact = parseLibraryBookNumber(query);
      if (result.total === 1 && result.books[0] && libraryBookNumber(result.books[0]) === exact) {
        await readBook(exact, "serial", "number", result.books[0].id);
      } else {
        setMatches({ ...result, offset });
      }
    } catch (reason) {
      if (epoch.current === turn) setError(message(reason));
    } finally {
      if (epoch.current === turn) setBusy(false);
    }
  }
  async function scanBook(raw: string) {
    if (saving.current || entryLocked) return false;
    let id: string;
    try { id = parseLibraryQR(raw, projectId); }
    catch (reason) {
      ++epoch.current; setDetail(null); setMatches(null); setChoice(null); setDone(""); setBusy(false); setError(message(reason)); return false;
    }
    const repeated = detail?.book.id === id && bookSelection === "qr";
    const read = await readBook(id, "qr");
    return read && !repeated;
  }
  function pickMethod(next: typeof method) {
    if (entryLocked || saving.current || method === next) return;
    setMethod(next); setChoice(null); setApprover(""); setError(""); intent.current = null;
  }
  async function scanBorrower(raw: string) {
    if (saving.current || entryLocked || !canBorrow) return false;
    const turn = ++epoch.current;
    setChoice(null); setApprover(""); setBusy(true); setError(""); intent.current = null;
    try {
      const token = parseInventoryQR(raw, projectId, "recipient").value;
      const borrower = await api.resolveRecipient(token);
      if (epoch.current !== turn) return false;
      setChoice({ borrower, token });
      return choice?.token !== token;
    } catch (reason) {
      if (epoch.current === turn) setError(message(reason));
      return false;
    } finally { if (epoch.current === turn) setBusy(false); }
  }
  async function commit() {
    if (saving.current || newWriteLocked || done || historyOnly || !detail?.book.verified || !canWrite) return;
    const { book } = detail;
    if (deskReturn && (!book.loaned || bookSelection !== "serial" || book.id !== deskReturn.id ||
        libraryBookNumber(book) !== parseLibraryBookNumber(deskReturn.number))) return;
    let command: LibraryCommand;
    if (book.loaned) {
      if (selectedBookId) return;
      const review = returnDraft.review.trim();
      command = { op: "return", id: book.id, revision: book.revision, bookSelection: bookSelection === "serial" ? "serial" : "qr",
        ...(review ? { review } : {}), ...(returnDraft.recommend ? { recommend: true } : {}) };
    } else {
      if (!canBorrow || !choice || (manual && !approver.trim())) return;
      command = { op: "loan", id: book.id, revision: book.revision, bookSelection,
        ...(manual ? { approverName: approver.trim() } : {}),
        ...(choice.token ? { recipientToken: choice.token } : { borrowerId: choice.borrower.id }) };
    }
    const recorded = book.loaned ? "반납을" : manual ? "임의대여를" : "대여를";
    await save(command, `도서 번호 ${libraryBookNumber(book)} 『${book.title}』 ${recorded} 기록했습니다.`);
  }
  function finishRecovery(requestId: string) {
    forgetPendingReceipt(storagePrefix.current, requestId);
    intent.current = null;
    const next = firstPendingReceipt(storagePrefix.current);
    setRecovery(next ? { id: next, status: "pending" } : null);
  }

  async function save(command: LibraryCommand, completed: string) {
    if (saving.current || newWriteLocked || !canWrite || !detail) return;
    if (navigator.onLine === false) { setError("연결이 끊겼습니다. 요청을 보내지 않았습니다."); return; }
    const { book } = detail;
    const signature = JSON.stringify(command);
    if (localRetry && intent.current?.signature !== signature) return;
    const prior = firstPendingReceipt(storagePrefix.current, intent.current?.id);
    if (prior) { setRecovery({ id: prior, status: "pending" }); return; }
    const attempt = intent.current ?? { signature, id: crypto.randomUUID() };
    intent.current = attempt;
    const durable = rememberPendingReceipt(storagePrefix.current, attempt.id);
    const turn = ++epoch.current;
    const completeDesk = command.op === "loan" || command.op === "return" ? onDeskCompleted : undefined;
    saving.current = true; setBusy(true); setError(""); setRecovered(""); onSaving?.(true);
    try {
      try {
        const receipt = await api.command(command, attempt.id);
        if (receipt.id !== book.id) throw new LibraryError("unavailable", "저장 응답에서 대상 도서를 확인하지 못했습니다.");
      } catch (reason) {
        if (epoch.current !== turn) return;
        setError(message(reason));
        if (reason instanceof LibraryError && (reason.code === "invalid" || reason.code === "conflict")) {
          finishRecovery(attempt.id);
          if (deskReturn && reason.code === "conflict") setDetail(null);
        } else {
          setRecovery({ id: attempt.id, status: "pending" });
          if (!durable) setRecovered("브라우저 저장소를 사용할 수 없습니다. 현재 창에서 같은 요청의 결과를 확인하세요.");
        }
        return;
      }
      if (epoch.current !== turn) return;
      finishRecovery(attempt.id);
      setDone(completed); setChoice(null); setApprover(""); setCorrectionReason("");
      setReturnDraft(emptyReturnDraft);
      setDetail(null); onChange();
      if (!completeDesk) {
        const latest = await api.book(book.id);
        if (epoch.current === turn) setDetail(latest);
      }
    } catch {
      if (epoch.current === turn) setError("저장은 확인했습니다. 최신 도서 상태를 다시 조회해 주세요.");
    }
    finally {
      saving.current = false;
      if (epoch.current === turn) { setBusy(false); onSaving?.(false); }
    }
    if (epoch.current === turn) completeDesk?.(completed);
  }
  async function verifyRecovery() {
    if (!recovery || saving.current || busy || !canWrite) return;
    const { id } = recovery;
    const turn = ++epoch.current;
    saving.current = true; setBusy(true); onSaving?.(true);
    try {
      const receipt = await api.circulationReceipt(id);
      if (epoch.current !== turn) return;
      if (!receipt) { setRecovery({ id, status: "missing" }); return; }
      finishRecovery(id);
      setError(""); setChoice(null); setApprover(""); setCorrectionReason("");
      const type = { loan: "대여", return: "반납", renew: "반납 기한 연장", correct_loan: "정정", correct_return: "정정" }[receipt.operation];
      setRecovered(`이전 ${type} 요청이 공동 원장에 저장됐습니다.`);
      onChange();
      const viewing = detail?.book.id ?? selectedBookId ?? returnId;
      if (viewing === receipt.id || !viewing) {
        setReturnDraft(emptyReturnDraft);
        setDetail(null);
        const latest = await api.book(receipt.id).catch(() => null);
        if (epoch.current !== turn) return;
        setDetail(latest);
        setDone(latest ? `도서 번호 ${libraryBookNumber(latest.book)} 『${latest.book.title}』의 ${type} 기록을 확인했습니다.` : "처리 기록을 확인했습니다. 도서는 다시 조회해 주세요.");
      }
    } catch {
      if (epoch.current === turn) setRecovery({ id, status: "unavailable" });
    } finally {
      saving.current = false;
      if (epoch.current === turn) { setBusy(false); onSaving?.(false); }
    }
  }
  const book = detail?.book;
  const currentBookId = book?.id ?? selectedBookId;
  const activeLoan = detail && currentLoan(detail);
  const dueDate = activeLoan?.dueDate;
  const today = dueDate ? seoulToday() : "";
  const overdue = !!dueDate && dueDate < today;
  const dueToday = !!dueDate && dueDate === today;
  const latest = detail?.history[0];
  const correction = latest && !latest.cancelled ? latest.returnedAt === null ? "correct_loan" : "correct_return" : null;
  const loanBlocked = book?.condition === "missing" || book?.condition === "damaged";
  const selectionName: Record<BookSelection, string> = { ledger: "목록에서 직접 선택", qr: "도서 QR 스캔", serial: "도서 번호로 조회" };
  return <section className="lib-circulation" aria-label="도서 대여·반납">
    {recovery && <section className="lib-circ-alert" aria-label="이전 도서 처리 결과">
      <h3>이전 요청의 저장 결과를 확인해 주세요</h3>
      <p role="status">{recovery.status === "missing"
        ? "현재 원장에 일치하는 처리 기록이 없습니다. 도서와 처리 이력을 대조해 주세요."
        : recovery.status === "unavailable" ? "원장을 조회하지 못했습니다. 연결 후 이전 요청부터 다시 확인하세요."
          : "이전 대여·반납·연장 또는 정정 요청이 기록됐는지 원장을 조회할 수 있습니다."}</p>
      <button type="button" disabled={busy} onClick={() => void verifyRecovery()}>이전 요청 결과 조회</button>
      {recovery.status === "missing" && <button type="button" disabled={busy} onClick={() => {
        if (!window.confirm("도서 상태와 처리 이력을 대조했습니까? 확인을 마치면 새 요청을 시작합니다.")) return;
        finishRecovery(recovery.id); setError(""); setRecovered("");
      }}>처리 이력과 실물 대조 완료</button>}
    </section>}
    {recovered && <p className="lib-circ-choice" role="status">{recovered}</p>}
    {!selectedBookId && !deskReturn && <div className="lib-circ-card lib-circ-lookup"><h3>도서 QR 스캔</h3>
      <LibraryScanner label="도서 QR" disabled={entryLocked} onScan={scanBook} />
      <form className="lib-field-input-row" onSubmit={event => { event.preventDefault(); void findBooks(0); }}>
        <label className="lb-field">도서 번호·도서명·초성<input type="text" value={bookQuery} maxLength={300} placeholder="예: 139-1, 장보고, ㅈㅂㄱ"
          disabled={entryLocked} onChange={event => {
            setBookQuery(event.target.value); setMatches(null); setDetail(null); setChoice(null); setDone(""); setError("");
            setReturnDraft(emptyReturnDraft);
          }} /></label>
        <button type="submit" disabled={!bookQuery.trim() || entryLocked}>도서 조회</button>
      </form>
      {matches && <section className="lib-circ-book-results" aria-label="도서 검색 결과">
        <p role="status">{matches.total ? `검색 결과 ${matches.total}권` : "검색 결과가 없습니다."}</p>
        {matches.books.map(item => <button key={item.id} type="button" disabled={entryLocked}
          onClick={() => void readBook(libraryBookNumber(item), "serial", "number", item.id)}>
          <strong>도서 번호 {libraryBookNumber(item)} · {item.title}</strong>
          <span>{[item.author, item.publisher, libraryBookStatus(item)].filter(Boolean).join(" · ")}</span>
        </button>)}
        {matches.total > pageSize && <div className="lib-field-paging">
          <button type="button" disabled={entryLocked || matches.offset === 0} onClick={() => void findBooks(matches.offset-pageSize)}>이전 검색 결과</button>
          <span>{matches.offset+1}–{Math.min(matches.offset+pageSize,matches.total)} / {matches.total}권</span>
          <button type="button" disabled={entryLocked || matches.offset+pageSize >= matches.total} onClick={() => void findBooks(matches.offset+pageSize)}>다음 검색 결과</button>
        </div>}
      </section>}
    </div>}
    {(selectedBookId || deskReturn) && busy && !book && !done && <p role="status">도서 상태를 확인하고 있습니다.</p>}
    {done && <StatusToast className="lib-circ-success" message={done} />}
    {error && <div role="alert" className="lib-circ-alert"><p>{error}</p>
      {!deskReturn && currentBookId && !entryLocked && <button type="button"
        onClick={() => void readBook(currentBookId, bookSelection, "id", undefined, true)}>현재 상태 다시 확인</button>}</div>}
    {deskReturn && !entryLocked && !done && (error || !book) && <button type="button"
      onClick={() => void readBook(deskReturn.number, "serial", "number", deskReturn.id)}>현재 상태 다시 확인</button>}
    {book && <div className="lib-circ-card lib-circ-record">
      <div className="lib-circ-heading"><div><span>도서 번호 {libraryBookNumber(book)}</span><h3>{book.title}</h3></div>
        <strong className={"lib-circ-status lb-status " + (book.loaned ? "lb-loaned" : loanBlocked || !book.verified ? "lb-unverified" : "lb-available")}>
          {libraryBookStatus(book)}</strong></div>
      {book.loaned && activeLoan && <>
        <dl className="lib-circ-current">
          {activeLoan.borrowerName && <div><dt>대여자</dt><dd>{activeLoan.borrowerName}</dd></div>}
          <div><dt>대여 일시</dt><dd>{timeFormat.format(new Date(activeLoan.loanedAt))}</dd></div>
          {dueDate && <div><dt>반납 기한</dt><dd><time dateTime={dueDate}>{displayDate(dueDate)}</time>
            {(dueToday || overdue) && <strong className="lib-circ-due-status" data-overdue={overdue}>
              {overdue ? "반납 기한 경과" : "오늘 반납"}
            </strong>}
          </dd></div>}
          {activeLoan.rentalKind && <div><dt>대여 구분</dt><dd>{rentalName(activeLoan)}</dd></div>}
          {activeLoan.approverName && <div><dt>승인자</dt><dd>{activeLoan.approverName}</dd></div>}
          {activeLoan.extendedAt && <div><dt>7일 연장 완료</dt><dd>{displayDate(activeLoan.extendedAt)}{activeLoan.extendedByName && ` · ${activeLoan.extendedByName}`}</dd></div>}
          {activeLoan.bookSelection && <div><dt>도서 선택 방식</dt><dd>{selectionName[activeLoan.bookSelection]}</dd></div>}
        </dl>
        {!deskReturn && canBorrow && activeLoan.dueDate && <div className="lb-form-actions">
          {activeLoan.borrowerName && <LibraryRentalReceiptButton disabled={busy || !!recovery} receipt={{
            bookNumber: libraryBookNumber(book), bookTitle: book.title, borrowerName: activeLoan.borrowerName, rentedAt: activeLoan.loanedAt,
            dueOn: activeLoan.dueDate, extendedOn: activeLoan.extendedAt,
          }} />}
          {canWrite && !activeLoan.extendedAt && <button type="button" disabled={newWriteLocked} onClick={() => void save({
            op: "renew", id: book.id, revision: book.revision, loanId: activeLoan.id,
          }, "반납 기한을 7일 연장했습니다.")}>반납 기한 7일 연장</button>}
        </div>}
      </>}
      {!done && !historyOnly && (!book.verified ? <p>도서대장에서 먼저 실물을 확인하세요.</p> : !canWrite ? <p>대여·반납 기록에는 물품 수정 권한이 필요합니다.</p> :
        book.loaned ? !selectedBookId && <div className="lb-return-review">
          <div className="lb-return-review-head">
            <label htmlFor={reviewId}>한 줄 서평 (선택)</label>
            <span id={reviewId + "-count"}>{returnDraft.review.length} / {reviewLimit}자</span>
          </div>
          <div className="lb-field">
            <textarea id={reviewId} rows={2} maxLength={reviewLimit} autoComplete="off"
              aria-describedby={`${reviewId}-notice ${reviewId}-count`} disabled={entryLocked || !!recovery}
              value={returnDraft.review} onChange={event => setReturnDraft({ ...returnDraft, review: event.target.value })} />
          </div>
          <p id={reviewId + "-notice"}>후기는 대여자 이름 없이 교육원 안에서 공유됩니다. 이름과 연락처는 적지 마세요.</p>
          <div className="lb-return-review-actions">
            <button type="button" role="switch" aria-checked={returnDraft.recommend} className="lb-switch"
              disabled={entryLocked || !!recovery} onClick={() => setReturnDraft({ ...returnDraft, recommend: !returnDraft.recommend })}>
              <span>이 책을 추천해요</span><i aria-hidden="true">{returnDraft.recommend ? "ON" : "OFF"}</i>
            </button>
            <button type="button" className="lib-field-primary" disabled={newWriteLocked} onClick={() => void commit()}>반납 확정</button>
          </div>
        </div> :
        deskReturn ? null :
        loanBlocked ? <p>분실 의심 또는 훼손으로 대여가 보류된 도서입니다.</p> :
        !canBorrow ? <p>대여자를 선택하려면 교육생 열람 권한이 필요합니다.</p> : <>
          <h4>대여자 선택</h4>
          <div className="lib-field-methods" role="group" aria-label="대여자 확인 방식">
            <button type="button" aria-pressed={method === "roster"} disabled={entryLocked} onClick={() => pickMethod("roster")}>명부에서 선택</button>
            <button type="button" aria-pressed={method === "qr"} disabled={entryLocked} onClick={() => pickMethod("qr")}>대여자 QR로 선택</button></div>
          {method === "roster" ? <BorrowerSearch key={book.id} api={api} disabled={entryLocked} chosen={choice?.borrower ?? null}
            onSelect={borrower => { setChoice(borrower ? { borrower } : null); setApprover(""); setError(""); intent.current = null; }} /> :
            <LibraryScanner label="대여자 QR" disabled={entryLocked} onScan={scanBorrower} />}
          {choice && <p className="lib-circ-choice">대여자 <strong>{choice.borrower.name}</strong> {choice.borrower.institutionNumber}</p>}
          {manual && choice && <label className="lb-field">승인자 이름
            <input value={approver} maxLength={120} required disabled={entryLocked} autoComplete="off"
              onChange={event => { setApprover(event.target.value); setError(""); }} />
          </label>}
          <p>{manual ? "임의대여 · 기본 반납 기한 7일" : "기본 반납 기한 7일"}</p>
          <div className="lb-form-actions">
            <button type="button" className="lib-field-primary" disabled={newWriteLocked || !choice || (manual && !approver.trim())}
              onClick={() => void commit()}>대여 확정</button>
          </div>
        </>)}
      {detail && detail.history.length > 0 && <details className="lib-circ-history"><summary>최근 대여 이력</summary><ul>
        {detail.history.map(row => <li key={row.id}><strong>{row.cancelled ? "대여 정정됨" : row.returnedAt ? "반납 완료" : "대여 중"}</strong>{row.borrowerName && <span>{row.borrowerName}</span>}
          <span>대여 {timeFormat.format(new Date(row.loanedAt))}</span>
          {row.rentalKind && <span>{rentalName(row)}</span>}
          {row.approverName && <span>승인자 {row.approverName}</span>}
          {row.dueDate && <span>반납 기한 {displayDate(row.dueDate)}</span>}
          {row.extendedAt && <span>7일 연장 · {displayDate(row.extendedAt)}{row.extendedByName && ` · ${row.extendedByName}`}</span>}
          {row.bookSelection && <span>{selectionName[row.bookSelection]}</span>}
          {row.returnedAt && !row.cancelled && <span>반납 {timeFormat.format(new Date(row.returnedAt))}{row.returnSelection ? ` · ${selectionName[row.returnSelection]}` : ""}</span>}</li>)}
      </ul></details>}
      {!deskReturn && canWrite && latest && correction && !done && <details className="lib-circ-history">
        <summary>{correction === "correct_loan" ? "잘못된 대여 정정" : "잘못된 반납 정정"}</summary>
        <form onSubmit={event => {
          event.preventDefault();
          if (correctionReason.trim()) void save({ op: correction, id: book.id, revision: book.revision, loanId: latest.id, reason: correctionReason.trim() },
            "정정 사유와 처리 기록을 저장했습니다.");
        }}>
          <label className="lb-field">정정 사유<input value={correctionReason} onChange={event => setCorrectionReason(event.target.value)}
            required maxLength={300} disabled={entryLocked} /></label>
          <button type="submit" disabled={newWriteLocked || !correctionReason.trim()}>정정 확정</button>
        </form>
      </details>}
      {!!detail?.events?.length && <details className="lib-circ-history"><summary>실물 상태·정정 기록</summary><ul>
        {detail.events.map(event => <li key={event.id}>
          <strong>{event.action === "condition" ? "실물 상태 변경" : event.action === "correct_loan" ? "대여 정정" : "반납 정정"}</strong>
          <span>{event.reason}</span><span>{timeFormat.format(new Date(event.when))} · 처리자 {event.actorId}</span>
          {event.priorReturnedAt && <span>기존 반납 시각 {timeFormat.format(new Date(event.priorReturnedAt))}</span>}
        </li>)}
      </ul></details>}
    </div>}
  </section>;
}

import { useCallback, useEffect, useRef, useState } from "react";
import type { LibraryApi, LibraryBorrower, LibraryCommand } from "./library-api";
import { parseInventoryQR } from "./smart-inventory-model";
import { LibraryScanner, parseLibraryQR } from "./library-field";

type Props = {
  api: LibraryApi; projectId: string; canWrite: boolean; canBorrow: boolean; onChange: () => void;
  selectedBookId?: string; historyOnly?: boolean; onSaving?: (saving: boolean) => void;
};
type Detail = Awaited<ReturnType<LibraryApi["book"]>>;
type Roster = Awaited<ReturnType<LibraryApi["borrowers"]>>;
type Choice = { borrower: LibraryBorrower; token?: string };
const pageSize = 12;
const timeFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Seoul" });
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
        {!!data.borrowers.length && <fieldset className="lib-field-options" disabled={disabled}><legend>대출자 한 명 선택</legend>
          {data.borrowers.map(person => <label key={person.id}><input type="radio" name="library-circulation-borrower" value={person.id}
            checked={chosen?.id === person.id} onChange={() => onSelect(person)} /><span>{person.name}</span><small>{person.institutionNumber}</small></label>)}
        </fieldset>}
        {data.total > pageSize && <div className="lib-field-paging"><button type="button" disabled={disabled || offset === 0} onClick={() => page(offset-pageSize)}>이전 명부</button>
          <span>{offset+1}–{Math.min(offset+pageSize, data.total)} / {data.total}명</span>
          <button type="button" disabled={disabled || offset+pageSize >= data.total} onClick={() => page(offset+pageSize)}>다음 명부</button></div>}
        {!data.borrowers.length && <p role="status">선택할 대출자가 없습니다.</p>}
      </> : <p role="status">명부를 조회하고 있습니다.</p>}
  </div>;
}

export function LibraryCirculation(props: Props) {
  return <CirculationPanel key={`${props.projectId}/${props.canWrite}/${props.canBorrow}/${props.selectedBookId ?? "qr"}`} {...props} />;
}

function CirculationPanel({ api, projectId, canWrite, canBorrow, onChange, selectedBookId, historyOnly, onSaving }: Props) {
  const epoch = useRef(0);
  const saving = useRef(false);
  const intent = useRef<{ signature: string; id: string } | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [method, setMethod] = useState<"roster" | "qr">("roster");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const readBook = useCallback(async (id: string) => {
    if (saving.current) return;
    const turn = ++epoch.current;
    setDetail(null); setChoice(null); setDone(""); setError(""); setMethod("roster"); setBusy(true); intent.current = null;
    try {
      const result = await api.book(id);
      if (epoch.current === turn) setDetail(result);
    } catch (reason) { if (epoch.current === turn) setError(message(reason)); }
    finally { if (epoch.current === turn) setBusy(false); }
  }, [api]);
  useEffect(() => {
    if (selectedBookId) void readBook(selectedBookId);
    return () => { ++epoch.current; };
  }, [readBook, selectedBookId]);
  async function scanBook(raw: string) {
    if (saving.current) return;
    let id: string;
    try { id = parseLibraryQR(raw, projectId); }
    catch (reason) {
      ++epoch.current; setDetail(null); setChoice(null); setDone(""); setBusy(false); setError(message(reason)); return;
    }
    await readBook(id);
  }
  function pickMethod(next: typeof method) {
    if (busy || saving.current || method === next) return;
    setMethod(next); setChoice(null); setError(""); intent.current = null;
  }
  async function scanBorrower(raw: string) {
    if (saving.current || !canBorrow) return;
    const turn = ++epoch.current;
    setChoice(null); setBusy(true); setError(""); intent.current = null;
    try {
      const token = parseInventoryQR(raw, projectId, "recipient").value;
      const borrower = await api.resolveRecipient(token);
      if (epoch.current === turn) setChoice({ borrower, token });
    } catch (reason) { if (epoch.current === turn) setError(message(reason)); }
    finally { if (epoch.current === turn) setBusy(false); }
  }
  async function commit() {
    if (saving.current || busy || done || historyOnly || !detail?.book.verified || !canWrite) return;
    const { book } = detail;
    let command: LibraryCommand;
    if (book.loaned) {
      if (selectedBookId) return;
      command = { op: "return", id: book.id, revision: book.revision };
    } else {
      if (!canBorrow || !choice) return;
      command = { op: "loan", id: book.id, revision: book.revision, bookSelection: selectedBookId ? "ledger" : "qr",
        ...(choice.token ? { recipientToken: choice.token } : { borrowerId: choice.borrower.id }) };
    }
    const signature = JSON.stringify(command);
    if (intent.current?.signature !== signature) intent.current = { signature, id: crypto.randomUUID() };
    const turn = ++epoch.current;
    saving.current = true; setBusy(true); setError(""); onSaving?.(true);
    try {
      await api.command(command, intent.current.id);
      if (epoch.current !== turn) return;
      setDone(`${book.serial}번 『${book.title}』 ${book.loaned ? "반납" : "대출"}을 기록했습니다.`); setChoice(null);
      setDetail(null); intent.current = null; onChange();
      const latest = await api.book(book.id);
      if (epoch.current === turn) setDetail(latest);
    } catch (reason) { if (epoch.current === turn) setError(message(reason)); }
    finally {
      saving.current = false;
      if (epoch.current === turn) { setBusy(false); onSaving?.(false); }
    }
  }
  const book = detail?.book;
  const currentBookId = book?.id ?? selectedBookId;
  const activeLoan = detail?.history.find(row => row.returnedAt === null);
  return <section className="lib-circulation" aria-label="도서 대출·반납">
    {!selectedBookId && <div className="lib-circ-card"><h3>도서 QR 스캔</h3>
      <LibraryScanner label="도서 QR" disabled={busy} onScan={scanBook} />
    </div>}
    {selectedBookId && busy && !book && !done && <p role="status">도서 상태를 확인하고 있습니다.</p>}
    {done && <p className="lib-circ-success" role="status">{done}</p>}
    {error && <div role="alert" className="lib-circ-alert"><p>{error}</p>
      {currentBookId && !busy && <button type="button" onClick={() => void readBook(currentBookId)}>현재 상태 다시 확인</button>}</div>}
    {book && <div className="lib-circ-card lib-circ-record">
      <div className="lib-circ-heading"><div><span>연번 {book.serial}</span><h3>{book.title}</h3></div>
        <strong className="lib-circ-status">{!book.verified ? "실물 미확인" : book.loaned ? "대출 중" : "대출 가능"}</strong></div>
      {book.loaned && activeLoan && <dl className="lib-circ-current">
        {activeLoan.borrowerName && <div><dt>대출자</dt><dd>{activeLoan.borrowerName}</dd></div>}
        <div><dt>대출 일시</dt><dd>{timeFormat.format(new Date(activeLoan.loanedAt))}</dd></div>
        {activeLoan.bookSelection && <div><dt>도서 선택 방식</dt><dd>{activeLoan.bookSelection === "ledger" ? "목록에서 직접 선택" : "도서 QR 스캔"}</dd></div>}
      </dl>}
      {!done && !historyOnly && (!book.verified ? <p>도서대장에서 먼저 실물을 확인하세요.</p> : !canWrite ? <p>대출·반납 기록에는 물품 수정 권한이 필요합니다.</p> :
        book.loaned ? !selectedBookId && <button type="button" className="lib-field-primary" disabled={busy} onClick={() => void commit()}>반납 확정</button> :
        !canBorrow ? <p>대출자를 선택하려면 교육생 열람 권한이 필요합니다.</p> : <>
          <h4>대출자 선택</h4>
          {selectedBookId && <p>도서대장에서 직접 선택한 대출로 기록됩니다.</p>}
          <div className="lib-field-methods" role="group" aria-label="대출자 확인 방식">
            <button type="button" aria-pressed={method === "roster"} disabled={busy} onClick={() => pickMethod("roster")}>명부에서 선택</button>
            <button type="button" aria-pressed={method === "qr"} disabled={busy} onClick={() => pickMethod("qr")}>수령인 QR로 선택</button></div>
          {method === "roster" ? <BorrowerSearch key={book.id} api={api} disabled={busy} chosen={choice?.borrower ?? null}
            onSelect={borrower => { setChoice(borrower ? { borrower } : null); setError(""); intent.current = null; }} /> :
            <LibraryScanner label="수령인 QR" disabled={busy} onScan={scanBorrower} />}
          {choice && <p className="lib-circ-choice">대출자 <strong>{choice.borrower.name}</strong> {choice.borrower.institutionNumber}</p>}
          <button type="button" className="lib-field-primary" disabled={busy || !choice} onClick={() => void commit()}>대출 확정</button>
        </>)}
      {detail && detail.history.length > 0 && <details className="lib-circ-history"><summary>최근 대출 이력</summary><ul>
        {detail.history.map(row => <li key={row.id}><strong>{row.returnedAt ? "반납 완료" : "대출 중"}</strong>{row.borrowerName && <span>{row.borrowerName}</span>}
          <span>대출 {timeFormat.format(new Date(row.loanedAt))}</span>
          {row.bookSelection && <span>{row.bookSelection === "ledger" ? "목록에서 직접 선택" : "도서 QR 스캔"}</span>}
          {row.returnedAt && <span>반납 {timeFormat.format(new Date(row.returnedAt))}</span>}</li>)}
      </ul></details>}
    </div>}
  </section>;
}

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { LibraryApi, LibraryBook, LibraryCommand, LibraryList, LibraryStatus } from "./library-api";
import { LibraryScanner, downloadLibraryLabels } from "./library-field";
import { LibraryCirculation } from "./library-circulation";
import "./library-workspace.css";

type WorkspaceProps = { api: LibraryApi; projectId: string; canWrite: boolean; canBorrow: boolean };
type Stage = "ledger" | "labels" | "circulation";
type Target = { book: LibraryBook | null };
const pageSize = 20;
const maxLabels = 100;
const filters = [
  ["all", "전체 도서"], ["unverified", "실물 미확인"], ["available", "대출 가능"], ["loaned", "대출 중"],
] as const;
const stages = [["ledger", "도서대장"], ["labels", "QR 라벨"], ["circulation", "대출·반납"]] as const;
const messageOf = (error: unknown) => error instanceof Error ? error.message : "요청을 처리하지 못했습니다. 다시 시도해 주세요.";
const bookStatus = (book: LibraryBook) => !book.verified ? "실물 미확인" : book.loaned ? "대출 중" : "대출 가능";

function Status({ book }: { book: LibraryBook }) {
  return <span className={'lb-status ' + (!book.verified ? 'lb-unverified' : book.loaned ? 'lb-loaned' : 'lb-available')}>{bookStatus(book)}</span>;
}

function BookDialog({ title, children, close, busy, dirty }: {
  title: string; children: ReactNode; close: () => void; busy: boolean; dirty: boolean;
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
    if (!busy && (!dirty || window.confirm("저장하지 않은 도서 입력을 닫을까요?"))) close();
  }
  return <dialog ref={dialog} aria-labelledby="lb-dialog-title" className="lb-dialog" onCancel={event => { event.preventDefault(); requestClose(); }}>
    <header className="lb-dialog-head"><h2 id="lb-dialog-title">{title}</h2><button type="button" disabled={busy} onClick={requestClose}>닫기</button></header>
    {children}
  </dialog>;
}

function BookEditor({ api, book, canWrite, onClose, onSaved }: {
  api: LibraryApi; book: LibraryBook | null; canWrite: boolean; onClose: (stale: boolean) => void; onSaved: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [undo, setUndo] = useState(false);
  const [title, setTitle] = useState(book?.title ?? "");
  const [author, setAuthor] = useState(book?.author ?? "");
  const [publisher, setPublisher] = useState(book?.publisher ?? "");
  const [note, setNote] = useState(book?.note ?? "");
  const [barcode, setBarcode] = useState("");
  const [shared, setShared] = useState({ total: 0, books: [] as LibraryBook[] });
  const [allowShared, setAllowShared] = useState(false);
  const [check, setCheck] = useState<"idle" | "pending" | "ready" | "error">("idle");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const busy = useRef(false);
  const bookTitle = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const sequence = useRef(0);
  const request = useRef({ payload: "", id: "" });
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; sequence.current++; };
  }, []);
  const dirty = !!barcode || title !== (book?.title ?? "") || author !== (book?.author ?? "") ||
    publisher !== (book?.publisher ?? "") || note !== (book?.note ?? "");

  async function readBarcode(input: string) {
    if (!canWrite || busy.current) return;
    const value = input.trim(), ticket = ++sequence.current;
    setAllowShared(false); setShared({ total: 0, books: [] }); setError("");
    if (/^(hwasun:|hwi1-)/i.test(value)) {
      setBarcode(""); setCheck("error"); setError("책에 인쇄된 출판사 바코드 또는 실물 바코드를 읽어 주세요."); return;
    }
    setBarcode(value);
    if (!value || value.length > 160 || /[\u0000-\u001f\u007f]/.test(value)) {
      setCheck("error"); setError("바코드를 한 줄로 160자 이내로 입력하세요."); return;
    }
    setCheck("pending");
    if (!book && !title.trim()) bookTitle.current?.focus();
    try {
      const matches = await api.shared(value);
      if (!active.current || ticket !== sequence.current) return;
      const others = matches.books.filter(other => other.id !== book?.id);
      setShared({ total: matches.total - (matches.books.length - others.length), books: others });
      setCheck("ready");
    } catch (e) {
      if (active.current && ticket === sequence.current) { setCheck("error"); setError(messageOf(e)); }
    }
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canWrite || busy.current || stale || !title.trim() || (!editing && (check !== "ready" || (shared.total > 0 && !allowShared)))) return;
    const command: LibraryCommand = editing && book
      ? { op: "edit", id: book.id, revision: book.revision, title: title.trim(), author: author.trim(), publisher: publisher.trim(), note: note.trim() }
      : book ? { op: "verify", id: book.id, revision: book.revision, barcode, allowShared }
        : { op: "create", title: title.trim(), barcode, allowShared };
    await commit(command, editing ? "도서 정보를 수정했습니다." : book ? `연번 ${book.serial}의 실물을 확인했습니다.` : `‘${title.trim()}’을 도서대장에 등록했습니다.`);
  }

  async function commit(command: LibraryCommand, success: string) {
    if (!canWrite || busy.current || stale) return;
    const payload = JSON.stringify(command);
    if (request.current.payload !== payload) request.current = { payload, id: crypto.randomUUID() };
    busy.current = true; setSaving(true); setError("");
    try {
      await api.command(command, request.current.id);
      if (active.current) onSaved(success);
    } catch (e) {
      if (!active.current) return;
      const code = e && typeof e === "object" && "code" in e ? e.code : "";
      if (code === "shared_barcode") {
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

  return <BookDialog title={book ? "도서 확인" : "새 도서 간단 등록"} close={() => onClose(stale)} busy={saving} dirty={dirty}>
    {book && <div className="lb-detail">
      <div className="lb-detail-meta"><strong>연번 {book.serial}</strong><Status book={book} /></div>
      <h3>{book.title}</h3>
      {!editing && <dl>{([["저자", book.author], ["출판사", book.publisher], ["비고", book.note], ["실물 바코드", book.barcode]] as const)
        .filter(([,value]) => !!value).map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    </div>}
    {canWrite && !editing && book && <div className="lb-detail-actions">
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
    {canWrite && (editing || !book?.verified) && <div className="lb-editor">
      {!editing && <section aria-label="바코드 대조">
        <LibraryScanner label="실물 바코드" disabled={saving || stale} onScan={readBarcode} />
        {barcode && <p className="lb-code" role="status">읽은 바코드 <strong>{barcode}</strong>{check === "pending" && " · 대조 중…"}</p>}
        {check === "error" && barcode && <button type="button" onClick={() => void readBarcode(barcode)}>바코드 다시 대조</button>}
      </section>}
      <form onSubmit={save}>
        {(editing || !book) && <label className="lb-field">도서명<input ref={bookTitle} value={title} onChange={e => setTitle(e.target.value)} maxLength={300} required disabled={saving} /></label>}
        {editing && <><div className="lb-two-fields">
          <label className="lb-field">저자<input value={author} onChange={e => setAuthor(e.target.value)} maxLength={200} disabled={saving} /></label>
          <label className="lb-field">출판사<input value={publisher} onChange={e => setPublisher(e.target.value)} maxLength={200} disabled={saving} /></label>
        </div><label className="lb-field">비고<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={1000} rows={2} disabled={saving} /></label></>}
        {!editing && shared.total > 0 && <div className="lb-shared">
          <strong>같은 바코드의 도서 {shared.total}권</strong>
          {shared.books.length > 0 && <ul>{shared.books.slice(0,4).map(other => <li key={other.id}>연번 {other.serial} · {other.title}</li>)}</ul>}
          <label><input type="checkbox" checked={allowShared} onChange={e => setAllowShared(e.target.checked)} disabled={saving} />같은 바코드를 사용하는 다른 실물 도서임을 확인했습니다.</label>
        </div>}
        {error && <p role="alert" className="lb-error">{error}</p>}
        <div className="lb-form-actions"><button className="lb-primary" disabled={saving || stale || !title.trim() || (!editing && (check !== "ready" || (shared.total > 0 && !allowShared)))}>
          {saving ? "저장 중…" : editing ? "변경 저장" : book ? "실물 확인 저장" : "도서 등록"}
        </button></div>
      </form>
    </div>}
  </BookDialog>;
}

function Catalog({ api, projectId, canWrite, labels, refresh, onRefresh }: {
  api: LibraryApi; projectId: string; canWrite: boolean; labels: boolean; refresh: number; onRefresh: () => void;
}) {
  const [status, setStatus] = useState<LibraryStatus>(labels ? "verified" : "all");
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [list, setList] = useState<LibraryList | null>(null);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [target, setTarget] = useState<Target | null>(null);
  const [selected, setSelected] = useState<Map<string,LibraryBook>>(new Map());
  const [printing, setPrinting] = useState(false);
  const printRequest = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; printRequest.current?.abort(); }; }, []);
  useEffect(() => {
    let current = true;
    setList(null); setError("");
    api.list(search,status,offset,pageSize).then(result => {
      if (!current) return;
      if (offset && offset >= result.total) { setOffset(Math.max(0, Math.floor((result.total - 1) / pageSize) * pageSize)); return; }
      setList(result);
    }).catch(e => { if (current) setError(messageOf(e)); });
    return () => { current = false; };
  }, [api,search,status,offset,refresh]);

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
  }
  async function print() {
    if (printRequest.current || !selected.size) return;
    const controller = new AbortController();
    printRequest.current = controller; setPrinting(true); setFeedback("");
    try {
      const current = await api.labelBooks(Array.from(selected.keys()));
      if (controller.signal.aborted) return;
      await downloadLibraryLabels(projectId,current.sort((a,b) => a.serial - b.serial),controller.signal);
      if (mounted.current) setFeedback(`선택한 도서 ${selected.size}권의 QR 라벨 PDF를 준비했습니다.`);
    } catch (e) {
      if (mounted.current) {
        setFeedback(messageOf(e));
        if (e && typeof e === "object" && "code" in e && e.code === "conflict") { setSelected(new Map()); onRefresh(); }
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
  return <section className="lb-catalog" aria-label={labels ? "도서 QR 라벨" : "도서대장"}>
    <div className="lb-section-head"><div><h2>{labels ? "도서 QR 라벨" : "도서대장"}</h2>
      <p>{labels ? "실물을 확인한 책을 선택해 개별 QR을 출력하세요." : "연번이나 도서명으로 책을 찾고, 실물 바코드를 연결하세요."}</p>
    </div>{!labels && canWrite && <button type="button" className="lb-primary" onClick={() => setTarget({book:null})}>새 도서 간단 등록</button>}</div>
    {!labels && <div className="lb-filters" role="group" aria-label="도서 상태">{filters.map(([value,label]) =>
      <button key={value} type="button" aria-pressed={status === value} onClick={() => { setStatus(value); setOffset(0); }}>
        <span>{label}</span><strong>{list?.counts[value]?.toLocaleString("ko-KR") ?? "—"}<small>권</small></strong>
      </button>)}</div>}
    <div className="lb-searchbar"><form role="search" onSubmit={submittedSearch}>
      <label className="lb-field"><span>도서 찾기</span><input type="search" maxLength={160} placeholder="연번·도서명·저자·출판사·바코드" value={input} onChange={e => {
        setInput(e.target.value); if (!e.target.value) { setSearch(""); setOffset(0); }
      }} /></label><button type="submit">검색</button>
    </form><button type="button" onClick={onRefresh}>새로고침</button></div>
    {labels && <div className="lb-print-actions"><strong>라벨 선택 {selected.size}권</strong>
      <button type="button" disabled={!selected.size || printing} onClick={() => setSelected(new Map())}>선택 해제</button>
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
          const text = <><span className="lb-serial"><span>연번 </span>{book.serial}</span><span className="lb-book-info">
            <strong>{book.title}</strong>{(book.author || book.publisher) && <span>{[book.author,book.publisher].filter(Boolean).join(" · ")}</span>}
          </span><Status book={book} /></>;
          return <li key={book.id}>{labels ? <label className="lb-book-row lb-selectable">
            <input type="checkbox" aria-label={`연번 ${book.serial} ${book.title} 라벨 선택`} checked={selected.has(book.id)} disabled={!book.verified || printing} onChange={e => changeSelected([book],e.target.checked)} />{text}
          </label> : <button type="button" className="lb-book-row" aria-label={`연번 ${book.serial} ${book.title}`} onClick={() => setTarget({ book })}>{text}</button>}</li>;
        })}</ul>}
      {list.total > pageSize && <nav className="lb-pages" aria-label="도서 목록 페이지">
        <button type="button" disabled={!offset} onClick={() => setOffset(Math.max(0,offset-pageSize))}>이전</button>
        <span>{Math.floor(offset/pageSize)+1} / {Math.ceil(list.total/pageSize)}쪽</span>
        <button type="button" disabled={offset+pageSize >= list.total} onClick={() => setOffset(offset+pageSize)}>다음</button>
      </nav>}
    </div>}
    {target && <BookEditor key={(target.book?.id ?? "new") + canWrite} api={api} book={target.book} canWrite={canWrite} onClose={stale => { setTarget(null); if (stale) onRefresh(); }}
      onSaved={message => {setTarget(null); setFeedback(message); onRefresh();}} />}
  </section>;
}

function LibrarySession({ api, canWrite, canBorrow, projectId }: WorkspaceProps) {
  const [stage, setStage] = useState<Stage>("ledger");
  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh(value => value + 1);
  return <div className="lb-workspace"><header className="lb-page-head"><h1>도서관리</h1></header>
    <nav className="lb-stages" aria-label="도서 업무">{stages.map(([value,name]) =>
      <button type="button" key={value} aria-current={stage === value ? "page" : undefined} onClick={() => setStage(value)}>{name}</button>)}</nav>
    {stage === "circulation" ? <LibraryCirculation api={api} projectId={projectId} canWrite={canWrite} canBorrow={canBorrow} onChange={reload} /> :
      <Catalog key={stage} api={api} projectId={projectId} canWrite={canWrite} labels={stage === "labels"} refresh={refresh} onRefresh={reload} />}
  </div>;
}

export function LibraryWorkspace(props: WorkspaceProps) {
  return <LibrarySession key={props.projectId} {...props} />;
}

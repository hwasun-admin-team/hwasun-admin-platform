import { useEffect, useRef, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { libraryBookNumber, libraryBookStatus, libraryRecheckReasons } from "./library-api";
import type { LibraryApi, LibraryBook, LibraryHistory } from "./library-api";
import { recommendationLevel, recommendationText } from "./library-recommendation";
import { encodeLibraryQR } from "./library-field";
import { LibraryIcon } from "./library-icons";

type DeskProps = {
  api: LibraryApi;
  projectId: string;
  book: LibraryBook;
  canWrite: boolean;
  canBorrow: boolean;
  index: number;
  total: number;
  advance: boolean;
  onAdvance: (value: boolean) => void;
  onMove: (step: number) => void;
  onDetails: () => void;
  onAction: () => void;
  onReviews: () => void;
  onRefresh: () => void;
};

function CurrentLoan({ book, api, onRefresh }: Pick<DeskProps, "book" | "api" | "onRefresh">) {
  const [loan, setLoan] = useState<LibraryHistory | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let current = true;
    void api.book(book.id).then(result => {
      if (!current) return;
      const active = result.history.find(row => !row.returnedAt && !row.cancelled);
      if (result.book.id !== book.id || !result.book.loaned || result.book.revision !== book.revision) {
        setNotice("대여 정보가 변경됐습니다.");
      } else if (active) setLoan(active);
    }, () => { if (current) setNotice("대여 정보를 불러오지 못했습니다."); });
    return () => { current = false; };
  }, [api, book.id, book.revision]);
  if (notice) return <div><dt>{notice}</dt><dd><button type="button" onClick={onRefresh}>다시 조회</button></dd></div>;
  if (!loan) return null;
  const overdue = !!loan.dueDate && loan.dueDate < seoulToday();
  return <>
    {loan.borrowerName && <div><dt>대여자</dt><dd>{loan.borrowerName}</dd></div>}
    {loan.dueDate && <div><dt>반납 예정일</dt><dd className={overdue ? "lb-overdue" : ""}>{loan.dueDate.replaceAll("-", ". ")}{overdue && " · 기한 지남"}</dd></div>}
  </>;
}

function BookCode({ projectId, book }: Pick<DeskProps, "projectId" | "book">) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let current = true;
    void import("qrcode").then(({ default: qr }) =>
      qr.toDataURL(encodeLibraryQR(projectId, book.id), { margin: 4, scale: 4 })
    ).then(value => { if (current) setUrl(value); }, () => { if (current) setUrl(""); });
    return () => { current = false; };
  }, [projectId, book.id]);
  return <span className="lb-desk-code">{url && <img src={url} alt={`도서 번호 ${libraryBookNumber(book)} QR`} />}</span>;
}

export function ScanDeskDetail({ api, book, projectId, canWrite, canBorrow, index, total, advance,
  onAdvance, onMove, onDetails, onAction, onReviews, onRefresh }: DeskProps) {
  const ready = book.verified && (book.condition ?? "ok") === "ok";
  const allowLoan = canBorrow && ready && !book.loaned;
  const action = !book.verified ? "실물 확인" : book.loaned ? "반납 처리" : allowLoan ? "대여 처리" : null;
  const number = libraryBookNumber(book);
  const meta = [book.author, book.publisher].filter(Boolean).join(" · ");
  return <section className="lb-desk-detail" aria-label="선택한 도서">
    <div className="lb-desk-bar">
      <h3>{canWrite ? "대여·반납" : "도서 정보"}</h3>
      {canWrite && <button type="button" className="lb-switch" role="switch" aria-checked={advance} onClick={() => onAdvance(!advance)}>
        <span>완료 후 다음 책</span><i aria-hidden="true">{advance ? "ON" : "OFF"}</i>
      </button>}
    </div>
    <div className="lb-ticket">
      <div className="lb-ticket-title">
        <div aria-live="polite" aria-atomic="true"><h3>{book.title}</h3><span>도서 번호 {number}</span></div>
        {book.verified && <BookCode key={book.id} projectId={projectId} book={book} />}
      </div>
      <dl>
        <div><dt>저자 · 출판사</dt><dd>{meta || "미입력"}</dd></div>
        <div><dt>보관 위치</dt><dd>{book.storageLocation || "위치 확인 필요"}</dd></div>
        <div><dt>도서 상태</dt><dd className="lb-desk-state" data-tone={book.loaned ? "loan" : ready ? "ready" : "check"}>{libraryBookStatus(book)}</dd></div>
        {book.recheckReason && <div><dt>재확인 필요</dt><dd>{libraryRecheckReasons[book.recheckReason]}</dd></div>}
        {canBorrow && book.loaned && <CurrentLoan key={book.id + ":" + book.revision} book={book} api={api} onRefresh={onRefresh} />}
        {!book.loaned && book.isbn && <div><dt>ISBN</dt><dd>{book.isbn}</dd></div>}
      </dl>
      <div className="lb-desk-actions">
        <button type="button" onClick={onDetails}>상세 보기</button>
        <button type="button" aria-haspopup="dialog" onClick={onReviews}><LibraryIcon name="reviews" />책 소개·후기</button>
        {canWrite && action && <button type="button" className="lb-primary" onClick={book.verified ? onAction : onDetails}>{action}<LibraryIcon name="arrow" /></button>}
      </div>
    </div>
    <div className="lb-desk-steps">
      <button type="button" disabled={!index} onClick={() => onMove(-1)}><LibraryIcon name="prev" />이전 책</button>
      <span>{(index + 1).toLocaleString("ko-KR")} / {total.toLocaleString("ko-KR")}</span>
      <button type="button" disabled={index + 1 >= total} onClick={() => onMove(1)}>다음 책<LibraryIcon name="next" /></button>
    </div>
  </section>;
}

type RowProps = { divider?: boolean; book: LibraryBook; description: string; active: boolean; onSelect: () => void; onOpen: () => void };

export function ScanDeskRow({ book, description, divider, active, onSelect, onOpen }: RowProps) {
  const button = useRef<HTMLButtonElement>(null);
  const number = libraryBookNumber(book);
  const tone = book.recheckReason ? "review" : book.loaned ? "loan" : !book.verified || (book.condition ?? "ok") !== "ok" ? "check" : "ready";
  useEffect(() => {
    if (!active || !button.current) return;
    const container = button.current.closest("ul");
    if (!container || container.scrollHeight <= container.clientHeight) return;
    const row = button.current.getBoundingClientRect();
    const bounds = container.getBoundingClientRect();
    if (row.top < bounds.top) container.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom) container.scrollTop += row.bottom - bounds.bottom;
  }, [active]);
  const stats = book.reading;
  const level = recommendationLevel(book);
  const highlights = [
    level > 0 && recommendationText(level),
    stats && stats.recommendCount > 0 && `독자 추천 ${stats.recommendCount.toLocaleString("ko-KR")}건`,
    stats && stats.loanCount > 0 && `대여 ${stats.loanCount.toLocaleString("ko-KR")}회`,
  ].filter(Boolean).join(" · ");
  return <li data-current={active} data-tone={tone}>
    {divider && <span className="lb-other-books">다른 도서</span>}
    <button ref={button} type="button" className="lb-book-row" aria-pressed={active} aria-label={`${number}번 ${book.title} 선택`}
      aria-description={[highlights, description].filter(Boolean).join(", ")} onClick={onSelect}>
      <span className="lb-desk-name">{book.title}
        {highlights && <span className="lb-ranking-note">{highlights}</span>}
      </span>
      <span className="lb-desk-number"><span className="lb-visually-hidden">도서 번호 </span>{number}</span>
    </button>
    <button type="button" className="lb-desk-open" aria-haspopup="dialog" aria-label={`도서 번호 ${number} ${book.title}`}
      aria-description={"상세 보기, " + description} title={libraryBookStatus(book) + " · 상세 보기"} onClick={onOpen}>
      {book.quick && <span className="lb-quick-mark">간단</span>}
      {book.recheckReason ? <span className="lb-needs-recheck">재확인 필요</span> :
        !book.quick && <span className="lb-state-text">{libraryBookStatus(book)}</span>}
      <LibraryIcon name="next" />
    </button>
  </li>;
}

import { useEffect, useRef, useState } from "react";
import { libraryBookNumber } from "./library-api";
import type { LibraryApi, LibraryBook, LibraryReading } from "./library-api";
import { LibraryIcon } from "./library-icons";
import { libraryKdcLabel } from "./library-kdc";
import { recommendationLevel, recommendationText } from "./library-recommendation";
import "./library-book-reviews.css";

const pageSize = 5;
const format = (value: number) => value.toLocaleString("ko-KR");

export function BookReviews({ api, book }: { api: LibraryApi; book: LibraryBook }) {
  const level = recommendationLevel(book);
  const fields = [
    ["지은이", book.author],
    ["출판사", book.publisher],
    ["한국십진분류", libraryKdcLabel(book.kdcClassification)],
  ].filter(([, value]) => value);

  return <div className="lb-reading">
    <header className="lb-reading-title">
      <div className="lb-reading-symbol"><LibraryIcon name="ledger" /></div>
      <div><h3>{book.title}</h3>
        <span>도서 번호 {libraryBookNumber(book)}</span>
        {level > 0 && <strong>{recommendationText(level)}</strong>}
      </div>
    </header>
    {fields.length > 0 && <table aria-label="도서 정보" className="lb-reading-info">
      <tbody>{fields.map(([label, value]) =>
        <tr key={label}><th scope="row">{label}</th><td>{value}</td></tr>
      )}</tbody>
    </table>}
    <ReviewPages key={book.id} api={api} bookId={book.id} />
  </div>;
}

function ReviewPages({ api, bookId }: { api: LibraryApi; bookId: string }) {
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<LibraryReading | null>(null);
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let current = true;
    setPage(null);
    setFailed(false);
    void api.reviews(bookId, offset, pageSize).then(result => {
      if (!current) return;
      if (result.id !== bookId) { setFailed(true); return; }
      if (offset && offset >= result.reviewCount) { setOffset(0); return; }
      setPage(result);
    }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [api, bookId, offset, attempt]);

  function load(next: number) {
    heading.current?.focus();
    if (next === offset) setAttempt(value => value + 1);
    else setOffset(next);
  }

  return <section className="lb-reading-reviews">
    <h3 ref={heading} tabIndex={-1}>독자 후기</h3>
    {failed ? <div className="lb-reading-error">
      <p role="alert">후기를 불러오지 못했습니다.</p>
      <button type="button" onClick={() => load(offset)}>후기 다시 조회</button>
      {offset > 0 && <button type="button" onClick={() => load(0)}>첫 쪽으로</button>}
    </div> : !page ? <p role="status">후기를 불러오는 중입니다.</p> : <>
      <table className="lb-reading-stats" aria-label="대여·후기 통계">
        <thead><tr><th scope="col">대여 횟수</th><th scope="col">후기</th><th scope="col">추천</th></tr></thead>
        <tbody><tr>
          <td>{format(page.loanCount)}회</td><td>{format(page.reviewCount)}건</td><td>{format(page.recommendCount)}건</td>
        </tr></tbody>
      </table>
      {page.reviewCount === 0 ? <div className="lb-reading-empty">
        <LibraryIcon name="reviews" />
        <strong>아직 남겨진 후기가 없어요.</strong>
        <p>반납할 때 첫 후기를 남겨 주세요.</p>
      </div> : <ul aria-label="한 줄 서평">
        {page.reviews.map(({ review, recommend }, index) =>
          <li key={offset + index}>
            {recommend && <strong><LibraryIcon name="check" />추천</strong>}
            <span>{review}</span>
          </li>
        )}
      </ul>}
      {page.reviewCount > pageSize && <nav aria-label="후기 페이지">
        <button type="button" disabled={!offset} onClick={() => load(offset - pageSize)}>이전 후기</button>
        <span role="status">{format(offset / pageSize + 1)} / {format(Math.ceil(page.reviewCount / pageSize))}쪽</span>
        <button type="button" disabled={offset + pageSize >= page.reviewCount} onClick={() => load(offset + pageSize)}>다음 후기</button>
      </nav>}
    </>}
  </section>;
}

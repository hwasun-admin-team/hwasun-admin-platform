import { useEffect, useState } from "react";
import type { LibraryApi, LibraryBorrowerLoans } from "./library-api";
import { LibraryRentalReceiptButton } from "./library-rental-receipt";
import type { RentalReceipt } from "./library-rental-receipt";

const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });
const formatDate = (value: string) => date.format(new Date(value));

export function BorrowerLoanSummary({ api, id, disabled, fromBook = false }: {
  api: LibraryApi; id: string; disabled: boolean; fromBook?: boolean;
}) {
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState<LibraryBorrowerLoans | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    setData(null);
    setError("");
    void api.borrowerLoans(fromBook ? { loanId: id } : { borrowerId: id }).then(result => {
      if (current) setData(result);
    }, reason => {
      if (current) setError(reason instanceof Error ? reason.message : "대여 현황을 확인하지 못했습니다.");
    });
    return () => { current = false; };
  }, [api, fromBook, id, retry]);

  const receipt: RentalReceipt | null = data && {
    borrowerName: data.borrower.name,
    totalLoans: data.counts.total,
    returnedLoans: data.counts.returned,
    activeLoans: data.counts.current,
    books: data.loans.map(loan => ({
      bookNumber: loan.bookNumber, bookTitle: loan.title, rentedAt: loan.loanedAt, dueOn: loan.dueDate, extendedOn: loan.extendedAt,
    })),
  };
  return <section className="lib-circ-borrower-summary" aria-label={fromBook ? "저장된 대여 확인증" : "선택한 대여자 대여 현황"}>
    {fromBook && <h4>대여 확인증</h4>}
    {error ? <div className="lib-circ-alert" role="alert">
      <p>{error}</p>
      <button type="button" disabled={disabled} onClick={() => setRetry(value => value + 1)}>대여 현황 다시 조회</button>
    </div> : data && receipt ? <>
      <div className="lib-circ-borrower-identity">
        <strong>{data.borrower.name}</strong>
        {data.borrower.institutionNumber && <span>기관번호 {data.borrower.institutionNumber}</span>}
      </div>
      <dl className="lib-circ-current">
        <div><dt>누적 대여</dt><dd>{data.counts.total}권</dd></div>
        <div><dt>반납 완료</dt><dd>{data.counts.returned}권</dd></div>
        <div><dt>현재 대여 중</dt><dd>{data.counts.current}권</dd></div>
      </dl>
      {data.loans.length ?
        <ul className="lib-circ-loan-books" aria-label="현재 대여 중인 도서">
          {data.loans.map(loan => <li key={loan.loanId}>
            <strong>{loan.title}</strong>
            <span>도서 번호 {loan.bookNumber} · 대여일 {formatDate(loan.loanedAt)}</span>
            <span>반납기한 {loan.dueDate
              ? <strong><time dateTime={loan.dueDate}>{formatDate(loan.dueDate)}</time></strong>
              : "담당자 확인"}</span>
          </li>)}
        </ul>
        : <p>현재 대여 중인 도서가 없습니다.</p>}
      {fromBook && data.loans.length > 0 && <p>여러 권을 대여할 때는 마지막 책까지 저장한 뒤 확인증을 한 번 인쇄하세요.</p>}
      {data.loans.length > 3 && <p>현재 대여 중인 도서를 A4 한 장에 최대 3권씩 나눠 인쇄합니다.</p>}
      <div className="lb-form-actions">
        {data.loans.length > 0 && <LibraryRentalReceiptButton receipt={receipt} disabled={disabled} />}
        <button type="button" disabled={disabled} onClick={() => setRetry(value => value + 1)}>대여 현황 새로고침</button>
      </div>
    </> : <p role="status">대여자의 대여 현황을 확인하고 있습니다.</p>}
  </section>;
}

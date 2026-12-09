import { useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import institutionLogo from "./assets/institution-logo.png";
import "./library-rental-receipt.css";

export type RentalReceiptBook = {
  bookNumber: string;
  bookTitle: string;
  rentedAt: string;
  dueOn: string | null;
  extendedOn?: string | null;
};

export type RentalReceipt = {
  borrowerName: string;
  totalLoans: number;
  returnedLoans: number;
  activeLoans: number;
  books: readonly RentalReceiptBook[];
};

const dateFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
});
const copyLabels = ["대여 담당자 보관용", "대여자 보관용"];
export const libraryRentalReceiptExample: RentalReceipt = {
  borrowerName: "가상 이용자", totalLoans: 5, returnedLoans: 2, activeLoans: 3,
  books: [
    { bookNumber: "139-1", bookTitle: "우리 동네 도서관 이야기", rentedAt: "2026-12-01T09:00:00+09:00", dueOn: "2026-12-08" },
    { bookNumber: "205", bookTitle: "숲길을 걷는 하루", rentedAt: "2026-12-01T09:00:00+09:00", dueOn: "2026-12-08" },
    { bookNumber: "321", bookTitle: "계절마다 달라지는 우리 정원", rentedAt: "2026-12-01T09:00:00+09:00", dueOn: "2026-12-08" },
  ],
};
let clearReceipt: (() => void) | undefined;

function ReceiptDate({ value }: { value: string | null }) {
  const date = value ? new Date(value) : null;
  if (!value || !date || !Number.isFinite(date.getTime())) return <>담당자 확인</>;
  return <time dateTime={value}>{dateFormat.format(date)}</time>;
}

function ReceiptBook({ book }: { book: RentalReceiptBook }) {
  const length = book.bookTitle.length;
  const titleSize = length > 150 ? "dense" : length > 75 ? "compact" : length > 35 ? "medium" : "standard";
  return <li className="lib-rental-receipt-book">
    <h4 className="lib-rental-book-title" data-title-size={titleSize}>{book.bookTitle}</h4>
    <span className="lib-rental-book-number">도서 번호 <strong>{book.bookNumber}</strong></span>
    <dl className="lib-rental-book-dates">
      <div><dt>대여일</dt><dd><ReceiptDate value={book.rentedAt} /></dd></div>
      <div className="lib-rental-book-due"><dt>{book.extendedOn ? "반납 기한 · 연장" : "반납 기한"}</dt><dd><ReceiptDate value={book.dueOn} /></dd></div>
    </dl>
  </li>;
}

type SheetProps = {
  receipt: RentalReceipt;
  books: readonly RentalReceiptBook[];
  page: number;
  pages: number;
  sample: boolean;
};

function ReceiptCopy({ holder, receipt, books, page, pages, sample }: SheetProps & { holder: string }) {
  const Title = sample ? "h3" : "h1";
  return <section className="lib-rental-receipt-copy" aria-label={holder}>
    <header className="lib-rental-receipt-heading">
      <Title className="lib-rental-receipt-title">도서 대여 확인증</Title>
      {sample && <span className="lib-rental-receipt-sample">예시 · 실제 대여 기록 아님</span>}
      <span className="lib-rental-receipt-holder">{holder}{pages > 1 && ` · ${page}/${pages}쪽`}</span>
    </header>
    <div className="lib-rental-receipt-borrower">
      <p>대여자 <strong>{receipt.borrowerName}</strong></p>
      <dl className="lib-rental-receipt-counts" aria-label="대여 현황">
        <div><dt>누적 대여</dt>{" "}<dd>{receipt.totalLoans}권</dd></div>
        <div><dt>반납 완료</dt>{" "}<dd>{receipt.returnedLoans}권</dd></div>
        <div><dt>현재 대여</dt>{" "}<dd>{receipt.activeLoans}권</dd></div>
      </dl>
    </div>
    <ol className="lib-rental-book-list" aria-label="현재 대여 도서" data-book-count={books.length}>
      {books.map(book => <ReceiptBook key={book.bookNumber} book={book} />)}
    </ol>
    <div className="lib-rental-receipt-guide">
      <p><strong>대여·반납</strong> 본인 이름과 책을 확인한 뒤 한 번에 최대 3권을 빌릴 수 있습니다. 반납할 책은 담당자에게 주세요.</p>
      <p><strong>기간·연장</strong> 기본 대여 기간은 7일입니다. 담당자 승인으로 한 번, 7일 연장할 수 있습니다.</p>
      <p><strong>이용 유의</strong> 책을 잃어버리거나 훼손한 경우 담당자에게 알려주세요.</p>
    </div>
    <footer className="lib-rental-receipt-footer">
      <img src={institutionLogo} alt="화순장애인평생교육원" width={383} height={64} />
    </footer>
  </section>;
}

function ReceiptSheets({ receipt, sample = false }: { receipt: RentalReceipt; sample?: boolean }) {
  const pages = Math.ceil(receipt.books.length / 3);
  return <>{Array.from({ length: pages }, (_, index) => {
    const books = receipt.books.slice(index * 3, index * 3 + 3);
    return <section className="lib-rental-receipt-sheet" key={index} aria-label={`확인증 ${index + 1}쪽`}>
      {copyLabels.map(holder => <ReceiptCopy key={holder} holder={holder} receipt={receipt} books={books}
        page={index + 1} pages={pages} sample={sample} />)}
      <span className="lib-rental-receipt-cut" aria-hidden="true"><span>절취선</span></span>
    </section>;
  })}</>;
}

export async function printLibraryRentalReceipt(receipt: RentalReceipt, sample = false) {
  clearReceipt?.();
  if (!receipt.books.length) return;
  const mount = document.createElement("article");
  mount.className = "lib-rental-receipt lib-rental-receipt-format";
  mount.lang = "ko";
  document.body.append(mount);
  const root = createRoot(mount);
  const clear = () => {
    window.removeEventListener("afterprint", clear);
    window.removeEventListener("pagehide", clear);
    root.unmount();
    mount.remove();
    clearReceipt = undefined;
  };
  clearReceipt = clear;
  window.addEventListener("afterprint", clear, { once: true });
  window.addEventListener("pagehide", clear, { once: true });
  try {
    flushSync(() => root.render(<ReceiptSheets receipt={receipt} sample={sample} />));
    await Promise.all(Array.from(mount.querySelectorAll("img"), img => img.decode().catch(() => undefined)));
    if (clearReceipt === clear) window.print();
  } catch (error) {
    if (clearReceipt === clear) clear();
    throw error;
  }
}

export function LibraryRentalReceiptPreview() {
  const [open, setOpen] = useState(false);
  return <details className="lib-rental-receipt-preview" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>A4 대여 확인증 양식</summary>
    {open && <div className="lib-rental-receipt-preview-body">
      <p>실제 확인증은 대여자를 선택한 뒤 <strong>A4 대여 안내서 인쇄</strong>를 누르세요. 한 장에 최대 3권씩 담당자용과 대여자용이 함께 인쇄됩니다.</p>
      <div className="lib-rental-receipt-paper" role="group" aria-label="A4 예시 미리보기">
        <div className="lib-rental-receipt-format"><ReceiptSheets receipt={libraryRentalReceiptExample} sample /></div>
      </div>
      <button type="button" onClick={() => void printLibraryRentalReceipt(libraryRentalReceiptExample, true)}>A4 예시 인쇄</button>
    </div>}
  </details>;
}

export function LibraryRentalReceiptButton({ receipt, children = "A4 대여 안내서 인쇄", disabled }: {
  receipt: RentalReceipt; children?: ReactNode; disabled?: boolean;
}) {
  return <button type="button" disabled={disabled || !receipt.books.length} onClick={() => void printLibraryRentalReceipt(receipt)}>{children}</button>;
}

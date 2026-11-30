import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import institutionLogo from "./assets/institution-logo.png";
import "./library-rental-receipt.css";

type RentalReceipt = {
  bookNumber: number;
  bookTitle: string;
  borrowerName: string;
  rentedAt: string;
  dueOn: string;
  extendedOn?: string | null;
};

const dateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });
const copyLabels = ["대여 담당자 보관용", "대여자 보관용"];
let clearReceipt: (() => void) | undefined;

function ReceiptCopy({ holder, receipt }: { holder: string; receipt: RentalReceipt }) {
  return <section className="lib-rental-receipt-copy">
    <header>
      <img src={institutionLogo} alt="화순장애인평생교육원" width={383} height={64} />
      <span className="lib-rental-receipt-holder">{holder}</span>
    </header>
    <h1>도서 대여 안내서</h1>
    <dl>
      <dt>도서명</dt><dd>{receipt.bookTitle}</dd>
      <dt>도서 번호</dt><dd>{receipt.bookNumber}</dd>
      <dt>대여자</dt><dd>{receipt.borrowerName}</dd>
      <dt>대여일</dt><dd><time dateTime={receipt.rentedAt}>{dateFormat.format(new Date(receipt.rentedAt))}</time></dd>
      <dt>반납 기한</dt><dd><strong><time dateTime={receipt.dueOn}>{dateFormat.format(new Date(receipt.dueOn))}</time></strong></dd>
      {receipt.extendedOn && <><dt>연장 처리일</dt><dd><time dateTime={receipt.extendedOn}>{dateFormat.format(new Date(receipt.extendedOn))}</time></dd></>}
    </dl>
  </section>;
}

export function printLibraryRentalReceipt(receipt: RentalReceipt) {
  clearReceipt?.();
  const mount = document.createElement("article");
  mount.className = "lib-rental-receipt";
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
    flushSync(() => root.render(<>
      {copyLabels.map(holder => <ReceiptCopy key={holder} holder={holder} receipt={receipt} />)}
      <span className="lib-rental-receipt-cut" aria-hidden="true"><span>절취선</span></span>
    </>));
    window.print();
  } catch (error) {
    clear();
    throw error;
  }
}

export function LibraryRentalReceiptButton({ receipt, children = "A4 대여 안내서 인쇄", disabled }: {
  receipt: RentalReceipt; children?: ReactNode; disabled?: boolean;
}) {
  return <button type="button" disabled={disabled} onClick={() => printLibraryRentalReceipt(receipt)}>{children}</button>;
}

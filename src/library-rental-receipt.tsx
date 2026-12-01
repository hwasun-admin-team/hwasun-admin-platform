import { useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import institutionLogo from "./assets/institution-logo.png";
import "./library-rental-receipt.css";

type RentalReceipt = {
  bookNumber: string;
  bookTitle: string;
  borrowerName: string;
  rentedAt: string;
  dueOn: string;
  extendedOn?: string | null;
};

const dateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });
const copyLabels = ["대여 담당자 보관용", "대여자 보관용"];
const sampleReceipt: RentalReceipt = {
  bookNumber: "139-1", bookTitle: "우리 동네 도서관 이야기", borrowerName: "가상 이용자",
  rentedAt: "2026-12-01T09:00:00+09:00", dueOn: "2026-12-08",
};
let clearReceipt: (() => void) | undefined;

function ReceiptCopy({ holder, receipt, sample }: { holder: string; receipt: RentalReceipt; sample: boolean }) {
  const Title = sample ? "h3" : "h1";
  return <section className="lib-rental-receipt-copy">
    <header>
      <img src={institutionLogo} alt="화순장애인평생교육원" width={383} height={64} />
      <span className="lib-rental-receipt-holder">{holder}</span>
    </header>
    <Title className="lib-rental-receipt-title">도서 대여 안내서</Title>
    {sample && <p className="lib-rental-receipt-sample">예시 · 실제 대여 기록 아님</p>}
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

function ReceiptSheet({ receipt, sample = false }: { receipt: RentalReceipt; sample?: boolean }) {
  return <>
    {copyLabels.map(holder => <ReceiptCopy key={holder} holder={holder} receipt={receipt} sample={sample} />)}
    <span className="lib-rental-receipt-cut" aria-hidden="true"><span>절취선</span></span>
  </>;
}

export function printLibraryRentalReceipt(receipt: RentalReceipt, sample = false) {
  clearReceipt?.();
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
    flushSync(() => root.render(<ReceiptSheet receipt={receipt} sample={sample} />));
    window.print();
  } catch (error) {
    clear();
    throw error;
  }
}

export function LibraryRentalReceiptPreview() {
  const [open, setOpen] = useState(false);
  return <details className="lib-rental-receipt-preview" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>A4 대여 확인증 양식</summary>
    {open && <div className="lib-rental-receipt-preview-body">
      <p>한 장에 대여 담당자용과 대여자용이 인쇄됩니다. 실제 확인증은 도서를 조회한 후 대여 기록에서 <strong>A4 대여 안내서 인쇄</strong>를 누르세요.</p>
      <div className="lib-rental-receipt-paper" role="group" aria-label="A4 예시 미리보기">
        <div className="lib-rental-receipt-format"><ReceiptSheet receipt={sampleReceipt} sample /></div>
      </div>
      <button type="button" onClick={() => printLibraryRentalReceipt(sampleReceipt, true)}>A4 예시 인쇄</button>
    </div>}
  </details>;
}

export function LibraryRentalReceiptButton({ receipt, children = "A4 대여 안내서 인쇄", disabled }: {
  receipt: RentalReceipt; children?: ReactNode; disabled?: boolean;
}) {
  return <button type="button" disabled={disabled} onClick={() => printLibraryRentalReceipt(receipt)}>{children}</button>;
}

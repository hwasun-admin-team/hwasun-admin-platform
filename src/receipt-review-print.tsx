import { useLayoutEffect, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import type { InventoryLineEvidence } from "./inventory-receipt";
import "./receipt-review-print.css";

type PrintLine = {
  name: string; spec: string; unit: string; quantity: string; unitPrice: string;
  acquisitionDate: string; evidence?: InventoryLineEvidence;
};
type Props = {
  filename: string; date: string; vendor: string; reference?: string;
  lines: readonly PrintLine[]; saved: boolean; disabled?: boolean;
};
const missing = "미기재";
const number = new Intl.NumberFormat("ko-KR");
const textValue = (value?: string) => value?.trim() || missing;

function integer(text: string, minimum: number): number | null {
  const value = Number(text);
  return text.trim() && Number.isSafeInteger(value) && value >= minimum ? value : null;
}
function numberText(raw: string, value: number | null) {
  if (value !== null) return number.format(value);
  return raw.trim() ? "확인 필요" : missing;
}

/** Print a snapshot of the editable proposal, using the browser's PDF printer. */
export function ReceiptReviewPrintButton({ filename, date, vendor, reference, lines, saved, disabled }: Props) {
  const [printing, setPrinting] = useState(false);
  useLayoutEffect(() => {
    if (!printing) return;
    const close = () => setPrinting(false);
    window.addEventListener("afterprint", close);
    return () => window.removeEventListener("afterprint", close);
  }, [printing]);

  return <>
    <button type="button" disabled={disabled || !lines.length} onClick={() => {
      flushSync(() => setPrinting(true));
      window.print();
    }}>검수표 인쇄·PDF</button>
    {printing && !disabled && createPortal(<article className="receipt-review-print" lang="ko">
      <h1>물품 입고 검수표</h1>
      <p><strong>{saved ? "입고 등록 완료" : "검수 초안 · 입고 확정 전"}</strong></p>
      <dl><dt>거래처</dt><dd>{textValue(vendor)}</dd><dt>취득일(입고일)</dt><dd>{textValue(date)}</dd>
        <dt>증빙 번호</dt><dd>{textValue(reference)}</dd>{filename && <><dt>원본 파일</dt><dd>{filename}</dd></>}</dl>
      <table><caption>검수 품목 {lines.length}행 · 금액 단위 원</caption>
        <thead><tr>{["코드", "품명", "규격", "수량", "단가", "수량×단가", "원문 금액"].map(title => <th key={title} scope="col">{title}</th>)}</tr></thead>
        <tbody>{lines.map((line, index) => {
          const quantity = integer(line.quantity, 1), price = integer(line.unitPrice, 0);
          const amount = quantity === null || price === null ? null : quantity * price;
          const original = line.evidence?.lineAmount;
          return <tr key={index}><td>{textValue(line.evidence?.productCode)}</td>
            <td>{textValue(line.name)}{line.acquisitionDate && line.acquisitionDate !== date && <small>취득일 {line.acquisitionDate}</small>}</td>
            <td>{textValue(line.spec)}</td>
            <td>{numberText(line.quantity, quantity)}{quantity !== null && line.unit.trim() && " " + line.unit.trim()}</td>
            <td>{numberText(line.unitPrice, price)}</td>
            <td>{amount === null ? missing : Number.isSafeInteger(amount) ? number.format(amount) : "확인 필요"}</td>
            <td>{original == null ? missing : number.format(original)}</td></tr>;
        })}</tbody>
      </table>
    </article>, document.body)}
  </>;
}

import { useId, useLayoutEffect, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { institutionLogoUrl } from "./institution-brand";
import { receiptReviewSheet, type ReceiptSheet, type SheetInput } from "./receipt-review-sheet";
import "./receipt-review-print.css";

type Props = SheetInput & { disabled?: boolean };
type Edition = { sheet: ReceiptSheet; at: number; version: number };
const clock = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
  minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "Asia/Seoul",
});

function ReviewSheet({ edition, printed }: { edition: Edition; printed?: number }) {
  const { sheet, at, version } = edition;
  const caption = useId();
  return <article className={printed ? "receipt-review-print" : "receipt-review-preview"} lang="ko">
    <div className="receipt-review-heading">
      <h2>물품 입고 검수표</h2>
      <img src={institutionLogoUrl} width="1134" height="227" alt="화순장애인평생교육원" />
    </div>
    <p><strong>{sheet.saved ? "입고 등록 완료" : "검수 초안 · 입고 확정 전"}</strong>
      {" · "}{sheet.rows.length}행 중 확인 {sheet.flagged}행{sheet.held > 0 && " (보류 " + sheet.held + "행 포함)"}</p>
    <p className="receipt-review-edition">이 창의 원본 {sheet.fileRef} · 미리보기 {version}판 · 기준 {clock.format(at)}
      {printed && " · 인쇄 " + clock.format(printed)} (한국 시간)</p>
    <dl>
      <dt>거래처</dt><dd>{sheet.vendor}</dd><dt>취득일(입고일)</dt><dd>{sheet.date}</dd>
      <dt>증빙 번호</dt><dd>{sheet.reference}</dd><dt>원본 파일</dt><dd>{sheet.filename}</dd>
    </dl>
    {!!sheet.notes.length && <ul>{sheet.notes.map(note => <li key={note}>{note}</li>)}</ul>}
    <p id={caption} className="receipt-review-caption">검수 품목 {sheet.rows.length}행 · 금액 단위 원</p>
    <div className="receipt-review-scroll" {...(!printed && { tabIndex: 0, role: "region", "aria-label": "검수표 품목 목록" })}>
      <table aria-labelledby={caption} role="table">
        <thead><tr>{["행 · 원본", "코드", "품명", "규격", "수량", "단가", "수량×단가", "원문 금액"].map(title =>
          <th key={title} scope="col">{title}</th>)}</tr></thead>
        <tbody>{sheet.rows.map(row => <tr key={row.position}>
          <th scope="row">{row.position}행 <small className="receipt-review-source">· {row.source}</small>
            {!!row.check.length && <small className="receipt-review-alert">{row.check.join(" · ")}</small>}
          </th>
          <td data-field="코드">{row.code}</td>
          <td data-field="품명">{row.name}{row.date && <small>취득일 {row.date}</small>}</td>
          <td data-field="규격">{row.spec}</td>
          <td data-field="수량">{row.quantity}</td><td data-field="단가">{row.price}</td>
          <td data-field="수량×단가">{row.total}</td><td data-field="원문 금액">{row.original}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {sheet.changed > 0 && <div className="receipt-review-changes">
      <h3>처음 읽은 값과 다른 {sheet.changed}행</h3>
      <ul>{sheet.rows.map(row => row.changes.length > 0 &&
        <li key={row.position}>{row.position}행 · {row.changes.join(" · ")}</li>)}</ul>
    </div>}
    {!sheet.saved && <p>실제로 받은 수량과 단위는 입고 전에 확인하세요. 미리보기와 인쇄로 보유 수량이 바뀌지 않습니다.</p>}
  </article>;
}

// Count distinct previews within this open document only. No ledger revision,
// authorization or document history is created by looking at the sheet.
function nextEdition(previous: Edition | null, sheet: ReceiptSheet, now: number) {
  if (previous && JSON.stringify(previous.sheet) === JSON.stringify(sheet)) return previous;
  return { sheet, at: now, version: (previous?.version ?? 0) + 1 };
}

export function ReceiptReviewPrintButton(props: Props) {
  const viewport = useId();
  const blocked = !!props.disabled || !props.lines.length;
  const [preview, setPreview] = useState(false);
  const [edition, setEdition] = useState<Edition | null>(null);
  const [print, setPrint] = useState<{ edition: Edition; at: number } | null>(null);
  // The receiving editor can change an existing row in place. Project on
  // each edit while open; avoid stale array identity and any work on entry.
  useLayoutEffect(() => {
    if (blocked) {
      setPrint(null); setEdition(null); setPreview(false);
    } else if (preview) {
      const next = nextEdition(edition, receiptReviewSheet(props), Date.now());
      if (next !== edition) setEdition(next);
    }
  });
  useLayoutEffect(() => {
    if (!print) return;
    const close = () => setPrint(null);
    window.addEventListener("afterprint", close);
    return () => window.removeEventListener("afterprint", close);
  }, [print]);

  return <>
    <div className="receipt-review-controls">
      <button type="button" disabled={blocked} data-disclosure="" aria-expanded={preview && !blocked} aria-controls={viewport}
        aria-label={preview ? "미리보기 접기" : undefined} onClick={() => setPreview(open => !open)}>검수표 미리보기</button>
      <button type="button" disabled={blocked} onClick={() => {
        if (blocked) return;
        const at = Date.now(), next = nextEdition(edition, receiptReviewSheet(props), at);
        flushSync(() => { setEdition(next); setPrint({ edition: next, at }); });
        window.print();
      }}>검수표 인쇄·PDF</button>
    </div>
    <div id={viewport} hidden={!preview || blocked}>
      {preview && !blocked && edition && <ReviewSheet edition={edition} />}
    </div>
    {print && !blocked && createPortal(<ReviewSheet edition={print.edition} printed={print.at} />, document.body)}
  </>;
}

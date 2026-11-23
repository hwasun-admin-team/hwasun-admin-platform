import { useEffect, useId, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { InventoryDialog } from "./inventory-dialog";
import type { InventoryOrderRow } from "./inventory-orders";
import "./inventory-purchase-request-detail.css";

type RequestLine = NonNullable<InventoryOrderRow["order"]["request"]>;
const won = new Intl.NumberFormat("ko-KR");

function RequestSheet({ lines, request }: {
  lines: { name: string; unit: string; request: RequestLine }[];
  request: RequestLine;
}) {
  const captionId = useId();
  const complete = lines.length === request.lineCount;
  const total = lines.reduce((sum, line) => sum + BigInt(line.request.quantity) * BigInt(line.request.unitPrice), 0n);
  const categories = [...new Set(lines.map(line => line.request.category))];
  return <article className="si-request-sheet" lang="ko">
    <header><h3>구입신청서</h3><p>화순장애인평생교육원</p></header>
    <dl><div><dt>신청 구분</dt><dd>{categories.join(" · ")}</dd></div>
      <div><dt>신청번호</dt><dd>{request.id}</dd></div></dl>
    <div className="si-request-sheet-scroll" role="region" aria-label="구입신청서 품목" tabIndex={0}>
      <p className="si-request-caption" id={captionId}>{complete ? lines.length + "개 품목" : "등록된 " + lines.length + "/" + request.lineCount + "행"} · 금액 단위 원</p>
      <table aria-labelledby={captionId}>
        <thead><tr>{["연번", "품명", "단가", "수량", "예상금액", "구입처", "신청일자", "신청자", "비고"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{lines.map(({ name, unit, request: r }) => <tr key={r.lineNo}>
          <td>{r.lineNo}</td><th scope="row">{name}</th><td>{won.format(r.unitPrice)}</td><td>{won.format(r.quantity)} {unit}</td>
          <td>{won.format(r.unitPrice * r.quantity)}</td><td>{r.vendor}</td><td>{r.requestedOn}</td><td>{r.requester}</td><td>{r.remarks || "—"}</td>
        </tr>)}</tbody>
        <tfoot><tr><th colSpan={4} scope="row">{complete ? "총계" : "등록분 소계"}</th><td colSpan={5}>{won.format(total)} 원</td></tr></tfoot>
      </table>
    </div>
  </article>;
}

export function InventoryPurchaseRequestDetail({ row, rows }: { row: InventoryOrderRow; rows: readonly InventoryOrderRow[] }) {
  const [open, setOpen] = useState(false);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    function afterPrint() { setPrinting(false); }
    window.addEventListener("afterprint", afterPrint);
    return () => window.removeEventListener("afterprint", afterPrint);
  }, []);
  const request = row.order.request;
  if (!request) return null;
  const lines = rows.flatMap(entry => entry.order.request?.id === request.id
    ? [{ name: entry.itemName, unit: entry.unit, request: entry.order.request }] : [])
    .sort((a, b) => a.request.lineNo - b.request.lineNo);
  const sheet = <RequestSheet request={request} lines={lines}/>;
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>구입신청서 보기</button>
    {open && <InventoryDialog title="구입신청서 보기" wide onClose={() => setOpen(false)}>
      {sheet}<div className="si-actions"><button type="button" onClick={() => {
        flushSync(() => setPrinting(true));
        window.print();
      }}>구입신청서 인쇄·PDF</button></div>
    </InventoryDialog>}
    {printing && createPortal(<div className="si-request-print">{sheet}</div>, document.body)}
  </>;
}

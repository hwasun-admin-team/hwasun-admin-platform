import { useId, useLayoutEffect, useRef, useState } from "react";
import type { IssueGroup, JournalEntry } from "./inventory-journal";
import "./inventory-issue-summary.css";

type VoucherProps = { onVoucher: (key: string) => void; busy: boolean };
type GroupProps = VoucherProps & { group: IssueGroup; initialVoucher?: string };
const clock = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const quantity = (n: number, unit: string) => n.toLocaleString("ko-KR") + " " + unit;

export function issueRange({ start, end }: IssueGroup) {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "";
  return [...new Set([clock.format(start), clock.format(end)])].join(" – ");
}
export function issueTotals({ recipients, products, units }: IssueGroup) {
  return [recipients.size ? recipients.size + "명" : "", products.size + "종",
    ...Array.from(units, ([unit, n]) => quantity(n, unit))].filter(Boolean).join(" · ");
}

export function JournalDirection({ entry }: { entry: JournalEntry }) {
  const outgoing = entry.kind === "issue" || (entry.kind === "adjust" && entry.products[0]?.quantity < 0);
  return <span className="si-journal-direction" data-flow={outgoing ? "out" : "in"}>
    {outgoing ? "출고" : "입고"}{entry.kind !== "purchase" && " · " + ({ issue: "배부·대여", return: "반납", adjust: "수량 정정" })[entry.kind]}
  </span>;
}

function IssueHeading({ group, expanded }: { group: IssueGroup; expanded?: boolean }) {
  const date = group.entries[0].transaction.record.data.date;
  const first = group.entries[0].products[0];
  return <>
    <span className="si-journal-direction" data-flow="out">출고</span>
    <time dateTime={date}>{date}</time><span className="si-issue-range">{issueRange(group)}</span>
    {expanded === false && <span className="si-issue-preview">{first.name}{group.products.size > 1 && " 외 " + (group.products.size - 1) + "종"}</span>}
    {group.entries.some(row => row.corrected) && <span className="si-issue-corrected">정정 포함</span>}
    <strong className="si-issue-total">{issueTotals(group)}</strong>
  </>;
}

function IssueDetails({ group, onVoucher, busy, initialVoucher }: GroupProps) {
  const items = [...group.products.values()];
  const [itemId, setItemId] = useState(() =>
    items.find(item => item.records.some(row => row.entry.key === initialVoucher))?.itemId ?? items[0].itemId);
  const product = group.products.get(itemId) ?? items[0];
  const details = useId();
  const target = useRef<HTMLButtonElement>(null);
  // Home links mount the original voucher immediately. Give its native dialog
  // a connected opener so closing it returns to the same product and row.
  useLayoutEffect(() => { target.current?.focus(); }, []);
  return <div className="si-issue-split">
    <div role="group" aria-label="출고 물품" className="si-issue-products">
      {items.map(item => <button key={item.itemId} type="button" aria-pressed={item.itemId === product.itemId}
        aria-controls={details} onClick={() => setItemId(item.itemId)}>
        <span><strong>{item.name}</strong><small>{[item.code, item.spec].filter(Boolean).join(" · ")}</small></span>
        <strong>{quantity(item.quantity, item.unit)}</strong><span className="si-issue-arrow" aria-hidden="true" />
      </button>)}
    </div>
    <div id={details} className="si-issue-details">
      <div className="si-issue-item" aria-live="polite"><strong>{product.name}</strong>
        <span>{product.recipients.size > 0 && product.recipients.size + "명 · "}{quantity(product.quantity, product.unit)}</span></div>
      <table className="si-issue-lines" aria-label={product.name + " 배부 내역"}>
        <thead><tr><th scope="col">수령인</th><th scope="col">배부 수량</th><th scope="col">처리 시각</th><th scope="col">전표</th></tr></thead>
        <tbody>{[...product.records].reverse().map(({ entry, at }) => <tr key={entry.key}>
          <th scope="row">{entry.party}{entry.corrected && <small className="si-issue-corrected">정정됨</small>}</th>
          <td>{quantity(entry.products[0].quantity, product.unit)}</td>
          <td>{Number.isFinite(at) ? <time dateTime={new Date(at).toISOString()}>{clock.format(at)}</time> : "미확인"}</td>
          <td><button type="button" ref={entry.key === initialVoucher ? target : undefined} disabled={busy} onClick={() => onVoucher(entry.key)}
            aria-label={entry.party + " 전표 보기"}>보기<span aria-hidden="true" className="si-issue-arrow" /></button></td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}

export function IssueGroupPanel({ embedded = false, ...props }: GroupProps & { embedded?: boolean }) {
  const { group, initialVoucher } = props;
  const [expanded, setExpanded] = useState(() => !embedded || group.entries.some(entry => entry.key === initialVoucher));
  const details = useId();
  return <div className="si-issue-card">
    {embedded ? <button type="button" className="si-issue-heading" data-disclosure="" aria-expanded={expanded} aria-controls={details}
      onClick={() => setExpanded(!expanded)}><IssueHeading group={group} expanded={expanded} /></button>
      : <div className="si-issue-heading"><IssueHeading group={group} /></div>}
    <div id={details} hidden={!expanded}>{expanded && <IssueDetails {...props} />}</div>
  </div>;
}

export function JournalSummaries({ rows, initialVoucher, ...actions }: VoucherProps & {
  rows: (IssueGroup | JournalEntry)[]; initialVoucher?: string;
}) {
  const initialButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { initialButton.current?.focus(); }, []);
  return <table className="si-history-list" aria-label="입출고 전표"><tbody>{rows.map(row => {
    if ("entries" in row) return <tr key={"group:" + row.entries[0].key} className="si-journal-row"><td>
      <IssueGroupPanel embedded group={row} initialVoucher={initialVoucher} {...actions} />
    </td></tr>;
    const tx = row.transaction, first = row.products[0];
    const units = new Map<string, number>();
    for (const product of row.products) units.set(product.unit, (units.get(product.unit) ?? 0) + product.quantity);
    const totals = Array.from(units, ([unit, n]) => quantity(n, unit)).join(" · ");
    return <tr key={row.key} className="si-journal-row"><td>
      <button type="button" className="si-history-single" aria-haspopup="dialog" ref={row.key === initialVoucher ? initialButton : undefined}
        disabled={actions.busy} onClick={() => actions.onVoucher(row.key)}>
        <JournalDirection entry={row} /><time dateTime={tx.record.data.date}>{tx.record.data.date}</time>
        <span className="si-history-name">{first?.name || "물품 확인 필요"}{row.products.length > 1 && " 외 " + (row.products.length - 1) + "행"}</span>
        <span className="si-history-party">{row.party}</span>
        <span className="si-history-status">{tx.voided ? "취소됨" : row.corrected ? "정정됨" : "확정"} · 버전 {tx.record.revision}</span>
        {first && <strong>{totals}</strong>}
        <span className="si-history-action">전표 보기</span>
        <span className="si-issue-arrow" aria-hidden="true" />
      </button>
    </td></tr>;
  })}</tbody></table>;
}

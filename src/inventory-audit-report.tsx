import { useLayoutEffect, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { downloadInventoryCsv } from "./inventory-csv";
import { actorLabel } from "./inventory-actor-label";
import { auditFinding, methodName, presenceNames } from "./inventory-audit-period";
import type { StockItem } from "./inventory-stock-model";
import type { InventoryQuarterlyAudit, InventorySnapshot } from "./smart-inventory-types";

type Props = {
  snapshot: InventorySnapshot; canExport: () => boolean; rows: readonly StockItem[];
  history: ReadonlyMap<string, InventoryQuarterlyAudit[]>; current: boolean; title: string; filters: string;
  summary: string;
};
const stamp = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short", hourCycle: "h23",
});
const fields = ["물품명", "보관 위치", "단위", "장부 수량", "실물 확인 결과", "실물 확인 방법", "실물 확인 시각", "실물 확인자",
  "수량 실사", "실사 수량", "실사 당시 장부", "수량 차이", "실사 방법", "실사 시각", "실사자"];

export function InventoryAuditReport({ snapshot, canExport, rows, history, current, title, filters, summary }: Props) {
  const [printing, setPrinting] = useState(false);
  useLayoutEffect(() => {
    if (!printing) return;
    const stop = () => setPrinting(false);
    window.addEventListener("afterprint", stop);
    return () => window.removeEventListener("afterprint", stop);
  }, [printing]);
  function finding(row: StockItem) {
    const { latest, count, presence } = auditFinding(history.get(row.item.id) ?? []);
    const location = current ? row.item.data.location : latest?.location;
    return {
      name: row.displayName, location: location || "기타 위치", unit: row.item.data.unit,
      book: current ? row.stock : latest?.bookQuantity ?? null,
      presence: presenceNames[presence], via: latest ? methodName(latest) : "",
      at: latest ? stamp.format(new Date(latest.at)) : "", actor: latest ? actorLabel(snapshot, latest.actorId) : "",
      counted: count ? "실사 완료" : "미실사", quantity: count?.countedQuantity ?? null, countBook: count?.bookQuantity ?? null,
      difference: count ? count.countedQuantity - count.bookQuantity : null, countVia: count ? methodName(count) : "",
      countAt: count ? stamp.format(new Date(count.at)) : "", countActor: count ? actorLabel(snapshot, count.actorId) : "",
    };
  }
  function csvRow(row: StockItem) {
    const result = finding(row);
    return [result.name, result.location, result.unit, result.book, result.presence, result.via, result.at, result.actor,
      result.counted, result.quantity, result.countBook, result.difference, result.countVia, result.countAt, result.countActor];
  }

  const metadata = [["검수 보고서", title], ["검수 대상", summary], ["조회 조건", filters], ["검색 결과", rows.length + "종"]];
  return <div className="si-audit-report-actions">
    <button type="button" disabled={!rows.length} onClick={() => { if (canExport()) downloadInventoryCsv(title + ".csv", [...metadata, fields, ...rows.map(csvRow)]); }}>엑셀용 검색 결과 내려받기</button>
    <button type="button" disabled={!rows.length} onClick={() => {
      if (!canExport()) return;
      flushSync(() => setPrinting(true));
      window.print();
    }}>인쇄·PDF</button>
    {printing && canExport() && createPortal(<article className="si-audit-print" lang="ko"><h1>{title}</h1>
      <p>{summary}</p><p>{filters} · 검색 결과 {rows.length}종</p>
      <table><thead><tr>{["물품 · 보관 위치", "장부", "실물 확인", "수량 실사", "실사 당시 장부 · 차이"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{rows.map(row => {
          const { name, location, unit, book, presence, via, at, actor, counted, quantity, countBook, difference, countVia, countAt, countActor } = finding(row);
          return <tr key={row.item.id}><th scope="row">{name}<small>{location}</small></th><td>{book}{unit}</td>
            <td>{presence}<small>{via}</small><small>{at} {actor}</small></td>
            <td>{counted}{quantity !== null && " · " + quantity + unit}<small>{countVia}</small><small>{countAt} {countActor}</small></td>
            <td>{countBook !== null && <>{countBook}{unit} · {Number(difference) > 0 ? "+" : ""}{difference}{unit}</>}</td></tr>;
        })}</tbody></table></article>, document.body)}
  </div>;
}

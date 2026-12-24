import { Fragment, useId, useMemo, useState, type ReactNode } from "react";
import { stockDate } from "./inventory-stock-export";
import type { StockItem } from "./inventory-stock-model";

function LedgerPages<T>({ values, pageSize, firstIndex, title, unit, controls, children }: {
  values: T[]; pageSize: number; firstIndex: number; title: string; unit: string; controls?: string;
  children: (visible: T[]) => ReactNode;
}) {
  const [requestedPage, setPage] = useState(() => Math.floor(Math.max(0, firstIndex) / pageSize));
  const pages = Math.ceil(values.length / pageSize);
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const start = page * pageSize;
  const end = Math.min(start + pageSize, values.length);
  return <>
    {children(values.slice(start, end))}
    {pages > 1 && <nav className="si-ledger-pages" aria-label={title + " 페이지"}>
      <span aria-live="polite">{values.length.toLocaleString("ko-KR")}{unit} 중 {start + 1}–{end}</span>
      <button type="button" aria-controls={controls} disabled={page === 0} onClick={() => setPage(page - 1)}>이전</button>
      <select aria-label={title + " 페이지 선택"} value={page} aria-controls={controls} onChange={e => setPage(Number(e.target.value))}>
        {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>{i + 1} / {pages}</option>)}
      </select>
      <button type="button" aria-controls={controls} disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>다음</button>
    </nav>}
  </>;
}

export function InventoryGroupPage<T>({ groups, title, reveal, children }: {
  groups: [string, T][]; title: string; reveal?: string;
  children: (group: [string, T], indexOnPage: number) => ReactNode;
}) {
  const index = reveal === undefined ? 0 : groups.findIndex(([name]) => name === reveal);
  return <LedgerPages values={groups} pageSize={12} firstIndex={index} title={title} unit="개">
    {visible => visible.map(children)}
  </LedgerPages>;
}

function registrationMonth(row: StockItem) {
  const stamp = Date.parse(row.registeredAt ?? "");
  if (!Number.isFinite(stamp)) return "등록일 미확인";
  const [year, month] = stockDate.format(stamp).split("-");
  return `${year}년 ${Number(month)}월`;
}

export function InventoryLedgerPage({ items, focusItem, movedItems, headings, renderRow, title, expanded, monthColumns }: {
  items: StockItem[]; focusItem?: string; movedItems?: Set<string>; headings: ReactNode;
  renderRow: (row: StockItem) => ReactNode; title: string; expanded: boolean; monthColumns?: number;
}) {
  const regionId = useId();
  // Count all matches, but repeat the month on the next page when a group spans pages.
  const months = useMemo(() => {
    if (!monthColumns) return null;
    const counts = new Map<string, number>();
    for (const row of items) {
      const month = registrationMonth(row);
      counts.set(month, (counts.get(month) ?? 0) + 1);
    }
    return counts;
  }, [items, monthColumns]);
  const firstIndex = !focusItem && !movedItems?.size ? 0 : items.findIndex(row => row.item.id === focusItem || movedItems?.has(row.item.id));
  return <LedgerPages values={items} pageSize={30} firstIndex={firstIndex} title={title} unit="종" controls={regionId}>
    {visible => <div id={regionId} className="si-ledger-sheet-scroll" data-expanded={expanded} role="region" aria-label={title + " 표"} tabIndex={0}>
      <table className="si-stock-sheet si-ledger-sheet"><thead><tr>{headings}</tr></thead>
        {!months ? visible.map(renderRow) : visible.map((row, index) => {
          const month = registrationMonth(row);
          return <Fragment key={row.item.id}>
            {(!index || registrationMonth(visible[index - 1]) !== month) &&
              <tbody className="si-stock-month"><tr><th colSpan={monthColumns}>
                <span>{month}</span> <span>{months.get(month)}종</span>
              </th></tr></tbody>}
            {renderRow(row)}
          </Fragment>;
        })}
      </table>
    </div>}
  </LedgerPages>;
}

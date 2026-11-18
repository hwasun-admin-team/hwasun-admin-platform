import { useMemo, useState, type ReactNode } from "react";
import { inspectionDate } from "./inventory-field-workspace";
import { groupStockItems, inventoryStockRows, sortStockItems, stockSortOptions, type StockItem, type StockSort } from "./inventory-stock-model";
import type { OpsRecord } from "./operations-types";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-stock-browser.css";

function formatPrice(value: number | null | undefined): string {
  return value == null ? "미기재" : value.toLocaleString("ko-KR") + "원";
}

function StockDisclosure({ className, initialOpen = false, summary, children }: {
  className: string; initialOpen?: boolean; summary: ReactNode; children: ReactNode;
}) {
  const [open, setOpen] = useState(initialOpen);
  return <details className={className} open={open} onToggle={event => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary>{summary}</summary>
    {open && children}
  </details>;
}

type StockActions = {
  onEdit: (item: OpsRecord<"item">) => void;
  onRestock: (id: string) => void;
  canEdit: boolean;
};

function StockItemRow({ row, onEdit, onRestock, canEdit }: { row: StockItem } & StockActions) {
  const { item: { data }, category, stock, latestPurchase } = row;
  const low = data.active && stock < data.minimumQuantity;
  const detail = [
    ["관 · 항 · 목", [category.gwan || "관 미지정", category.hang || "항 미지정", category.mok || "목 미지정"].join(" › ")],
    ["보관 위치", data.location || "미지정"], ["규격", data.spec || "미기재"],
    ["종류", data.kind === "loan" ? "대여품" : "소모품"],
    ["최소 재고", data.minimumQuantity.toLocaleString("ko-KR") + " " + data.unit],
    ["최근 입고 단가", formatPrice(latestPurchase?.unitPrice)],
    ["최근 입고일", latestPurchase?.date || "입고 이력 없음"], ["최근 입고 거래처", latestPurchase?.vendor || "미기재"],
    ["최근 입출고일", row.lastActivity || "입출고 이력 없음"], ["마지막 검수일", inspectionDate(row.lastCheckedAt)],
  ];
  return <StockDisclosure className="si-stock-item" summary={<>
    <span className="si-stock-item-name"><strong>{data.name}</strong><small>{[data.spec, data.location].filter(Boolean).join(" · ")}</small></span>
    <span className="si-stock-item-metric">{formatPrice(latestPurchase?.unitPrice)}<small>{row.lastActivity || "입출고 이력 없음"}</small></span>
    <span className={low ? "si-stock-item-qty is-low" : "si-stock-item-qty"}><strong>{stock.toLocaleString("ko-KR")} {data.unit}</strong>
      {low && <small>최소 재고 미만</small>}{!data.active && <small>보관 이력</small>}</span>
  </>}>
    <div className="si-stock-detail"><dl>{detail.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {data.notes && <p>{data.notes}</p>}
      {canEdit && <div className="si-actions">
        {data.active && <button type="button" className="si-primary" onClick={() => onRestock(row.item.id)}>이 물품 재입고</button>}
        <button type="button" onClick={() => onEdit(row.item)}>물품 정보 수정</button>
      </div>}
    </div>
  </StockDisclosure>;
}

export function InventoryStockBrowser({ snapshot, onEdit, onRestock, canEdit, onReceive }: {
  snapshot: InventorySnapshot; onReceive: () => void;
} & StockActions) {
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState<StockSort>("name");
  const [allItems, setAllItems] = useState(false);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [lowOnly, setLowOnly] = useState(false);
  const rows = useMemo(() => inventoryStockRows(snapshot), [snapshot]);
  const query = search.trim().toLocaleLowerCase("ko-KR");
  const filtered = useMemo(() => sortStockItems(rows.filter(row => {
    const { data } = row.item;
    if (!includeInactive && !data.active || lowOnly && (!data.active || row.stock >= data.minimumQuantity)) return false;
    const text = [data.name, data.spec, data.location, row.category.gwan, row.category.hang, row.category.mok].join(" ").toLocaleLowerCase("ko-KR");
    return query.split(/\s+/u).every(word => text.includes(word));
  }), order), [rows, includeInactive, lowOnly, query, order]);
  const groups = useMemo(() => groupStockItems(filtered, "gwan"), [filtered]);
  const rowList = (items: StockItem[]) => items.map(row => <StockItemRow key={row.item.id} row={row} canEdit={canEdit} onEdit={onEdit} onRestock={onRestock} />);

  return <section className="si-stock-browser" aria-labelledby="si-stock-title">
    <header className="si-stock-heading"><h2 id="si-stock-title">재고 현황</h2><span role="status">{filtered.length.toLocaleString("ko-KR")}종</span></header>
    <div className="si-stock-filters">
      <label className="si-field"><span>물품 찾기</span><input id="si-stock-search" type="search" placeholder="물품명·규격·분류·위치" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label className="si-field"><span>정렬</span><select id="si-stock-order" value={order} onChange={event => setOrder(event.target.value as StockSort)}>
        {Object.entries(stockSortOptions).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
      </select></label>
    </div>
    <div className="si-stock-viewbar">
      <div className="si-stock-views" role="group" aria-label="재고 보기 방식">
        <button type="button" aria-pressed={!allItems} onClick={() => setAllItems(false)}>분류별</button>
        <button type="button" aria-pressed={allItems} onClick={() => setAllItems(true)}>전체 목록</button>
      </div>
      <label><input type="checkbox" checked={lowOnly} onChange={event => setLowOnly(event.target.checked)} /> 재고 부족만</label>
      <label><input type="checkbox" checked={includeInactive} onChange={event => setIncludeInactive(event.target.checked)} /> 보관 이력 포함</label>
    </div>
    {filtered.length > 0 ? <div className="si-stock-list">
      <div className="si-stock-list-head" aria-hidden="true"><span>물품 · 보관 위치</span><span>최근 단가 · 입출고일</span><span>현재 재고</span></div>
      {allItems ? rowList(filtered) : groups.map(([gwan, items], index) =>
        <StockDisclosure className="si-stock-gwan" key={JSON.stringify([query, gwan])} initialOpen={!!query || index === 0}
          summary={<><small>관</small><strong>{gwan || "관 미지정"}</strong><span>{items.length}종</span></>}>
          {groupStockItems(items, "hang").map(([hang, items], index) =>
            <StockDisclosure className="si-stock-hang" key={hang} initialOpen={!!query || index === 0}
              summary={<><small>항</small><strong>{hang || "항 미지정"}</strong><span>{items.length}종</span></>}>
              {groupStockItems(items, "mok").map(([mok, leaves]) => <section key={mok} className="si-stock-leaf">
                <h3><small>목</small>{mok || "목 미지정"}</h3>{rowList(leaves)}
              </section>)}
            </StockDisclosure>)}
        </StockDisclosure>)}
    </div> : <div className="si-empty">
      <strong>{rows.length ? "조건에 맞는 물품이 없습니다." : "등록된 물품이 없습니다."}</strong>
      {rows.length > 0
        ? <button type="button" onClick={() => { setSearch(""); setLowOnly(false); setIncludeInactive(true); }}>전체 물품 보기</button>
        : canEdit && <button type="button" onClick={onReceive}>첫 입고 등록</button>}
    </div>}
  </section>;
}

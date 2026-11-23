import { useMemo, useState } from "react";
import { inventoryOrderRows, orderReference } from "./inventory-orders";
import { inventoryStockBand, inventoryStockRows } from "./inventory-stock-model";
import { inventoryTabNames } from "./inventory-workflow";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-workbench-home.css";

const shortcuts = [
  { tab: "orders", description: "거래처별 발주 확인", icon: <><path d="M3 4h2l2 11h12l2-8H6" /><circle cx="9" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></> },
  { tab: "receive", description: "증빙으로 입고 검수", icon: <path d="M4 14v6h16v-6M12 3v13m-4-4 4 4 4-4" /> },
  { tab: "scan", description: "수령인과 배부 수량 확인", icon: <path d="M4 14v6h16v-6M12 16V3m-4 4 4-4 4 4" /> },
  { tab: "items", description: "물품 조회와 라벨 출력", icon: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3h4m-7 1v3h3m3-7h1m0 6v1" /></> },
] as const;

type Props = {
  snapshot: InventorySnapshot;
  onNavigate: (tab: typeof shortcuts[number]["tab"]) => void;
  onOrder: (itemId: string) => void;
  onStockItem: (itemId: string) => void;
  busy?: boolean;
};

const previewCount = 5;
const quantity = (value: number, unit: string) => [value.toLocaleString("ko-KR"), unit].filter(Boolean).join(" ");

export function InventoryWorkbenchHome({ snapshot, onNavigate, onOrder, onStockItem, busy = false }: Props) {
  const orders = useMemo(() => inventoryOrderRows(snapshot).filter(row => row.status === "open" || row.status === "partial"), [snapshot]);
  const shortages = useMemo(() => inventoryStockRows(snapshot)
    .filter(({ item, stock }) => item.data.active && inventoryStockBand(stock, item.data.minimumQuantity) !== "sufficient")
    .sort((a, b) => a.stock - b.stock || a.displayName.localeCompare(b.displayName, "ko", { numeric: true })), [snapshot]);
  const [orderLimit, setOrderLimit] = useState(previewCount);
  const [shortageLimit, setShortageLimit] = useState(previewCount);
  return <div className="si-workbench">
    <section aria-labelledby="si-workbench-actions">
      <h2 id="si-workbench-actions">빠른 작업</h2>
      <div className="si-workbench-shortcuts">{shortcuts.map(({ tab, description, icon }) =>
        <button type="button" className="si-workbench-shortcut" key={tab} onClick={() => onNavigate(tab)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{icon}</svg>
          <strong>{inventoryTabNames[tab]}</strong>
          <small>{description}</small>
        </button>)}</div>
    </section>
    <div className="si-workbench-panels">
      <section className="si-workbench-panel" aria-labelledby="si-workbench-orders">
        <header><h2 id="si-workbench-orders">미입고·부분 입고</h2>
          <button type="button" onClick={() => onNavigate("orders")}>발주 목록</button></header>
        {!snapshot.reorderIntents ? <p className="si-workbench-empty">이 원장에서는 발주 대기 목록을 확인할 수 없습니다.</p> :
          orders.length === 0 ? <p className="si-workbench-empty">입고 대기 중인 발주가 없습니다.</p> : <>
            <ul>{orders.slice(0, orderLimit).map(row => {
              const contents = <>
                <span className="si-workbench-product"><strong>{row.itemName}</strong>
                  <small>{orderReference(row.order)} · {row.order.vendor}</small>
                  <small>입고 {quantity(row.received, row.unit)} / 발주 {quantity(row.order.quantity, row.unit)}{!row.active && " · 보관 이력"}</small>
                </span>
                <span className="si-workbench-badge" data-attention={row.status === "partial"}>
                  {row.status === "partial" ? "부분 입고" : "입고 대기"}</span>
              </>;
              return <li key={row.order.id}>{row.active ?
                <button type="button" className="si-workbench-row" disabled={busy} onClick={() => onOrder(row.order.itemId)}>{contents}</button> :
                <div className="si-workbench-row">{contents}</div>}</li>;
            })}</ul>
            {orderLimit < orders.length && <button className="si-workbench-more" type="button" onClick={() => setOrderLimit(orderLimit + previewCount)}>
              대기 발주 더 보기 ({orderLimit}/{orders.length})</button>}
          </>}
      </section>
      <section className="si-workbench-panel" aria-labelledby="si-workbench-shortages">
        <header><h2 id="si-workbench-shortages">재고 부족</h2>
          <span className="si-workbench-badge" data-attention={shortages.length > 0}>{shortages.length.toLocaleString("ko-KR")}품목</span></header>
        {shortages.length === 0 ? <p className="si-workbench-empty">부족한 품목이 없습니다.</p> : <>
          <ul>{shortages.slice(0, shortageLimit).map(({ item, displayName, stock, productCode }) =>
            <li key={item.id}><button type="button" className="si-workbench-row" disabled={busy} onClick={() => onStockItem(item.id)}>
              <span className="si-workbench-product"><strong>{displayName}</strong>
                <small>{[productCode, item.data.location.trim() || "위치 미지정"].filter(Boolean).join(" · ")}</small></span>
              <span className="si-workbench-badge" data-attention="true">{quantity(stock, item.data.unit)} · {stock <= 0 ? "품절" : "부족"}</span>
            </button></li>)}</ul>
          {shortageLimit < shortages.length && <button className="si-workbench-more" type="button"
            onClick={() => setShortageLimit(shortageLimit + previewCount)}>부족 품목 더 보기 ({shortageLimit}/{shortages.length})</button>}
        </>}
      </section>
    </div>
  </div>;
}

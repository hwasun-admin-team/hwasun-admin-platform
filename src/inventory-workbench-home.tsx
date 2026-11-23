import { useEffect, useMemo, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { expiryReminderDays, inventoryExpiryReminders } from "./inventory-expiry-reminders";
import { inventoryJournal, journalKinds } from "./inventory-journal";
import { inventoryStockBand, inventoryStockRows, isWorkbenchSupplyCategory } from "./inventory-stock-model";
import { inventoryTabNames } from "./inventory-workflow";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-workbench-home.css";

const shortcuts = [
  { tab: "receive", description: "증빙으로 입고 검수", icon: <path d="M4 14v6h16v-6M12 3v13m-4-4 4 4 4-4" /> },
  { tab: "scan", description: "수령인과 배부 수량 확인", icon: <path d="M4 14v6h16v-6M12 16V3m-4 4 4-4 4 4" /> },
  { tab: "items", description: "물품 조회와 라벨 출력", icon: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3h4m-7 1v3h3m3-7h1m0 6v1" /></> },
  { tab: "quarterly", description: "장부와 실사 수량 대조", icon: <><rect x="5" y="5" width="14" height="16" rx="2" /><rect x="9" y="3" width="6" height="4" rx="1" /><path d="m8.5 14 2.5 2.5 4.5-5" /></> },
] as const;

type Props = {
  snapshot: InventorySnapshot;
  onNavigate: (tab: typeof shortcuts[number]["tab"] | "history") => void;
  onStockItem: (itemId: string) => void;
  busy?: boolean;
};

const previewCount = 5;
const quantity = (value: number, unit: string) => [value.toLocaleString("ko-KR"), unit].filter(Boolean).join(" ");

const recentLimit = 3;

function RecentVouchers({ direction, entries }: { direction: "입고" | "출고"; entries: ReturnType<typeof inventoryJournal> }) {
  const headingId = direction === "입고" ? "si-workbench-incoming" : "si-workbench-outgoing";
  return <section className="si-workbench-vouchers" aria-labelledby={headingId}>
    <h3 id={headingId}>{direction} 요약</h3>
    {entries.length === 0 ? <p className="si-workbench-empty">{direction} 기록이 없습니다.</p> :
      <ul>{entries.map(({ key, kind, transaction, products }) => {
        const date = transaction.record.data.date;
        return <li key={key}>
          <small><time dateTime={date}>{date}</time> · {kind === "purchase" ? "구매 입고" : journalKinds[kind]}</small>
          {products.slice(0, 2).map((product, index) => <div className="si-workbench-voucher-line" key={index}>
            <span>{product.name}</span><strong>{quantity(product.quantity, product.unit)}</strong>
          </div>)}
          {products.length > 2 && <small>외 {products.length - 2}줄</small>}
        </li>;
      })}</ul>}
  </section>;
}

export function InventoryWorkbenchHome({ snapshot, onNavigate, onStockItem, busy = false }: Props) {
  const recent = useMemo(() => {
    const journal = inventoryJournal(snapshot, false).filter(entry => !entry.transaction.voided);
    return {
      incoming: journal.filter(entry => entry.kind === "purchase" || entry.kind === "return").slice(0, recentLimit),
      outgoing: journal.filter(entry => entry.kind === "issue").slice(0, recentLimit),
    };
  }, [snapshot]);
  const stockRows = useMemo(() => inventoryStockRows(snapshot), [snapshot]);
  const shortages = useMemo(() => stockRows
    .filter(({ item, stock, category }) => item.data.active && isWorkbenchSupplyCategory(category) && inventoryStockBand(stock, item.data.minimumQuantity) !== "sufficient")
    .sort((a, b) => a.stock - b.stock || a.displayName.localeCompare(b.displayName, "ko", { numeric: true })), [stockRows]);
  const [shortageLimit, setShortageLimit] = useState(previewCount);
  const [expiryLimit, setExpiryLimit] = useState(previewCount);
  const [today, setToday] = useState(seoulToday);
  useEffect(() => {
    const midnight = Date.parse(today + "T00:00:00+09:00") + 86_400_000;
    const timer = window.setTimeout(() => setToday(seoulToday()), Math.max(1, midnight - Date.now()));
    return () => window.clearTimeout(timer);
  }, [today]);
  const expiryReminders = useMemo(() => inventoryExpiryReminders(snapshot, stockRows, today), [snapshot, stockRows, today]);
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
      <section className="si-workbench-panel" aria-labelledby="si-workbench-recent">
        <header><h2 id="si-workbench-recent">최근 변화</h2>
          <button type="button" onClick={() => onNavigate("history")}>전체 전표</button></header>
        <p className="si-workbench-scope">확정 전표 · 구분별 최근 {recentLimit}건</p>
        <div className="si-workbench-activity">
          <RecentVouchers direction="입고" entries={recent.incoming} />
          <RecentVouchers direction="출고" entries={recent.outgoing} />
        </div>
      </section>
      <section className="si-workbench-panel" aria-labelledby="si-workbench-shortages">
        <header><h2 id="si-workbench-shortages">재고 부족</h2>
          <span className="si-workbench-badge" data-attention={shortages.length > 0}>{shortages.length.toLocaleString("ko-KR")}품목</span></header>
        <p className="si-workbench-scope">사무용품·소모품</p>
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
      {expiryReminders.length > 0 && <section className="si-workbench-panel si-workbench-expiries" aria-labelledby="si-workbench-expiries">
        <header><h2 id="si-workbench-expiries">소비기한 임박</h2>
          <span className="si-workbench-badge">{expiryReminders.length.toLocaleString("ko-KR")}건</span></header>
        <p className="si-workbench-scope">재고가 있는 물품 · 기한 경과 및 {expiryReminderDays}일 이내</p>
        <ul>{expiryReminders.slice(0, expiryLimit).map(({ row, expiresOn, daysLeft }) =>
          <li key={row.item.id + "/" + expiresOn}><button type="button" className="si-workbench-row" disabled={busy} onClick={() => onStockItem(row.item.id)}>
            <span className="si-workbench-product"><strong>{row.displayName}</strong>
              <small><time dateTime={expiresOn}>{expiresOn}</time>{row.item.data.location.trim() && " · " + row.item.data.location.trim()}</small></span>
            <span className="si-workbench-badge" data-expired={daysLeft < 0} data-attention={daysLeft === 0}>
              {daysLeft < 0 ? `${-daysLeft}일 경과` : daysLeft === 0 ? "오늘까지" : `${daysLeft}일 남음`}
            </span>
          </button></li>)}</ul>
        {expiryLimit < expiryReminders.length && <button className="si-workbench-more" type="button" onClick={() => setExpiryLimit(expiryLimit + previewCount)}>
          소비기한 더 보기 ({expiryLimit}/{expiryReminders.length})</button>}
      </section>}
    </div>
  </div>;
}

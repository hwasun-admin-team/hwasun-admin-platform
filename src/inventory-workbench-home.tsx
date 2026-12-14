import { useEffect, useMemo, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { expiryReminderDays, inventoryExpiryReminders } from "./inventory-expiry-reminders";
import { inventoryJournal, journalKinds } from "./inventory-journal";
import { inventoryStockBand, inventoryStockRows, isWorkbenchSupplyCategory } from "./inventory-stock-model";
import { inventoryTabNames } from "./inventory-workflow";
import type { InventorySnapshot } from "./smart-inventory-types";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./inventory-workbench-home.css";

const shortcuts = [
  { tab: "receive", description: "증빙으로 등록", icon: "attach" },
  { tab: "scan", description: "물품 대장·명부 또는 QR", icon: "scan" },
  { tab: "stock", description: "수량·위치 조회", icon: "archive" },
  { tab: "quarterly", description: "장부·실물 대조", icon: "checklist" },
] as const;

type Props = {
  snapshot: InventorySnapshot;
  onNavigate: (tab: typeof shortcuts[number]["tab"] | "history") => void;
  onVoucher: (key: string) => void;
  onStockItem: (itemId: string) => void;
  busy?: boolean;
  showReceiving?: boolean;
  pending: { id: string; name: string; status: string }[];
  onResume: (id: string) => void;
};

const previewCount = 5;
const quantity = (value: number, unit: string) => [value.toLocaleString("ko-KR"), unit].filter(Boolean).join(" ");

const recentLimit = 3;

function RecentVouchers({ direction, entries, onVoucher, busy }: { direction: "입고" | "출고"; entries: ReturnType<typeof inventoryJournal>; onVoucher: Props["onVoucher"]; busy: boolean }) {
  const headingId = direction === "입고" ? "si-workbench-incoming" : "si-workbench-outgoing";
  return <section className="si-workbench-vouchers" data-flow={direction === "입고" ? "in" : "out"} aria-labelledby={headingId}>
    <h3 id={headingId}>{direction} 요약</h3>
    {entries.length === 0 ? <p className="si-workbench-empty">{direction} 기록이 없습니다.</p> :
      <ul>{entries.map(({ key, kind, transaction, products }) => {
        const date = transaction.record.data.date;
        return <li key={key}><button type="button" className="si-voucher-open" disabled={busy} onClick={() => onVoucher(key)} aria-label={date + " " + direction + " 전표 보기 · " + (products[0]?.name ?? "품목 미기재")}>
          <span className="si-workbench-voucher-heading"><time dateTime={date}>{date}</time><span>{kind === "purchase" ? "구매 입고" : journalKinds[kind]}</span></span>
          {products.slice(0, 2).map((product, index) => <span className="si-workbench-voucher-line" key={index}>
            <span>{product.name}</span><strong>{quantity(product.quantity, product.unit)}</strong>
          </span>)}
          {products.length > 2 && <small>외 {products.length - 2}줄</small>}
        </button></li>;
      })}</ul>}
  </section>;
}

export function InventoryWorkbenchHome({ snapshot, onNavigate, onVoucher, onStockItem, busy = false, showReceiving = true, pending, onResume }: Props) {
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
    <section aria-label="작업 바로가기">
      <div className="si-workbench-shortcuts">{shortcuts.filter(({ tab }) => showReceiving || tab !== "receive").map(({ tab, description, icon }) =>
        <button type="button" className="si-workbench-shortcut" key={tab} onClick={() => onNavigate(tab)}>
          <span className="si-workbench-shortcut-icon" aria-hidden="true"><WorkflowActionIcon icon={icon} /></span>
          <span><strong>{inventoryTabNames[tab]}</strong><small>{description}</small></span>
        </button>)}</div>
    </section>
    {showReceiving && pending.length > 0 && <section className="si-workbench-panel si-workbench-pending" aria-labelledby="si-pending-title">
      <header><h2 id="si-pending-title">입고 이어서 하기</h2>
        <span className="si-workbench-badge" data-attention="true">미확정 {pending.length}건</span></header>
      <p className="si-workbench-scope">이 창에서 작업 중인 증빙입니다. 창을 닫으면 검수 내용이 사라집니다.</p>
      <ul>{pending.map(row => <li key={row.id}>
        <button type="button" className="si-workbench-row" disabled={busy} onClick={() => onResume(row.id)}>
          <span className="si-workbench-product"><strong>{row.name}</strong><small>{row.status}</small></span>
          <span className="si-workbench-resume">이어서 보기</span>
        </button>
      </li>)}</ul>
    </section>}
    <div className="si-workbench-panels">
      <section className="si-workbench-panel" aria-labelledby="si-workbench-recent">
        <header><h2 id="si-workbench-recent">최근 변화</h2>
          <button type="button" onClick={() => onNavigate("history")}>전체 전표</button></header>
        <div className="si-workbench-activity">
          <RecentVouchers direction="입고" entries={recent.incoming} onVoucher={onVoucher} busy={busy} />
          <RecentVouchers direction="출고" entries={recent.outgoing} onVoucher={onVoucher} busy={busy} />
        </div>
      </section>
      <div className="si-workbench-alerts">
        <section className="si-workbench-panel" aria-labelledby="si-workbench-shortages">
          <header><h2 id="si-workbench-shortages">사무·소모품 재고 부족</h2>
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
        <section className="si-workbench-panel si-workbench-expiries" aria-labelledby="si-workbench-expiries">
          <header><h2 id="si-workbench-expiries">소비기한 임박</h2>
            {snapshot.stockExpiries && <span className="si-workbench-badge" data-attention={expiryReminders.length > 0}>{expiryReminders.length.toLocaleString("ko-KR")}건</span>}</header>
          <p className="si-workbench-scope">재고가 있는 물품 · 기한 경과 및 {expiryReminderDays}일 이내</p>
          {expiryReminders.length === 0 ? <p className="si-workbench-empty">
            {snapshot.stockExpiries ? "소비기한이 임박한 품목이 없습니다." : "소비기한 정보를 확인할 수 없습니다."}
          </p> : <ul>{expiryReminders.slice(0, expiryLimit).map(({ row, expiresOn, daysLeft }) =>
            <li key={row.item.id + "/" + expiresOn}><button type="button" className="si-workbench-row" disabled={busy} onClick={() => onStockItem(row.item.id)}>
              <span className="si-workbench-product"><strong>{row.displayName}</strong>
                <small><time dateTime={expiresOn}>{expiresOn}</time>{row.item.data.location.trim() && " · " + row.item.data.location.trim()}</small></span>
              <span className="si-workbench-badge" data-expired={daysLeft < 0} data-attention={daysLeft === 0}>
                {daysLeft < 0 ? `${-daysLeft}일 경과` : daysLeft === 0 ? "오늘까지" : `${daysLeft}일 남음`}
              </span>
            </button></li>)}</ul>}
          {expiryLimit < expiryReminders.length && <button className="si-workbench-more" type="button" onClick={() => setExpiryLimit(expiryLimit + previewCount)}>
            소비기한 더 보기 ({expiryLimit}/{expiryReminders.length})</button>}
        </section>
      </div>
    </div>
  </div>;
}

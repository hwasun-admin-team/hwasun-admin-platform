import { useEffect, useMemo, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { expiryReminderDays, inventoryExpiryReminders } from "./inventory-expiry-reminders";
import { inventoryIssueGroups, inventoryJournal, journalKinds } from "./inventory-journal";
import { IssueGroupPanel, issueRange, issueTotals } from "./inventory-issue-summary";
import { inventoryStockBand, inventoryStockRows, isWorkbenchSupplyCategory } from "./inventory-stock-model";
import { inventoryTabNames } from "./inventory-workflow";
import { InventoryDialog } from "./inventory-dialog";
import type { ChangeAlert } from "./inventory-alert-trash";
import { InventoryArt } from "./inventory-art";
import type { InventorySnapshot } from "./smart-inventory-types";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./inventory-workbench-home.css";

const shortcuts = [
  { tab: "receive", description: "증빙으로 입고" },
  { tab: "scan", description: "대장·명부·QR" },
  { tab: "stock", description: "수량·위치 조회" },
  { tab: "quarterly", description: "장부·실물 대조" },
] as const;

type Props = {
  snapshot: InventorySnapshot;
  onNavigate: (tab: typeof shortcuts[number]["tab"] | "history") => void;
  onVoucher: (key: string) => void;
  onStockItem: (itemId: string) => void;
  onAlertChange?: ChangeAlert;
  busy?: boolean;
  showReceiving?: boolean;
  readRecipients?: boolean;
  pending: { id: string; name: string; status: string }[];
  onResume: (id: string) => void;
};

const previewCount = 5;
const quantity = (value: number, unit: string) => [value.toLocaleString("ko-KR"), unit].filter(Boolean).join(" ");

const recentLimit = 3;

function RecentIssues({ groups, onVoucher, busy }: {
  groups: ReturnType<typeof inventoryIssueGroups>; onVoucher: Props["onVoucher"]; busy: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const current = groups.find(group => group.entries.some(entry => entry.key === selected));
  return <section className="si-workbench-vouchers" data-flow="out" aria-labelledby="si-workbench-outgoing">
    <h3 id="si-workbench-outgoing"><WorkflowActionIcon icon="scan" />출고 요약</h3>
    {!groups.length ? <p className="si-workbench-empty">출고 기록이 없습니다.</p> : <ul>{groups.map(group => {
      const { entries, products } = group;
      const first = entries[0], date = first.transaction.record.data.date;
      const multiple = entries.length > 1;
      return <li key={first.key}><button type="button" className="si-voucher-open" disabled={busy} aria-haspopup="dialog"
        onClick={() => multiple ? setSelected(first.key) : onVoucher(first.key)}
        aria-label={[date, multiple ? "출고 내역 보기" : "출고 전표 보기", first.products[0]?.name, issueTotals(group)].join(" · ")}>
        <span className="si-workbench-voucher-heading"><time dateTime={date}>{date}</time><span>{issueRange(group)}</span></span>
        <span className="si-workbench-voucher-line"><span>{first.products[0]?.name}{products.size > 1 && " 외 " + (products.size - 1) + "종"}</span>
          <span className="si-issue-arrow" aria-hidden="true" /></span>
        <span className="si-issue-totals">{issueTotals(group)}</span>
      </button></li>;
    })}</ul>}
    {current && <InventoryDialog wide title="출고 내역" onClose={() => setSelected(null)}>
      <IssueGroupPanel group={current} onVoucher={onVoucher} busy={busy} />
    </InventoryDialog>}
  </section>;
}

function RecentReceipts({ entries, onVoucher, busy }: { entries: ReturnType<typeof inventoryJournal>; onVoucher: Props["onVoucher"]; busy: boolean }) {
  return <section className="si-workbench-vouchers" data-flow="in" aria-labelledby="si-workbench-incoming">
    <h3 id="si-workbench-incoming"><WorkflowActionIcon icon="archive" />입고 요약</h3>
    {entries.length === 0 ? <p className="si-workbench-empty">입고 기록이 없습니다.</p> :
      <ul>{entries.map(({ key, kind, transaction, products }) => {
        const date = transaction.record.data.date;
        return <li key={key}><button type="button" className="si-voucher-open" disabled={busy} onClick={() => onVoucher(key)} aria-label={date + " 입고 전표 보기 · " + (products[0]?.name ?? "품목 미기재")}>
          <span className="si-workbench-voucher-heading"><time dateTime={date}>{date}</time><span>{kind === "purchase" ? "구매 입고" : journalKinds[kind]}</span></span>
          {products.slice(0, 2).map((product, index) => <span className="si-workbench-voucher-line" key={index}>
            <span>{product.name}</span><strong>{quantity(product.quantity, product.unit)}</strong>
          </span>)}
          {products.length > 2 && <small>외 {products.length - 2}줄</small>}
        </button></li>;
      })}</ul>}
  </section>;
}

export function InventoryWorkbenchHome({ snapshot, onNavigate, onVoucher, onStockItem, onAlertChange, busy = false, showReceiving = true, pending, onResume, readRecipients = false }: Props) {
  const recent = useMemo(() => {
    const journal = inventoryJournal(snapshot, readRecipients).filter(entry => !entry.transaction.voided);
    return {
      incoming: journal.filter(entry => entry.kind === "purchase" || entry.kind === "return").slice(0, recentLimit),
      outgoing: inventoryIssueGroups(snapshot, journal).slice(0, recentLimit),
    };
  }, [snapshot, readRecipients]);
  const excluded = useMemo(() => new Set(snapshot.shortageAlertExclusions ?? []), [snapshot.shortageAlertExclusions]);
  const [change, setChange] = useState<{ id: string; name: string; revision: number } | null>(null);
  const stockRows = useMemo(() => inventoryStockRows(snapshot), [snapshot]);
  const shortages = useMemo(() => stockRows
    .filter(({ item, stock, category }) => item.data.active && !excluded.has(item.id) && isWorkbenchSupplyCategory(category) && inventoryStockBand(stock, item.data.minimumQuantity) !== "sufficient")
    .sort((a, b) => a.stock - b.stock || a.displayName.localeCompare(b.displayName, "ko", { numeric: true })), [stockRows, excluded]);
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
      <div className="si-workbench-shortcuts">{shortcuts.filter(({ tab }) => showReceiving || tab !== "receive").map(({ tab, description }) =>
        <button type="button" className="si-workbench-shortcut" data-task={tab} key={tab} onClick={() => onNavigate(tab)}>
          <InventoryArt kind={tab} />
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
      <div className="si-workbench-alerts">
        <section className="si-workbench-panel" aria-labelledby="si-workbench-shortages">
          <header>
            <InventoryArt kind="shortage" /><h2 id="si-workbench-shortages">사무·소모품 수량 부족</h2>
            <span className="si-alert-count" data-attention={shortages.length > 0}><b>{shortages.length.toLocaleString("ko-KR")}</b>품목</span>
          </header>

          {shortages.length > 0 && <>
            <ul>{shortages.slice(0, shortageLimit).map(({ item, displayName, stock, productCode }) =>
              <li key={item.id} className="si-shortage-row"><button type="button" className="si-workbench-row" disabled={busy} onClick={() => onStockItem(item.id)}>
                <span className="si-workbench-product"><strong>{displayName}</strong>
                  <small>{[productCode, item.data.location.trim() || "위치 미지정"].filter(Boolean).join(" · ")}</small>
                  {item.data.minimumQuantity > 0 && <small>최소 수량 {quantity(item.data.minimumQuantity, item.data.unit)}</small>}</span>
                <span className="si-workbench-badge" data-expired={stock <= 0} data-attention="true">{quantity(stock, item.data.unit)} · {stock <= 0 ? "품절" : "부족"}</span>
              </button>
                {onAlertChange && <button type="button" className="si-alert-remove" aria-label={displayName + " 부족 알림 삭제"} aria-haspopup="dialog"
                  disabled={busy} onClick={() => setChange({ id: item.id, name: displayName, revision: snapshot.revision })}>
                  <WorkflowActionIcon icon="trash" />
                  <span aria-hidden="true">알림 삭제</span>
                </button>}
              </li>)}</ul>
            {shortageLimit < shortages.length && <button className="si-workbench-more" type="button"
              onClick={() => setShortageLimit(shortageLimit + previewCount)}>부족 품목 더 보기 ({shortageLimit}/{shortages.length})</button>}
          </>}
          {onAlertChange && change && <InventoryDialog title="부족 알림 삭제" onClose={() => setChange(null)}>
            <strong className="si-alert-name">{change.name}</strong>
            <p>교육원 모든 직원의 수량 부족 알림에서 사라집니다. 재고와 입출고 기록은 그대로 유지됩니다.</p>
            <p className="si-help">{snapshot.shortageAlertTrash
              ? "3일 동안 복원할 수 있고 이후 자동 삭제됩니다. 재고가 충분해졌다가 다시 부족해지면 새 알림이 표시됩니다."
              : "이 공동 원장에는 자동 삭제 기능이 아직 연결되지 않았습니다. 휴지통의 알림에서 직접 복원할 수 있습니다."}</p>
            <div className="si-actions">
              <button type="button" onClick={() => setChange(null)}>취소</button>
              <button type="button" className="si-primary" disabled={busy} onClick={() => {
                setChange(null);
                void onAlertChange({ type: "setShortageAlert", id: change.id, excluded: true, expectedInventoryRevision: change.revision });
              }}>휴지통으로 이동</button>
            </div>
          </InventoryDialog>}
        </section>
        <section className="si-workbench-panel si-workbench-expiries" aria-labelledby="si-workbench-expiries">
          <header>
            <InventoryArt kind="expiry" /><h2 id="si-workbench-expiries">소비기한 임박</h2>
            {snapshot.stockExpiries && <span className="si-alert-count" data-attention={expiryReminders.length > 0}><b>{expiryReminders.length.toLocaleString("ko-KR")}</b>건</span>}
          </header>
          {expiryReminders.length > 0 && <p className="si-workbench-scope">보유 물품 중 기한이 지났거나 {expiryReminderDays}일 이내인 물품</p>}
          {!snapshot.stockExpiries && <p className="si-workbench-empty">소비기한 정보를 확인할 수 없습니다.</p>}
          {expiryReminders.length > 0 && <ul>{expiryReminders.slice(0, expiryLimit).map(({ row, expiresOn, daysLeft }) =>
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
      <section className="si-workbench-panel" aria-labelledby="si-workbench-recent">
        <header><h2 id="si-workbench-recent">최근 변화</h2>
          <button type="button" onClick={() => onNavigate("history")}>전체 전표</button></header>
        <div className="si-workbench-activity">
          <RecentReceipts entries={recent.incoming} onVoucher={onVoucher} busy={busy} />
          <RecentIssues groups={recent.outgoing} onVoucher={onVoucher} busy={busy} />
        </div>
      </section>
    </div>
  </div>;
}

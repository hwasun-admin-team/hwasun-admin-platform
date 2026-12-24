import { useEffect, useMemo, useRef, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";
import { AlertTrashContents, recoverableAlerts, type ChangeAlert } from "./inventory-alert-trash";
import { WorkflowActionIcon } from "./workflow-action-button";
import { outstandingLoans } from "./inventory-outstanding-loans";
import { inventoryPackageName } from "./inventory-package-name";
import type { StockOrganize } from "./inventory-stock-group-editor";
import type { StockItem } from "./inventory-stock-model";
import type { InventorySnapshot } from "./smart-inventory-types";

export const trashLimit = 500;
export type TrashTarget =
  | { type: "trashItems"; revision: number; rows: StockItem[] }
  | { type: "restoreItems"; revision: number };

const deadline = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const unconfirmed = "처리 결과를 확인하지 못했습니다. 창을 닫고 공동 원장의 최신 내용을 확인하세요.";

function recoverableItems(snapshot: InventorySnapshot, now: number) {
  const items = new Map(snapshot.operations.items.map(item => [item.id, item.data]));
  const codes = new Map(snapshot.itemNumbers?.map(row => [row.itemId, row.productCode]));
  return (snapshot.itemTrash ?? []).flatMap(({ itemId, expiresAt }) => {
    const item = items.get(itemId);
    if (!item || !expiresAt || !(Date.parse(expiresAt) > now)) return [];
    return [{ id: itemId, name: inventoryPackageName(item.name, item.spec), code: codes.get(itemId), expiresAt }];
  }).sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
}

export function canRestoreStock(snapshot: InventorySnapshot) {
  return !!(snapshot.permissions.write && snapshot.canTrashItems && snapshot.itemTrash &&
    snapshot.groups && snapshot.quarterlyAudits && snapshot.itemRegistrations);
}

type TrashProps = {
  snapshot: InventorySnapshot; currentSnapshot: () => InventorySnapshot | null | undefined;
  disabled: boolean; onSave: StockOrganize; onAlertChange?: ChangeAlert;
};

export function InventoryTrashButton(props: TrashProps) {
  const [target, setTarget] = useState<TrashTarget | null>(null);
  if (!props.onAlertChange && !canRestoreStock(props.snapshot)) return null;
  const close = () => setTarget(null);
  return <>
    <button type="button" className="si-alert-trash" aria-haspopup="dialog" aria-label="휴지통" title="휴지통"
      onClick={() => setTarget({ type: "restoreItems", revision: props.snapshot.revision })}>
      <WorkflowActionIcon icon="trash" /><span>휴지통</span>
    </button>
    {target && <InventoryTrashDialog {...props} target={target} initialSection="alerts"
      onClose={close} onSuccess={close} />}
  </>;
}

export function InventoryTrashDialog({ target, snapshot, currentSnapshot, openOrders, disabled, onSave, onAlertChange, initialSection = "items", onSuccess, onClose }: TrashProps & {
  target: TrashTarget; openOrders?: ReadonlySet<string>; initialSection?: "alerts" | "items";
  onSuccess: () => void; onClose: () => void;
}) {
  const deleting = target.type === "trashItems";
  const [section, setSection] = useState(initialSection);
  const itemsAvailable = canRestoreStock(snapshot);
  const showAlerts = !deleting && !!onAlertChange && (section === "alerts" || !itemsAvailable);
  const [checked, setChecked] = useState(() => new Set<string>());
  const [now, setNow] = useState(Date.now);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const stale = target.revision !== snapshot.revision;
  const locked = saving || disabled || stale;
  const entries = useMemo(() => deleting || !itemsAvailable ? [] : recoverableItems(snapshot, now), [snapshot, now, deleting, itemsAvailable]);
  const alerts = deleting || !onAlertChange ? [] : recoverableAlerts(snapshot, now);
  const nextExpiry = alerts.reduce((time, row) => row.expiresAt ? Math.min(time, Date.parse(row.expiresAt)) : time,
    entries.length ? Date.parse(entries[0].expiresAt) : Infinity);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const refresh = () => setNow(Date.now());
    const timer = window.setTimeout(refresh, Math.min(86_400_000, Math.max(0, nextExpiry - Date.now()) + 1));
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [nextExpiry, now]);
  const selected = entries.filter(entry => checked.has(entry.id)).map(entry => entry.id);
  const loans = useMemo(() => new Set(deleting ? outstandingLoans(snapshot).map(row => row.itemId) : []), [snapshot, deleting]);
  const blocked = deleting && (!openOrders || target.rows.some(({ item }) => loans.has(item.id) || openOrders.has(item.id)));
  const stocked = deleting ? target.rows.filter(row => row.stock > 0).length : 0;
  function toggle(id: string) {
    const next = new Set(selected);
    if (!next.delete(id) && next.size < trashLimit) next.add(id);
    setChecked(next);
  }
  async function submit(itemIds: string[]) {
    if (locked || blocked || submitting.current || !itemIds.length || itemIds.length > trashLimit) return;
    const latest = currentSnapshot();
    if (!latest?.permissions.write || !latest.canTrashItems || !latest.itemTrash || latest.revision !== target.revision ||
        latest.actorId !== snapshot.actorId || latest.projectId !== snapshot.projectId) {
      setError("공동 원장이 변경되었습니다. 창을 닫고 목록을 다시 확인하세요.");
      return;
    }
    if (!deleting) {
      const valid = new Set(recoverableItems(latest, Date.now()).map(row => row.id));
      if (itemIds.some(id => !valid.has(id))) {
        setNow(Date.now());
        setError("복원 기한이 지난 물품이 있습니다. 남은 물품을 다시 확인하세요.");
        return;
      }
    }
    submitting.current = true; setSaving(true); setError("");
    try {
      const saved = await onSave({ type: target.type, id: itemIds[0], itemIds, expectedInventoryRevision: target.revision });
      if (saved) onSuccess();
      else setError(unconfirmed);
    } catch { setError(unconfirmed); }
    finally { submitting.current = false; setSaving(false); }
  }
  return <InventoryDialog title={deleting ? "선택 물품 삭제" : "휴지통"} closeDisabled={saving} onClose={onClose}>
    {!deleting && onAlertChange && itemsAvailable && <div className="si-trash-sections" role="group" aria-label="휴지통 구분">
      <button type="button" aria-label="물품 대장" aria-description={entries.length + "종"} aria-pressed={!showAlerts} disabled={saving} onClick={() => setSection("items")}>
        <WorkflowActionIcon icon="archive" />물품 대장<span>{entries.length}</span>
      </button>
      <button type="button" aria-label="알림" aria-description={alerts.length + "건"} aria-pressed={showAlerts} disabled={saving} onClick={() => setSection("alerts")}>
        <WorkflowActionIcon icon="bellOn" />알림<span>{alerts.length}</span>
      </button>
    </div>}
    {showAlerts && onAlertChange ? <>
      <AlertTrashContents snapshot={snapshot} entries={alerts} refresh={() => setNow(Date.now())}
        busy={locked} onChange={onAlertChange} onClose={onClose} />
      {stale && <p role="alert">공동 원장이 갱신되었습니다. 휴지통을 다시 열어 주세요.</p>}
    </> :
    <div className="si-trash" aria-busy={saving}>
      {deleting ? <>
        <p><strong>선택한 물품 {target.rows.length}종</strong>을 교육원 전체의 물품 대장에서 삭제합니다.</p>
        {stocked > 0 && <p className="si-trash-warning">재고가 남아 있는 물품이 {stocked}종입니다. 삭제하면 재고 현황에서 빠지며 출고로 기록되지 않습니다.</p>}
        <p className="si-trash-note">미반납 대여품은 반납하고 진행 중인 발주는 입고하거나 종결한 뒤 삭제하세요.</p>
        <ul className="si-trash-items" aria-label="삭제할 물품">
          {target.rows.map(({ item, displayName, stock, productCode }) => <li key={item.id}>
            <div><strong>{displayName}</strong>{productCode && <small>{productCode}</small>}
              {loans.has(item.id) && <small className="si-trash-blocked">미반납 대여품</small>}
              {openOrders?.has(item.id) && <small className="si-trash-blocked">진행 중인 발주</small>}
            </div>
            <span className="si-trash-stock">재고 {stock.toLocaleString("ko-KR")}{item.data.unit}</span>
          </li>)}
        </ul>
      </> : entries.length ? <>
          <p><strong>복원 가능 {entries.length}종</strong> · 기한이 가까운 순 (한국 시간)</p>
          <div className="si-trash-tools">
            <button type="button" disabled={locked}
              onClick={() => setChecked(selected.length ? new Set() : new Set(entries.slice(0, trashLimit).map(row => row.id)))}>
              {selected.length ? "선택 해제" : entries.length > trashLimit ? "앞 " + trashLimit + "종 선택" : "전체 선택"}
            </button>
            <span role="status">선택 {selected.length}종</span>
          </div>
          <ul className="si-trash-items" aria-label="복원할 물품">
            {entries.map(({ id, name, code, expiresAt }) => <li key={id}>
              <label>
                <input type="checkbox" aria-label={name + " 복원 선택"} checked={checked.has(id)}
                  disabled={locked || !checked.has(id) && selected.length >= trashLimit} onChange={() => toggle(id)} />
                <span><strong>{name}</strong>{code && <small>{code}</small>}
                  <small>복원 기한 <time dateTime={expiresAt}>{deadline.format(Date.parse(expiresAt))}</time></small>
                </span>
              </label>
              <button type="button" aria-label={name + " 복원"} disabled={locked} onClick={() => void submit([id])}>복원</button>
            </li>)}
          </ul>
      </> : <p className="si-trash-empty">휴지통에 복원할 물품이 없습니다.</p>}
      <p className="si-trash-note"><strong>3일(72시간)</strong>이 지나면 휴지통에서 자동 삭제되어 복원할 수 없습니다. 입출고 이력은 남습니다.</p>
      <div className="si-trash-footer">
        {saving ? <p role="status">{deleting ? "휴지통으로 이동하고 있습니다." : "물품을 복원하고 있습니다."}</p>
          : stale || error || blocked ? <p role="alert">{stale ? "공동 원장이 갱신되었습니다. 창을 닫고 물품을 다시 선택하세요."
            : error || "미반납 대여품이나 진행 중인 발주가 있는 물품은 삭제할 수 없습니다."}</p> : null}
        <button type="button" disabled={saving} onClick={onClose}>{deleting ? "취소" : "닫기"}</button>
        {deleting ? <button type="button" className="si-trash-confirm" disabled={locked || blocked}
          onClick={() => void submit(target.rows.map(row => row.item.id))}>휴지통으로 이동</button>
          : !!entries.length && <button type="button" className="si-primary" disabled={locked || !selected.length}
            onClick={() => void submit(selected)}>선택 복원</button>}
      </div>
    </div>}
  </InventoryDialog>;
}

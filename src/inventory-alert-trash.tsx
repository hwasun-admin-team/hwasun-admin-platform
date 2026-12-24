import { useEffect, useMemo, useRef, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";
import { inventoryPackageName } from "./inventory-package-name";
import type { InventoryCommand, InventorySnapshot } from "./smart-inventory-types";
import { WorkflowActionIcon } from "./workflow-action-button";

export type ChangeAlert = (command: Extract<InventoryCommand, { type: "setShortageAlert" }>) => Promise<boolean>;

const deadline = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function recoverableAlerts(snapshot: InventorySnapshot, now: number) {
  // Older ledgers share dismissals but send no deletion dates. Never invent one on a device.
  return snapshot.shortageAlertTrash?.filter(row => Date.parse(row.expiresAt) > now)
    ?? (snapshot.shortageAlertExclusions ?? []).map(itemId => ({ itemId, expiresAt: null }));
}

export function AlertTrashContents({ snapshot, entries, refresh, busy, onChange, onClose }: {
  snapshot: InventorySnapshot; entries: ReturnType<typeof recoverableAlerts>; refresh: () => void;
  busy: boolean; onChange: ChangeAlert; onClose: () => void;
}) {
  const status = useRef<HTMLParagraphElement>(null);
  const [selected, setSelected] = useState<{ id: string; revision: number } | null>(null);
  const names = useMemo(() => new Map(snapshot.operations.items.map(({ id, data }) =>
    [id, inventoryPackageName(data.name, data.spec)])), [snapshot.operations.items]);
  const current = entries.find(row => row.itemId === selected?.id);
  useEffect(() => {
    if (selected && !current) status.current?.focus();
  }, [selected, current]);
  return (
    <div className="si-alert-bin">
      {snapshot.shortageAlertTrash ? <>
        <p>교육원에서 지운 수량 부족 알림은 <strong>3일 후 자동 삭제</strong>됩니다. 물품과 입출고 기록은 그대로 남아요.</p>
        <p className="si-help">삭제 예정 시각은 한국 시간입니다. 재고가 충분해지면 해당 알림은 사라집니다.</p>
      </> : <p>알림 자동 삭제는 아직 연결되지 않았습니다. 알림은 직접 복원할 수 있습니다.</p>}
      <p ref={status} tabIndex={-1} role="status" className="si-bin-status">{selected && !current ? "복원할 수 있는 시간이 지났거나 이미 처리된 알림입니다." : !entries.length ? "복원할 알림이 없습니다." : ""}</p>
      {entries.length > 0 && <ul>{entries.map(({ itemId, expiresAt }) => <li key={itemId}>
        <div><strong>{names.get(itemId)}</strong>
          {expiresAt && <time dateTime={expiresAt}>{deadline.format(new Date(expiresAt))} 자동 삭제</time>}</div>
        <button type="button" disabled={busy} aria-label={names.get(itemId) + " 알림 복원"} aria-haspopup="dialog"
          onClick={() => { refresh(); setSelected({ id: itemId, revision: snapshot.revision }); }}>
          <WorkflowActionIcon icon="bellOn" />복원
        </button>
      </li>)}</ul>}
      {selected && current && <InventoryDialog title="부족 알림 복원" onClose={() => setSelected(null)}>
        <strong className="si-alert-name">{names.get(selected.id)}</strong>
        <p>수량이 부족하면 같은 교육원의 모든 직원에게 다시 표시됩니다.</p>
        <div className="si-actions">
          <button type="button" onClick={() => setSelected(null)}>취소</button>
          <button type="button" className="si-primary" disabled={busy} onClick={() => {
            if (current.expiresAt && Date.parse(current.expiresAt) <= Date.now()) { refresh(); return; }
            onClose();
            void onChange({ type: "setShortageAlert", id: selected.id, excluded: false, expectedInventoryRevision: selected.revision });
          }}>교육원 전체에 복원</button>
        </div>
      </InventoryDialog>}
    </div>
  );
}

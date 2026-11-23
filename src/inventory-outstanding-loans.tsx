import { useMemo, useState } from "react";
import { inventoryPackageName } from "./inventory-package-name";
import type { InventorySnapshot } from "./smart-inventory-types";

export function outstandingLoans(snapshot: InventorySnapshot, itemId?: string) {
  if (!snapshot.permissions.recipients) return [];
  const items = new Map(snapshot.operations.items.filter(row => row.data.kind === "loan" && (!itemId || row.id === itemId)).map(row => [row.id, row.data]));
  const borrowers = new Map(snapshot.operations.learners.map(row => [row.id, row.data]));
  const balances = new Map<string, { itemId: string; learnerId: string; name: string; holder: string; institutionNumber: string; canReturn: boolean; unit: string; quantity: number }>();
  for (const { data } of snapshot.operations.movements) {
    const item = items.get(data.itemId);
    if (!item || !data.learnerId || data.kind === "adjust") continue;
    const key = data.itemId + ":" + data.learnerId;
    let loan = balances.get(key);
    if (!loan) {
      const borrower = borrowers.get(data.learnerId);
      loan = { itemId: data.itemId, learnerId: data.learnerId, name: inventoryPackageName(item.name, item.spec),
        holder: borrower?.name || "수령인 확인 범위 밖", institutionNumber: borrower?.institutionNumber ?? "", canReturn: !!borrower, unit: item.unit, quantity: 0 };
      balances.set(key, loan);
    }
    loan.quantity += data.kind === "issue" ? data.quantity : -data.quantity;
  }
  return [...balances.values()].filter(loan => loan.quantity > 0)
    .sort((a, b) => a.holder.localeCompare(b.holder, "ko") || a.name.localeCompare(b.name, "ko") || a.learnerId.localeCompare(b.learnerId));
}

export function OutstandingLoans({ snapshot, disabled, onReturn }: {
  snapshot: InventorySnapshot; disabled: boolean; onReturn: (loan: { itemId: string; learnerId: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(30);
  const all = useMemo(() => open ? outstandingLoans(snapshot) : [], [snapshot, open]);
  const results = all.filter(row => (row.holder + " " + row.name).toLocaleLowerCase("ko").includes(query.trim().toLocaleLowerCase("ko")));
  return <details className="si-loan-balances" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>대여품 미반납 조회</summary>
    {open && <div>
      <label className="si-field">수령인·대여품 찾기<input type="search" value={query} onChange={e => { setQuery(e.target.value); setLimit(30); }} /></label>
      {results.length ? <ul>{results.slice(0, limit).map(row => <li key={row.itemId + ":" + row.learnerId}>
        <span><strong>{row.name}</strong><small>{row.holder} · 미반납 {row.quantity.toLocaleString("ko-KR")}{row.unit}</small></span>
        <button type="button" disabled={disabled || !row.canReturn} onClick={() => onReturn(row)}>반납 등록</button>
      </li>)}</ul> : <p>{all.length ? "검색 조건에 맞는 대여품이 없습니다." : "현재 미반납 대여품이 없습니다."}</p>}
      {results.length > limit && <button type="button" onClick={() => setLimit(n => n + 30)}>대여품 더 보기</button>}
    </div>}
  </details>;
}

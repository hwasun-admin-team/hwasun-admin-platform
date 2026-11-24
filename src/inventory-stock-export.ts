import { unassignedPurposeLabel } from "./inventory-stock-groups";
import type { StockItem } from "./inventory-stock-model";

export const stockDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
});

export function stockExportRows(items: readonly StockItem[], includePurposes = false) {
  const header = ["연번", "고유번호", "물품명", "규격", "단위", "현재 재고", "최소 재고", "최소 재고 부족분",
    "보관 위치", "관", "항", "목", "최근 입고 단가", "등록일", "최근 입출고일", "사용 상태"];
  if (includePurposes) header.push("용도분류", "등록 구분");
  return [header, ...items.map(row => {
    const { item: { data }, category } = row;
    return [row.serial ?? null, row.productCode ?? "", row.displayName, data.spec, data.unit, row.stock, data.minimumQuantity,
      data.active ? Math.max(0, data.minimumQuantity - row.stock) : null, data.location.trim() || "기타 위치",
      category.gwan, category.hang, category.mok, row.latestPurchase?.unitPrice ?? null,
      row.registeredAt ? stockDate.format(new Date(row.registeredAt)) : "", row.lastActivity, data.active ? "사용" : "보관 이력",
      ...(includePurposes ? [row.purposeName || unassignedPurposeLabel, row.quick ? "간단 등록" : "정식 등록"] : [])];
  })];
}

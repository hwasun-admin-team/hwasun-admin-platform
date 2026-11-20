export const inventorySheetLabels = {
  serial: "연번",
  productCode: "고유번호",
  name: "물품명",
  spec: "규격",
  quantity: "수량",
  unitPrice: "단가",
  amount: "금액",
  location: "보관 위치",
  category: "구분(물품분류)",
} as const;

export type InventorySheetColumnKey = keyof typeof inventorySheetLabels;
export type InventoryScanField = Exclude<InventorySheetColumnKey, "serial" | "productCode">;

const columns = (Object.keys(inventorySheetLabels) as InventorySheetColumnKey[])
  .map(key => ({ key, label: inventorySheetLabels[key] }));
const basicColumns = columns.filter(({ key }) => key !== "productCode" && key !== "location" && key !== "category");

export function inventorySheetColumns(showDetails: boolean) {
  return showDetails ? columns : basicColumns;
}

export function InventorySheetColumnToggle({ expanded, onChange, id }: {
  expanded: boolean;
  onChange: (expanded: boolean) => void;
  id?: string;
}) {
  return <button type="button" id={id} className="si-sheet-columns" aria-expanded={expanded}
    onClick={() => onChange(!expanded)}>
    고유번호·보관 위치·구분 {expanded ? "숨기기" : "보기"}
  </button>;
}

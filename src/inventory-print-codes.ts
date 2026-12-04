import type { InventoryItemLabel } from "./inventory-field-types";
import { isInventoryPrintQrCode, type InventoryLabelCode, type InventoryLabelLayout } from "./inventory-label-pdf";

export function manualCodeError(code: string, lines: readonly { code: string }[], labels?: readonly InventoryItemLabel[]) {
  if (!isInventoryPrintQrCode(code)) return "라벨에 인쇄할 코드를 40자 이내로 입력하세요.";
  if (lines.filter(row => row.code === code).length > 1) return "같은 코드가 여러 행에 있습니다. 한 행에서 수량을 조정하세요.";
  const existing = labels?.find(entry => entry.value === code);
  if (existing && !existing.active) return "사용 중지된 코드입니다. 다른 코드를 입력하세요.";
  if (existing || /^(?:hwasun:|HWI1-)/i.test(code)) return "이미 등록된 코드이거나 기관 발급용 코드입니다. 기존 물품은 카메라로 스캔하거나 빈 행에 코드만 입력하고 Enter를 누르세요.";
}

/** Reprints use the saved binding, never a retired code from an old receipt. */
export function inventoryPrintCodes(labels: readonly InventoryItemLabel[] = []) {
  const active = new Map<string, string>();
  const newest = new Map<string, InventoryItemLabel>();
  for (const label of labels) {
    if (!label.active || label.kind !== "qr" || !isInventoryPrintQrCode(label.value)) continue;
    active.set(label.value, label.itemId);
    const last = newest.get(label.itemId);
    if (!last || Date.parse(label.updatedAt) > Date.parse(last.updatedAt)) newest.set(label.itemId, label);
  }
  const latest = new Map(Array.from(newest, ([id, label]) => [id, label.value]));
  return {
    latest,
    forPrint(itemId: string, label?: InventoryLabelCode, layout?: InventoryLabelLayout) {
      if (label?.kind === "barcode") return undefined;
      if (label && active.get(label.value) === itemId) return label.value;
      return layout === "detail" ? undefined : latest.get(itemId);
    },
  };
}

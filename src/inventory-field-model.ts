import { opsUUID } from "./operations-model";
import { InventoryValidationError, parseInventoryQR, type InventoryQR } from "./smart-inventory-model";
import type { InventoryLabelKind } from "./inventory-field-types";

/** Codes are opaque strings. Leading zeroes, case and internal spaces matter. */
export function parseInventoryCode(input: unknown, kind?: InventoryLabelKind): string {
  if (typeof input !== "string" || /[\u0000-\u001f\u007f]/u.test(input)) throw new InventoryValidationError("줄바꿈이나 제어 문자가 없는 QR·바코드 값을 사용하세요.");
  const value = input.replace(/^ +| +$/g, "");
  if (value.trim() !== value) throw new InventoryValidationError("코드 앞뒤의 특수 공백을 지우고 다시 입력하세요.");
  if (!value || value.length > (kind === "barcode" ? 80 : 512)) throw new InventoryValidationError(kind === "barcode" ? "바코드는 80자 이내로 입력하세요." : "QR·바코드는 512자 이내로 입력하세요.");
  if (kind === "barcode" && !/^[\x20-\x7e]+$/u.test(value)) throw new InventoryValidationError("바코드는 영문·숫자·기호로 입력하세요. 한글은 QR을 선택하세요.");
  return value;
}

export type InventoryScan = InventoryQR | { kind: "item"; projectId: string; value: string; legacy: false; code: true };

/** Reserved person/project identifiers must never fall back to external codes. */
export function parseInventoryScan(input: string, projectId: string, expectedKind?: "item" | "recipient"): InventoryScan {
  if (!opsUUID(projectId)) throw new InventoryValidationError("현재 프로젝트를 먼저 확인하세요.");
  const value = parseInventoryCode(input);
  if (expectedKind === "recipient") return parseInventoryQR(value, projectId, "recipient");
  if (/^hwasun:(?:item:|inventory:v1:(?:item|recipient):)/i.test(value)) return parseInventoryQR(value, projectId, expectedKind);
  if (/^hwasun:/i.test(value)) {
    const label = /^hwasun:inventory:v1:label:([0-9a-f-]+):([0-9a-f-]+)$/i.exec(value);
    if (!label || !opsUUID(label[1]) || !opsUUID(label[2])) throw new InventoryValidationError("물품용 QR·바코드를 사용하세요. 명찰·수령인 QR은 물품을 대신하지 않습니다.");
    if (label[1].toLowerCase() !== projectId.toLowerCase()) throw new InventoryValidationError("다른 프로젝트의 라벨입니다. 현재 프로젝트의 물품 라벨을 사용하세요.");
  }
  if (/^HWI1-/i.test(value) && !/^HWI1-[0-9a-f]{32}$/.test(value)) throw new InventoryValidationError("발급된 물품 바코드인지 확인하세요.");
  return { kind: "item", projectId: projectId.toLowerCase(), value, legacy: false, code: true };
}

/** Repeated camera reads select a draft; they never infer another physical unit. */
export function findInventoryDraftCode(lines: readonly { code?: string }[], input: string): number {
  const value = parseInventoryCode(input);
  return lines.findIndex(line => typeof line.code === "string" && line.code.replace(/^ +| +$/g, "") === value);
}

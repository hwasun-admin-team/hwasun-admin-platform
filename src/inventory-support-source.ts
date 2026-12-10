import type { InventorySupportSource } from "./smart-inventory-types";

export function inventorySupportIssuer(source: InventorySupportSource): string {
  return source.kind === "educationOffice" ? "교육청" : source.name;
}

export function inventorySupportLabel(source: InventorySupportSource): string {
  return inventorySupportIssuer(source) + " 지원";
}

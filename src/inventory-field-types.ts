import type { InventoryReceipt, InventoryReceiveLine, InventoryResolve, InventorySnapshot } from "./smart-inventory-types";

export type InventoryLabelKind = "qr" | "barcode";
export type InventoryItemLabel = {
  id: string;
  itemId: string;
  kind: InventoryLabelKind;
  value: string;
  active: boolean;
  revision: number;
  updatedAt: string;
};
export type InventoryInspection = { itemId: string; lastCheckedAt: string };
export type InventoryFieldSnapshot = InventorySnapshot & {
  labels: InventoryItemLabel[];
  inspections: InventoryInspection[];
};
export type InventoryQuickReceiveLine = InventoryReceiveLine & { code: string; kind: InventoryLabelKind; correctedName?: string };
export type InventoryFieldCommand =
  | { type: "inspect"; id: string; itemId: string; expectedItemRevision: number }
  | { type: "saveLabel"; id: string; itemId: string; expectedRevision: number; expectedItemRevision: number; kind: InventoryLabelKind; value: string | null }
  | { type: "revokeLabel"; id: string; expectedRevision: number }
  | { type: "quickReceive"; id: string; date: string; notes: string; lines: InventoryQuickReceiveLine[] };
export type InventoryFieldReceipt = Omit<InventoryReceipt, "entity"> & { entity: "item" | "purchase" | "movement" | "recipient" | "label" | "inspection" };
export type InventoryCodeResolve = (Extract<InventoryResolve, { kind: "item" }> & { code: string }) | {
  contractVersion: "smart-inventory-1";
  projectId: string;
  actorId: string;
  kind: "unregistered";
  code: string;
};

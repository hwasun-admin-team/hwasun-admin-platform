import type { OpsItem, OpsMovement, OpsPurchase, OpsRecord, OpsScope, OpsSnapshot } from "./operations-types";
import type { InventoryCodeResolve, InventoryFieldCommand, InventoryInspection, InventoryItemLabel } from "./inventory-field-types";

export const inventoryContractVersion = "smart-inventory-1" as const;
export type InventoryScope = OpsScope;
export type InventoryRecipient = { id: string; name: string; institutionNumber: string; qrToken: string | null; qrRevision: number };
export type InventoryTransaction =
  | { entity: "purchase"; record: OpsRecord<"purchase">; voided: boolean; priceKnown: boolean[] }
  | { entity: "movement"; record: OpsRecord<"movement">; voided: boolean };
export type InventoryAuditEvent = { requestId: string; entity: "item" | "purchase" | "movement" | "recipient"; id: string; revision: number; action: string; actorId: string; at: string; reason: string };
export type InventorySnapshot = {
  contractVersion: typeof inventoryContractVersion;
  projectId: string;
  actorId: string;
  revision: number;
  permissions: { read: true; write: boolean; recipients: boolean };
  operations: OpsSnapshot;
  itemMetadata: { itemId: string; category: string }[];
  recipients: InventoryRecipient[];
  transactions: InventoryTransaction[];
  events: InventoryAuditEvent[];
  /** Older readers remain compatible; the field RPC always supplies both. */
  labels?: InventoryItemLabel[];
  inspections?: InventoryInspection[];
};
export type InventoryReceiveLine = {
  itemId: string;
  expectedItemRevision: number;
  /** null selects a saved item; a new item requires expectedItemRevision=0. */
  item: OpsItem | null;
  category: string;
  quantity: number;
  /** null is explicitly unknown; legacy zero is accompanied by priceKnown=false. */
  unitPrice: number | null;
};
export type InventoryCommand =
  | { type: "saveItem"; id: string; expectedRevision: number; data: OpsItem; category: string }
  | { type: "receive"; id: string; date: string; vendor: string; documentType: OpsPurchase["documentType"]; evidenceId: string | null; reference: string; notes: string; lines: InventoryReceiveLine[] }
  | { type: "issueRecipientQr" | "revokeRecipientQr"; learnerId: string; expectedRevision: number }
  | { type: "dispatch"; id: string; date: string; itemId: string; expectedItemRevision: number; recipientToken: string; quantity: number; reason: string }
  | { type: "saveMovement"; id: string; expectedRevision: number; data: OpsMovement }
  | { type: "correctQuantity"; entity: "purchase" | "movement"; id: string; expectedRevision: number; lineIndex: number | null; quantity: number; reason: string }
  | { type: "cancel"; entity: "purchase" | "movement"; id: string; expectedRevision: number; reason: string }
  | InventoryFieldCommand;
export type InventoryReceipt = {
  contractVersion: typeof inventoryContractVersion;
  projectId: string;
  actorId: string;
  requestId: string;
  entity: "item" | "purchase" | "movement" | "recipient" | "label" | "inspection";
  id: string;
  revision: number;
  qrToken: string | null;
};
export type InventoryResolve =
  | { contractVersion: typeof inventoryContractVersion; projectId: string; actorId: string; kind: "item"; item: OpsRecord<"item">; category: string; stock: number }
  | { contractVersion: typeof inventoryContractVersion; projectId: string; actorId: string; kind: "recipient"; recipient: InventoryRecipient };

export interface InventoryRepository {
  read(scope: InventoryScope): Promise<InventorySnapshot>;
  command(scope: InventoryScope, requestId: string, command: InventoryCommand): Promise<InventoryReceipt>;
  resolve(scope: InventoryScope, kind: "item" | "recipient", value: string): Promise<InventoryResolve>;
  lookupCode?(scope: InventoryScope, value: string): Promise<InventoryCodeResolve>;
  invalidate(): void;
  subscribe?(scope: InventoryScope, changed: () => void, status?: (state: "connecting" | "live" | "polling" | "unavailable") => void): () => void;
}

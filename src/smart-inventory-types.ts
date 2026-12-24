import type { OpsItem, OpsMovement, OpsPurchase, OpsRecord, OpsScope, OpsSnapshot } from "./operations-types";
import type { InventoryCodeResolve, InventoryFieldCommand, InventoryInspection, InventoryItemLabel } from "./inventory-field-types";

export const inventoryContractVersion = "smart-inventory-1" as const;
export type InventoryScope = OpsScope;
export type DispatchRecovery = {
  requestId: string;
  status: "pending" | "missing" | "found" | "unavailable";
  movementId?: string;
};
export type InventoryRecipient = { id: string; name: string; institutionNumber: string; qrToken: string | null; qrRevision: number };
export type InventoryTransaction =
  | { entity: "purchase"; record: OpsRecord<"purchase">; voided: boolean; priceKnown: boolean[] }
  | { entity: "movement"; record: OpsRecord<"movement">; voided: boolean };
export type InventoryAuditEvent = { requestId: string; entity: "item" | "purchase" | "movement" | "recipient"; id: string; revision: number; action: string; actorId: string; at: string; reason: string };
export type InventoryGroupKind = "category" | "location";
export type InventoryGroupLevel = "gwan" | "hang" | "mok";
export type InventoryGroup = { id: string; kind: InventoryGroupKind; value: string; revision: number };
export type InventoryItemNumber = { itemId: string; serial: number; productCode: string };
export type InventoryReorderStatus = "planned" | "hold" | "ordered";
export type InventoryReorderIntent = { itemId: string; status: InventoryReorderStatus; note: string; actorId: string; at: string; revision: number };
export type InventoryClosedOrder = {
  orderId: string; itemId: string; orderNote: string; reason: string;
  closedAt: string; actorId: string; receivedQuantity: number;
};
export type InventoryStockExpiry = { itemId: string; purchaseId: string | null; lineIndex: number | null; expiresOn: string };
export type InventoryQuarter = 1 | 2 | 3 | 4;
export type InventoryAuditScope = "annual" | "semester" | "quarter" | "spot";
export type InventoryAuditMethod = "scan" | "manual";
type InventoryAuditEvidence = { auditScope?: InventoryAuditScope; method?: InventoryAuditMethod; presenceOnly?: boolean };
export type InventoryQuarterlyAudit = InventoryAuditEvidence & {
  id: string;
  itemId: string;
  year: number;
  quarter: InventoryQuarter;
  bookQuantity: number;
  countedQuantity: number;
  previousLocation: string;
  location: string;
  reason: string;
  actorId: string;
  at: string;
};
type InventoryRevisionGuard = { id: string; expectedInventoryRevision: number };
export type InventoryPurposeGroup = { id: string; name: string };
export type InventoryItemPurpose = {
  itemId: string; purposeId: string | null; quickPurchaseId: string | null; formalizedAt: string | null;
};
export type InventoryPurposeCommand = InventoryRevisionGuard & (
  | { type: "createPurposeGroup"; name: string }
  | { type: "assignItemPurpose"; purposeId: string | null; itemIds: string[] }
  | { type: "formalizeQuickItem" }
);
export type InventoryCatalogCommand = InventoryPurposeCommand | InventoryRevisionGuard & (
  | { type: "createGroup"; kind: InventoryGroupKind; value: string }
  | { type: "moveCategoryGroup"; level: "hang" | "mok"; value: string; newValue: string }
  | { type: "renameGroup"; kind: InventoryGroupKind; level: InventoryGroupLevel | null; value: string; newValue: string }
  | { type: "trashItems"; itemIds: string[] }
  | { type: "restoreItems"; itemIds: string[] }
  | { type: "moveItems"; kind: InventoryGroupKind; value: string; items: { itemId: string; expectedItemRevision: number }[] }
  | (InventoryAuditEvidence & { code?: string; type: "quarterAudit"; itemId: string; year: number; quarter: InventoryQuarter; expectedItemRevision: number; bookQuantity: number; countedQuantity: number; location: string; reason: string })
);
export type InventorySnapshot = {
  contractVersion: typeof inventoryContractVersion;
  projectId: string;
  actorId: string;
  revision: number;
  permissions: { read: boolean; write: boolean; recipients: boolean; receive?: boolean };
  operations: OpsSnapshot;
  itemMetadata: { itemId: string; category: string }[];
  recipients: InventoryRecipient[];
  transactions: InventoryTransaction[];
  events: InventoryAuditEvent[];
  /** Older readers remain compatible; the field RPC always supplies both. */
  labels?: InventoryItemLabel[];
  inspections?: InventoryInspection[];
  /** These three collections are present together when the server supports groups and quarterly audits. */
  groups?: InventoryGroup[];
  quarterlyAudits?: InventoryQuarterlyAudit[];
  auditPolicy?: { manualApproval: boolean };
  actorLabels?: { actorId: string; name: string | null; role: string | null }[];
  itemRegistrations?: { itemId: string; registeredAt: string | null }[];
  /** The item numbering and reorder extension supplies both arrays. */
  itemNumbers?: InventoryItemNumber[];
  reorderIntents?: InventoryReorderIntent[];
  closedOrders?: InventoryClosedOrder[];
  /** Opt-in projection of servers with an atomic subtree move. */
  canMoveCategoryGroup?: true;
  lineCorrections?: true;
  dispatchBatch?: true;
  shortageAlertExclusions?: string[];
  shortageAlertTrash?: { itemId: string; expiresAt: string }[];
  itemTrash?: { itemId: string; expiresAt: string | null }[];
  canTrashItems?: boolean;
  /** Dated receipt rows and item-level dates for stock without an identifiable receipt. */
  stockExpiries?: InventoryStockExpiry[];
  /** A sparse per-item projection. Missing rows have no purpose or quick-receipt origin. */
  purposeGroups?: InventoryPurposeGroup[];
  itemPurposes?: InventoryItemPurpose[];
};
export type InventoryReceiveLine = {
  itemId: string;
  expectedItemRevision: number;
  expiresOn?: string;
  /** null selects a saved item; a new item requires expectedItemRevision=0. */
  item: OpsItem | null;
  category: string;
  quantity: number;
  /** null is explicitly unknown; legacy zero is accompanied by priceKnown=false. */
  unitPrice: number | null;
};
export type InventoryDispatchBatchLine = {
  id: string; itemId: string; expectedItemRevision: number; recipientId: string; quantity: number;
};
export type InventoryCommand =
  | (InventoryRevisionGuard & { type: "setShortageAlert"; excluded: boolean })
  | { type: "saveStockExpiry"; id: string; purchaseId: string | null; lineIndex: number | null; expiresOn: string | null; expectedInventoryRevision: number }
  | { type: "saveItem"; id: string; expectedRevision: number; data: OpsItem; category: string }
  | { type: "receive"; id: string; date: string; vendor: string; documentType: OpsPurchase["documentType"]; evidenceId: string | null; reference: string; notes: string; lines: InventoryReceiveLine[] }
  | { type: "issueRecipientQr" | "revokeRecipientQr"; learnerId: string; expectedRevision: number }
  | ({ type: "dispatch"; id: string; date: string; itemId: string; expectedItemRevision: number; quantity: number; reason: string }
      & ({ recipientToken: string; recipientId?: never } | { recipientId: string; recipientToken?: never }))
  | { type: "dispatchBatch"; id: string; date: string; reason: string; lines: InventoryDispatchBatchLine[] }
  | { type: "saveMovement"; id: string; expectedRevision: number; data: OpsMovement }
  | { type: "correctTransactionLine"; entity: "purchase"; id: string; expectedRevision: number; lineIndex: number; itemId: string; quantity: number; unitPrice: number | null; reason: string }
  | { type: "correctTransactionLine"; entity: "movement"; id: string; expectedRevision: number; lineIndex: null; itemId: string; quantity: number; learnerId: string | null; reason: string }
  | { type: "correctQuantity"; entity: "purchase" | "movement"; id: string; expectedRevision: number; lineIndex: number | null; quantity: number; reason: string }
  | { type: "cancel"; entity: "purchase" | "movement"; id: string; expectedRevision: number; reason: string }
  | InventoryFieldCommand
  | InventoryCatalogCommand
  | { type: "saveReorderIntent"; id: string; expectedRevision: number; status: InventoryReorderStatus; note: string };
export type InventoryReceipt = {
  contractVersion: typeof inventoryContractVersion;
  projectId: string;
  actorId: string;
  requestId: string;
  entity: "item" | "purchase" | "movement" | "recipient" | "label" | "inspection" | "group" | "bulkMove" | "quarterlyAudit" | "reorderIntent" | "dispatchBatch" | "shortageAlert" | "itemTrash";
  id: string;
  revision: number;
  qrToken: string | null;
  movementIds?: string[];
};
export type InventoryResolve =
  | { contractVersion: typeof inventoryContractVersion; projectId: string; actorId: string; kind: "item"; item: OpsRecord<"item">; category: string; stock: number }
  | { contractVersion: typeof inventoryContractVersion; projectId: string; actorId: string; kind: "recipient"; recipient: InventoryRecipient };

export interface InventoryRepository {
  read(scope: InventoryScope): Promise<InventorySnapshot>;
  command(scope: InventoryScope, requestId: string, command: InventoryCommand): Promise<InventoryReceipt>;
  resolve(scope: InventoryScope, kind: "item" | "recipient", value: string): Promise<InventoryResolve>;
  lookupDispatch?(scope: InventoryScope, requestId: string): Promise<{ requestId: string; movementId: string | null }>;
  lookupCode?(scope: InventoryScope, value: string): Promise<InventoryCodeResolve>;
  invalidate(): void;
}

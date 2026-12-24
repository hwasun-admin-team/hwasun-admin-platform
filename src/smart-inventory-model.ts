import { opsDate, opsUUID, parseOpsData, parseOpsSnapshot } from "./operations-model";
import type { OpsEntity, OpsRecord, OpsSnapshot } from "./operations-types";
import type { InventoryCodeResolve, InventoryFieldSnapshot, InventoryInspection, InventoryItemLabel, InventoryLabelKind } from "./inventory-field-types";
import { categoryForSave, parseInventoryCategory } from "./inventory-stock-model";
import { readInventoryOrder } from "./inventory-orders";
import type { InventoryClosedOrder, InventoryPurposeCommand } from "./smart-inventory-types";
import { parseInventoryCode, parseInventoryScan } from "./inventory-field-model";
import { inventoryContractVersion, type InventoryAuditEvent, type InventoryCommand, type InventoryCatalogCommand, type InventoryGroup, type InventoryGroupKind, type InventoryGroupLevel, type InventoryQuarterlyAudit, type InventoryQuarter, type InventoryReorderStatus, type InventoryItemNumber, type InventoryReorderIntent, type InventoryReceipt, type InventoryRecipient, type InventoryResolve, type InventoryScope, type InventorySnapshot, type InventoryTransaction } from "./smart-inventory-types";

export class InventoryValidationError extends Error {
  constructor(message = "물품 입력과 연결 정보를 확인해 주세요.") { super(message); this.name = "InventoryValidationError"; }
}
type ObjectValue = Record<string, unknown>;
function fail(message?: string): never { throw new InventoryValidationError(message); }
const object = (value: unknown): value is ObjectValue => !!value && typeof value === "object" && !Array.isArray(value);
function exact(value: unknown, keys: readonly string[]): ObjectValue {
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail();
  return value;
}
const integer = (value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
const text = (value: unknown, maximum: number, required = false): value is string => typeof value === "string" && value.length <= maximum && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) && (!required || !!value.trim());
const stamp = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const revision = (value: unknown, fresh = false): value is number => integer(value, fresh ? 0 : 1, 999999);
const uuid = (value: unknown): string => opsUUID(value) ? value.toLowerCase() : fail("QR와 원장 번호를 확인해 주세요.");
const category = (value: unknown): string => text(value, 80) ? value : fail("물품 구분은 80자 이내로 입력하세요.");
const array = (value: unknown, maximum = 50000): unknown[] => Array.isArray(value) && value.length <= maximum ? value : fail();
const unique = (values: readonly string[]) => { if (new Set(values).size !== values.length) fail("중복된 원장 응답입니다."); };

function groupKind(value: unknown): InventoryGroupKind {
  if (value !== "category" && value !== "location") fail("물품 분류 또는 보관 위치를 선택하세요.");
  return value;
}
function groupValue(value: unknown, kind: InventoryGroupKind, allowEmpty = false): string {
  if (!text(value, kind === "category" ? 80 : 120, !allowEmpty)) fail("물품 분류나 보관 위치의 길이를 확인하세요.");
  return value.trim();
}
function quarter(value: unknown): InventoryQuarter {
  if (!integer(value, 1, 4)) fail("1~4분기 중 검수 분기를 선택하세요.");
  return value as InventoryQuarter;
}
function validateCount(book: unknown, counted: unknown) {
  if (!integer(book) || !integer(counted) || Math.abs(counted - book) > 1_000_000) fail("실제 수량과 장부 수량 또는 차이를 확인하세요.");
  return { bookQuantity: book, countedQuantity: counted };
}
function auditEvidence(row: ObjectValue) {
  const { auditScope, method, presenceOnly } = row;
  if (auditScope !== "annual" && auditScope !== "semester" && auditScope !== "quarter" && auditScope !== "spot"
    || method !== "manual" && method !== "scan" || typeof presenceOnly !== "boolean"
    || presenceOnly && (method !== "scan" || row.bookQuantity !== row.countedQuantity || row.bookQuantity === 0)) fail("검수 주기·방법과 수량을 확인하세요.");
  return { auditScope, method, presenceOnly } as const;
}
const auditEvidenceKeys = ["auditScope", "method", "presenceOnly"];
function parseCatalog(value: ObjectValue, itemIds: Set<string>) {
  const groups = array(value.groups).map((input): InventoryGroup => {
    const row = exact(input, ["id", "kind", "value", "revision"]), kind = groupKind(row.kind);
    if (!revision(row.revision)) fail();
    return { id: uuid(row.id), kind, value: groupValue(row.value, kind), revision: row.revision };
  });
  unique(groups.map(group => group.id));
  unique(groups.map(group => JSON.stringify([group.kind, group.value])));
  const quarterlyAudits = array(value.quarterlyAudits, 100000).map((input): InventoryQuarterlyAudit => {
    const evidence = object(input) && auditEvidenceKeys.some(key => Object.hasOwn(input, key));
    if (evidence && !value.auditPolicy) fail();
    const row = exact(input, ["id", "itemId", "year", "quarter", "bookQuantity", "countedQuantity", "previousLocation", "location", "reason", "actorId", "at", ...(evidence ? auditEvidenceKeys : [])]);
    const itemId = uuid(row.itemId);
    const counts = validateCount(row.bookQuantity, row.countedQuantity);
    if (!itemIds.has(itemId) || !integer(row.year, 2000, 9999) || !stamp(row.at) || !text(row.previousLocation, 120) || !text(row.location, 120)
      || !text(row.reason, 1000, counts.countedQuantity !== counts.bookQuantity || row.previousLocation !== row.location)) fail("분기 실사 이력을 확인하세요.");
    return { ...(evidence ? auditEvidence(row) : {}), id: uuid(row.id), itemId, year: row.year, quarter: quarter(row.quarter), ...counts, previousLocation: row.previousLocation, location: row.location, reason: row.reason, actorId: uuid(row.actorId), at: row.at };
  });
  unique(quarterlyAudits.map(audit => audit.id));
  const itemRegistrations = array(value.itemRegistrations).map(input => {
    const row = exact(input, ["itemId", "registeredAt"]), itemId = uuid(row.itemId);
    if (!itemIds.has(itemId) || row.registeredAt !== null && !stamp(row.registeredAt)) fail("물품의 최초 등록일을 확인하세요.");
    return { itemId, registeredAt: row.registeredAt };
  });
  unique(itemRegistrations.map(row => row.itemId));
  if (itemRegistrations.length !== itemIds.size) fail("물품의 최초 등록일 정보가 누락되었습니다.");
  return { groups, quarterlyAudits, itemRegistrations };
}

function reorderStatus(value: unknown): InventoryReorderStatus {
  if (value !== "planned" && value !== "hold" && value !== "ordered") fail("추가 주문 의향을 확인하세요.");
  return value;
}

function parseItemNumbersAndReorders(value: ObjectValue, itemIds: Set<string>) {
  const itemNumbers = array(value.itemNumbers).map((input): InventoryItemNumber => {
    const row = exact(input, ["itemId", "serial", "productCode"]), itemId = uuid(row.itemId);
    if (!itemIds.has(itemId) || !integer(row.serial, 1) || !text(row.productCode, 80) || !/^\d{2}(?:0[1-9]|1[0-2])(?!0000)\d{4}[a-z]*$/.test(row.productCode)) fail("물품 연번과 고유번호를 확인하세요.");
    return { itemId, serial: row.serial, productCode: row.productCode };
  });
  unique(itemNumbers.map(row => row.itemId));
  unique(itemNumbers.map(row => String(row.serial)));
  unique(itemNumbers.map(row => row.productCode));
  if (itemNumbers.length !== itemIds.size) fail("물품 고유번호 정보가 누락되었습니다.");
  const reorderIntents = array(value.reorderIntents).map((input): InventoryReorderIntent => {
    const row = exact(input, ["itemId", "status", "note", "actorId", "at", "revision"]), itemId = uuid(row.itemId);
    if (!itemIds.has(itemId) || !text(row.note, 1000) || !stamp(row.at) || !integer(row.revision, 1, 1000000)) fail("추가 주문 의향 기록을 확인하세요.");
    return { itemId, status: reorderStatus(row.status), note: row.note, actorId: uuid(row.actorId), at: row.at, revision: row.revision };
  });
  unique(reorderIntents.map(row => row.itemId));
  return { itemNumbers, reorderIntents };
}

export type InventoryQR = { kind: "item" | "recipient"; projectId: string; value: string; legacy: boolean };
const qrPrefix = "hwasun:inventory:v1";
export function encodeInventoryItemQR(projectId: string, itemId: string): string { return `${qrPrefix}:item:${uuid(projectId)}:${uuid(itemId)}`; }
export function encodeInventoryRecipientQR(projectId: string, token: string): string { return `${qrPrefix}:recipient:${uuid(projectId)}:${uuid(token)}`; }
export const makeInventoryItemQR = encodeInventoryItemQR;
export const makeInventoryRecipientQR = encodeInventoryRecipientQR;
/** QR codes identify records; every lookup still requires the authenticated current project. */
export function parseInventoryQR(input: string, projectId: string, expectedKind?: InventoryQR["kind"]): InventoryQR {
  const project = uuid(projectId);
  if (typeof input !== "string" || input.length > 256 || !input.trim()) fail("올바른 물품·수령인 QR을 스캔하세요.");
  const value = input.trim();
  const legacy = /^hwasun:item:([0-9a-f-]+)$/i.exec(value);
  let result: InventoryQR;
  if (legacy) result = { kind: "item", projectId: project, value: uuid(legacy[1]), legacy: true };
  else {
    const parts = /^hwasun:inventory:v1:(item|recipient):([0-9a-f-]+):([0-9a-f-]+)$/i.exec(value);
    if (!parts) fail("이 행정망에서 발급한 물품·수령인 QR인지 확인하세요.");
    const scope = uuid(parts[2]);
    if (scope !== project) fail("다른 프로젝트의 QR입니다. 현재 프로젝트의 QR을 사용하세요.");
    result = { kind: parts[1].toLowerCase() as InventoryQR["kind"], projectId: project, value: uuid(parts[3]), legacy: false };
  }
  if (expectedKind && result.kind !== expectedKind) fail(expectedKind === "item" ? "먼저 물품 QR을 스캔하세요." : "수령인 QR을 스캔하세요. 물품 QR은 수령인을 대신할 수 없습니다.");
  return result;
}

export function stableInventoryJSON(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableInventoryJSON).join(",")}]`;
  if (object(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableInventoryJSON(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function record<K extends OpsEntity>(value: unknown, entity: K): OpsRecord<K> {
  const row = exact(value, ["id", "revision", "data", "updatedAt", "updatedBy"]);
  if (!integer(row.revision, 1, 1000000) || !stamp(row.updatedAt)) fail();
  return { id: uuid(row.id), revision: row.revision, data: parseOpsData(entity, row.data, true), updatedAt: row.updatedAt, updatedBy: uuid(row.updatedBy) };
}
function recipient(value: unknown): InventoryRecipient {
  const row = exact(value, ["id", "name", "institutionNumber", "qrToken", "qrRevision"]);
  if (!text(row.name, 120, true) || !text(row.institutionNumber, 64) || !integer(row.qrRevision, 0, 1000000) || row.qrToken !== null && row.qrRevision === 0) fail();
  return { id: uuid(row.id), name: row.name, institutionNumber: row.institutionNumber, qrToken: row.qrToken === null ? null : uuid(row.qrToken), qrRevision: row.qrRevision };
}
function bound(value: ObjectValue, scope: InventoryScope) {
  if (value.contractVersion !== inventoryContractVersion || value.projectId !== scope.projectId.toLowerCase() || value.actorId !== scope.userId.toLowerCase()) fail("계정·프로젝트에 맞지 않는 물품 원장 응답입니다.");
}
function inventoryOperations(value: unknown, projectId: string, recipients: boolean) {
  const source = exact(value, ["contractVersion", "projectId", "role", "programs", "learners", "enrollments", "items", "purchases", "movements"]);
  if (array(source.programs).length || array(source.enrollments).length) fail("물품 업무 범위를 벗어난 원장 응답입니다.");
  const learners = array(source.learners).map(value => {
    const row = exact(value, ["id", "revision", "data", "updatedAt", "updatedBy"]);
    const data = parseOpsData("learner", row.data, recipients);
    if (data.phone || data.guardianName || data.guardianPhone || data.notes || !recipients && (data.name !== "수령인" || data.institutionNumber !== "")) fail("수령인 정보의 열람 범위와 응답이 일치하지 않습니다.");
    return { ...row, data: { ...data, institutionNumber: recipients ? data.institutionNumber : "수령인" } };
  });
  const parsed = parseOpsSnapshot({ ...source, learners }, projectId);
  if (!recipients) for (const learner of parsed.learners) learner.data.institutionNumber = "";
  return parsed;
}
function expiryDate(input: unknown): string {
  return opsDate(input) ? input : fail("소비기한을 올바른 날짜로 입력하세요.");
}

function expirySource(row: ObjectValue) {
  if (row.purchaseId === null && row.lineIndex === null) return { purchaseId: null, lineIndex: null };
  if (!integer(row.lineIndex, 0, 99)) fail("소비기한을 지정할 입고 행을 확인하세요.");
  return { purchaseId: uuid(row.purchaseId), lineIndex: row.lineIndex };
}

function purposeName(input: unknown): string {
  if (typeof input !== "string" || /\p{Cc}/u.test(input)) fail("용도명은 한 줄로 입력하세요.");
  const name = input.trim();
  if (!name || name.length > 80 || name.replaceAll(" ", "") === "기타(용도지정없음)") fail("기본 용도와 구분되는 이름을 80자 이내로 입력하세요.");
  return name;
}

export function isPurposeCommand(command: InventoryCommand): command is InventoryPurposeCommand {
  return command.type === "createPurposeGroup" || command.type === "assignItemPurpose" || command.type === "formalizeQuickItem";
}

function parseItemPurposes(row: ObjectValue, itemIds: Set<string>, transactions: InventoryTransaction[]) {
  const purposeGroups = array(row.purposeGroups).map(input => {
    const group = exact(input, ["id", "name"]), name = purposeName(group.name);
    if (name !== group.name) fail("용도 이름을 확인하세요.");
    return { id: uuid(group.id), name };
  });
  unique(purposeGroups.map(group => group.id));
  unique(purposeGroups.map(group => group.name));
  const purposeIds = new Set(purposeGroups.map(group => group.id));
  const quickPurchases = new Set<string>();
  const itemPurposes = array(row.itemPurposes).map(input => {
    const item = exact(input, ["itemId", "purposeId", "quickPurchaseId", "formalizedAt"]);
    const itemId = uuid(item.itemId), purposeId = item.purposeId === null ? null : uuid(item.purposeId);
    const quickPurchaseId = item.quickPurchaseId === null ? null : uuid(item.quickPurchaseId);
    if (!itemIds.has(itemId) || (purposeId && !purposeIds.has(purposeId)) || (!purposeId && !quickPurchaseId) ||
        (item.formalizedAt !== null && (!quickPurchaseId || !stamp(item.formalizedAt)))) fail("물품의 용도 및 간단 입고 기록을 확인하세요.");
    if (quickPurchaseId) quickPurchases.add(quickPurchaseId);
    return { itemId, purposeId, quickPurchaseId, formalizedAt: item.formalizedAt as string | null };
  });
  unique(itemPurposes.map(item => item.itemId));
  for (const tx of transactions) {
    if (!quickPurchases.size) break;
    if (tx.entity === "purchase") quickPurchases.delete(tx.record.id);
  }
  if (quickPurchases.size) fail("간단 등록 물품의 원본 입고 전표를 확인하세요.");
  return { purposeGroups, itemPurposes };
}

function parseStockExpiries(value: unknown, itemIds: Set<string>, purchases: OpsSnapshot["purchases"]) {
  const lines = new Map(purchases.map(purchase => [purchase.id, purchase.data.lines]));
  const dates = array(value, 100000).map(input => {
    const row = exact(input, ["itemId", "purchaseId", "lineIndex", "expiresOn"]);
    const itemId = uuid(row.itemId), source = expirySource(row);
    if (!itemIds.has(itemId) || (source.purchaseId !== null && lines.get(source.purchaseId)?.[source.lineIndex]?.itemId !== itemId)) {
      fail("소비기한과 입고 물품이 일치하지 않습니다.");
    }
    return { itemId, ...source, expiresOn: expiryDate(row.expiresOn) };
  });
  unique(dates.map(row => JSON.stringify([row.itemId, row.purchaseId, row.lineIndex])));
  return dates;
}

export function usesStockExpiries(command: InventoryCommand): boolean {
  return command.type === "saveStockExpiry" ||
    ((command.type === "receive" || command.type === "quickReceive") && command.lines.some(line => line.expiresOn !== undefined));
}

export function parseInventorySnapshot(value: unknown, scope: InventoryScope): InventorySnapshot {
  const withFields = object(value) && (Object.hasOwn(value, "labels") || Object.hasOwn(value, "inspections"));
  const withCatalog = object(value) && ["groups", "quarterlyAudits", "itemRegistrations"].some(key => Object.hasOwn(value, key));
  const withNumbers = object(value) && ["itemNumbers", "reorderIntents"].some(key => Object.hasOwn(value, key));
  const withClosures = object(value) && Object.hasOwn(value, "closedOrders");
  const withActorLabels = object(value) && Object.hasOwn(value, "actorLabels");
  const withAuditMethods = object(value) && Object.hasOwn(value, "auditPolicy");
  const auditPolicy = withAuditMethods ? exact(value.auditPolicy, ["manualApproval"]) : null;
  if (auditPolicy && (!withCatalog || typeof auditPolicy.manualApproval !== "boolean")) fail();
  const withPurposes = object(value) && ["purposeGroups", "itemPurposes"].some(key => Object.hasOwn(value, key));
  const withExpiries = object(value) && Object.hasOwn(value, "stockExpiries");
  const withTrash = object(value) && (Object.hasOwn(value, "itemTrash") || Object.hasOwn(value, "canTrashItems"));
  const withShortageAlerts = object(value) && Object.hasOwn(value, "shortageAlertExclusions");
  const withAlertTrash = object(value) && Object.hasOwn(value, "shortageAlertTrash");
  if (withAlertTrash && !withShortageAlerts) fail();
  const withDispatchBatch = object(value) && Object.hasOwn(value, "dispatchBatch");
  if (withDispatchBatch && value.dispatchBatch !== true) fail();
  const withCorrections = object(value) && Object.hasOwn(value, "lineCorrections");
  if (withCorrections && value.lineCorrections !== true) fail();
  const withCategoryMoves = object(value) && Object.hasOwn(value, "canMoveCategoryGroup");
  if (withCategoryMoves && (!withClosures || !withCatalog || value.canMoveCategoryGroup !== true)) fail();
  if (withClosures && !withNumbers) fail("발주 종결 이력과 재주문 원장을 함께 확인하세요.");
  const row = exact(value, ["contractVersion", "projectId", "actorId", "revision", "permissions", "operations", "itemMetadata", "recipients", "transactions", "events", ...(withAuditMethods ? ["auditPolicy"] : []), ...(withActorLabels ? ["actorLabels"] : []), ...(withFields ? ["labels", "inspections"] : []), ...(withCatalog ? ["groups", "quarterlyAudits", "itemRegistrations"] : []), ...(withNumbers ? ["itemNumbers", "reorderIntents"] : []), ...(withClosures ? ["closedOrders"] : []), ...(withCategoryMoves ? ["canMoveCategoryGroup"] : []), ...(withCorrections ? ["lineCorrections"] : []), ...(withTrash ? ["itemTrash", "canTrashItems"] : []), ...(withShortageAlerts ? ["shortageAlertExclusions"] : []), ...(withAlertTrash ? ["shortageAlertTrash"] : []), ...(withDispatchBatch ? ["dispatchBatch"] : []), ...(withExpiries ? ["stockExpiries"] : []), ...(withPurposes ? ["purposeGroups", "itemPurposes"] : [])]);
  bound(row, scope);
  if (!integer(row.revision)) fail();
  const hasReceive = object(row.permissions) && Object.hasOwn(row.permissions, "receive");
  const permissions = exact(row.permissions, ["read", "write", "recipients", ...(hasReceive ? ["receive"] : [])]);
  const receive = typeof permissions.receive === "boolean" ? permissions.receive : undefined;
  if (typeof permissions.read !== "boolean" || typeof permissions.write !== "boolean" || typeof permissions.recipients !== "boolean" ||
      hasReceive && receive === undefined || !permissions.read && (receive !== true || permissions.write || permissions.recipients)) fail();
  const operations = inventoryOperations(row.operations, scope.projectId.toLowerCase(), permissions.recipients);
  if (!permissions.read && (operations.learners.length || operations.purchases.length || operations.movements.length ||
      ["recipients", "transactions", "events", "labels", "inspections", "quarterlyAudits", "stockExpiries"].some(key =>
        Object.hasOwn(row, key) && array(row[key], 100000).length > 0) ||
      withNumbers || withClosures || withCorrections || withActorLabels || withAuditMethods || withPurposes)) fail("입고 업무 범위를 벗어난 원장 응답입니다.");
  const itemIds = new Set(operations.items.map(item => item.id));
  const itemTrash = withTrash ? array(row.itemTrash, 100000).map(input => {
    const entry = exact(input, ["itemId", "expiresAt"]);
    const itemId = uuid(entry.itemId);
    if (!permissions.read || !itemIds.has(itemId) || (entry.expiresAt !== null && !stamp(entry.expiresAt))) fail();
    return { itemId, expiresAt: entry.expiresAt };
  }) : undefined;
  if (itemTrash) {
    unique(itemTrash.map(entry => entry.itemId));
    if (typeof row.canTrashItems !== "boolean" || row.canTrashItems && !permissions.write) fail();
    const deleted = new Set(itemTrash.map(entry => entry.itemId));
    if (operations.items.some(item => deleted.has(item.id) && item.data.active)) fail();
  }
  const shortageAlertExclusions = withShortageAlerts ? array(row.shortageAlertExclusions, 100000).map(uuid) : undefined;
  if (shortageAlertExclusions) {
    unique(shortageAlertExclusions);
    if (shortageAlertExclusions.some(id => !permissions.read || !itemIds.has(id))) fail();
  }
  const excluded = new Set(shortageAlertExclusions);
  const shortageAlertTrash = withAlertTrash ? array(row.shortageAlertTrash, 100000).map(input => {
    const entry = exact(input, ["itemId", "expiresAt"]);
    const itemId = uuid(entry.itemId);
    if (!excluded.has(itemId) || !stamp(entry.expiresAt)) fail();
    return { itemId, expiresAt: entry.expiresAt };
  }) : undefined;
  if (shortageAlertTrash) unique(shortageAlertTrash.map(entry => entry.itemId));
  const closedOrders = withClosures ? array(row.closedOrders, 100000).map((value): InventoryClosedOrder => {
    const entry = exact(value, ["orderId", "itemId", "orderNote", "reason", "closedAt", "actorId", "receivedQuantity"]);
    const itemId = uuid(entry.itemId), orderId = uuid(entry.orderId);
    if (!itemIds.has(itemId) || !text(entry.orderNote, 1000) || !entry.orderNote.startsWith("HEDU-PO/1 ") || entry.orderNote.includes("\n")
        || !stamp(entry.closedAt) || !text(entry.reason, 500, true)) fail("발주 종결 이력을 확인하세요.");
    const order = readInventoryOrder(entry.orderNote);
    if (!order || order.itemId !== itemId || order.id !== orderId || !integer(entry.receivedQuantity, 0, order.quantity - 1)) fail("종결된 발주와 실수령 수량을 확인하세요.");
    return { orderId, itemId, orderNote: entry.orderNote, reason: entry.reason, closedAt: entry.closedAt, actorId: uuid(entry.actorId), receivedQuantity: entry.receivedQuantity };
  }) : undefined;
  if (closedOrders) unique(closedOrders.map(order => order.orderId));
  const itemMetadata = array(row.itemMetadata).map(value => { const item = exact(value, ["itemId", "category"]); const itemId = uuid(item.itemId); if (!itemIds.has(itemId)) fail(); return { itemId, category: category(item.category) }; });
  unique(itemMetadata.map(item => item.itemId));
  const recipients = array(row.recipients).map(recipient);
  unique(recipients.map(item => item.id)); unique(recipients.filter(item => item.qrToken !== null).map(item => item.qrToken!));
  if (!permissions.recipients && recipients.length) fail("수령인 열람 범위와 응답이 일치하지 않습니다.");
  const transactions = array(row.transactions, 100000).map((value): InventoryTransaction => {
    if (!object(value) || !["purchase", "movement"].includes(String(value.entity))) fail();
    if (value.entity === "purchase") {
      const transaction = exact(value, ["entity", "record", "voided", "priceKnown"]), purchase = record(transaction.record, "purchase");
      if (typeof transaction.voided !== "boolean" || !Array.isArray(transaction.priceKnown) || transaction.priceKnown.length !== purchase.data.lines.length || transaction.priceKnown.some(value => typeof value !== "boolean")) fail();
      return { entity: "purchase", record: purchase, voided: transaction.voided, priceKnown: [...transaction.priceKnown] as boolean[] };
    }
    const transaction = exact(value, ["entity", "record", "voided"]);
    if (typeof transaction.voided !== "boolean") fail();
    return { entity: "movement", record: record(transaction.record, "movement"), voided: transaction.voided };
  });
  unique(transactions.map(transaction => `${transaction.entity}:${transaction.record.id}`));
  // An active record must match exactly one transaction of the same entity.
  const unmatched = {
    purchase: new Map(operations.purchases.map(purchase => [purchase.id, purchase])),
    movement: new Map(operations.movements.map(movement => [movement.id, movement])),
  };
  for (const transaction of transactions) {
    const records = unmatched[transaction.entity];
    const current = records.get(transaction.record.id);
    if (transaction.voided ? !!current : !current || stableInventoryJSON(current) !== stableInventoryJSON(transaction.record)) fail("취소 상태와 현재 물품 원장이 일치하지 않습니다.");
    records.delete(transaction.record.id);
  }
  if (unmatched.purchase.size) fail("입고 상태 정보가 없는 응답입니다.");
  if (unmatched.movement.size) fail("배부 상태 정보가 없는 응답입니다.");
  const events = array(row.events, 100000).map((value): InventoryAuditEvent => {
    const event = exact(value, ["requestId", "entity", "id", "revision", "action", "actorId", "at", "reason"]);
    if (!["item", "purchase", "movement", "recipient"].includes(String(event.entity)) || !integer(event.revision, 1, 1000000) || !text(event.action, 80, true) || !stamp(event.at) || !text(event.reason, 1000)) fail();
    return { requestId: uuid(event.requestId), entity: event.entity as InventoryAuditEvent["entity"], id: uuid(event.id), revision: event.revision, action: event.action, actorId: uuid(event.actorId), at: event.at, reason: event.reason };
  });
  unique(events.map(event => `${event.requestId}:${event.entity}:${event.id}:${event.revision}`));
  let fields: { labels: InventoryItemLabel[]; inspections: InventoryInspection[] } | undefined;
  if (withFields) {
    const labels = array(row.labels).map((value): InventoryItemLabel => {
      const label = exact(value, ["id", "itemId", "kind", "value", "active", "revision", "updatedAt"]);
      if (!["qr", "barcode"].includes(String(label.kind)) || typeof label.active !== "boolean" || !revision(label.revision) || !stamp(label.updatedAt)) fail("라벨의 저장 상태를 확인하지 못했습니다.");
      const itemId = uuid(label.itemId), code = parseInventoryCode(label.value, label.kind as InventoryLabelKind);
      if (!itemIds.has(itemId) || code !== label.value) fail("물품과 라벨의 연결이 일치하지 않습니다.");
      parseInventoryScan(code, scope.projectId, "item");
      return { id: uuid(label.id), itemId, kind: label.kind as InventoryLabelKind, value: code, active: label.active, revision: label.revision, updatedAt: label.updatedAt };
    });
    unique(labels.map(label => label.id)); unique(labels.map(label => label.value));
    const inspections = array(row.inspections).map((value): InventoryInspection => {
      const inspection = exact(value, ["itemId", "lastCheckedAt"]), itemId = uuid(inspection.itemId);
      if (!itemIds.has(itemId) || !stamp(inspection.lastCheckedAt)) fail("물품과 마지막 검수일의 연결을 확인하지 못했습니다.");
      return { itemId, lastCheckedAt: inspection.lastCheckedAt };
    });
    unique(inspections.map(inspection => inspection.itemId)); fields = { labels, inspections };
  }
  const catalog = withCatalog ? parseCatalog(row, itemIds) : undefined;
  if (!permissions.read && catalog?.itemRegistrations.some(row => row.registeredAt !== null)) fail("입고 업무 범위를 벗어난 원장 응답입니다.");
  let actorLabels: InventorySnapshot["actorLabels"];
  if (withActorLabels) {
    const visible = new Set([...events.map(event => event.actorId), ...transactions.map(tx => tx.record.updatedBy), ...(catalog?.quarterlyAudits.map(check => check.actorId) ?? [])]);
    actorLabels = array(row.actorLabels).map(input => {
      const entry = exact(input, ["actorId", "name", "role"]), actorId = uuid(entry.actorId);
      if (!visible.has(actorId) || !(entry.name === null || text(entry.name, 120, true)) ||
          !(entry.role === null || text(entry.role, 80, true))) fail("담당자 표시 정보를 확인하세요.");
      return { actorId, name: entry.name as string | null, role: entry.role as string | null };
    });
    unique(actorLabels.map(label => label.actorId));
  }
  return { contractVersion: inventoryContractVersion, projectId: scope.projectId.toLowerCase(), actorId: scope.userId.toLowerCase(), revision: row.revision, permissions: { read: permissions.read, write: permissions.write, recipients: permissions.recipients, ...(receive !== undefined ? { receive } : {}) }, operations, itemMetadata, recipients, transactions, events, ...fields, ...(withPurposes ? parseItemPurposes(row, itemIds, transactions) : {}), ...(actorLabels ? { actorLabels } : {}), ...(auditPolicy ? { auditPolicy: { manualApproval: auditPolicy.manualApproval === true } } : {}), ...catalog, ...(withNumbers ? parseItemNumbersAndReorders(row, itemIds) : {}), ...(closedOrders ? { closedOrders } : {}), ...(withCategoryMoves ? { canMoveCategoryGroup: true } : {}), ...(withCorrections ? { lineCorrections: true } : {}), ...(itemTrash ? { itemTrash, canTrashItems: row.canTrashItems === true } : {}), ...(shortageAlertExclusions ? { shortageAlertExclusions } : {}), ...(shortageAlertTrash ? { shortageAlertTrash } : {}), ...(withDispatchBatch ? { dispatchBatch: true } : {}), ...(withExpiries ? { stockExpiries: parseStockExpiries(row.stockExpiries, itemIds, operations.purchases) } : {}) };
}

export function isInventoryRegistration(command: InventoryCommand) {
  return command.type === "receive" || command.type === "quickReceive" || command.type === "saveItem" && command.expectedRevision === 0;
}

/** A new client must not mistake a missing migration for an empty label list. */
export function parseInventoryFieldSnapshot(value: unknown, scope: InventoryScope): InventoryFieldSnapshot {
  if (!object(value) || !Object.hasOwn(value, "labels") || !Object.hasOwn(value, "inspections")) fail("검수·라벨 기능이 적용된 원장인지 확인하세요.");
  return parseInventorySnapshot(value, scope) as InventoryFieldSnapshot;
}

function parseCatalogCommand(input: ObjectValue): InventoryCatalogCommand {
  const common = ["type", "id", "expectedInventoryRevision"];
  if (!integer(input.expectedInventoryRevision)) fail("원장을 새로 고친 뒤 다시 확인하세요.");
  const guard = { id: uuid(input.id), expectedInventoryRevision: input.expectedInventoryRevision };
  if (input.type === "trashItems" || input.type === "restoreItems") {
    const row = exact(input, [...common, "itemIds"]), itemIds = array(row.itemIds, 500).map(uuid);
    if (itemIds[0] !== guard.id) fail("대상 물품을 다시 선택하세요.");
    unique(itemIds);
    return { type: input.type, ...guard, itemIds };
  }
  if (input.type === "createPurposeGroup") {
    const row = exact(input, [...common, "name"]);
    return { type: "createPurposeGroup", ...guard, name: purposeName(row.name) };
  }
  if (input.type === "formalizeQuickItem") {
    exact(input, common);
    return { type: "formalizeQuickItem", ...guard };
  }
  if (input.type === "assignItemPurpose") {
    const row = exact(input, [...common, "purposeId", "itemIds"]), itemIds = array(row.itemIds, 500).map(uuid);
    if (!itemIds.length) fail("용도를 지정할 물품을 선택하세요.");
    unique(itemIds);
    return { type: "assignItemPurpose", ...guard, purposeId: row.purposeId === null ? null : uuid(row.purposeId), itemIds };
  }
  if (input.type === "quarterAudit") {
    const extended = auditEvidenceKeys.some(key => Object.hasOwn(input, key)) || Object.hasOwn(input, "code");
    const details = extended ? auditEvidence(input) : undefined;
    const code = details?.method === "scan" ? parseInventoryCode(input.code) : undefined;
    const row = exact(input, [...common, "itemId", "year", "quarter", "expectedItemRevision", "bookQuantity", "countedQuantity", "location", "reason",
      ...(extended ? auditEvidenceKeys : []), ...(code ? ["code"] : [])]);
    const counts = validateCount(row.bookQuantity, row.countedQuantity);
    if (!revision(row.expectedItemRevision) || !integer(row.year, 2000, 9999) || !text(row.reason, 1000, counts.countedQuantity !== counts.bookQuantity)) fail("검수 대상과 차이 사유를 확인하세요.");
    return { type: "quarterAudit", ...details, ...(code ? { code } : {}), ...guard, itemId: uuid(row.itemId), expectedItemRevision: row.expectedItemRevision, year: row.year, quarter: quarter(row.quarter), ...counts, location: groupValue(row.location, "location", true), reason: row.reason.trim() };
  }
  if (input.type === "moveCategoryGroup") {
    const row = exact(input, [...common, "level", "value", "newValue"]);
    const level = row.level;
    if (level !== "hang" && level !== "mok") fail("이동할 항 또는 목을 선택하세요.");
    const value = groupValue(row.value, "category"), newValue = groupValue(row.newValue, "category");
    const before = parseInventoryCategory(value), after = parseInventoryCategory(newValue);
    if ([value, newValue].some(path => path.split(/[>›]/u).length > 3) ||
        categoryForSave(before) !== value || categoryForSave(after) !== newValue || value === newValue ||
        !before[level] || before[level] !== after[level] || !after.gwan ||
        (level === "hang" ? before.mok || after.mok : !after.hang)) fail("분류 이름을 유지한 채 다른 상위 분류를 선택하세요.");
    return { type: "moveCategoryGroup", ...guard, level, value, newValue };
  }
  const kind = groupKind(input.kind);
  if (input.type === "createGroup") {
    exact(input, [...common, "kind", "value"]);
    return { type: "createGroup", ...guard, kind, value: groupValue(input.value, kind) };
  }
  if (input.type === "renameGroup") {
    const row = exact(input, [...common, "kind", "value", "newValue", "level"]);
    if (kind === "category" ? !["gwan", "hang", "mok"].includes(String(row.level)) : row.level !== null) fail("이름을 바꿀 분류 단계를 확인하세요.");
    const value = groupValue(row.value, kind, true), newValue = groupValue(row.newValue, kind);
    if (value === newValue) fail("새 이름을 입력하세요.");
    if (kind === "category") {
      const level = row.level as InventoryGroupLevel, before = parseInventoryCategory(value), after = parseInventoryCategory(newValue);
      if (!after[level] || (["gwan", "hang", "mok"] as const).some(key => key !== level && before[key] !== after[key])) fail("같은 관·항·목 단계에서 이름만 변경하세요.");
    }
    return { type: "renameGroup", ...guard, kind, level: row.level as InventoryGroupLevel | null, value, newValue };
  }
  const row = exact(input, [...common, "kind", "value", "items"]);
  const items = array(row.items, 100).map(input => {
    const item = exact(input, ["itemId", "expectedItemRevision"]);
    if (!revision(item.expectedItemRevision)) fail();
    return { itemId: uuid(item.itemId), expectedItemRevision: item.expectedItemRevision };
  });
  if (!items.length) fail("이동할 물품을 한 개 이상 선택하세요.");
  unique(items.map(item => item.itemId));
  return { type: "moveItems", ...guard, kind, value: groupValue(row.value, kind, true), items };
}

export function isQuickReceiveItemName(name: string, code: string): boolean {
  const value = name.trim();
  return value.length > 0 && value.length <= 200 && value !== code &&
    !/^미확인 (?:품목|품명)(?:$| · )/.test(value);
}

export function parseInventoryCommand(input: unknown): InventoryCommand {
  if (!object(input) || new TextEncoder().encode(JSON.stringify(input)).byteLength > 524288) fail("입고 요청의 크기를 확인하세요.");
  let value: ObjectValue;
  switch (input.type) {
    case "trashItems": case "restoreItems": case "createPurposeGroup": case "assignItemPurpose": case "formalizeQuickItem":
    case "createGroup": case "renameGroup": case "moveCategoryGroup": case "moveItems": case "quarterAudit": return parseCatalogCommand(input);
    case "setShortageAlert":
      value = exact(input, ["type", "id", "expectedInventoryRevision", "excluded"]);
      if (!integer(value.expectedInventoryRevision) || typeof value.excluded !== "boolean") fail();
      return { type: "setShortageAlert", id: uuid(value.id), excluded: value.excluded, expectedInventoryRevision: value.expectedInventoryRevision };
    case "saveStockExpiry":
      value = exact(input, ["type", "id", "expectedInventoryRevision", "purchaseId", "lineIndex", "expiresOn"]);
      if (!integer(value.expectedInventoryRevision)) fail();
      return { type: "saveStockExpiry", id: uuid(value.id), ...expirySource(value), expectedInventoryRevision: value.expectedInventoryRevision,
        expiresOn: value.expiresOn === null ? null : expiryDate(value.expiresOn) };
    case "saveReorderIntent":
      value = exact(input, ["type", "id", "expectedRevision", "status", "note"]);
      if (!revision(value.expectedRevision, true) || !text(value.note, 1000)) fail("추가 주문 의향과 메모를 확인하세요.");
      return { type: "saveReorderIntent", id: uuid(value.id), expectedRevision: value.expectedRevision, status: reorderStatus(value.status), note: value.note.trim() };
    case "saveItem":
      value = exact(input, ["type", "id", "expectedRevision", "data", "category"]);
      if (!revision(value.expectedRevision, true)) fail();
      return { type: "saveItem", id: uuid(value.id), expectedRevision: value.expectedRevision, data: parseOpsData("item", value.data), category: category(value.category) };
    case "receive": {
      value = exact(input, ["type", "id", "date", "vendor", "documentType", "evidenceId", "reference", "notes", "lines"]);
      if (!opsDate(value.date) || !text(value.vendor, 200) || !["receipt", "statement", "manual"].includes(String(value.documentType)) || !text(value.reference, 160) || !text(value.notes, 1000)) fail();
      let total = 0;
      const lines = array(value.lines, 100).map(value => {
        const line = exact(value, ["itemId", "expectedItemRevision", "item", "category", "quantity", "unitPrice", ...(object(value) && Object.hasOwn(value, "expiresOn") ? ["expiresOn"] : [])]);
        if (!revision(line.expectedItemRevision, line.item !== null) || line.item !== null && line.expectedItemRevision !== 0 || !integer(line.quantity, 1, 1000000) || !(line.unitPrice === null || integer(line.unitPrice, 0, 10000000000))) fail();
        if (line.unitPrice !== null && !Number.isSafeInteger(total += line.quantity * line.unitPrice)) fail("입고 금액의 처리 범위를 확인하세요.");
        return { itemId: uuid(line.itemId), expectedItemRevision: line.expectedItemRevision, item: line.item === null ? null : parseOpsData("item", line.item), category: category(line.category), quantity: line.quantity, unitPrice: line.unitPrice, ...(Object.hasOwn(line, "expiresOn") ? { expiresOn: expiryDate(line.expiresOn) } : {}) };
      });
      if (!lines.length) fail("입고할 물품을 한 개 이상 확인하세요.");
      return { type: "receive", id: uuid(value.id), date: value.date as string, vendor: value.vendor, documentType: value.documentType as "receipt" | "statement" | "manual", evidenceId: value.evidenceId === null ? null : uuid(value.evidenceId), reference: value.reference, notes: value.notes, lines };
    }
    case "issueRecipientQr": case "revokeRecipientQr":
      value = exact(input, ["type", "learnerId", "expectedRevision"]);
      if (!revision(value.expectedRevision, input.type === "issueRecipientQr")) fail();
      return { type: input.type, learnerId: uuid(value.learnerId), expectedRevision: value.expectedRevision };
    case "dispatch": {
      const recipientField = "recipientId" in input ? "recipientId" : "recipientToken";
      value = exact(input, ["type", "id", "date", "itemId", "expectedItemRevision", recipientField, "quantity", "reason"]);
      if (!opsDate(value.date) || !integer(value.expectedItemRevision, 1, 1000000) || !integer(value.quantity, 1, 1000000) || !text(value.reason, 1000, true)) fail();
      const recipient = recipientField === "recipientId" ? { recipientId: uuid(value.recipientId) } : { recipientToken: uuid(value.recipientToken) };
      return { type: "dispatch", id: uuid(value.id), date: value.date as string, itemId: uuid(value.itemId), expectedItemRevision: value.expectedItemRevision, quantity: value.quantity, reason: value.reason, ...recipient };
    }
    case "dispatchBatch": {
      value = exact(input, ["type", "id", "date", "reason", "lines"]);
      if (!opsDate(value.date) || !text(value.reason, 1000, true)) fail();
      const lines = array(value.lines, 100).map(row => {
        const line = exact(row, ["id", "itemId", "expectedItemRevision", "recipientId", "quantity"]);
        if (!integer(line.expectedItemRevision, 1, 1000000) || !integer(line.quantity, 1, 1000000)) return fail();
        return { id: uuid(line.id), itemId: uuid(line.itemId), expectedItemRevision: line.expectedItemRevision, recipientId: uuid(line.recipientId), quantity: line.quantity };
      });
      if (!lines.length) fail("배부할 물품을 한 개 이상 선택하세요.");
      unique(lines.map(line => line.id));
      return { type: "dispatchBatch", id: uuid(value.id), date: value.date as string, reason: value.reason, lines };
    }
    case "saveMovement":
      value = exact(input, ["type", "id", "expectedRevision", "data"]);
      if (!revision(value.expectedRevision, true)) fail();
      return { type: "saveMovement", id: uuid(value.id), expectedRevision: value.expectedRevision, data: parseOpsData("movement", value.data) };
    case "correctTransactionLine": {
      const isPurchase = input.entity === "purchase";
      value = exact(input, ["type", "entity", "id", "expectedRevision", "lineIndex", "itemId", "quantity", isPurchase ? "unitPrice" : "learnerId", "reason"]);
      if (!revision(value.expectedRevision) || !integer(value.quantity, isPurchase ? 1 : -1000000, 1000000) || !value.quantity || !text(value.reason, 1000, true) || !value.reason.trim()) fail();
      const common = { type: "correctTransactionLine" as const, id: uuid(value.id), itemId: uuid(value.itemId), expectedRevision: value.expectedRevision, quantity: value.quantity, reason: value.reason.trim() };
      if (isPurchase) {
        if (!integer(value.lineIndex, 0, 99) || value.unitPrice !== null && (!integer(value.unitPrice, 0, 10000000000) || !Number.isSafeInteger(value.unitPrice * value.quantity))) fail();
        return { ...common, entity: "purchase", lineIndex: value.lineIndex, unitPrice: value.unitPrice };
      }
      if (value.entity !== "movement" || value.lineIndex !== null) fail();
      return { ...common, entity: "movement", lineIndex: null, learnerId: value.learnerId === null ? null : uuid(value.learnerId) };
    }
    case "correctQuantity":
      value = exact(input, ["type", "entity", "id", "expectedRevision", "lineIndex", "quantity", "reason"]);
      if (!["purchase", "movement"].includes(String(value.entity)) || !revision(value.expectedRevision) || !integer(value.quantity, value.entity === "purchase" ? 1 : -1000000, 1000000) || value.quantity === 0 || !text(value.reason, 1000, true) || !(value.entity === "purchase" ? integer(value.lineIndex, 0, 99) : value.lineIndex === null)) fail();
      return { type: "correctQuantity", entity: value.entity as "purchase" | "movement", id: uuid(value.id), expectedRevision: value.expectedRevision, lineIndex: value.lineIndex as number | null, quantity: value.quantity, reason: value.reason };
    case "cancel":
      value = exact(input, ["type", "entity", "id", "expectedRevision", "reason"]);
      if (!["purchase", "movement"].includes(String(value.entity)) || !revision(value.expectedRevision) || !text(value.reason, 1000, true)) fail();
      return { type: "cancel", entity: value.entity as "purchase" | "movement", id: uuid(value.id), expectedRevision: value.expectedRevision, reason: value.reason };
    case "inspect":
      value = exact(input, ["type", "id", "itemId", "expectedItemRevision"]);
      if (!revision(value.expectedItemRevision)) fail();
      return { type: "inspect", id: uuid(value.id), itemId: uuid(value.itemId), expectedItemRevision: value.expectedItemRevision };
    case "saveLabel":
      value = exact(input, ["type", "id", "itemId", "expectedRevision", "expectedItemRevision", "kind", "value"]);
      if (!revision(value.expectedRevision, true) || !revision(value.expectedItemRevision) || !["qr", "barcode"].includes(String(value.kind))) fail();
      return { type: "saveLabel", id: uuid(value.id), itemId: uuid(value.itemId), expectedRevision: value.expectedRevision, expectedItemRevision: value.expectedItemRevision, kind: value.kind as InventoryLabelKind, value: value.value === null ? null : parseInventoryCode(value.value, value.kind as InventoryLabelKind) };
    case "revokeLabel":
      value = exact(input, ["type", "id", "expectedRevision"]);
      if (!revision(value.expectedRevision)) fail();
      return { type: "revokeLabel", id: uuid(value.id), expectedRevision: value.expectedRevision };
    case "quickReceive": {
      value = exact(input, ["type", "id", "date", "notes", "lines"]);
      const source = array(value.lines, 100).map(value => {
        const line = exact(value, ["itemId", "expectedItemRevision", "item", "category", "quantity", "unitPrice", "code", "kind",
          ...(object(value) && Object.hasOwn(value, "expiresOn") ? ["expiresOn"] : []),
          ...(object(value) && Object.hasOwn(value, "correctedName") ? ["correctedName"] : [])]);
        if (!["qr", "barcode"].includes(String(line.kind))) fail();
        const { code: rawCode, kind, correctedName, ...receiptLine } = line;
        const code = parseInventoryCode(rawCode, kind as InventoryLabelKind);
        if (Object.hasOwn(line, "correctedName") && (line.item !== null || !text(correctedName, 200, true) || !isQuickReceiveItemName(correctedName, code))) {
          return fail("변경할 실제 물품명을 입력하세요.");
        }
        return { receiptLine, code, kind: kind as InventoryLabelKind, correctedName: typeof correctedName === "string" ? correctedName.trim() : undefined };
      });
      unique(source.map(line => line.code));
      const base = parseInventoryCommand({ type: "receive", id: value.id, date: value.date, vendor: "", documentType: "manual", evidenceId: null, reference: "", notes: value.notes, lines: source.map(line => line.receiptLine) });
      if (base.type !== "receive") return fail();
      return { type: "quickReceive", id: base.id, date: base.date, notes: base.notes, lines: base.lines.map((line, index) => {
        const { code, kind, correctedName } = source[index];
        if (line.item && !isQuickReceiveItemName(line.item.name, code)) return fail("신규 물품의 실제 물품명을 입력하세요.");
        return { ...line, code, kind, ...(correctedName === undefined ? {} : { correctedName }) };
      }) };
    }
    default: return fail();
  }
}

export function parseInventoryReceipt(value: unknown, scope: InventoryScope, requestId: string, command: InventoryCommand): InventoryReceipt {
  const row = exact(value, ["contractVersion", "projectId", "actorId", "requestId", "entity", "id", "revision", "qrToken", ...(command.type === "dispatchBatch" ? ["movementIds"] : [])]);
  bound(row, scope);
  const entities = {
    trashItems: "itemTrash", restoreItems: "itemTrash", setShortageAlert: "shortageAlert", saveItem: "item", saveStockExpiry: "item", receive: "purchase", quickReceive: "purchase", saveLabel: "label", revokeLabel: "label",
    inspect: "inspection", issueRecipientQr: "recipient", revokeRecipientQr: "recipient", dispatch: "movement", dispatchBatch: "dispatchBatch", saveMovement: "movement",
    createPurposeGroup: "group", assignItemPurpose: "bulkMove", formalizeQuickItem: "item",
    createGroup: "group", renameGroup: "group", moveCategoryGroup: "group", moveItems: "bulkMove", quarterAudit: "quarterlyAudit", saveReorderIntent: "reorderIntent",
  } as const;
  const expectedEntity = command.type === "cancel" || command.type === "correctQuantity" || command.type === "correctTransactionLine" ? command.entity : entities[command.type];
  const expectedId = "id" in command ? command.id : command.learnerId;
  const expectedRevision = command.type === "setShortageAlert" || command.type === "saveStockExpiry" || isPurposeCommand(command) ? command.expectedInventoryRevision + 1 : "expectedRevision" in command ? command.expectedRevision + 1 : 1;
  if (row.requestId !== requestId || row.entity !== expectedEntity || row.id !== expectedId || row.revision !== expectedRevision || (command.type === "issueRecipientQr" ? !opsUUID(row.qrToken) : row.qrToken !== null)) fail("저장 결과와 요청의 연결을 확인하지 못했습니다.");
  const movementIds = command.type === "dispatchBatch" ? array(row.movementIds, 100).map(uuid) : undefined;
  if (command.type === "dispatchBatch" && (!movementIds || movementIds.length !== command.lines.length ||
      movementIds.some((id, index) => id !== command.lines[index].id))) fail("배부 전표와 요청 항목의 연결을 확인하지 못했습니다.");
  return { contractVersion: inventoryContractVersion, projectId: scope.projectId.toLowerCase(), actorId: scope.userId.toLowerCase(), requestId, entity: expectedEntity, id: expectedId, revision: expectedRevision, qrToken: row.qrToken === null ? null : uuid(row.qrToken), ...(movementIds ? { movementIds } : {}) };
}

export function parseInventoryResolve(value: unknown, scope: InventoryScope, qr: InventoryQR): InventoryResolve {
  if (!object(value)) fail();
  bound(value, scope);
  if (value.kind !== qr.kind) fail("QR 종류와 조회 결과가 일치하지 않습니다.");
  if (qr.kind === "item") {
    const row = exact(value, ["contractVersion", "projectId", "actorId", "kind", "item", "category", "stock"]), item = record(row.item, "item");
    if (item.id !== qr.value || !integer(row.stock)) fail();
    return { contractVersion: inventoryContractVersion, projectId: scope.projectId.toLowerCase(), actorId: scope.userId.toLowerCase(), kind: "item", item, category: category(row.category), stock: row.stock };
  }
  const row = exact(value, ["contractVersion", "projectId", "actorId", "kind", "recipient"]), target = recipient(row.recipient);
  if (target.qrToken !== qr.value || target.qrRevision < 1) fail("현재 유효한 수령인 QR을 다시 확인하세요.");
  return { contractVersion: inventoryContractVersion, projectId: scope.projectId.toLowerCase(), actorId: scope.userId.toLowerCase(), kind: "recipient", recipient: target };
}

export function parseInventoryCodeResolve(value: unknown, scope: InventoryScope, input: string): InventoryCodeResolve {
  const code = parseInventoryCode(input);
  if (!object(value)) fail();
  bound(value, scope);
  if (value.kind === "unregistered") {
    const row = exact(value, ["contractVersion", "projectId", "actorId", "kind", "code"]);
    if (row.code !== code || /^(?:hwasun:|HWI1-)/i.test(code)) fail("미등록 코드 조회 결과를 확인하지 못했습니다.");
    return { contractVersion: inventoryContractVersion, projectId: scope.projectId.toLowerCase(), actorId: scope.userId.toLowerCase(), kind: "unregistered", code };
  }
  const row = exact(value, ["contractVersion", "projectId", "actorId", "kind", "item", "category", "stock", "code"]);
  if (row.kind !== "item" || row.code !== code || !object(row.item)) fail("코드와 물품의 조회 결과가 일치하지 않습니다.");
  const { code: _code, ...base } = row;
  const result = parseInventoryResolve(base, scope, { kind: "item", projectId: scope.projectId, value: uuid(row.item.id), legacy: false });
  if (result.kind !== "item" || !result.item.data.active) fail("사용할 수 없는 물품 코드입니다.");
  return { ...result, code };
}

export function inventoryKnownAmount(snapshot: InventorySnapshot): { amount: number; unknownLines: number } {
  let amount = 0, unknownLines = 0;
  for (const transaction of snapshot.transactions) if (transaction.entity === "purchase" && !transaction.voided) transaction.record.data.lines.forEach((line, index) => { if (transaction.priceKnown[index]) { const total = line.quantity * line.unitPrice; if (!Number.isSafeInteger(total) || !Number.isSafeInteger(amount += total)) fail("집계 금액의 처리 범위를 확인하세요."); } else unknownLines++; });
  return { amount, unknownLines };
}

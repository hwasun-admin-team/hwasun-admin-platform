import { opsDate, opsUUID, parseOpsData, parseOpsSnapshot } from "./operations-model";
import type { OpsEntity, OpsRecord } from "./operations-types";
import type { InventoryCodeResolve, InventoryFieldSnapshot, InventoryInspection, InventoryItemLabel, InventoryLabelKind } from "./inventory-field-types";
import { parseInventoryCode, parseInventoryScan } from "./inventory-field-model";
import { inventoryContractVersion, type InventoryAuditEvent, type InventoryCommand, type InventoryReceipt, type InventoryRecipient, type InventoryResolve, type InventoryScope, type InventorySnapshot, type InventoryTransaction } from "./smart-inventory-types";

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
export function parseInventorySnapshot(value: unknown, scope: InventoryScope): InventorySnapshot {
  const withFields = object(value) && (Object.hasOwn(value, "labels") || Object.hasOwn(value, "inspections"));
  const row = exact(value, ["contractVersion", "projectId", "actorId", "revision", "permissions", "operations", "itemMetadata", "recipients", "transactions", "events", ...(withFields ? ["labels", "inspections"] : [])]);
  bound(row, scope);
  if (!integer(row.revision)) fail();
  const permissions = exact(row.permissions, ["read", "write", "recipients"]);
  if (permissions.read !== true || typeof permissions.write !== "boolean" || typeof permissions.recipients !== "boolean") fail();
  const operations = inventoryOperations(row.operations, scope.projectId.toLowerCase(), permissions.recipients);
  const itemIds = new Set(operations.items.map(item => item.id));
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
  for (const transaction of transactions) {
    const rows = transaction.entity === "purchase" ? operations.purchases : operations.movements;
    const current = rows.find(record => record.id === transaction.record.id);
    if (transaction.voided ? !!current : !current || stableInventoryJSON(current) !== stableInventoryJSON(transaction.record)) fail("취소 상태와 현재 물품 원장이 일치하지 않습니다.");
  }
  for (const purchase of operations.purchases) if (!transactions.some(t => t.entity === "purchase" && t.record.id === purchase.id && !t.voided)) fail("입고 상태 정보가 없는 응답입니다.");
  for (const movement of operations.movements) if (!transactions.some(t => t.entity === "movement" && t.record.id === movement.id && !t.voided)) fail("배부 상태 정보가 없는 응답입니다.");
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
  return { contractVersion: inventoryContractVersion, projectId: scope.projectId.toLowerCase(), actorId: scope.userId.toLowerCase(), revision: row.revision, permissions: { read: true, write: permissions.write, recipients: permissions.recipients }, operations, itemMetadata, recipients, transactions, events, ...fields };
}

/** A new client must not mistake a missing migration for an empty label list. */
export function parseInventoryFieldSnapshot(value: unknown, scope: InventoryScope): InventoryFieldSnapshot {
  if (!object(value) || !Object.hasOwn(value, "labels") || !Object.hasOwn(value, "inspections")) fail("검수·라벨 기능이 적용된 원장인지 확인하세요.");
  return parseInventorySnapshot(value, scope) as InventoryFieldSnapshot;
}

export function parseInventoryCommand(input: unknown): InventoryCommand {
  if (!object(input) || new TextEncoder().encode(JSON.stringify(input)).byteLength > 524288) fail("입고 요청의 크기를 확인하세요.");
  let value: ObjectValue;
  switch (input.type) {
    case "saveItem":
      value = exact(input, ["type", "id", "expectedRevision", "data", "category"]);
      if (!revision(value.expectedRevision, true)) fail();
      return { type: "saveItem", id: uuid(value.id), expectedRevision: value.expectedRevision, data: parseOpsData("item", value.data), category: category(value.category) };
    case "receive": {
      value = exact(input, ["type", "id", "date", "vendor", "documentType", "evidenceId", "reference", "notes", "lines"]);
      if (!opsDate(value.date) || !text(value.vendor, 200) || !["receipt", "statement", "manual"].includes(String(value.documentType)) || !text(value.reference, 160) || !text(value.notes, 1000)) fail();
      let total = 0;
      const lines = array(value.lines, 100).map(value => {
        const line = exact(value, ["itemId", "expectedItemRevision", "item", "category", "quantity", "unitPrice"]);
        if (!revision(line.expectedItemRevision, line.item !== null) || line.item !== null && line.expectedItemRevision !== 0 || !integer(line.quantity, 1, 1000000) || !(line.unitPrice === null || integer(line.unitPrice, 0, 10000000000))) fail();
        if (line.unitPrice !== null && !Number.isSafeInteger(total += line.quantity * line.unitPrice)) fail("입고 금액의 처리 범위를 확인하세요.");
        return { itemId: uuid(line.itemId), expectedItemRevision: line.expectedItemRevision, item: line.item === null ? null : parseOpsData("item", line.item), category: category(line.category), quantity: line.quantity, unitPrice: line.unitPrice };
      });
      if (!lines.length) fail("입고할 물품을 한 개 이상 확인하세요.");
      return { type: "receive", id: uuid(value.id), date: value.date as string, vendor: value.vendor, documentType: value.documentType as "receipt" | "statement" | "manual", evidenceId: value.evidenceId === null ? null : uuid(value.evidenceId), reference: value.reference, notes: value.notes, lines };
    }
    case "issueRecipientQr": case "revokeRecipientQr":
      value = exact(input, ["type", "learnerId", "expectedRevision"]);
      if (!revision(value.expectedRevision, input.type === "issueRecipientQr")) fail();
      return { type: input.type, learnerId: uuid(value.learnerId), expectedRevision: value.expectedRevision };
    case "dispatch":
      value = exact(input, ["type", "id", "date", "itemId", "expectedItemRevision", "recipientToken", "quantity", "reason"]);
      if (!opsDate(value.date) || !integer(value.expectedItemRevision, 1, 1000000) || !integer(value.quantity, 1, 1000000) || !text(value.reason, 1000, true)) fail();
      return { type: "dispatch", id: uuid(value.id), date: value.date as string, itemId: uuid(value.itemId), expectedItemRevision: value.expectedItemRevision, recipientToken: uuid(value.recipientToken), quantity: value.quantity, reason: value.reason };
    case "saveMovement":
      value = exact(input, ["type", "id", "expectedRevision", "data"]);
      if (!revision(value.expectedRevision, true)) fail();
      return { type: "saveMovement", id: uuid(value.id), expectedRevision: value.expectedRevision, data: parseOpsData("movement", value.data) };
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
        const line = exact(value, ["itemId", "expectedItemRevision", "item", "category", "quantity", "unitPrice", "code", "kind"]);
        if (!["qr", "barcode"].includes(String(line.kind))) fail();
        return { ...line, code: parseInventoryCode(line.code, line.kind as InventoryLabelKind), kind: line.kind as InventoryLabelKind };
      });
      unique(source.map(line => line.code));
      const base = parseInventoryCommand({ type: "receive", id: value.id, date: value.date, vendor: "", documentType: "manual", evidenceId: null, reference: "", notes: value.notes, lines: source.map(({ code: _code, kind: _kind, ...line }) => line) });
      if (base.type !== "receive") return fail();
      return { type: "quickReceive", id: base.id, date: base.date, notes: base.notes, lines: base.lines.map((line, index) => ({ ...line, code: source[index].code, kind: source[index].kind })) };
    }
    default: return fail();
  }
}

export function parseInventoryReceipt(value: unknown, scope: InventoryScope, requestId: string, command: InventoryCommand): InventoryReceipt {
  const row = exact(value, ["contractVersion", "projectId", "actorId", "requestId", "entity", "id", "revision", "qrToken"]);
  bound(row, scope);
  const expectedEntity = command.type === "saveItem" ? "item" : command.type === "receive" || command.type === "quickReceive" ? "purchase" : command.type === "saveLabel" || command.type === "revokeLabel" ? "label" : command.type === "inspect" ? "inspection" : command.type === "issueRecipientQr" || command.type === "revokeRecipientQr" ? "recipient" : command.type === "cancel" || command.type === "correctQuantity" ? command.entity : "movement";
  const expectedId = "learnerId" in command ? command.learnerId : command.id;
  const expectedRevision = "expectedRevision" in command ? command.expectedRevision + 1 : 1;
  if (row.requestId !== requestId || row.entity !== expectedEntity || row.id !== expectedId || row.revision !== expectedRevision || (command.type === "issueRecipientQr" ? !opsUUID(row.qrToken) : row.qrToken !== null)) fail("저장 결과와 요청의 연결을 확인하지 못했습니다.");
  return { contractVersion: inventoryContractVersion, projectId: scope.projectId.toLowerCase(), actorId: scope.userId.toLowerCase(), requestId, entity: expectedEntity, id: expectedId, revision: expectedRevision, qrToken: row.qrToken === null ? null : uuid(row.qrToken) };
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

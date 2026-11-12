import type { OpsScope } from "./operations-types";
import type { OperatorAdmin, OperatorCommand, OperatorReceipt } from "./operator-access-types";

export class OperatorValidationError extends Error {
  constructor(message = "전체관리자 정보의 형식과 대상을 확인해 주세요.") { super(message); this.name = "OperatorValidationError"; }
}
export const operatorUUID = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function fail(message?: string): never { throw new OperatorValidationError(message); }
const integer = (value: unknown, minimum = 0): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= 1000000;
const text = (value: unknown, maximum: number, required = false): value is string => typeof value === "string" && value.length <= maximum && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) && (!required || !!value.trim());
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key)) || Object.values(Object.getOwnPropertyDescriptors(value)).some(descriptor => !Object.hasOwn(descriptor, "value"))) fail();
  return value;
}
function uuid(value: unknown): string { if (!operatorUUID(value)) fail(); return value.toLowerCase(); }
function revision(value: unknown, minimum = 0): number { if (!integer(value, minimum)) fail(); return value; }
function list(value: unknown): unknown[] { if (!Array.isArray(value) || value.length > 10000) fail(); return value; }
function unique(values: string[]) { if (new Set(values).size !== values.length) fail("같은 계정이 중복된 전체관리자 응답입니다."); }
export function parseOperatorScope(input: OpsScope): OpsScope {
  const value = exact(input, ["userId", "projectId"]);
  return { userId: uuid(value.userId), projectId: uuid(value.projectId) };
}
export function parseOperatorAdmin(input: unknown, expected: OpsScope): OperatorAdmin {
  const scope = parseOperatorScope(expected), value = exact(input, ["contractVersion", "projectId", "operators", "candidates"]);
  if (value.contractVersion !== "operator-admin-1" || uuid(value.projectId) !== scope.projectId) fail("다른 기관의 전체관리자 응답을 차단했습니다.");
  const operators = list(value.operators).map(input => {
    const row = exact(input, ["userId", "email", "name", "revision"]);
    if (!text(row.email, 254) || !text(row.name, 120)) fail();
    return { userId: uuid(row.userId), email: row.email, name: row.name, revision: revision(row.revision) };
  });
  const candidates = list(value.candidates).map(input => {
    const row = exact(input, ["userId", "email", "name", "kind", "status", "source", "revision", "operatorRevision"]);
    if (!text(row.email, 254) || !text(row.name, 120) || row.kind !== "staff" || row.status !== "active" || !["managed", "legacy"].includes(String(row.source)) || !integer(row.revision) || (row.source === "managed" ? row.revision < 1 : row.revision !== 0)) fail();
    return { userId: uuid(row.userId), email: row.email, name: row.name, kind: "staff" as const, status: "active" as const, source: row.source as "managed" | "legacy", revision: row.revision, operatorRevision: revision(row.operatorRevision) };
  });
  unique(operators.map(row => row.userId)); unique(candidates.map(row => row.userId));
  const known = new Set(operators.map(row => row.userId));
  if (!known.has(scope.userId) || candidates.some(row => known.has(row.userId))) fail("현재 관리자와 임명 대상의 구분을 확인하지 못했습니다.");
  return { contractVersion: "operator-admin-1", projectId: scope.projectId, operators, candidates };
}
export function parseOperatorCommand(input: unknown): OperatorCommand {
  if (!object(input) || Object.values(Object.getOwnPropertyDescriptors(input)).some(descriptor => !Object.hasOwn(descriptor, "value"))) fail();
  if (input.type === "appointOperator") {
    const row = exact(input, ["type", "userId", "expectedAccountRevision", "expectedOperatorRevision", "reason"]);
    if (!text(row.reason, 1000, true) || !integer(row.expectedOperatorRevision) || row.expectedOperatorRevision >= 999999 || !integer(row.expectedAccountRevision) || row.expectedAccountRevision >= 1000000) fail("임명 대상·버전과 사유를 확인해 주세요.");
    return { type: "appointOperator", userId: uuid(row.userId), expectedAccountRevision: row.expectedAccountRevision, expectedOperatorRevision: row.expectedOperatorRevision, reason: row.reason };
  }
  if (input.type === "revokeOperator") {
    const row = exact(input, ["type", "userId", "expectedRevision", "reason"]);
    if (!text(row.reason, 1000, true) || !integer(row.expectedRevision) || row.expectedRevision >= 1000000) fail("해제 대상·버전과 사유를 확인해 주세요.");
    return { type: "revokeOperator", userId: uuid(row.userId), expectedRevision: row.expectedRevision, reason: row.reason };
  }
  return fail();
}
export function parseOperatorReceipt(input: unknown, scopeInput: OpsScope, commandInput: OperatorCommand, requestId: string): OperatorReceipt {
  const scope = parseOperatorScope(scopeInput), command = parseOperatorCommand(commandInput), id = uuid(requestId), value = exact(input, ["contractVersion", "projectId", "requestId", "userId", "revision", "type", "status"]);
  const expectedRevision = (command.type === "appointOperator" ? command.expectedOperatorRevision : command.expectedRevision) + 1;
  const status = command.type === "appointOperator" ? "active" : "revoked";
  if (value.contractVersion !== "operator-admin-1" || uuid(value.projectId) !== scope.projectId || uuid(value.requestId) !== id || uuid(value.userId) !== command.userId || value.revision !== expectedRevision || value.type !== command.type || value.status !== status) fail("전체관리자 저장 응답이 원래 요청과 일치하지 않습니다.");
  return { contractVersion: "operator-admin-1", projectId: scope.projectId, requestId: id, userId: command.userId, revision: expectedRevision, type: command.type, status };
}
export function operatorCommandSignature(command: OperatorCommand): string {
  return JSON.stringify(parseOperatorCommand(command));
}

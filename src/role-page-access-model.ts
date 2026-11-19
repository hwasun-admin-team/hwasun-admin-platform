import { accessUUID, AccessValidationError } from "./account-access-model";
import { catalog } from "./administration-catalog";
import type { OpsScope } from "./operations-types";
import { rolePageRoles, type RolePageAccessCommand, type RolePageAccessReceipt, type RolePageAccessRole, type RolePageAccessSnapshot, type RolePageAssignment, type RolePagePolicy, type StaffPageRole } from "./role-page-access-types";

const canonicalViews = new Set(catalog.map(screen => screen.view));
const recovery = ["home", "account", "profile", "help"] as const;
export function rolePageMandatoryPages(role: RolePageAccessRole, canManage = role === "operator"): string[] {
  return canManage ? [...recovery, "settings-access"] : [...recovery];
}
export function rolePageAllowed(snapshot: RolePageAccessSnapshot, view: string): boolean {
  return snapshot.mandatoryPages.includes(view) || snapshot.allowedPages === null || snapshot.allowedPages.includes(view);
}

function invalid(): never { throw new AccessValidationError("기관·계정과 역할별 페이지 설정의 형식을 확인해 주세요."); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Object.values(Object.getOwnPropertyDescriptors(value)).some(field => !Object.hasOwn(field, "value"))) invalid();
  return value as Record<string, unknown>;
}
function fields(value: unknown, keys: string[]) {
  const row = object(value);
  if (Object.keys(row).length !== keys.length || !keys.every(key => Object.hasOwn(row, key))) invalid();
  return row;
}
function uuid(value: unknown): string { if (!accessUUID(value)) invalid(); return value.toLowerCase(); }
function revision(value: unknown, min = 0, max = 2147483647): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) invalid();
  return value;
}
function role(value: unknown): RolePageAccessRole {
  if (!rolePageRoles.some(key => key === value)) invalid();
  return value as RolePageAccessRole;
}
function isStaffRole(value: unknown): value is StaffPageRole { return value === "education" || value === "admin" || value === "staff"; }
function array(value: unknown, limit?: number): unknown[] {
  if (!Array.isArray(value) || limit !== undefined && value.length > limit || Object.keys(value).length !== value.length) invalid();
  const result: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, i);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) invalid();
    result.push(descriptor.value);
  }
  return result;
}
function pages(value: unknown, includeHome = false): string[] {
  const list = array(value, canonicalViews.size + Number(includeHome));
  const result = list.map(item => {
    if (typeof item !== "string" || !canonicalViews.has(item) && !(includeHome && item === "home")) invalid();
    return item;
  });
  if (new Set(result).size !== result.length) invalid();
  return result.sort();
}
function policy(value: Record<string, unknown>): RolePagePolicy {
  return { role: role(value.role), allowedPages: value.allowedPages === null ? null : pages(value.allowedPages) };
}
function assignment(value: unknown): RolePageAssignment {
  const row = fields(value, ["userId", "role", "source", "canAssign", "accountRevision"]);
  if (row.source !== "default" && row.source !== "assigned" || typeof row.canAssign !== "boolean" ||
    row.source === "assigned" && !row.canAssign || row.canAssign && !isStaffRole(row.role)) invalid();
  return { userId: uuid(row.userId), role: role(row.role), source: row.source, canAssign: row.canAssign, accountRevision: revision(row.accountRevision, row.canAssign ? 1 : 0, 1000000) };
}
export function parseRolePageSnapshot(input: unknown, scope: OpsScope): RolePageAccessSnapshot {
  const admin = object(input).canManage === true;
  const row = fields(input, ["contractVersion", "projectId", "actorId", "role", "canManage", "revision", "allowedPages", "mandatoryPages", ...(admin ? ["roles", "assignments"] : [])]);
  if (row.contractVersion !== "role-page-1" || uuid(row.projectId) !== uuid(scope.projectId) || uuid(row.actorId) !== uuid(scope.userId) ||
    row.canManage !== admin) invalid();
  const selected = policy(row), mandatoryPages = pages(row.mandatoryPages, true);
  const mandatory = rolePageMandatoryPages(selected.role, admin);
  if (mandatoryPages.length !== mandatory.length || !mandatory.every(id => mandatoryPages.includes(id))) invalid();
  const result: RolePageAccessSnapshot = { contractVersion: "role-page-1", projectId: uuid(row.projectId), actorId: uuid(row.actorId),
    ...selected, mandatoryPages, revision: revision(row.revision), canManage: admin };
  if (!admin) return result;
  const rules = array(row.roles, rolePageRoles.length);
  if (selected.role !== "operator" || rules.length !== rolePageRoles.length) invalid();
  result.roles = rules.map(value => policy(fields(value, ["role", "allowedPages"])));
  result.assignments = array(row.assignments).map(assignment);
  if (new Set(result.roles.map(rule => rule.role)).size !== result.roles.length ||
    new Set(result.assignments.map(person => person.userId)).size !== result.assignments.length) invalid();
  return result;
}
export function parseRolePageCommand(input: unknown): RolePageAccessCommand {
  const type = object(input).type;
  if (type === "saveRolePages") {
    const row = fields(input, ["type", "role", "expectedRevision", "allowedPages"]);
    return { type, ...policy(row), expectedRevision: revision(row.expectedRevision) };
  }
  if (type === "assignPageRole") {
    const row = fields(input, ["type", "userId", "role", "expectedRevision", "expectedAccountRevision"]);
    if (row.role !== null && !isStaffRole(row.role)) invalid();
    return { type, userId: uuid(row.userId), role: row.role, expectedRevision: revision(row.expectedRevision), expectedAccountRevision: revision(row.expectedAccountRevision, 1, 1000000) };
  }
  return invalid();
}
export function parseRolePageReceipt(input: unknown, scope: OpsScope, requestId: string, command: RolePageAccessCommand): RolePageAccessReceipt {
  const row = fields(input, ["contractVersion", "projectId", "actorId", "requestId", "type", "revision", "role", ...(command.type === "assignPageRole" ? ["userId"] : [])]);
  if (row.contractVersion !== "role-page-1" || uuid(row.actorId) !== uuid(scope.userId) || uuid(row.projectId) !== uuid(scope.projectId) ||
    uuid(row.requestId) !== uuid(requestId) || row.type !== command.type || row.revision !== command.expectedRevision + 1 ||
    command.role !== null && row.role !== command.role) invalid();
  const receipt = { contractVersion: "role-page-1" as const, projectId: uuid(row.projectId), actorId: uuid(row.actorId), requestId: uuid(row.requestId), revision: revision(row.revision, 1), role: role(row.role) };
  if (command.type === "saveRolePages") return { ...receipt, type: command.type };
  if (uuid(row.userId) !== command.userId || !isStaffRole(receipt.role)) invalid();
  return { ...receipt, type: command.type, userId: uuid(row.userId) };
}

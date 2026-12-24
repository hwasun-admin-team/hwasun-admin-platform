import { accessUUID, AccessValidationError } from "./account-access-model";
import { catalog } from "./administration-catalog";
import { staffDutyView } from "./staff-duty-access";
import type { OpsScope } from "./operations-types";
import { rolePageRoles, staffAssignablePageRoles, type RolePageAccessCommand, type RolePageAccessReceipt, type RolePageAccessRole, type RolePageAccessSnapshot, type RolePageAssignment, type RolePagePolicy, type StaffPageRole } from "./role-page-access-types";

const canonicalViews = new Set(catalog.map(screen => screen.view));
const recovery = ["home", "account", "profile", "help"] as const;
export function rolePageMandatoryPages(_role: RolePageAccessRole, canManage = false): string[] {
  return canManage ? [...recovery, "settings-access"] : [...recovery];
}
/** Pages this account inherits from the role, after the business scope and recovery rules are applied. */
export function inheritedRolePages(person: RolePageAssignment, policy: RolePagePolicy): Set<string> {
  const eligible = new Set(person.eligiblePages);
  const mandatory = rolePageMandatoryPages(person.role, eligible.has("settings-access"));
  const inherited = [...policy.roleExceptionPages, ...(policy.allowedPages ?? policy.defaultPages).filter(view => eligible.has(view))];
  const blocked = new Set(policy.blockedPages);
  return new Set([...mandatory, ...inherited.filter(view => !blocked.has(view))]);
}
export function rolePageAllowed(snapshot: RolePageAccessSnapshot, view: string): boolean {
  if (snapshot.mandatoryPages.includes(view)) return true;
  if (snapshot.blockedPages.includes(view)) return false;
  if (snapshot.allowedPages.includes(view)) return true;
  // Old monthly-only roles can use their existing calendar. A block on the canonical page always wins.
  return view === "academic-schedule" && !snapshot.blockedPages.includes("monthly-planner") && snapshot.allowedPages.includes("monthly-planner");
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
function isStaffRole(value: unknown): value is StaffPageRole { return staffAssignablePageRoles.some(role => role === value); }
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
function pages(value: unknown, additionalView?: "home" | typeof staffDutyView): string[] {
  const list = array(value, canonicalViews.size + Number(additionalView !== undefined));
  const result = list.map(item => {
    if (typeof item !== "string" || (!canonicalViews.has(item) && item !== additionalView)) invalid();
    return item;
  });
  if (new Set(result).size !== result.length) invalid();
  return result.sort();
}
function customPages(value: unknown): string[] | null {
  return value === null ? null : pages(value);
}
function configuredPages(row: Record<string, unknown>) {
  const allowedPages = customPages(row.allowedPages);
  const roleExceptionPages = pages(row.roleExceptionPages);
  const blockedPages = pages(row.blockedPages);
  const required = new Set<string>(recovery);
  if (roleExceptionPages.some(view => !allowedPages?.includes(view) || required.has(view))) invalid();
  if (blockedPages.some(view => required.has(view) || allowedPages?.includes(view))) invalid();
  return { allowedPages, roleExceptionPages, blockedPages };
}
function policy(value: unknown): RolePagePolicy {
  const row = fields(value, ["role", "allowedPages", "defaultPages", "roleExceptionPages", "blockedPages"]);
  return { role: role(row.role), ...configuredPages(row), defaultPages: pages(row.defaultPages) };
}
function operatorVersion(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 256) invalid();
  return value;
}
function assignment(value: unknown): RolePageAssignment {
  const input = object(value);
  const nativeOperator = input.role === "operator" && input.source === "default" && input.canAssign === false && input.canCustomize === true && input.accountRevision === 0;
  const inherited = Object.hasOwn(input, "extrasSource");
  if (inherited && (!nativeOperator || input.extrasSource !== "legacy_v1")) invalid();
  const row = fields(input, ["userId", "displayName", "role", "source", "canAssign", "canCustomize", "accountRevision", "extraPages", "eligiblePages",
    ...(nativeOperator ? ["operatorVersion"] : []), ...(inherited ? ["extrasSource"] : [])]);
  if (typeof row.displayName !== "string" || row.source !== "default" && row.source !== "assigned" ||
    typeof row.canAssign !== "boolean" || typeof row.canCustomize !== "boolean" ||
    row.source === "assigned" && !row.canAssign || row.canAssign && !isStaffRole(row.role)) invalid();
  return { userId: uuid(row.userId), displayName: row.displayName, role: role(row.role), source: row.source,
    canAssign: row.canAssign, canCustomize: row.canCustomize, accountRevision: revision(row.accountRevision, row.canAssign || row.canCustomize && !nativeOperator ? 1 : 0, 1000000),
    extraPages: pages(row.extraPages), eligiblePages: pages(row.eligiblePages),
    ...(nativeOperator ? { operatorVersion: operatorVersion(row.operatorVersion) } : {}), ...(inherited ? { extrasSource: "legacy_v1" as const } : {}) };
}
export function parseRolePageSnapshot(input: unknown, scope: OpsScope): RolePageAccessSnapshot {
  const raw = object(input);
  const admin = raw.canManage === true;
  const hasWorkScope = Object.hasOwn(raw, "workScope");
  const row = fields(raw, ["contractVersion", "projectId", "actorId", "role", "canManage", "legacyWorkspace", "revision", "allowedPages", "personalPages", "roleExceptionPages", "blockedPages", "mandatoryPages", ...(admin ? ["roles", "assignments"] : []), ...(hasWorkScope ? ["workScope"] : [])]);
  if (row.contractVersion !== "role-page-5" || uuid(row.projectId) !== uuid(scope.projectId) || uuid(row.actorId) !== uuid(scope.userId) ||
    row.canManage !== admin || typeof row.legacyWorkspace !== "boolean") invalid();
  const selected = role(row.role), mandatoryPages = pages(row.mandatoryPages, "home");
  const mandatory = rolePageMandatoryPages(selected, admin);
  if (mandatoryPages.length !== mandatory.length || !mandatory.every(id => mandatoryPages.includes(id))) invalid();
  const allowedPages = pages(row.allowedPages), personalPages = pages(row.personalPages), roleExceptionPages = pages(row.roleExceptionPages);
  const blockedPages = pages(row.blockedPages, staffDutyView);
  if (blockedPages.some(view => allowedPages.includes(view) || mandatoryPages.includes(view)) ||
    personalPages.some(view => roleExceptionPages.includes(view)) ||
    [...personalPages, ...roleExceptionPages].some(view => !allowedPages.includes(view) || mandatoryPages.includes(view))) invalid();
  const result: RolePageAccessSnapshot = { contractVersion: "role-page-5", projectId: uuid(row.projectId), actorId: uuid(row.actorId),
    role: selected, allowedPages, personalPages, roleExceptionPages, blockedPages, mandatoryPages, revision: revision(row.revision), canManage: admin, legacyWorkspace: row.legacyWorkspace };
  if (hasWorkScope) {
    if (row.workScope !== "library-inventory" || admin || row.legacyWorkspace || selected !== "staff" ||
        allowedPages.length !== 1 || allowedPages[0] !== "operations-inventory" || personalPages.length || roleExceptionPages.length) invalid();
    result.workScope = row.workScope;
  }
  if (!admin) return result;
  const rules = array(row.roles, rolePageRoles.length);
  if (selected !== "operator" || rules.length !== rolePageRoles.length) invalid();
  result.roles = rules.map(policy);
  result.assignments = array(row.assignments).map(assignment);
  if (new Set(result.roles.map(rule => rule.role)).size !== result.roles.length ||
    new Set(result.assignments.map(person => person.userId)).size !== result.assignments.length) invalid();
  return result;
}
export function parseRolePageCommand(input: unknown): RolePageAccessCommand {
  const type = object(input).type;
  if (type === "saveRolePages") {
    const row = fields(input, ["type", "role", "expectedRevision", "allowedPages", "roleExceptionPages", "blockedPages"]);
    return { type, role: role(row.role), ...configuredPages(row), expectedRevision: revision(row.expectedRevision) };
  }
  if (type === "assignPageRole") {
    const row = fields(input, ["type", "userId", "role", "expectedRevision", "expectedAccountRevision"]);
    if (row.role !== null && !isStaffRole(row.role)) invalid();
    return { type, userId: uuid(row.userId), role: row.role, expectedRevision: revision(row.expectedRevision), expectedAccountRevision: revision(row.expectedAccountRevision, 1, 1000000) };
  }
  if (type === "savePersonPages") {
    const membershipOnly = object(input).expectedAccountRevision === 0;
    const row = fields(input, ["type", "userId", "extraPages", "expectedRevision", "expectedAccountRevision", ...(membershipOnly ? ["expectedOperatorVersion"] : [])]);
    return { type, userId: uuid(row.userId), extraPages: pages(row.extraPages), expectedRevision: revision(row.expectedRevision),
      expectedAccountRevision: revision(row.expectedAccountRevision, 0, 1000000),
      ...(membershipOnly ? { expectedOperatorVersion: operatorVersion(row.expectedOperatorVersion) } : {}) };
  }
  return invalid();
}
export function parseRolePageReceipt(input: unknown, scope: OpsScope, requestId: string, command: RolePageAccessCommand): RolePageAccessReceipt {
  const row = fields(input, ["contractVersion", "projectId", "actorId", "requestId", "type", "revision", "role", ...(command.type === "saveRolePages" ? [] : ["userId"])]);
  if (row.contractVersion !== "role-page-5" || uuid(row.actorId) !== uuid(scope.userId) || uuid(row.projectId) !== uuid(scope.projectId) ||
    uuid(row.requestId) !== uuid(requestId) || row.type !== command.type || row.revision !== command.expectedRevision + 1 ||
    command.type !== "savePersonPages" && command.role !== null && row.role !== command.role) invalid();
  const receipt = { contractVersion: "role-page-5" as const, projectId: uuid(row.projectId), actorId: uuid(row.actorId), requestId: uuid(row.requestId), revision: revision(row.revision, 1), role: role(row.role) };
  if (command.type === "saveRolePages") return { ...receipt, type: command.type };
  if (uuid(row.userId) !== command.userId || command.type === "assignPageRole" && !isStaffRole(receipt.role)) invalid();
  return { ...receipt, type: command.type, userId: uuid(row.userId) };
}

import { accessCategories, type AccessAccount, type AccessAdmin, type AccessCommand, type AccessEntry, type AccessPermissions, type AccessProject, type AccessReceipt, type AccessRequest, type AccountKind, type LifecycleCommand, type LifecycleReceipt, type LifecycleSnapshot, type TeacherPrograms } from "./account-access-types";
import { signupKinds, validateSignupProfile, type SignupKind } from "./signup-profile";
import { parseOpsData } from "./operations-model";

export class AccessValidationError extends Error { constructor(message = "계정 연결·업무 권한과 입력 형식을 확인해 주세요.") { super(message); this.name = "AccessValidationError"; } }
function fail(message?: string): never { throw new AccessValidationError(message); }
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)) && Object.values(Object.getOwnPropertyDescriptors(value)).every(descriptor => Object.hasOwn(descriptor, "value"));
export const accessUUID = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const integer = (value: unknown, min = 0, max = 999999): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
const text = (value: unknown, max: number, required = false): value is string => typeof value === "string" && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) && (!required || !!value.trim());
const stamp = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const code = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9-]{1,39}$/.test(value);
const kind = (value: unknown): value is AccountKind => value === "staff" || value === "instructor";
export function normalizeAccessPhone(value: string): string { const cleaned = value.trim().replace(/[ .()-]/g, ""); return /^\+82\d+$/.test(cleaned) ? "0" + cleaned.slice(3) : cleaned; }
const phone = (value: unknown): value is string => text(value, 80, true) && /^0\d{8,10}$/.test(normalizeAccessPhone(value));
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key)) || Object.values(Object.getOwnPropertyDescriptors(value)).some(descriptor => !Object.hasOwn(descriptor, "value"))) fail();
  return value;
}
function list(value: unknown, max: number): unknown[] { if (!Array.isArray(value) || value.length > max) fail(); return value; }
function unique(values: string[]) { if (new Set(values).size !== values.length) fail("같은 식별자가 중복된 응답입니다."); }
function uuid(value: unknown): string { if (!accessUUID(value)) fail(); return value.toLowerCase(); }
function expectedSignupRevision(value: unknown): number {
  if (!integer(value, 1, 999999)) fail("확인한 신청 또는 강사 명부 버전이 필요합니다.");
  return value;
}
function revision(value: unknown, initial = false): number { if (!integer(value, initial ? 0 : 1, initial ? 999999 : 1000000)) fail(); return value; }
export function emptyAccessPermissions(): AccessPermissions { return Object.fromEntries(accessCategories.map(category => [category, { read: false, write: false, delete: false }])) as AccessPermissions; }
export function accessAllows(permissions: AccessPermissions | null | undefined, category: keyof AccessPermissions, action: "read" | "write" | "delete"): boolean { return permissions?.[category]?.[action] === true; }
/** The operator snapshot can describe existing full access; partial commands remain bounded. */
export function parseAccessPermissions(value: unknown, mode: "operator" | AccountKind = "staff"): AccessPermissions {
  const permissions = exact(value, accessCategories), result = emptyAccessPermissions();
  for (const category of accessCategories) {
    const entry = permissions[category];
    const hasReceive = category === "inventory" && object(entry) && Object.hasOwn(entry, "receive");
    const actions = exact(entry, hasReceive ? ["read", "write", "delete", "receive"] : ["read", "write", "delete"]);
    if ([actions.read, actions.write, actions.delete].some(v => typeof v !== "boolean")) fail();
    if (hasReceive && (typeof actions.receive !== "boolean" || mode === "instructor")) fail();
    if ((actions.write || actions.delete) && !actions.read) fail("수정·삭제 권한에는 같은 분류의 열람 권한이 필요합니다.");
    if (mode !== "operator" && (category === "documents" && (actions.write || actions.delete) || !["learners", "instructors"].includes(category) && actions.delete)) fail("현재 지원하는 업무 범위의 권한만 설정할 수 있습니다.");
    if (mode === "instructor" && (actions.write || actions.delete || !["programs", "enrollments", "documents"].includes(category) && actions.read)) fail("외부강사는 연결된 담당 프로그램의 교육 범위만 열람할 수 있습니다.");
    result[category] = { read: actions.read as boolean, write: actions.write as boolean, delete: actions.delete as boolean };
    if (hasReceive) result.inventory.receive = actions.receive as boolean;
  }
  if (mode === "staff" && (result.enrollments.read || result.enrollments.write) && (!result.programs.read || !result.learners.read)) fail("수강배정에는 교육과정과 교육생 열람 권한이 필요합니다.");
  return result;
}
function parseProject(input: unknown): AccessProject {
  const hasWorkScope = object(input) && Object.hasOwn(input, "workScope");
  const v = exact(input, ["id", "label", "code", "canManage", "mode", "permissions", "accountRevision", "instructorId", ...(hasWorkScope ? ["workScope"] : [])]);
  if (!text(v.label, 160, true) || !(v.code === "" || code(v.code)) || typeof v.canManage !== "boolean" || !(v.mode === "operator" || kind(v.mode)) || !integer(v.accountRevision, v.mode === "operator" ? 0 : 1, 1000000) || !(v.instructorId === null || accessUUID(v.instructorId)) || v.mode === "instructor" && v.instructorId === null || v.mode !== "instructor" && v.instructorId !== null || v.mode !== "operator" && v.canManage) fail();
  const permissions = parseAccessPermissions(v.permissions, v.mode);
  const project: AccessProject = { id: uuid(v.id), label: v.label, code: v.code, canManage: v.canManage, mode: v.mode, permissions, accountRevision: v.accountRevision, instructorId: v.instructorId === null ? null : uuid(v.instructorId) };
  if (hasWorkScope) {
    if (v.workScope !== "library-inventory" || v.mode !== "staff" || !permissions.inventory.write || permissions.inventory.receive !== undefined ||
        accessCategories.some(category => category !== "inventory" && permissions[category].read)) fail();
    project.workScope = v.workScope;
  }
  return project;
}
function parseRequest(input: unknown, admin = false, withSignups = false): AccessRequest | AccessAdmin["requests"][number] {
  const withAlert = admin && object(input) && Object.hasOwn(input, "alertStatus");
  const v = exact(input, ["id", "projectId", "name", "phone", "status", "revision", "createdAt", ...(withAlert ? ["alertStatus"] : []), ...(admin ? ["userId", "email", "candidateIds"] : []), ...(withSignups ? ["signupKind", "source"] : [])]);
  if (!text(v.name, 120, true) || !phone(v.phone) || !["pending", "approved", "rejected", "cancelled"].includes(String(v.status)) || !stamp(v.createdAt)) fail();
  const result: AccessRequest = { id: uuid(v.id), projectId: uuid(v.projectId), name: v.name, phone: v.phone, status: v.status as AccessRequest["status"], revision: revision(v.revision), createdAt: v.createdAt };
  if (withSignups) {
    if (!signupKinds.includes(v.signupKind as SignupKind) || v.source !== "manual" && v.source !== "verified_signup") fail("가입 신청 구분과 접수 경로를 확인해 주세요.");
    result.signupKind = v.signupKind as SignupKind;
    result.source = v.source;
  }
  if (!admin) return result;
  if (!text(v.email, 254)) fail();
  const candidateIds = list(v.candidateIds, 10000).map(uuid); unique(candidateIds);
  if (withSignups && result.signupKind !== "instructor" && candidateIds.length) fail("외부강사 신청의 명부 후보를 확인해 주세요.");
  const row = { ...result, userId: uuid(v.userId), email: v.email, candidateIds };
  if (!withAlert) return row;
  const status = v.alertStatus;
  if (result.status !== "pending" || status !== "unrequested" && status !== "pending" && status !== "sent" &&
      status !== "failed" && status !== "unconfirmed") fail("권한 요청 알림 상태를 확인해 주세요.");
  return { ...row, alertStatus: status };
}
export function parseAccessEntry(input: unknown, expectedActor: string, withSignups = false): AccessEntry {
  const v = exact(input, ["contractVersion", "actorId", "institutions", "projects", "requests"]);
  if (v.contractVersion !== "account-access-1" || uuid(v.actorId) !== uuid(expectedActor)) fail("다른 계정의 연결 상태 응답을 차단했습니다.");
  const institutions = list(v.institutions, 1000).map(input => { const i = exact(input, ["projectId", "label", "code"]); if (!text(i.label, 160, true) || !code(i.code)) fail(); return { projectId: uuid(i.projectId), label: i.label, code: i.code }; });
  const projects = list(v.projects, 1000).map(parseProject), requests = list(v.requests, 10000).map(input => parseRequest(input, false, withSignups) as AccessRequest);
  unique(institutions.map(i => i.projectId)); unique(institutions.map(i => i.code)); unique(projects.map(p => p.id)); unique(requests.map(r => r.id));
  return { contractVersion: "account-access-1", actorId: uuid(v.actorId), institutions, projects, requests, ...(withSignups ? { supportsVerifiedSignups: true } : {}) };
}
function parseAccount(input: unknown): AccessAccount {
  const receiveKeys = ["inventoryReceiveEligible", "inventoryReceiveDefault", "inventoryReceiveEffective"] as const;
  const present = receiveKeys.filter(key => object(input) && Object.hasOwn(input, key));
  const v = exact(input, ["userId", "email", "name", "kind", "status", "instructorId", "revision", "permissions", ...present]);
  if (!text(v.email, 254) || !text(v.name, 120, true) || !kind(v.kind) || !["active", "suspended", "revoked"].includes(String(v.status)) || !(v.instructorId === null || accessUUID(v.instructorId)) || v.kind === "staff" && v.instructorId !== null || v.kind === "instructor" && v.instructorId === null && v.status !== "revoked") fail();
  const account: AccessAccount = { userId: uuid(v.userId), email: v.email, name: v.name, kind: v.kind, status: v.status as AccessAccount["status"], instructorId: v.instructorId === null ? null : uuid(v.instructorId), revision: revision(v.revision), permissions: parseAccessPermissions(v.permissions, v.kind) };
  for (const key of present) {
    const granted = v[key];
    if (typeof granted !== "boolean" || granted && (v.kind !== "staff" || v.status !== "active")) fail();
    account[key] = granted;
  }
  return account;
}
export function parseAccessAdmin(input: unknown, expectedProject: string, withSignups = false): AccessAdmin {
  const hasReceiveDefaults = object(input) && Object.hasOwn(input, "inventoryReceiveDefaults");
  const v = exact(input, ["contractVersion", "projectId", "institution", "requests", "accounts", "instructors", ...(hasReceiveDefaults ? ["inventoryReceiveDefaults"] : [])]);
  if (v.contractVersion !== "account-access-1" || uuid(v.projectId) !== uuid(expectedProject)) fail("다른 프로젝트의 계정 관리 응답을 차단했습니다.");
  if (hasReceiveDefaults && typeof v.inventoryReceiveDefaults !== "boolean") fail();
  let institution: AccessAdmin["institution"] = null;
  if (v.institution !== null) { const i = exact(v.institution, ["code", "label", "enabled", "revision"]); if (!code(i.code) || !text(i.label, 160, true) || typeof i.enabled !== "boolean") fail(); institution = { code: i.code, label: i.label, enabled: i.enabled, revision: revision(i.revision) }; }
  const requests = list(v.requests, 10000).map(input => parseRequest(input, true, withSignups) as AccessAdmin["requests"][number]);
  const accounts = list(v.accounts, 10000).map(parseAccount);
  const instructors = list(v.instructors, 10000).map(input => { const i = exact(input, ["id", "name", "phone", "revision"]); if (!text(i.name, 120, true) || !text(i.phone, 80)) fail(); return { id: uuid(i.id), name: i.name, phone: i.phone, revision: revision(i.revision) }; });
  unique(requests.map(r => r.id)); unique(accounts.map(a => a.userId)); unique(instructors.map(i => i.id));
  if (requests.some(request => request.projectId !== uuid(expectedProject))) fail();
  const known = new Set(instructors.map(i => i.id)); if (requests.some(r => r.candidateIds.some(id => !known.has(id)))) fail("연결 후보가 없는 관리 응답입니다.");
  return { contractVersion: "account-access-1", projectId: uuid(v.projectId), institution, requests, accounts, instructors, ...(withSignups ? { supportsVerifiedSignups: true } : {}), ...(hasReceiveDefaults ? { inventoryReceiveDefaults: v.inventoryReceiveDefaults as boolean } : {}) };
}
export function parseTeacherPrograms(input: unknown, expectedProject: string): TeacherPrograms {
  const v = exact(input, ["contractVersion", "projectId", "instructorId", "instructorName", "programs"]);
  if (v.contractVersion !== "teacher-programs-1" || uuid(v.projectId) !== uuid(expectedProject) || !text(v.instructorName, 120, true)) fail("담당 프로그램의 계정·프로젝트 응답을 확인해 주세요.");
  let total = 0;
  const programs = list(v.programs, 1000).map(input => {
    const p = exact(input, ["id", "revision", "data", "learners"]), data = parseOpsData("program", p.data, true);
    const learners = list(p.learners, 10000).map(input => { const l = exact(input, ["id", "institutionNumber", "name", "status", "enrollmentStatus"]); if (!text(l.institutionNumber, 64, true) || !text(l.name, 120, true) || !["active", "inactive"].includes(String(l.status)) || !["active", "waitlisted", "withdrawn"].includes(String(l.enrollmentStatus))) fail(); return { id: uuid(l.id), institutionNumber: l.institutionNumber, name: l.name, status: l.status as "active" | "inactive", enrollmentStatus: l.enrollmentStatus as "active" | "waitlisted" | "withdrawn" }; });
    total += learners.length; if (total > 50000) fail(); unique(learners.map(l => l.id));
    return { id: uuid(p.id), revision: revision(p.revision), data, learners };
  });
  unique(programs.map(p => p.id));
  return { contractVersion: "teacher-programs-1", projectId: uuid(v.projectId), instructorId: uuid(v.instructorId), instructorName: v.instructorName, programs };
}
export function parseAccessCommand(input: unknown): AccessCommand {
  if (!object(input)) fail();
  switch (input.type) {
    case "requestSignup": {
      const v = exact(input, ["type", "institutionCode", "name", "phone", "kind"]);
      if (!code(v.institutionCode)) fail("가입 신청 기관 코드를 확인해 주세요.");
      const profile = validateSignupProfile(v);
      if (!profile.ok) fail(profile.message);
      return { type: "requestSignup", institutionCode: v.institutionCode, ...profile.profile };
    }
    case "approveSignup": {
      const v = exact(input, ["type", "requestId", "expectedRevision", "preset", "instructorId", "expectedInstructorRevision", "expectedAccountRevision"]);
      const { preset } = v;
      if (preset !== "education" && preset !== "admin" && preset !== "instructor" && preset !== "volunteer") fail("승인할 업무 범위를 선택하세요.");
      const instructor = preset === "instructor";
      if (!instructor && (v.instructorId !== null || v.expectedInstructorRevision !== null)) fail("강사 명부 연결은 외부강사 신청에서만 가능합니다.");
      return { type: "approveSignup", requestId: uuid(v.requestId), expectedRevision: expectedSignupRevision(v.expectedRevision), preset,
        instructorId: instructor ? uuid(v.instructorId) : null, expectedInstructorRevision: instructor ? expectedSignupRevision(v.expectedInstructorRevision) : null, expectedAccountRevision: revision(v.expectedAccountRevision, true) };
    }
    case "requestLink": { const v = exact(input, ["type", "institutionCode", "name", "phone"]); if (!code(v.institutionCode) || !text(v.name, 120, true) || !phone(v.phone)) fail("기관·성명·실제 전체 전화번호를 확인해 주세요."); return { type: "requestLink", institutionCode: v.institutionCode, name: v.name, phone: v.phone }; }
    case "cancelRequest": { const v = exact(input, ["type", "id", "expectedRevision"]); return { type: "cancelRequest", id: uuid(v.id), expectedRevision: revision(v.expectedRevision, true) }; }
    case "approveLink": { const v = exact(input, ["type", "requestId", "expectedRevision", "instructorId", "expectedInstructorRevision", "expectedAccountRevision"]); return { type: "approveLink", requestId: uuid(v.requestId), expectedRevision: revision(v.expectedRevision, true), instructorId: uuid(v.instructorId), expectedInstructorRevision: revision(v.expectedInstructorRevision), expectedAccountRevision: revision(v.expectedAccountRevision, true) }; }
    case "rejectSignup": case "rejectLink": { const v = exact(input, ["type", "requestId", "expectedRevision", "reason"]); if (!text(v.reason, 1000, true)) fail(); return { type: input.type, requestId: uuid(v.requestId), expectedRevision: input.type === "rejectLink" ? revision(v.expectedRevision, true) : expectedSignupRevision(v.expectedRevision), reason: v.reason }; }
    case "saveAccount": {
      const inherits = Object.hasOwn(input, "inheritInventoryReceiving");
      const v = exact(input, ["type", "userId", "expectedRevision", "name", "kind", "status", "instructorId", "permissions", ...(inherits ? ["inheritInventoryReceiving"] : [])]);
      if (!text(v.name, 120, true) || !kind(v.kind) || !["active", "suspended"].includes(String(v.status)) || !(v.instructorId === null || accessUUID(v.instructorId)) || v.kind === "staff" && v.instructorId !== null || v.kind === "instructor" && v.instructorId === null) fail();
      const permissions = parseAccessPermissions(v.permissions, v.kind);
      if (inherits && (v.inheritInventoryReceiving !== true || v.kind !== "staff" || permissions.inventory.receive !== undefined)) fail();
      return { type: "saveAccount", userId: uuid(v.userId), expectedRevision: revision(v.expectedRevision, true), name: v.name, kind: v.kind, status: v.status as "active" | "suspended", instructorId: v.instructorId === null ? null : uuid(v.instructorId), permissions, ...(inherits ? { inheritInventoryReceiving: true } : {}) };
    }
    case "unlinkAccount": { const v = exact(input, ["type", "userId", "expectedRevision"]); return { type: "unlinkAccount", userId: uuid(v.userId), expectedRevision: revision(v.expectedRevision, true) }; }
    case "configureInstitution": { const v = exact(input, ["type", "expectedRevision", "code", "label", "enabled"]); if (!code(v.code) || !text(v.label, 160, true) || typeof v.enabled !== "boolean") fail(); return { type: "configureInstitution", expectedRevision: revision(v.expectedRevision, true), code: v.code, label: v.label, enabled: v.enabled }; }
    default: return fail("지원하는 계정 연결·권한 요청인지 확인해 주세요.");
  }
}
export function parseAccessReceipt(input: unknown, command: AccessCommand, requestId: string, projectId: string | null): AccessReceipt {
  const v = exact(input, ["contractVersion", "requestId", "id", "revision"]);
  if (v.contractVersion !== "account-access-1" || v.requestId !== uuid(requestId) || !accessUUID(v.id) || !integer(v.revision, 1, 1000000)) fail("계정 저장 응답을 확인하지 못했습니다.");
  const createsRequest = command.type === "requestLink" || command.type === "requestSignup";
  if (createsRequest) {
    if (command.type === "requestSignup" && v.revision !== 1) fail("가입 신청의 접수 버전을 확인할 수 없습니다.");
  } else {
    const target = "requestId" in command ? command.requestId : "userId" in command ? command.userId : command.type === "cancelRequest" ? command.id : projectId;
    if (target === null || uuid(v.id) !== uuid(target) || v.revision !== command.expectedRevision + 1) fail("저장 응답이 요청한 대상·버전과 일치하지 않습니다.");
  }
  return { contractVersion: "account-access-1", requestId: uuid(v.requestId), id: uuid(v.id), revision: v.revision };
}
export function parseLifecycleCommand(input: unknown): LifecycleCommand {
  const v = exact(input, ["type", "id", "kind", "expectedRevision", "expectedPersonRevision", "expectedBaseRevision", "reason"]);
  if (!["delete", "restore"].includes(String(v.type)) || !["instructor", "learner"].includes(String(v.kind)) || !(v.kind === "learner" ? integer(v.expectedBaseRevision, 1, 999999) : v.expectedBaseRevision === null) || !text(v.reason, 1000, true)) fail("삭제·복구 대상, 저장 버전과 사유를 확인해 주세요.");
  return { type: v.type as "delete" | "restore", id: uuid(v.id), kind: v.kind as "instructor" | "learner", expectedRevision: revision(v.expectedRevision, true), expectedPersonRevision: revision(v.expectedPersonRevision, true), expectedBaseRevision: v.expectedBaseRevision as number | null, reason: v.reason };
}
export function parseLifecycleSnapshot(input: unknown, expectedProject: string): LifecycleSnapshot {
  const v = exact(input, ["contractVersion", "projectId", "records"]);
  if (v.contractVersion !== "people-lifecycle-1" || uuid(v.projectId) !== uuid(expectedProject)) fail();
  const records = list(v.records, 10000).map(input => { const r = exact(input, ["id", "kind", "revision", "deleted", "previousStatus", "reason", "changedBy", "changedAt"]); if (!["instructor", "learner"].includes(String(r.kind)) || typeof r.deleted !== "boolean" || !["active", "inactive"].includes(String(r.previousStatus)) || !text(r.reason, 1000, true) || !stamp(r.changedAt)) fail(); return { id: uuid(r.id), kind: r.kind as "instructor" | "learner", revision: revision(r.revision), deleted: r.deleted, previousStatus: r.previousStatus as "active" | "inactive", reason: r.reason, changedBy: uuid(r.changedBy), changedAt: r.changedAt }; });
  unique(records.map(r => r.id)); return { contractVersion: "people-lifecycle-1", projectId: uuid(v.projectId), records };
}
export function parseLifecycleReceipt(input: unknown, command: LifecycleCommand, requestId: string): LifecycleReceipt {
  const v = exact(input, ["contractVersion", "requestId", "id", "revision", "endedEnrollments", "revokedAccounts"]);
  if (v.contractVersion !== "people-lifecycle-1" || v.requestId !== uuid(requestId) || v.id !== command.id || v.revision !== command.expectedRevision + 1 || !integer(v.endedEnrollments, 0, 50000) || !integer(v.revokedAccounts, 0, 10000) || command.type === "restore" && (v.endedEnrollments !== 0 || v.revokedAccounts !== 0)) fail("삭제·복구 응답이 원래 요청과 일치하지 않습니다.");
  return structuredClone(v) as LifecycleReceipt;
}
export function stableAccessJSON(value: unknown): string { if (Array.isArray(value)) return "[" + value.map(stableAccessJSON).join(",") + "]"; if (object(value)) return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableAccessJSON(value[key])).join(",") + "}"; return JSON.stringify(value); }

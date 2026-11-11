import type { PeopleCommand, PeopleData, PeopleField, PeopleFieldData, PeopleImportPayload, PeopleImportPerson, PeopleKind, PeopleReceipt, PeopleSnapshot, PeopleSource, PeopleValue, PersonRecord } from "./people-types";

export const peopleContractVersion = "people-directory-1" as const;
export const peopleImportLimit = 1024 * 1024;
export class PeopleValidationError extends Error {
  constructor(message = "인물 정보와 추가 항목의 형식을 확인해 주세요.") { super(message); this.name = "PeopleValidationError"; }
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const peopleUUID = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const integer = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const text = (v: unknown, max: number, required = false): v is string => typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v) && (!required || !!v.trim());
export const peopleDate = (v: unknown, blank = true): v is string => blank && v === "" || typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) && v >= "1900-01-01" && v <= "2200-12-31" && Number.isFinite(Date.parse(v + "T00:00:00Z")) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
const stamp = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v));
const kind = (v: unknown): v is PeopleKind => v === "instructor" || v === "learner";
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).byteLength;
function fail(message?: string): never { throw new PeopleValidationError(message); }
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail();
  return value;
}
const dataKeys = ["name", "phone", "email", "gender", "birthDate", "address", "status", "guardianName", "guardianPhone", "guardianRelationship", "specialty", "qualifications", "engagementType", "startDate", "endDate", "notes", "extraValues"] as const;
export function emptyPeopleData(_kind?: PeopleKind): PeopleData {
  return { name: "", phone: "", email: "", gender: "", birthDate: "", address: "", status: "active", guardianName: "", guardianPhone: "", guardianRelationship: "", specialty: "", qualifications: "", engagementType: "unspecified", startDate: "", endDate: "", notes: "", extraValues: {} };
}
/** Only declared educational profile facts travel to the server, never foreign credentials or authority. */
export function parsePeopleData(value: unknown): PeopleData {
  const v = exact(value, dataKeys);
  if (bytes(v) > 32768 || !text(v.name, 120, true) || !text(v.phone, 80) || !text(v.email, 254) || !text(v.gender, 40) || !peopleDate(v.birthDate) || !text(v.address, 500) || !["active", "inactive"].includes(String(v.status)) || !text(v.guardianName, 120) || !text(v.guardianPhone, 80) || !text(v.guardianRelationship, 80) || !text(v.specialty, 500) || !text(v.qualifications, 2000) || !["internal", "external", "unspecified"].includes(String(v.engagementType)) || !peopleDate(v.startDate) || !peopleDate(v.endDate) || v.startDate && v.endDate && String(v.startDate) > String(v.endDate) || !text(v.notes, 1000) || !object(v.extraValues) || Object.keys(v.extraValues).length > 100) fail("성명·연락처·기간과 추가 정보를 확인해 주세요. 알 수 없는 값은 비워 두세요.");
  const values: Record<string, PeopleValue> = {};
  for (const [id, input] of Object.entries(v.extraValues)) {
    if (!peopleUUID(id) || !(input === null || typeof input === "boolean" || text(input, 4000) || typeof input === "number" && Number.isFinite(input) && Math.abs(input) <= 1e15)) fail("추가 항목은 등록한 항목 번호와 일반 값만 사용할 수 있습니다.");
    const normalized = id.toLowerCase();
    if (Object.hasOwn(values, normalized)) fail("같은 추가 항목이 중복되었습니다.");
    values[normalized] = input as PeopleValue;
  }
  return { ...(structuredClone(Object.fromEntries(dataKeys.map(key => [key, v[key]]))) as PeopleData), extraValues: values };
}
export function parsePeopleFieldData(value: unknown): PeopleFieldData {
  const v = exact(value, ["kind", "label", "type", "choices", "active"]);
  if (!kind(v.kind) || !text(v.label, 120, true) || !["text", "multiline", "number", "date", "choice", "boolean"].includes(String(v.type)) || !Array.isArray(v.choices) || v.choices.length > 100 || v.choices.some(option => !text(option, 200, true)) || new Set(v.choices).size !== v.choices.length || (v.type === "choice" ? v.choices.length === 0 : v.choices.length !== 0) || typeof v.active !== "boolean") fail("추가 항목의 대상·제목·입력 형식·선택지를 확인해 주세요.");
  return structuredClone(v) as PeopleFieldData;
}
/** Archived definitions remain valid references so their saved values are never silently discarded. */
export function validatePeopleValues(data: PeopleData, fields: PeopleField[], targetKind: PeopleKind): void {
  const definitions = new Map(fields.map(field => [field.id.toLowerCase(), field]));
  for (const [id, value] of Object.entries(data.extraValues)) {
    const field = definitions.get(id.toLowerCase());
    if (!field || field.data.kind !== targetKind) fail("등록되지 않았거나 대상이 다른 추가 항목입니다.");
    if (value === null) continue;
    const type = field.data.type;
    if ((type === "text" || type === "multiline") && !text(value, 4000) || type === "number" && !(typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e15) || type === "date" && !peopleDate(value) || type === "choice" && !(typeof value === "string" && (value === "" || field.data.choices.includes(value))) || type === "boolean" && typeof value !== "boolean") fail("추가 항목의 저장된 입력 형식과 값을 대조해 주세요.");
  }
}
function parseImport(value: unknown): PeopleImportPayload {
  const v = exact(value, ["system", "sourceRevision", "extractedAt", "people", "assignments", "enrollments"]);
  if (v.system !== "hamkke-baeum-platform" || !integer(v.sourceRevision, 1, Number.MAX_SAFE_INTEGER) || !stamp(v.extractedAt) || !Array.isArray(v.people) || v.people.length < 1 || v.people.length > 500 || !Array.isArray(v.assignments) || v.assignments.length > 1000 || !Array.isArray(v.enrollments) || v.enrollments.length > 1000) fail("함께배움 명부의 출처·버전·가져오기 범위를 확인해 주세요.");
  const seenPeople = new Set<string>(), seenAssignments = new Set<string>(), seenEnrollments = new Set<string>();
  const people = v.people.map(input => {
    const person = exact(input, ["sourceId", "kind", "data", "maskedPhone"]);
    if (!kind(person.kind) || !text(person.sourceId, 160, true) || !text(person.maskedPhone, 80)) fail();
    const key = person.kind + ":" + person.sourceId;
    if (seenPeople.has(key)) fail("같은 원본 인물이 중복되었습니다.");
    seenPeople.add(key);
    const data = parsePeopleData(person.data);
    if (Object.keys(data.extraValues).length) fail("가져오기의 추가 항목은 행정망에서 등록한 뒤 별도로 보완하세요.");
    if (/[*•●]/.test(data.phone)) fail("마스킹된 연락처는 실제 전화번호로 가져올 수 없습니다. 원본 표시 연락처에만 남기세요.");
    return { sourceId: person.sourceId, kind: person.kind, data, maskedPhone: person.maskedPhone } as PeopleImportPerson;
  });
  const assignments = v.assignments.map(input => {
    const a = exact(input, ["sourceProgramId", "sourceInstructorId"]);
    if (!text(a.sourceProgramId, 160, true) || !text(a.sourceInstructorId, 160, true) || seenAssignments.has(a.sourceProgramId)) fail("프로그램의 강사 연결 원본이 중복되거나 불명확합니다.");
    seenAssignments.add(a.sourceProgramId);
    return { sourceProgramId: a.sourceProgramId, sourceInstructorId: a.sourceInstructorId };
  });
  const enrollments = v.enrollments.map(input => {
    const a = exact(input, ["sourceProgramId", "sourceLearnerId"]);
    if (!text(a.sourceProgramId, 160, true) || !text(a.sourceLearnerId, 160, true)) fail();
    const key = JSON.stringify([a.sourceProgramId, a.sourceLearnerId]);
    if (seenEnrollments.has(key)) fail("같은 원본 수강배정이 중복되었습니다.");
    seenEnrollments.add(key);
    return { sourceProgramId: a.sourceProgramId, sourceLearnerId: a.sourceLearnerId };
  });
  return { system: "hamkke-baeum-platform", sourceRevision: v.sourceRevision, extractedAt: v.extractedAt, people, assignments, enrollments };
}
export function parsePeopleImportJSON(textValue: string): PeopleImportPayload {
  if (typeof textValue !== "string" || new TextEncoder().encode(textValue).byteLength > peopleImportLimit) fail("명부 파일은 1MB 이내여야 합니다.");
  let value: unknown;
  try { value = JSON.parse(textValue.replace(/^\uFEFF/, "")); } catch { fail("명부 JSON 파일 형식을 확인해 주세요."); }
  return parseImport(value);
}
export function parsePeopleCommand(value: unknown): PeopleCommand {
  if (!object(value) || bytes(value) > peopleImportLimit) fail("한 번에 저장할 명부 범위를 확인해 주세요.");
  if (value.type === "savePerson") {
    const v = exact(value, ["type", "id", "kind", "expectedRevision", "expectedBaseRevision", "data"]);
    if (!peopleUUID(v.id) || !kind(v.kind) || !integer(v.expectedRevision, 0, 999999) || (v.kind === "learner" ? !integer(v.expectedBaseRevision, 0, 999999) : v.expectedBaseRevision !== null)) fail("인물과 기관 명부의 저장 버전을 확인해 주세요.");
    return { type: "savePerson", id: v.id.toLowerCase(), kind: v.kind, expectedRevision: v.expectedRevision, expectedBaseRevision: v.expectedBaseRevision as number | null, data: parsePeopleData(v.data) };
  }
  if (value.type === "saveField") {
    const v = exact(value, ["type", "id", "expectedRevision", "data"]);
    if (!peopleUUID(v.id) || !integer(v.expectedRevision, 0, 999999)) fail();
    return { type: "saveField", id: v.id.toLowerCase(), expectedRevision: v.expectedRevision, data: parsePeopleFieldData(v.data) };
  }
  if (value.type === "assignInstructor") {
    const v = exact(value, ["type", "programId", "instructorId", "expectedRevision", "expectedProgramRevision", "notes"]);
    if (!peopleUUID(v.programId) || !(v.instructorId === null || peopleUUID(v.instructorId)) || !integer(v.expectedRevision, 0, 999999) || !integer(v.expectedProgramRevision, 1, 999999) || !text(v.notes, 1000)) fail("프로그램·강사와 연결 버전을 확인해 주세요.");
    return { type: "assignInstructor", programId: v.programId.toLowerCase(), instructorId: typeof v.instructorId === "string" ? v.instructorId.toLowerCase() : null, expectedRevision: v.expectedRevision, expectedProgramRevision: v.expectedProgramRevision, notes: v.notes };
  }
  if (value.type === "importPeople") {
    const v = exact(value, ["type", "payload"]);
    return { type: "importPeople", payload: parseImport(v.payload) };
  }
  fail("지원하는 인물 저장 요청인지 확인해 주세요.");
}
function source(value: unknown): PeopleSource | null {
  if (value === null) return null;
  const v = exact(value, ["system", "id", "revision", "maskedPhone", "importedAt"]);
  if (v.system !== "hamkke-baeum-platform" || !text(v.id, 160, true) || !integer(v.revision, 1, Number.MAX_SAFE_INTEGER) || !text(v.maskedPhone, 80) || !stamp(v.importedAt)) fail();
  return structuredClone(v) as PeopleSource;
}
export function parsePeopleSnapshot(value: unknown, expectedProject?: string): PeopleSnapshot {
  const v = exact(value, ["contractVersion", "projectId", "people", "fields", "assignments", "imports"]);
  if (v.contractVersion !== peopleContractVersion || !peopleUUID(v.projectId) || expectedProject !== undefined && v.projectId !== expectedProject.toLowerCase() || !Array.isArray(v.people) || v.people.length > 10000 || !Array.isArray(v.fields) || v.fields.length > 500 || !Array.isArray(v.assignments) || v.assignments.length > 1000 || !Array.isArray(v.imports) || v.imports.length > 100) fail();
  const fieldIds = new Set<string>(), personIds = new Set<string>(), sourceIds = new Set<string>(), programIds = new Set<string>(), requestIds = new Set<string>();
  const fields = v.fields.map(input => {
    const f = exact(input, ["id", "revision", "data"]);
    if (!peopleUUID(f.id) || fieldIds.has(f.id.toLowerCase()) || !integer(f.revision, 1, 1000000)) fail();
    fieldIds.add(f.id.toLowerCase());
    return { id: f.id.toLowerCase(), revision: f.revision, data: parsePeopleFieldData(f.data) };
  });
  const people: PersonRecord[] = v.people.map(input => {
    const p = exact(input, ["id", "kind", "revision", "baseRevision", "institutionNumber", "data", "source", "updatedAt", "updatedBy"]);
    if (!peopleUUID(p.id) || !kind(p.kind) || !integer(p.revision, p.kind === "learner" ? 0 : 1, 1000000) || (p.kind === "learner" ? !integer(p.baseRevision, 1, 1000000) || !text(p.institutionNumber, 64, true) : p.baseRevision !== null || p.institutionNumber !== null) || !stamp(p.updatedAt) || !peopleUUID(p.updatedBy)) fail();
    const key = p.id.toLowerCase();
    if (personIds.has(key)) fail();
    personIds.add(key);
    const data = parsePeopleData(p.data), provenance = source(p.source);
    if (p.revision === 0 && provenance !== null) fail();
    if (provenance) { const sourceKey = p.kind + ":" + provenance.system + ":" + provenance.id; if (sourceIds.has(sourceKey)) fail(); sourceIds.add(sourceKey); }
    validatePeopleValues(data, fields, p.kind);
    return { id: p.id.toLowerCase(), kind: p.kind, revision: p.revision, baseRevision: p.baseRevision as number | null, institutionNumber: p.institutionNumber as string | null, data, source: provenance, updatedAt: p.updatedAt, updatedBy: p.updatedBy.toLowerCase() };
  });
  const instructors = new Set(people.filter(p => p.kind === "instructor").map(p => p.id));
  const assignments = v.assignments.map(input => {
    const a = exact(input, ["programId", "instructorId", "revision", "notes"]);
    if (!peopleUUID(a.programId) || programIds.has(a.programId.toLowerCase()) || !(a.instructorId === null || peopleUUID(a.instructorId) && instructors.has(a.instructorId.toLowerCase())) || !integer(a.revision, 1, 1000000) || !text(a.notes, 1000)) fail("강사 연결 대상이 없는 명부 응답입니다.");
    programIds.add(a.programId.toLowerCase());
    return { programId: a.programId.toLowerCase(), instructorId: typeof a.instructorId === "string" ? a.instructorId.toLowerCase() : null, revision: a.revision, notes: a.notes };
  });
  const imports = v.imports.map(input => {
    const a = exact(input, ["requestId", "sourceRevision", "importedAt", "instructors", "learners", "skipped", "assignments", "enrollments", "unresolved"]);
    if (!peopleUUID(a.requestId) || requestIds.has(a.requestId.toLowerCase()) || !integer(a.sourceRevision, 1, Number.MAX_SAFE_INTEGER) || !stamp(a.importedAt) || ["instructors", "learners", "skipped", "assignments", "enrollments", "unresolved"].some(k => !integer(a[k], 0, 1000000))) fail();
    requestIds.add(a.requestId.toLowerCase());
    return structuredClone(a) as unknown as PeopleSnapshot["imports"][number];
  });
  return { contractVersion: peopleContractVersion, projectId: v.projectId.toLowerCase(), people, fields, assignments, imports };
}
export function parsePeopleReceipt(value: unknown, command: PeopleCommand, requestId: string): PeopleReceipt {
  const r = exact(value, ["contractVersion", "requestId", "id", "revision", "imported", "skipped", "unresolved"]);
  if (r.contractVersion !== peopleContractVersion || r.requestId !== requestId.toLowerCase() || !integer(r.imported, 0, 500) || !integer(r.skipped, 0, 500) || !integer(r.unresolved, 0, 1000000)) fail();
  if (command.type === "importPeople") {
    if (r.id !== null || r.revision !== null || r.imported + r.skipped !== command.payload.people.length || r.unresolved > command.payload.assignments.length + command.payload.enrollments.length) fail("가져오기 응답이 요청한 명부 수와 일치하지 않습니다.");
  } else {
    const id = command.type === "assignInstructor" ? command.programId : command.id;
    if (r.id !== id || r.revision !== command.expectedRevision + 1 || r.imported !== 0 || r.skipped !== 0 || (command.type === "savePerson" && command.kind === "instructor" ? r.unresolved > 1000 : r.unresolved !== 0)) fail("저장 응답이 요청한 인물·항목 버전과 일치하지 않습니다.");
  }
  return structuredClone(r) as PeopleReceipt;
}
export function stablePeopleJSON(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stablePeopleJSON).join(",") + "]";
  if (object(value)) return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + stablePeopleJSON(value[k])).join(",") + "}";
  return JSON.stringify(value);
}

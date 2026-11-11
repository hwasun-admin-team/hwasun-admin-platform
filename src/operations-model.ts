import type { OpsCommand, OpsEntity, OpsEntityMap, OpsProgram, OpsReceipt, OpsRecord, OpsSnapshot } from "./operations-types";
import { providedProgramSource } from "./foundation-program-source";

export const operationsContractVersion = "operations-ledger-1" as const;
export class OpsValidationError extends Error { constructor(message = "입력값과 업무 자료 형식을 확인해 주세요.") { super(message); this.name = "OpsValidationError"; } }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const opsUUID = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const integer = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const text = (v: unknown, max: number, required = false): v is string => typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v) && (!required || !!v.trim());
export const opsDate = (v: unknown, optional = false): v is string => optional && v === "" || typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) && v >= "1900-01-01" && v <= "2200-12-31" && Number.isFinite(Date.parse(v + "T00:00:00Z")) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
const time = (v: unknown): v is string => typeof v === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const stamp = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v));
function fail(message?: string): never { throw new OpsValidationError(message); }
function exact(v: unknown, keys: readonly string[]): Record<string, unknown> { if (!object(v) || Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v, k))) fail(); return v; }
export const opsEntities = ["program", "learner", "enrollment", "item", "purchase", "movement"] as const;
const fieldKeys: Record<OpsEntity, readonly string[]> = {
 program: ["sourceId", "title", "category", "academicYear", "semester", "weekday", "startTime", "endTime", "room", "active", "scheduleMode", "sessionDates", "capacity", "instructorName", "notes"],
 learner: ["institutionNumber", "name", "phone", "guardianName", "guardianPhone", "status", "notes"],
 enrollment: ["programId", "learnerId", "assignedFrom", "assignedTo", "status", "notes"],
 item: ["name", "spec", "unit", "kind", "location", "minimumQuantity", "active", "notes"],
 purchase: ["date", "vendor", "documentType", "evidenceId", "reference", "lines", "notes"],
 movement: ["date", "itemId", "learnerId", "kind", "quantity", "reason"],
};
/** Clone only explicit domain fields; no client-claimed authority travels to the server. */
export function parseOpsData<K extends OpsEntity>(entity: K, value: unknown, saved = false): OpsEntityMap[K] {
 const v = exact(value, fieldKeys[entity]);
 if (new TextEncoder().encode(JSON.stringify(v)).byteLength > 32768) fail("한 행의 입력이 너무 큽니다.");
 switch (entity) {
  case "program": {
   if (!(v.sourceId === null || text(v.sourceId, 160, true)) || !text(v.title, 160, true) || !text(v.category, 80) || !integer(v.academicYear, 1900, 2200) || ![1, 2].includes(v.semester as number) || !integer(v.weekday, 1, 5) || !time(v.startTime) || !time(v.endTime) || v.startTime >= v.endTime || !text(v.room, 120) || typeof v.active !== "boolean" || !["weekly", "specific_dates"].includes(String(v.scheduleMode)) || !Array.isArray(v.sessionDates) || v.sessionDates.length > 500 || v.sessionDates.some(d => !opsDate(d)) || new Set(v.sessionDates).size !== v.sessionDates.length || v.scheduleMode === "weekly" && v.sessionDates.length !== 0 || v.scheduleMode === "specific_dates" && v.sessionDates.length === 0 || !(v.capacity === null || integer(v.capacity, 1, 1000000)) || !text(v.instructorName, 120) || !text(v.notes, 1000)) fail("프로그램의 이름·학기·요일·시간·지정 날짜·정원을 확인해 주세요.");
   break;
  }
  case "learner":
   if (!text(v.institutionNumber, 64, saved) || !text(v.name, 120, true) || !text(v.phone, 80) || !text(v.guardianName, 120) || !text(v.guardianPhone, 80) || !["active", "inactive"].includes(String(v.status)) || !text(v.notes, 1000)) fail("교육생의 이름과 기관 번호·연락 정보를 확인해 주세요.");
   break;
  case "enrollment":
   if (!opsUUID(v.programId) || !opsUUID(v.learnerId) || !opsDate(v.assignedFrom, true) || !opsDate(v.assignedTo, true) || v.assignedFrom && v.assignedTo && String(v.assignedFrom) > String(v.assignedTo) || !["active", "waitlisted", "withdrawn"].includes(String(v.status)) || !text(v.notes, 1000)) fail("수강 프로그램·교육생·배정 기간을 확인해 주세요.");
   break;
  case "item":
   if (!text(v.name, 200, true) || !text(v.spec, 200) || !text(v.unit, 30, true) || !["consumable", "loan"].includes(String(v.kind)) || !text(v.location, 120) || !integer(v.minimumQuantity, 0, 1000000) || typeof v.active !== "boolean" || !text(v.notes, 1000)) fail("물품명·단위·물품 종류·최소 재고를 확인해 주세요.");
   break;
  case "purchase": {
   if (!opsDate(v.date) || !text(v.vendor, 200) || !["receipt", "statement", "manual"].includes(String(v.documentType)) || !(v.evidenceId === null || opsUUID(v.evidenceId)) || !text(v.reference, 160) || !text(v.notes, 1000) || !Array.isArray(v.lines) || !v.lines.length || v.lines.length > 100) fail("구매 날짜와 물품별 수량·단가를 확인해 주세요.");
   let total = 0;
   for (const row of v.lines) { const line = exact(row, ["itemId", "quantity", "unitPrice"]); if (!opsUUID(line.itemId) || !integer(line.quantity, 1, 1000000) || !integer(line.unitPrice, 0, 10000000000)) fail("수량은 정수이며 단가는 0원 이상이어야 합니다."); const amount = line.quantity * line.unitPrice; if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(total += amount)) fail("구매 합계가 처리 가능한 범위를 넘었습니다."); }
   break;
  }
  case "movement":
   if (!opsDate(v.date) || !opsUUID(v.itemId) || !(v.learnerId === null || opsUUID(v.learnerId)) || !["issue", "return", "adjust"].includes(String(v.kind)) || !integer(v.quantity, v.kind === "adjust" ? -1000000 : 1, 1000000) || v.quantity === 0 || !text(v.reason, 1000, true) || v.kind !== "adjust" && v.learnerId === null) fail("배부·반납 대상과 수량·정정 사유를 확인해 주세요.");
   break;
 }
 const cloned = structuredClone(Object.fromEntries(fieldKeys[entity].map(k => [k, v[k]])));
 for (const key of ["programId", "learnerId", "itemId", "evidenceId"]) if (typeof cloned[key] === "string") cloned[key] = (cloned[key] as string).toLowerCase();
 if (entity === "purchase") cloned.lines = (cloned.lines as { itemId: string; quantity: number; unitPrice: number }[]).map(line => ({ ...line, itemId: line.itemId.toLowerCase() }));
 return cloned as OpsEntityMap[K];
}
export function parseOpsCommand(value: unknown): OpsCommand {
 if (!object(value) || new TextEncoder().encode(JSON.stringify(value)).byteLength > (value.type === "importPrograms" ? 1048576 : 524288)) fail();
 if (value.type === "importPrograms") { const v = exact(value, ["type", "programs"]); if (!Array.isArray(v.programs) || !v.programs.length || v.programs.length > 1000) fail(); const programs = v.programs.map(p => parseOpsData("program", p)); if (programs.some(p => !p.sourceId) || new Set(programs.map(p => p.sourceId)).size !== programs.length) fail("프로그램 원본 ID가 없거나 중복되었습니다."); return { type: "importPrograms", programs }; }
 const v = exact(value, ["type", "entity", "id", "expectedRevision", "data"]);
 if (v.type !== "save" || !opsEntities.includes(v.entity as OpsEntity) || !opsUUID(v.id) || !integer(v.expectedRevision, 0, 999999)) fail();
 const entity = v.entity as OpsEntity;
 const data = parseOpsData(entity, v.data, entity === "learner" && v.expectedRevision > 0);
 if (entity === "learner" && v.expectedRevision === 0 && (data as OpsEntityMap["learner"]).institutionNumber !== "") fail("새 교육생의 기관 번호는 서버에서 부여합니다.");
 return { type: "save", entity, id: v.id.toLowerCase(), expectedRevision: v.expectedRevision, data } as OpsCommand;
}
export function parseOpsSnapshot(value: unknown, projectId?: string): OpsSnapshot {
 const v = exact(value, ["contractVersion", "projectId", "role", "programs", "learners", "enrollments", "items", "purchases", "movements"]);
 if (v.contractVersion !== operationsContractVersion || !opsUUID(v.projectId) || projectId && v.projectId !== projectId || v.role !== "operator") fail("공동 원장의 계정·프로젝트 응답을 확인하지 못했습니다.");
 const collections = { program: "programs", learner: "learners", enrollment: "enrollments", item: "items", purchase: "purchases", movement: "movements" } as const;
 const result: Record<string, unknown> = { contractVersion: operationsContractVersion, projectId: v.projectId, role: "operator" };
 for (const [entity, key] of Object.entries(collections) as [OpsEntity, keyof typeof v][]) { const rows = v[key]; if (!Array.isArray(rows) || rows.length > 50000) fail(); const ids = new Set<string>(); result[key] = rows.map(row => { const r = exact(row, ["id", "revision", "data", "updatedAt", "updatedBy"]); if (!opsUUID(r.id) || ids.has(r.id) || !integer(r.revision, 1, 1000000) || !opsUUID(r.updatedBy) || !stamp(r.updatedAt)) fail(); ids.add(r.id); return { id: r.id, revision: r.revision, data: parseOpsData(entity, r.data, entity === "learner"), updatedAt: r.updatedAt, updatedBy: r.updatedBy }; }); }
 const snapshot = result as OpsSnapshot;
 if (snapshot.programs.length + snapshot.learners.length + snapshot.enrollments.length + snapshot.items.length + snapshot.purchases.length + snapshot.movements.length > 50000) fail("공동 원장의 조회 범위를 확인해 주세요.");
 const programs = new Set(snapshot.programs.map(p => p.id)), learners = new Set(snapshot.learners.map(p => p.id)), items = new Set(snapshot.items.map(p => p.id));
 if (snapshot.enrollments.some(e => !programs.has(e.data.programId) || !learners.has(e.data.learnerId)) || snapshot.purchases.some(p => p.data.lines.some(l => !items.has(l.itemId))) || snapshot.movements.some(m => !items.has(m.data.itemId) || m.data.learnerId !== null && !learners.has(m.data.learnerId))) fail("연결 대상이 없는 공동 원장 응답입니다.");
 return snapshot;
}
export function parseOpsReceipt(value: unknown, command: OpsCommand, requestId: string): OpsReceipt {
 const r = exact(value, ["contractVersion", "requestId", "id", "revision", "importedCount"]);
 if (r.contractVersion !== operationsContractVersion || r.requestId !== requestId.toLowerCase() || !integer(r.importedCount, 0, 1000) || command.type === "save" && (r.id !== command.id || r.revision !== command.expectedRevision + 1 || r.importedCount !== 0) || command.type === "importPrograms" && (r.id !== null || r.revision !== null || r.importedCount > command.programs.length)) fail("저장 응답이 요청한 자료 버전과 일치하지 않습니다.");
 return r as OpsReceipt;
}
export function sourcePrograms(): OpsProgram[] { return providedProgramSource.programs.map(p => ({ ...structuredClone(p), capacity: null, instructorName: "", notes: "" })); }
export function enrolledCount(snapshot: OpsSnapshot, programId: string): number { return snapshot.enrollments.filter(e => e.data.programId === programId && e.data.status === "active").length; }
export function stockQuantity(snapshot: OpsSnapshot, itemId: string): number { const incoming = snapshot.purchases.reduce((sum, p) => sum + p.data.lines.filter(l => l.itemId === itemId).reduce((s, l) => s + l.quantity, 0), 0); return snapshot.movements.filter(m => m.data.itemId === itemId).reduce((sum, m) => sum + (m.data.kind === "issue" ? -m.data.quantity : m.data.quantity), incoming); }
export function itemLoanBalance(snapshot: OpsSnapshot, itemId: string, learnerId?: string): number { return snapshot.movements.filter(m => m.data.itemId === itemId && (!learnerId || m.data.learnerId === learnerId) && m.data.kind !== "adjust").reduce((sum, m) => sum + (m.data.kind === "issue" ? m.data.quantity : -m.data.quantity), 0); }
export function purchaseAmount(purchase: OpsEntityMap["purchase"]): number { const sum = purchase.lines.reduce((amount, line) => amount + line.quantity * line.unitPrice, 0); if (!Number.isSafeInteger(sum)) fail("금액 합계가 처리 범위를 넘었습니다."); return sum; }
export function programTimetable(snapshot: OpsSnapshot, year?: number, semester?: number): (OpsRecord<"program"> & { enrolledCount: number })[] { return snapshot.programs.filter(p => p.data.active && (year === undefined || p.data.academicYear === year) && (semester === undefined || p.data.semester === semester)).map(p => ({ ...structuredClone(p), enrolledCount: enrolledCount(snapshot, p.id) })).sort((a, b) => a.data.weekday - b.data.weekday || a.data.startTime.localeCompare(b.data.startTime) || a.data.room.localeCompare(b.data.room, "ko") || a.data.title.localeCompare(b.data.title, "ko") || a.id.localeCompare(b.id)); }
export function stableOpsJSON(value: unknown): string { if (Array.isArray(value)) return "[" + value.map(stableOpsJSON).join(",") + "]"; if (object(value)) return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + stableOpsJSON(value[k])).join(",") + "}"; return JSON.stringify(value); }

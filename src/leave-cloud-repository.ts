import { isSheetCategory, ledgerKind } from "./leave-sheet-range";
import { StaffDirectoryError, SupabaseStaffDirectoryRepository } from "./staff-directory-repository";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LeaveApproval, LeaveApprovalRecord, LeaveApprover, LeaveCommand, LeaveGrant, LeaveProfile, LeaveRequest, LeaveRepository, LeaveScope, LeaveSnapshot } from "./leave-types";

export type LeaveCloudErrorCode = "access" | "conflict" | "validation" | "unavailable" | "indeterminate" | "contract";
export class LeaveCloudError extends Error {
  constructor(readonly code: LeaveCloudErrorCode, message: string, readonly mayHaveCommitted = false) { super(message); this.name = "LeaveCloudError"; }
}
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): v is string => typeof v === "string" && uuidPattern.test(v);
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= lo && v <= hi;
const text = (v: unknown, max: number, required = false): v is string => typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v) && (!required || !!v.trim());
const date = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) && v >= "1900-01-01" && v <= "2200-12-31" && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const stamp = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));
const fail = (): never => { throw new LeaveCloudError("contract", "연차 기록의 응답 형식을 확인하지 못했습니다. 입력 내용을 유지하고 다시 조회해 주세요."); };
function exact(v: unknown, keys: readonly string[]) {
  if (!record(v) || Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v, k))) return fail();
  return v;
}
const quantity = (v: unknown, lo: number, hi: number, hourly: boolean): v is number => typeof v === "number" && Number.isSafeInteger(v * (hourly ? 2 : 1)) && v >= lo && v <= hi;
const hour = (v: unknown): v is string => typeof v === "string" && /^(09|1[0-7]):00$/.test(v);
const minute = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
function parseProfile(v: unknown, hourly: boolean): LeaveProfile {
  const p = exact(v, ["userId", "displayName", "affiliation", "jobTitle", "hiredOn", "verified", "revision", ...(hourly ? ["defaultContact"] : [])]);
  if (!uuid(p.userId) || !text(p.displayName, 100, true) || !text(p.affiliation, 150, true) || !text(p.jobTitle, 100, true) || !date(p.hiredOn) || typeof p.verified !== "boolean" || !integer(p.revision, 1, 1000000) || hourly && !text(p.defaultContact, 100)) return fail();
  return p as LeaveProfile;
}
function parseGrant(v: unknown, hourly: boolean): LeaveGrant {
  const g = exact(v, ["id", "userId", "periodStart", "periodEnd", "totalUnits", "openingUsage", "note", "confirmedBy", "confirmedAt", "revision", "basis"]);
  if (![g.id, g.userId, g.confirmedBy].every(uuid) || !date(g.periodStart) || !date(g.periodEnd) || g.periodStart > g.periodEnd || !quantity(g.totalUnits, 0, 1464, hourly) || !integer(g.revision, 1, 1000000) || !text(g.note, 1000, true) || !stamp(g.confirmedAt) || !Array.isArray(g.openingUsage) || g.openingUsage.length > 13) return fail();
  const b = exact(g.basis, ["asOf", "attendance80", "confirmedFullMonths"]);
  if (!date(b.asOf) || b.asOf < g.periodStart || b.asOf > g.periodEnd || typeof b.attendance80 !== "boolean" || !integer(b.confirmedFullMonths, 0, 12)) return fail();
  const months = new Set<string>(); let total = 0;
  for (const input of g.openingUsage) {
    const o = exact(input, ["month", "units"]);
    if (typeof o.month !== "string" || !/^\d{4}-\d\d$/.test(o.month) || !date(`${o.month}-01`) || o.month < g.periodStart.slice(0, 7) || o.month > g.periodEnd.slice(0, 7) || months.has(o.month) || !quantity(o.units, 0, 124, hourly)) return fail();
    months.add(o.month); total += o.units;
  }
  if (total > g.totalUnits) return fail();
  return g as LeaveGrant;
}
function parseApprovalRecord(v: unknown): LeaveApprovalRecord | null {
  if (v === null) return null;
  const r = exact(v, ["userId", "displayName", "at", "note"]);
  if (!uuid(r.userId) || !text(r.displayName, 100, true) || !stamp(r.at) || !text(r.note, 1000)) return fail();
  return r as LeaveApprovalRecord;
}
function parseApproval(v: unknown, applicantId: string, status: string): LeaveApproval {
  const a = exact(v, ["stage", "viceApproverId", "directorApproverId", "author", "vice", "director"]);
  if (!["author", "vice", "director", "complete", "legacy"].includes(String(a.stage)) || !(a.viceApproverId === null || uuid(a.viceApproverId)) || !(a.directorApproverId === null || uuid(a.directorApproverId))) return fail();
  const author = parseApprovalRecord(a.author), vice = parseApprovalRecord(a.vice), director = parseApprovalRecord(a.director);
  if (a.stage === "author" || a.stage === "legacy") {
    if (a.viceApproverId !== null || a.directorApproverId !== null || author !== null || vice !== null || director !== null) return fail();
  } else {
    if (!uuid(a.viceApproverId) || !uuid(a.directorApproverId) || new Set([applicantId, a.viceApproverId, a.directorApproverId]).size !== 3 || !author || author.userId !== applicantId) return fail();
    if (a.stage === "vice" && (vice !== null || director !== null) || a.stage === "director" && (!vice || director !== null) || a.stage === "complete" && (!vice || !director)) return fail();
    if (vice && (vice.userId !== a.viceApproverId || Date.parse(vice.at) < Date.parse(author.at)) || director && (director.userId !== a.directorApproverId || !vice || Date.parse(director.at) < Date.parse(vice.at))) return fail();
  }
  if (["draft", "rejected"].includes(status) && a.stage !== "author" || status === "submitted" && !["vice", "director"].includes(String(a.stage)) || ["approved", "used", "cancelRequested"].includes(status) && !["complete", "legacy"].includes(String(a.stage))) return fail();
  if (a.stage === "legacy" && !["approved", "used", "cancelRequested", "cancelled"].includes(status)) return fail();
  return { ...a, author, vice, director } as LeaveApproval;
}
function parseRequest(v: unknown, hourly: boolean): LeaveRequest {
  const hasProjection = hourly && record(v) && Object.hasOwn(v, "sheetProjection");
  const r = exact(v, ["id", "userId", "applicant", "form", "allocations", "units", "status", "cancellationFrom", "revision", "submittedAt", "decidedBy", "decidedAt", "decisionNote", "createdAt", "updatedAt", ...(hourly ? ["approval"] : []), ...(hasProjection ? ["sheetProjection"] : [])]);
  if (![r.id, r.userId].every(uuid) || !quantity(r.units, hourly ? 0.5 : 1, 1464, hourly) || !integer(r.revision, 1, 1000000) || !["draft", "submitted", "approved", "rejected", "cancelRequested", "cancelled", "used"].includes(String(r.status)) || !(r.cancellationFrom === null || ["approved", "used"].includes(String(r.cancellationFrom))) || (r.status === "cancelRequested") !== (r.cancellationFrom !== null) || !(r.submittedAt === null || stamp(r.submittedAt)) || !(r.decidedBy === null || uuid(r.decidedBy)) || !(r.decidedAt === null || stamp(r.decidedAt)) || !text(r.decisionNote, 1000) || !stamp(r.createdAt) || !stamp(r.updatedAt) || !Array.isArray(r.allocations) || r.allocations.length < 1 || r.allocations.length > (hourly ? 2928 : 366)) return fail();
  if (hasProjection) {
    const p = exact(r.sheetProjection, ["totalUnits", "remainingUnits", "months"]);
    if (["draft", "rejected", "cancelled"].includes(String(r.status)) ||
      !(p.totalUnits === null || quantity(p.totalUnits, 0, 1464, true)) ||
      !(p.totalUnits === null ? p.remainingUnits === null : quantity(p.remainingUnits, -1464, p.totalUnits as number, true)) ||
      !Array.isArray(p.months) || ![12,24].includes(p.months.length)) return fail();
    let previous = 0;
    for (const value of p.months) {
      const m = exact(value, ["month", "units"]);
      if (typeof m.month !== "string" || !date(m.month + "-01") || !quantity(m.units, 0, 100000, true)) return fail();
      const ordinal = Number(m.month.slice(0,4)) * 12 + Number(m.month.slice(5));
      if (previous ? ordinal !== previous + 1 : !m.month.endsWith("-01")) return fail();
      previous = ordinal;
    }
  }
  const a = exact(r.applicant, ["displayName", "affiliation", "jobTitle", "hiredOn"]);
  if (!text(a.displayName, 100, true) || !text(a.affiliation, 150, true) || !text(a.jobTitle, 100, true) || !date(a.hiredOn)) return fail();
  const hasSheetRange = hourly && record(r.form) && Object.hasOwn(r.form, "sheetRange");
  const f = exact(r.form, ["kind", "reason", "contact", "startTime", "endTime", "appliedOn", "grantId", ...(hasSheetRange ? ["sheetRange"] : [])]);
  if (!["annual", "sick", "family", "other"].includes(String(f.kind)) || !text(f.reason, 1000, true) || !text(f.contact, 100) || !date(f.appliedOn) || !(f.grantId === null || uuid(f.grantId)) || f.kind !== "annual" && f.grantId !== null) return fail();
  const time = (t: unknown) => t === "" || typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  if (!time(f.startTime) || !time(f.endTime) || (f.startTime === "") !== (f.endTime === "")) return fail();
  const approval = hourly ? parseApproval(r.approval, r.userId as string, r.status as string) : undefined;
  const dates = new Map<string, { units: number; intervals: [number, number][]; untimed: boolean }>(); let units = 0;
  for (const input of r.allocations) {
    const timed = hourly && record(input) && Object.hasOwn(input, "startTime");
    const categorized = hourly && record(input) && Object.hasOwn(input, "category");
    const d = exact(input, ["date", "units", ...(timed ? ["startTime", "endTime"] : []), ...(categorized ? ["category"] : [])]);
    if (categorized && (!timed || !isSheetCategory(d.category))) return fail();
    if (!date(d.date) || !quantity(d.units, hourly ? 0.5 : 1, 4, hourly)) return fail();
    const prior = dates.get(d.date) ?? { units: 0, intervals: [], untimed: false };
    if (!hourly && dates.has(d.date)) return fail();
    if (timed) {
      if (!hour(d.startTime) || !hour(d.endTime) || d.startTime >= d.endTime || (minute(d.endTime) - minute(d.startTime)) / 120 !== d.units || prior.untimed) return fail();
      const interval: [number, number] = [minute(d.startTime), minute(d.endTime)];
      if (prior.intervals.some(([start, end]) => interval[0] < end && start < interval[1])) return fail();
      prior.intervals.push(interval);
    } else {
      // Historical rows keep their original quarter-day amounts. Never invent
      // a time range for a record migrated from the previous contract.
      if (hourly && (!approval || !["legacy", "author"].includes(approval.stage) || !integer(d.units, 1, 4)) || dates.has(d.date)) return fail();
      prior.untimed = true;
    }
    prior.units += d.units;
    if (prior.units > 4) return fail();
    dates.set(d.date, prior); units += d.units;
  }
  if (units !== r.units) return fail();
  if (hasSheetRange) {
    const multiple = record(f.sheetRange) && Object.hasOwn(f.sheetRange, "categories");
    const range = exact(f.sheetRange, ["category", "start", "end", ...(multiple ? ["categories"] : [])]);
    if (!isSheetCategory(range.category) || ledgerKind(range.category) !== f.kind || !date(range.start) || !date(range.end)) return fail();
    if (multiple) {
      const selected = range.categories;
      if (!Array.isArray(selected) || selected.length < 2 || selected.length > 7 || !selected.every(isSheetCategory) || new Set(selected).size !== selected.length || !selected.includes(range.category)) return fail();
      if (selected.some(category => ledgerKind(category) === "annual") && f.kind !== "annual") return fail();
      if (r.allocations.some((row: any) => !selected.includes(row.category))) return fail();
    } else if (r.allocations.some((row: any) => row.category !== undefined)) return fail();
    const { start, end } = range;
    if (end < start || Date.parse(end) - Date.parse(start) >= 366 * 86_400_000 ||
        [...dates.keys()].some(day => day < start || day > end)) return fail();
  }
  else if (r.allocations.some((row: any) => row.category !== undefined)) return fail();
  return { ...r, ...(approval ? { approval } : {}) } as LeaveRequest;
}
export function parseLeaveSnapshot(input: unknown, scope: LeaveScope): LeaveSnapshot {
  const hourly = record(input) && input.contractVersion === "leave-2";
  const directory = hourly && Object.hasOwn(input, "directoryApplicant");
  const directoryContact = directory && Object.hasOwn(input, "directoryContact");
  const v = exact(input, [...(directoryContact ? ["directoryContact"] : []), ...(directory ? ["directoryApplicant"] : []), "contractVersion", "projectId", "actorId", "initialized", "canInitialize", "canManage", "managerIds", "profiles", "grants", "requests", "events", ...(hourly ? ["canReview", "approvers"] : [])]);
  if (directoryContact && v.directoryContact !== null && !text(v.directoryContact, 100)) return fail();
  if (directoryContact && v.directoryApplicant === null && v.directoryContact !== null) return fail();
  if (!["leave-1", "leave-2"].includes(String(v.contractVersion)) || v.projectId !== scope.projectId || v.actorId !== scope.userId || ["initialized", "canInitialize", "canManage", ...(hourly ? ["canReview"] : [])].some(k => typeof v[k] !== "boolean") || v.initialized && v.canInitialize || !Array.isArray(v.managerIds) || !v.managerIds.every(uuid) || !Array.isArray(v.profiles) || !Array.isArray(v.grants) || !Array.isArray(v.requests) || !Array.isArray(v.events) || hourly && !Array.isArray(v.approvers)) return fail();
  if (v.canManage && (!v.initialized || !v.managerIds.includes(scope.userId)) || !v.canManage && v.managerIds.length !== 0 || new Set(v.managerIds).size !== v.managerIds.length) return fail();
  if (directory && v.directoryApplicant !== null) {
    const person = exact(v.directoryApplicant, ["displayName", "affiliation", "jobTitle", "hiredOn"]);
    if (!text(person.displayName, 120) || !text(person.affiliation, 120) || !text(person.jobTitle, 120)
        || !(person.hiredOn === "" || date(person.hiredOn))) return fail();
  }
  const profiles = v.profiles.map(p => parseProfile(p, hourly)), grants = v.grants.map(g => parseGrant(g, hourly)), requests = v.requests.map(r => parseRequest(r, hourly));
  const approvers: LeaveApprover[] | undefined = hourly ? (v.approvers as unknown[]).map(input => {
    const p = exact(input, ["userId", "displayName", "stage"]);
    if (!uuid(p.userId) || !text(p.displayName, 100, true) || !["vice", "director"].includes(String(p.stage))) return fail();
    return p as LeaveApprover;
  }) : undefined;
  if (approvers && new Set(approvers.map(p => `${p.stage}|${p.userId}`)).size !== approvers.length) return fail();
  const events = v.events.map(input => {
    const e = exact(input, ["id", "requestId", "userId", "action", "note", "createdAt"]);
    if (![e.id, e.userId].every(uuid) || !(e.requestId === null || uuid(e.requestId)) || !text(e.action, 40, true) || !text(e.note, 1000) || !stamp(e.createdAt)) return fail();
    return e as LeaveSnapshot["events"][number];
  });
  for (const list of [profiles.map(p => p.userId), grants.map(g => g.id), requests.map(r => r.id), events.map(e => e.id)]) if (new Set(list).size !== list.length) return fail();
  if (!v.canManage) {
    const reviewed = new Set<string>();
    for (const request of requests) {
      if (request.userId === scope.userId) continue;
      if (!hourly || !v.canReview || !request.approval || ![request.approval.viceApproverId, request.approval.directorApproverId].includes(scope.userId)) return fail();
      reviewed.add(request.userId);
    }
    if ([...profiles, ...grants, ...events].some(x => x.userId !== scope.userId && !reviewed.has(x.userId))) return fail();
    if (events.some(e => e.userId !== scope.userId && (e.requestId === null || !requests.some(r => r.id === e.requestId)))) return fail();
  }
  return { ...v, profiles, grants, requests, events, ...(hourly ? { canReview: v.canReview, approvers } : {}) } as LeaveSnapshot;
}

type Context = LeaveScope & { generation: number };
export class SupabaseLeaveRepository implements LeaveRepository {
  private generation = 0;
  private actor: string | null = null;
  private signatures = new Map<string, string>();
  private readonly unsubscribe: () => void;
  constructor(private readonly client: SupabaseClient) {
    const { data } = client.auth.onAuthStateChange((event, session) => {
      const next = session?.user.id?.toLowerCase() ?? "";
      if (event === "SIGNED_OUT" || this.actor !== null && this.actor !== next) this.invalidate();
      this.actor = next;
    });
    this.unsubscribe = () => data.subscription.unsubscribe();
  }
  invalidate() { this.generation++; this.signatures.clear(); }
  dispose() { this.invalidate(); this.unsubscribe(); }
  private current(c: Context, mayHaveCommitted = false) {
    if (c.generation !== this.generation || this.actor !== null && this.actor !== c.userId.toLowerCase()) throw new LeaveCloudError("access", "계정 또는 프로젝트가 바뀌었습니다. 연차 기록을 다시 열어 주세요.", mayHaveCommitted);
  }
  private async context(scope: LeaveScope): Promise<Context> {
    if (!uuid(scope.userId) || !uuid(scope.projectId)) throw new LeaveCloudError("access", "로그인과 프로젝트를 확인해 주세요.");
    const c = { ...scope, generation: this.generation }; this.current(c);
    let result;
    try { result = await this.client.auth.getUser(); } catch { this.current(c); throw new LeaveCloudError("unavailable", "로그인 상태를 확인하지 못했습니다. 다시 조회해 주세요."); }
    this.current(c);
    if (result.error) {
      const e = result.error;
      if ([401, 403].includes(e.status ?? 0) || e.name === "AuthSessionMissingError") throw new LeaveCloudError("access", "로그인한 계정을 확인해 주세요.");
      throw new LeaveCloudError("unavailable", "로그인 서버에 잠시 연결하지 못했습니다. 작성 내용은 유지하고 다시 조회해 주세요.");
    }
    if (result.data.user?.id?.toLowerCase() !== c.userId.toLowerCase()) throw new LeaveCloudError("access", "로그인한 계정이 다릅니다. 본인 계정으로 다시 열어 주세요.");
    return c;
  }
  private error(error: unknown, mutation: boolean): never {
    const code = record(error) ? String(error.code ?? error.status ?? "") : "";
    if (["42501", "PGRST301", "PGRST302", "PGRST303", "401", "403"].includes(code)) throw new LeaveCloudError("access", "본인 계정과 인사 담당 권한을 확인해 주세요.");
    if (code === "40001") throw new LeaveCloudError("conflict", "다른 창에서 기록이 바뀌었습니다. 최신 기록을 다시 조회한 뒤 수정해 주세요.");
    if (["22023", "23514", "23503", "23505"].includes(code)) throw new LeaveCloudError("validation", "기간·일수·잔여 연차·처리 상태를 확인해 주세요. 승인은 지정한 부원장·교육원장 순서로 진행하며, 14일 전 기준에 미달하면 처리 근거를 남겨야 합니다.");
    if (["42883", "PGRST202"].includes(code)) throw new LeaveCloudError("unavailable", "연차 저장 기능이 아직 서버에 연결되지 않았습니다. 입력 내용을 유지해 주세요.");
    throw new LeaveCloudError(mutation ? "indeterminate" : "unavailable", mutation ? "저장 결과를 확인하지 못했습니다. 같은 요청으로 결과를 확인하기 전에는 새로 등록하지 마세요." : "연차 기록을 불러오지 못했습니다. 다시 조회해 주세요.", mutation);
  }
  private async rpc(c: Context, name: "portal_leave_read_v4" | "portal_leave_read_v3" | "portal_leave_command_v4" | "portal_leave_command_v3" | "portal_leave_read_v2" | "portal_leave_command_v2", extra: Record<string, unknown>, mutation: boolean): Promise<LeaveSnapshot> {
    this.current(c); let result;
    try { result = await this.client.rpc(name, { p_project_id: c.projectId, p_expected_actor_id: c.userId, ...extra }); }
    catch { this.current(c, mutation); return this.error(null, mutation); }
    this.current(c, mutation);
    if (result.error?.code === "PGRST202" && name === "portal_leave_command_v4")
      throw new LeaveCloudError("unavailable", "복수 구분의 서버 저장은 서버 업데이트 후 사용할 수 있습니다. 현재 작성 내용은 유지되며 인쇄·내려받기를 이용할 수 있습니다.");
    // Only a missing RPC (which PostgREST rejected before execution) permits
    // fallback. Never replay a mutation after a transport or server error.
    if (result.error?.code === "PGRST202" && name === "portal_leave_read_v4") {
      return this.rpc(c, "portal_leave_read_v3", extra, false);
    }
    if (result.error?.code === "PGRST202" && name === "portal_leave_read_v3") {
      return this.rpc(c, "portal_leave_read_v2", extra, false);
    }
    if (result.error?.code === "PGRST202" && name === "portal_leave_command_v3") {
      const command = extra.p_command as LeaveCommand;
      if (command.type !== "saveRequest" || !Object.hasOwn(command.form, "sheetRange"))
        return this.rpc(c, "portal_leave_command_v2", extra, true);
    }
    if (result.error) return this.error(result.error, mutation);
    try {
      const snapshot = parseLeaveSnapshot(result.data, c);
      if (snapshot.contractVersion !== "leave-2") return fail();
      return snapshot;
    }
    catch (e) { if (mutation) throw new LeaveCloudError("contract", (e as Error).message, true); throw e; }
  }
  async load(scope: LeaveScope) {
    const c = await this.context(scope);
    const snapshot = await this.rpc(c, "portal_leave_read_v4", {}, false);
    // HR can reuse the already deployed, checked directory API. Ordinary staff
    // must never fetch the HR roster just to fill one contact field.
    if (Object.hasOwn(snapshot, "directoryContact") || !snapshot.canManage || !snapshot.directoryApplicant) return snapshot;
    if (!snapshot.directoryApplicant.displayName) return { ...snapshot, directoryContact: "" };
    let directory;
    try { directory = await new SupabaseStaffDirectoryRepository(this.client).read(c); }
    catch (error) {
      this.current(c);
      if (error instanceof StaffDirectoryError && error.denied)
        throw new LeaveCloudError("access", "직원 명부의 로그인 계정과 인사관리 권한을 다시 확인해 주세요.");
      // A legacy/missing directory API must not disable the existing leave form.
      return snapshot;
    }
    this.current(c);
    const linked = directory.staff.filter(row => row.accountUserId?.toLowerCase() === c.userId.toLowerCase());
    if (!linked.length) return snapshot;
    const row = linked[0], applicant = snapshot.directoryApplicant;
    const valid = linked.length === 1 && !row.archivedAt && row.data.status !== "inactive"
      && row.data.name === applicant.displayName && row.data.department === applicant.affiliation
      && row.data.position === applicant.jobTitle && (row.data.hireDate ?? "") === applicant.hiredOn;
    return { ...snapshot, directoryContact: valid && text(row.data.phone, 100) ? row.data.phone : "" };
  }
  async command(scope: LeaveScope, command: LeaveCommand, operationId: string) {
    if (!uuid(operationId)) throw new LeaveCloudError("validation", "저장 요청번호를 확인해 주세요.");
    const copy = structuredClone(command);
    const signature = JSON.stringify({ scope, command: copy });
    const previous = this.signatures.get(operationId);
    if (previous !== undefined && previous !== signature) throw new LeaveCloudError("conflict", "같은 요청번호에 다른 내용을 저장할 수 없습니다.");
    this.signatures.set(operationId, signature);
    const multiple = copy.type === "saveRequest" && !!copy.form.sheetRange?.categories;
    return this.rpc(await this.context(scope), multiple ? "portal_leave_command_v4" : "portal_leave_command_v3", { p_request_id: operationId, p_command: copy }, true);
  }
}

import type { SupabaseClient } from "@supabase/supabase-js";
import type { LeaveCommand, LeaveGrant, LeaveProfile, LeaveRequest, LeaveRepository, LeaveScope, LeaveSnapshot } from "./leave-types";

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
function parseProfile(v: unknown): LeaveProfile {
  const p = exact(v, ["userId", "displayName", "affiliation", "jobTitle", "hiredOn", "verified", "revision"]);
  if (!uuid(p.userId) || !text(p.displayName, 100, true) || !text(p.affiliation, 150, true) || !text(p.jobTitle, 100, true) || !date(p.hiredOn) || typeof p.verified !== "boolean" || !integer(p.revision, 1, 1000000)) return fail();
  return p as LeaveProfile;
}
function parseGrant(v: unknown): LeaveGrant {
  const g = exact(v, ["id", "userId", "periodStart", "periodEnd", "totalUnits", "openingUsage", "note", "confirmedBy", "confirmedAt", "revision", "basis"]);
  if (![g.id, g.userId, g.confirmedBy].every(uuid) || !date(g.periodStart) || !date(g.periodEnd) || g.periodStart > g.periodEnd || !integer(g.totalUnits, 0, 1464) || !integer(g.revision, 1, 1000000) || !text(g.note, 1000, true) || !stamp(g.confirmedAt) || !Array.isArray(g.openingUsage) || g.openingUsage.length > 13) return fail();
  const b = exact(g.basis, ["asOf", "attendance80", "confirmedFullMonths"]);
  if (!date(b.asOf) || b.asOf < g.periodStart || b.asOf > g.periodEnd || typeof b.attendance80 !== "boolean" || !integer(b.confirmedFullMonths, 0, 12)) return fail();
  const months = new Set<string>(); let total = 0;
  for (const input of g.openingUsage) {
    const o = exact(input, ["month", "units"]);
    if (typeof o.month !== "string" || !/^\d{4}-\d\d$/.test(o.month) || !date(`${o.month}-01`) || o.month < g.periodStart.slice(0, 7) || o.month > g.periodEnd.slice(0, 7) || months.has(o.month) || !integer(o.units, 0, 124)) return fail();
    months.add(o.month); total += o.units;
  }
  if (total > g.totalUnits) return fail();
  return g as LeaveGrant;
}
function parseRequest(v: unknown): LeaveRequest {
  const r = exact(v, ["id", "userId", "applicant", "form", "allocations", "units", "status", "cancellationFrom", "revision", "submittedAt", "decidedBy", "decidedAt", "decisionNote", "createdAt", "updatedAt"]);
  if (![r.id, r.userId].every(uuid) || !integer(r.units, 1, 1464) || !integer(r.revision, 1, 1000000) || !["draft", "submitted", "approved", "rejected", "cancelRequested", "cancelled", "used"].includes(String(r.status)) || !(r.cancellationFrom === null || ["approved", "used"].includes(String(r.cancellationFrom))) || (r.status === "cancelRequested") !== (r.cancellationFrom !== null) || !(r.submittedAt === null || stamp(r.submittedAt)) || !(r.decidedBy === null || uuid(r.decidedBy)) || !(r.decidedAt === null || stamp(r.decidedAt)) || !text(r.decisionNote, 1000) || !stamp(r.createdAt) || !stamp(r.updatedAt) || !Array.isArray(r.allocations) || r.allocations.length < 1 || r.allocations.length > 366) return fail();
  const a = exact(r.applicant, ["displayName", "affiliation", "jobTitle", "hiredOn"]);
  if (!text(a.displayName, 100, true) || !text(a.affiliation, 150, true) || !text(a.jobTitle, 100, true) || !date(a.hiredOn)) return fail();
  const f = exact(r.form, ["kind", "reason", "contact", "startTime", "endTime", "appliedOn", "grantId"]);
  if (!["annual", "sick", "family", "other"].includes(String(f.kind)) || !text(f.reason, 1000, true) || !text(f.contact, 100) || !date(f.appliedOn) || !(f.grantId === null || uuid(f.grantId)) || f.kind !== "annual" && f.grantId !== null) return fail();
  const time = (t: unknown) => t === "" || typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  if (!time(f.startTime) || !time(f.endTime) || (f.startTime === "") !== (f.endTime === "")) return fail();
  const dates = new Set<string>(); let units = 0;
  for (const input of r.allocations) {
    const d = exact(input, ["date", "units"]);
    if (!date(d.date) || dates.has(d.date) || !integer(d.units, 1, 4)) return fail();
    dates.add(d.date); units += d.units;
  }
  if (units !== r.units) return fail();
  return r as LeaveRequest;
}
export function parseLeaveSnapshot(input: unknown, scope: LeaveScope): LeaveSnapshot {
  const v = exact(input, ["contractVersion", "projectId", "actorId", "initialized", "canInitialize", "canManage", "managerIds", "profiles", "grants", "requests", "events"]);
  if (v.contractVersion !== "leave-1" || v.projectId !== scope.projectId || v.actorId !== scope.userId || ["initialized", "canInitialize", "canManage"].some(k => typeof v[k] !== "boolean") || v.initialized && v.canInitialize || !Array.isArray(v.managerIds) || !v.managerIds.every(uuid) || !Array.isArray(v.profiles) || !Array.isArray(v.grants) || !Array.isArray(v.requests) || !Array.isArray(v.events)) return fail();
  if (v.canManage && (!v.initialized || !v.managerIds.includes(scope.userId)) || !v.canManage && v.managerIds.length !== 0 || new Set(v.managerIds).size !== v.managerIds.length) return fail();
  const profiles = v.profiles.map(parseProfile), grants = v.grants.map(parseGrant), requests = v.requests.map(parseRequest);
  const events = v.events.map(input => {
    const e = exact(input, ["id", "requestId", "userId", "action", "note", "createdAt"]);
    if (![e.id, e.userId].every(uuid) || !(e.requestId === null || uuid(e.requestId)) || !text(e.action, 40, true) || !text(e.note, 1000) || !stamp(e.createdAt)) return fail();
    return e as LeaveSnapshot["events"][number];
  });
  for (const list of [profiles.map(p => p.userId), grants.map(g => g.id), requests.map(r => r.id), events.map(e => e.id)]) if (new Set(list).size !== list.length) return fail();
  if (!v.canManage && [...profiles, ...grants, ...requests, ...events].some(x => x.userId !== scope.userId)) return fail();
  return { ...v, profiles, grants, requests, events } as LeaveSnapshot;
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
    if (["22023", "23514", "23503", "23505"].includes(code)) throw new LeaveCloudError("validation", "기간·일수·잔여 연차·처리 상태를 확인해 주세요. 승인에는 별도 인사 담당자가 필요하며, 14일 전 기준에 미달하면 처리 근거를 남겨야 합니다.");
    if (["42883", "PGRST202"].includes(code)) throw new LeaveCloudError("unavailable", "연차 저장 기능이 아직 서버에 연결되지 않았습니다. 입력 내용을 유지해 주세요.");
    throw new LeaveCloudError(mutation ? "indeterminate" : "unavailable", mutation ? "저장 결과를 확인하지 못했습니다. 같은 요청으로 결과를 확인하기 전에는 새로 등록하지 마세요." : "연차 기록을 불러오지 못했습니다. 다시 조회해 주세요.", mutation);
  }
  private async rpc(c: Context, name: "portal_leave_read" | "portal_leave_command", extra: Record<string, unknown>, mutation: boolean): Promise<LeaveSnapshot> {
    this.current(c); let result;
    try { result = await this.client.rpc(name, { p_project_id: c.projectId, p_expected_actor_id: c.userId, ...extra }); }
    catch { this.current(c, mutation); return this.error(null, mutation); }
    this.current(c, mutation);
    if (result.error) return this.error(result.error, mutation);
    try { return parseLeaveSnapshot(result.data, c); }
    catch (e) { if (mutation) throw new LeaveCloudError("contract", (e as Error).message, true); throw e; }
  }
  async load(scope: LeaveScope) { return this.rpc(await this.context(scope), "portal_leave_read", {}, false); }
  async command(scope: LeaveScope, command: LeaveCommand, operationId: string) {
    if (!uuid(operationId)) throw new LeaveCloudError("validation", "저장 요청번호를 확인해 주세요.");
    const copy = structuredClone(command);
    const signature = JSON.stringify({ scope, command: copy });
    const previous = this.signatures.get(operationId);
    if (previous !== undefined && previous !== signature) throw new LeaveCloudError("conflict", "같은 요청번호에 다른 내용을 저장할 수 없습니다.");
    this.signatures.set(operationId, signature);
    return this.rpc(await this.context(scope), "portal_leave_command", { p_request_id: operationId, p_command: copy }, true);
  }
}

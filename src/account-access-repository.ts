import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccessAdmin, AccessCommand, AccessEntry, AccessReceipt, LifecycleCommand, LifecycleReceipt, LifecycleSnapshot, TeacherPrograms } from "./account-access-types";
import type { OpsScope } from "./operations-types";
import { accessUUID, AccessValidationError, parseAccessAdmin, parseAccessCommand, parseAccessEntry, parseAccessReceipt, parseLifecycleCommand, parseLifecycleReceipt, parseLifecycleSnapshot, parseTeacherPrograms } from "./account-access-model";

export type AccountAccessErrorCode = "access" | "conflict" | "invalid" | "cancelled" | "unavailable" | "indeterminate";
export class AccountAccessError extends Error { constructor(readonly code: AccountAccessErrorCode, message: string, readonly mayHaveCommitted = false) { super(message); this.name = "AccountAccessError"; } }
export interface AccountAccessRepository {
  readEntry(actorId: string): Promise<AccessEntry>;
  readAdmin(scope: OpsScope): Promise<AccessAdmin>;
  readPrograms(scope: OpsScope): Promise<TeacherPrograms>;
  execute(actorId: string, projectId: string | null, requestId: string, command: AccessCommand): Promise<AccessReceipt>;
  invalidate(): void;
  dispose?(): void;
}
export interface PeopleLifecycleRepository {
  read(scope: OpsScope): Promise<LifecycleSnapshot>;
  execute(scope: OpsScope, requestId: string, command: LifecycleCommand): Promise<LifecycleReceipt>;
  invalidate(): void;
  dispose?(): void;
}
type SignupReadRPC = "portal_account_entry" | "portal_account_admin";

/** Only a missing opt-in overload can fall back to an older read projection. */
export async function fetchSignupAwareAccess(client: SupabaseClient, name: SignupReadRPC, parameters: Record<string, unknown>, checkCurrent: () => void) {
  const signupParameters = { ...parameters, p_include_signups: true };
  const receivingParameters = { ...signupParameters, p_include_receiving: true };
  if (name === "portal_account_admin") {
    const defaults = { ...receivingParameters, p_include_receiving_defaults: true };
    const alerts = await client.rpc(name, { ...defaults, p_include_access_alerts: true });
    checkCurrent();
    if (alerts.error?.code !== "PGRST202") return { response: alerts, withSignups: true };
    const receivingDefaults = await client.rpc(name, defaults);
    checkCurrent();
    if (receivingDefaults.error?.code !== "PGRST202") return { response: receivingDefaults, withSignups: true };
  }
  const receiving = await client.rpc(name, receivingParameters);
  checkCurrent();
  if (receiving.error?.code !== "PGRST202") return { response: receiving, withSignups: true };
  const response = await client.rpc(name, signupParameters);
  checkCurrent();
  if (response.error?.code !== "PGRST202") return { response, withSignups: true };
  const legacy = await client.rpc(name, parameters);
  checkCurrent();
  return { response: legacy, withSignups: false };
}

type Context = { userId: string; projectId: string | null; generation: number };
/** A fresh getUser check surrounds every RPC; no claims or UI role select grant authority. */
export class VerifiedAccessRPC {
  private generation = 0;
  private selected: { userId: string; projectId: string | null } | null = null;
  private actor: string | null = null;
  private disposed = false;
  private readonly unsubscribe: () => void;
  constructor(private readonly client: SupabaseClient) {
    const { data } = client.auth.onAuthStateChange((event, session) => {
      const next = session?.user.id.toLowerCase() ?? "";
      if (event === "SIGNED_OUT" || this.actor !== null && this.actor !== next) this.invalidate();
      this.actor = next;
    });
    this.unsubscribe = () => data.subscription.unsubscribe();
  }
  invalidate() { this.generation++; this.selected = null; }
  dispose() { if (!this.disposed) { this.invalidate(); this.disposed = true; this.unsubscribe(); } }
  private current(context: Context, mayHaveCommitted = false) {
    if (this.disposed || context.generation !== this.generation || this.selected?.userId !== context.userId || this.selected.projectId !== context.projectId || this.actor !== null && this.actor !== context.userId) throw new AccountAccessError("access", "계정이나 프로젝트가 바뀌어 이전 업무 권한 요청을 닫았습니다.", mayHaveCommitted);
  }
  private async verify(context: Context, mayHaveCommitted = false) {
    this.current(context, mayHaveCommitted);
    let result;
    try { result = await this.client.auth.getUser(); }
    catch { this.current(context, mayHaveCommitted); throw new AccountAccessError(mayHaveCommitted ? "indeterminate" : "unavailable", "로그인 확인 연결이 중단됐습니다. 입력과 미확인 요청을 유지했습니다.", mayHaveCommitted); }
    this.current(context, mayHaveCommitted);
    if (result.error || !result.data.user || result.data.user.id.toLowerCase() !== context.userId) {
      if (result.error && result.error.status !== 401 && result.error.status !== 403 && result.error.name !== "AuthSessionMissingError") throw new AccountAccessError(mayHaveCommitted ? "indeterminate" : "unavailable", "로그인 상태를 확인하지 못했습니다. 연결 상태를 확인해 주세요.", mayHaveCommitted);
      this.invalidate(); throw new AccountAccessError("access", "로그인한 계정을 다시 확인해 주세요.", mayHaveCommitted);
    }
    this.actor = context.userId;
  }
  private failure(error: unknown, mutation: boolean): never {
    const value = error && typeof error === "object" ? error as Record<string, unknown> : {}, code = String(value.code ?? value.status ?? value.statusCode ?? "");
    if (code === "57014") throw new AccountAccessError(mutation ? "cancelled" : "unavailable", mutation ? "서버가 이번 저장 요청을 취소했습니다. 입력과 처리 범위를 확인해 주세요." : "조회가 취소됐습니다. 기존 입력과 미확인 저장은 유지했습니다.");
    if (["42501", "PGRST301", "PGRST302", "PGRST303", "401", "403"].includes(code)) throw new AccountAccessError("access", "계정 연결 또는 해당 업무 권한을 다시 확인해 주세요.");
    if (["40001", "23505", "409"].includes(code)) throw new AccountAccessError("conflict", "다른 저장본과 충돌했습니다. 최신 연결·권한과 대조해 주세요.");
    if (["22023", "22007", "23514", "23503", "23502", "54000"].includes(code)) throw new AccountAccessError("invalid", "입력값·연결 대상·지원하는 권한 범위를 확인해 주세요.");
    throw new AccountAccessError(mutation ? "indeterminate" : "unavailable", mutation ? "저장 결과를 확인하지 못했습니다. 원래 입력과 같은 요청으로 먼저 확인해 주세요." : "업무 권한 연결을 확인하지 못했습니다. 빈 상태로 표시하지 않습니다.", mutation);
  }
  async call(userId: string, projectId: string | null, name: string, args: Record<string, unknown>, mutation = false) {
    return (await this.request(userId, projectId, name, args, mutation)).data;
  }
  readSignups(userId: string, projectId: string | null, name: SignupReadRPC, args: Record<string, unknown>) {
    return this.request(userId, projectId, name, args, false);
  }
  private async request(userId: string, projectId: string | null, name: string, args: Record<string, unknown>, mutation: boolean): Promise<{ data: unknown; withSignups: boolean }> {
    if (this.disposed || !accessUUID(userId) || projectId !== null && !accessUUID(projectId)) throw new AccountAccessError("access", "로그인과 대상 프로젝트를 먼저 확인해 주세요.");
    const scope = { userId: userId.toLowerCase(), projectId: projectId?.toLowerCase() ?? null };
    if (this.selected?.userId !== scope.userId || this.selected.projectId !== scope.projectId) { this.invalidate(); this.selected = scope; }
    const context = { ...scope, generation: this.generation };
    await this.verify(context); this.current(context);
    let result;
    let withSignups = false;
    const parameters = { p_expected_actor_id: context.userId, ...args };
    try {
      if (name === "portal_account_entry" || name === "portal_account_admin") {
        const read = await fetchSignupAwareAccess(this.client, name, parameters, () => this.current(context));
        result = read.response;
        withSignups = read.withSignups;
      } else result = await this.client.rpc(name, parameters);
    }
    catch { this.current(context, mutation); this.failure(null, mutation); }
    this.current(context, mutation);
    if (result.error) this.failure(result.error, mutation);
    await this.verify(context, mutation);
    return { data: result.data, withSignups };
  }
}
const validCommand = <T>(parse: (input: unknown) => T, value: unknown, requestId: string): T => {
  try { if (!accessUUID(requestId)) throw new AccessValidationError(); return parse(value); }
  catch (error) { throw new AccountAccessError("invalid", error instanceof AccessValidationError ? error.message : "저장할 내용을 확인해 주세요."); }
};
const verifiedActor = (value: string) => { if (!accessUUID(value)) throw new AccountAccessError("access", "로그인한 계정 번호를 확인해 주세요."); return value.toLowerCase(); };
const verifiedScope = (input: OpsScope): OpsScope => { if (!input || !accessUUID(input.userId) || !accessUUID(input.projectId)) throw new AccountAccessError("access", "로그인과 대상 프로젝트를 확인해 주세요."); return { userId: input.userId.toLowerCase(), projectId: input.projectId.toLowerCase() }; };
export class SupabaseAccountAccessRepository implements AccountAccessRepository {
  private readonly rpc: VerifiedAccessRPC;
  constructor(client: SupabaseClient) { this.rpc = new VerifiedAccessRPC(client); }
  invalidate() { this.rpc.invalidate(); }
  dispose() { this.rpc.dispose(); }
  async readEntry(actorId: string): Promise<AccessEntry> {
    const actor = verifiedActor(actorId), value = await this.rpc.readSignups(actor, null, "portal_account_entry", {});
    try { return parseAccessEntry(value.data, actor, value.withSignups); } catch { throw new AccountAccessError("unavailable", "본인 연결 상태 응답의 형식을 확인하지 못했습니다."); }
  }
  async readAdmin(input: OpsScope): Promise<AccessAdmin> {
    const scope = verifiedScope(input), value = await this.rpc.readSignups(scope.userId, scope.projectId, "portal_account_admin", { p_project_id: scope.projectId });
    try { return parseAccessAdmin(value.data, scope.projectId, value.withSignups); } catch { throw new AccountAccessError("unavailable", "계정 관리 응답의 형식을 확인하지 못했습니다."); }
  }
  async readPrograms(input: OpsScope): Promise<TeacherPrograms> {
    const scope = verifiedScope(input), value = await this.rpc.call(scope.userId, scope.projectId, "portal_teacher_programs", { p_project_id: scope.projectId });
    try { return parseTeacherPrograms(value, scope.projectId); } catch { throw new AccountAccessError("unavailable", "담당 프로그램 응답의 형식을 확인하지 못했습니다."); }
  }
  async execute(actorId: string, projectId: string | null, requestId: string, input: AccessCommand): Promise<AccessReceipt> {
    const command = validCommand(parseAccessCommand, input, requestId), actor = verifiedActor(actorId), project = projectId === null ? null : verifiedScope({ userId: actor, projectId }).projectId, id = requestId.toLowerCase();
    if (!["requestLink", "requestSignup", "cancelRequest"].includes(command.type) && project === null) throw new AccountAccessError("invalid", "계정 관리 대상 프로젝트를 먼저 선택해 주세요.");
    const value = await this.rpc.call(actor, project, "portal_account_command", { p_project_id: project, p_request_id: id, p_command: command }, true);
    try { return parseAccessReceipt(value, command, id, project); } catch { throw new AccountAccessError("indeterminate", "계정 저장 응답을 확인하지 못했습니다. 같은 요청으로 먼저 확인해 주세요.", true); }
  }
}
export class SupabasePeopleLifecycleRepository implements PeopleLifecycleRepository {
  private readonly rpc: VerifiedAccessRPC;
  constructor(client: SupabaseClient) { this.rpc = new VerifiedAccessRPC(client); }
  invalidate() { this.rpc.invalidate(); }
  dispose() { this.rpc.dispose(); }
  async read(input: OpsScope): Promise<LifecycleSnapshot> {
    const scope = verifiedScope(input), value = await this.rpc.call(scope.userId, scope.projectId, "portal_people_lifecycle_read", { p_project_id: scope.projectId });
    try { return parseLifecycleSnapshot(value, scope.projectId); } catch { throw new AccountAccessError("unavailable", "명부 삭제·복구 상태 응답을 확인하지 못했습니다."); }
  }
  async execute(input: OpsScope, requestId: string, rawCommand: LifecycleCommand): Promise<LifecycleReceipt> {
    const command = validCommand(parseLifecycleCommand, rawCommand, requestId), scope = verifiedScope(input), id = requestId.toLowerCase();
    const value = await this.rpc.call(scope.userId, scope.projectId, "portal_people_lifecycle_command", { p_project_id: scope.projectId, p_request_id: id, p_command: command }, true);
    try { return parseLifecycleReceipt(value, command, id); } catch { throw new AccountAccessError("indeterminate", "삭제·복구 저장 응답을 확인하지 못했습니다. 같은 요청으로 먼저 확인해 주세요.", true); }
  }
}

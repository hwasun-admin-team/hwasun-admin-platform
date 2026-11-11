import type { SupabaseClient } from "@supabase/supabase-js";
import type { OpsCommand, OpsReceipt, OpsScope, OpsSnapshot } from "./operations-types";
import { opsUUID, OpsValidationError, parseOpsCommand, parseOpsReceipt, parseOpsSnapshot } from "./operations-model";

export type OpsCloudErrorCode = "access" | "conflict" | "invalid" | "unavailable" | "indeterminate";
export class OpsCloudError extends Error {
 constructor(readonly code: OpsCloudErrorCode, message: string, readonly mayHaveCommitted = false) { super(message); this.name = "OpsCloudError"; }
}
export interface OperationsRepository {
 read(scope: OpsScope): Promise<OpsSnapshot>;
 execute(scope: OpsScope, requestId: string, command: OpsCommand): Promise<OpsReceipt>;
 invalidate(): void;
 dispose?(): void;
}
type Context = OpsScope & { generation: number };
const same = (a: OpsScope | null, b: OpsScope) => !!a && a.userId === b.userId && a.projectId === b.projectId;
/** Verified authentication plus project-scoped RPCs; no browser-persisted operational data. */
export class SupabaseOperationsRepository implements OperationsRepository {
 private generation = 0;
 private disposed = false;
 private selected: OpsScope | null = null;
 private actor: string | null = null;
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
 private current(c: Context, mayHaveCommitted = false) {
  if (this.disposed || c.generation !== this.generation || !same(this.selected, c) || this.actor !== null && c.userId !== this.actor) throw new OpsCloudError("access", "계정이나 프로젝트가 바뀌어 원장 요청을 닫았습니다.", mayHaveCommitted);
 }
 private async verify(c: Context, mayHaveCommitted = false): Promise<void> {
  this.current(c, mayHaveCommitted);
  let result;
  try { result = await this.client.auth.getUser(); } catch { this.current(c, mayHaveCommitted); throw new OpsCloudError(mayHaveCommitted ? "indeterminate" : "unavailable", "로그인 확인 연결이 중단되었습니다. 입력은 유지했습니다.", mayHaveCommitted); }
  this.current(c, mayHaveCommitted);
  if (result.error || !result.data.user || result.data.user.id.toLowerCase() !== c.userId) {
   if (result.error && result.error.status !== 401 && result.error.status !== 403 && result.error.name !== "AuthSessionMissingError") throw new OpsCloudError(mayHaveCommitted ? "indeterminate" : "unavailable", "로그인 상태를 확인하지 못했습니다. 입력은 유지했습니다.", mayHaveCommitted);
   this.invalidate(); throw new OpsCloudError("access", "로그인한 계정을 다시 확인해 주세요.", mayHaveCommitted);
  }
  this.actor = c.userId;
 }
 private async context(input: OpsScope): Promise<Context> {
  if (this.disposed || !input || !opsUUID(input.userId) || !opsUUID(input.projectId)) throw new OpsCloudError("access", "로그인과 프로젝트 참여를 먼저 확인해 주세요.");
  const scope = { userId: input.userId.toLowerCase(), projectId: input.projectId.toLowerCase() };
  if (!same(this.selected, scope)) { this.invalidate(); this.selected = scope; }
  const c = { ...scope, generation: this.generation }; await this.verify(c); return c;
 }
 private error(error: unknown, mutation: boolean): never {
  const value = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const code = String(value.code ?? value.status ?? value.statusCode ?? "");
  if (["42501", "PGRST301", "PGRST302", "PGRST303", "401", "403"].includes(code)) throw new OpsCloudError("access", "이 프로젝트의 운영담당자 권한을 확인해 주세요.");
  if (["40001", "23505", "409"].includes(code)) throw new OpsCloudError("conflict", "다른 저장본 또는 중복된 배정과 충돌했습니다. 최신 자료와 비교해 다시 저장하세요.");
  if (["22023", "22007", "23514", "23503", "23502"].includes(code)) throw new OpsCloudError("invalid", "입력값·연결 대상·정원·재고를 확인해 주세요.");
  throw new OpsCloudError(mutation ? "indeterminate" : "unavailable", mutation ? "저장 결과를 확인하지 못했습니다. 같은 요청으로 결과를 다시 확인해 주세요." : "공동 원장 연결을 확인하지 못했습니다. 조회 실패를 빈 원장으로 표시하지 않습니다.", mutation);
 }
 private async rpc(c: Context, name: string, extra: Record<string, unknown>, mutation = false): Promise<unknown> {
  this.current(c);
  let result;
  try { result = await this.client.rpc(name, { p_project_id: c.projectId, p_expected_actor_id: c.userId, ...extra }); }
  catch { this.current(c, mutation); this.error(null, mutation); }
  this.current(c, mutation);
  if (result.error) this.error(result.error, mutation);
  await this.verify(c, mutation);
  return result.data;
 }
 async read(input: OpsScope): Promise<OpsSnapshot> {
  const c = await this.context({ ...input });
  const result = await this.rpc(c, "portal_operations_read", {});
  try { return parseOpsSnapshot(result, c.projectId); }
  catch { throw new OpsCloudError("unavailable", "원장 응답의 형식을 확인하지 못했습니다. 기존 입력은 유지했습니다."); }
 }
 async execute(input: OpsScope, requestId: string, inputCommand: OpsCommand): Promise<OpsReceipt> {
  let command: OpsCommand;
  try { if (!opsUUID(requestId)) throw new OpsValidationError(); command = parseOpsCommand(inputCommand); }
  catch (error) { throw new OpsCloudError("invalid", error instanceof OpsValidationError ? error.message : "저장할 업무 정보를 확인해 주세요."); }
  const c = await this.context({ ...input });
  const result = await this.rpc(c, "portal_operations_command", { p_request_id: requestId.toLowerCase(), p_command: command }, true);
  try { return parseOpsReceipt(result, command, requestId); }
  catch { throw new OpsCloudError("indeterminate", "저장 응답을 확인하지 못했습니다. 같은 요청으로 결과를 다시 확인해 주세요.", true); }
 }
}

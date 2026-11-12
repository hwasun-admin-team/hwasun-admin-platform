import type { SupabaseClient } from "@supabase/supabase-js";
import type { OpsScope } from "./operations-types";
import type { OperatorAdmin, OperatorCommand, OperatorReceipt } from "./operator-access-types";
import { operatorUUID, OperatorValidationError, parseOperatorAdmin, parseOperatorCommand, parseOperatorReceipt, parseOperatorScope } from "./operator-access-model";

export type OperatorAccessErrorCode = "access" | "conflict" | "invalid" | "cancelled" | "unavailable" | "indeterminate";
export class OperatorAccessError extends Error {
  constructor(readonly code: OperatorAccessErrorCode, message: string, readonly mayHaveCommitted = false) { super(message); this.name = "OperatorAccessError"; }
}
export interface OperatorAccessRepository {
  read(scope: OpsScope): Promise<OperatorAdmin>;
  execute(scope: OpsScope, requestId: string, command: OperatorCommand): Promise<OperatorReceipt>;
  invalidate(): void;
  dispose?(): void;
}
type Context = OpsScope & { generation: number };
const same = (a: OpsScope | null, b: OpsScope) => a?.userId === b.userId && a.projectId === b.projectId;

/** Only the checked server RPC can appoint an operator; UI/JWT display fields grant nothing. */
export class SupabaseOperatorAccessRepository implements OperatorAccessRepository {
  private generation = 0;
  private selected: OpsScope | null = null;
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
    if (this.disposed || context.generation !== this.generation || !same(this.selected, context) || this.actor !== null && this.actor !== context.userId) throw new OperatorAccessError("access", "계정이나 기관이 바뀌어 이전 전체관리자 요청을 닫았습니다.", mayHaveCommitted);
  }
  private async verify(context: Context, mayHaveCommitted = false) {
    this.current(context, mayHaveCommitted);
    let result;
    try { result = await this.client.auth.getUser(); }
    catch { this.current(context, mayHaveCommitted); throw new OperatorAccessError(mayHaveCommitted ? "indeterminate" : "unavailable", "로그인 확인 연결이 중단됐습니다. 입력과 원래 요청을 유지했습니다.", mayHaveCommitted); }
    this.current(context, mayHaveCommitted);
    if (result.error || !result.data.user || result.data.user.id.toLowerCase() !== context.userId) {
      if (result.error && result.error.status !== 401 && result.error.status !== 403 && result.error.name !== "AuthSessionMissingError") throw new OperatorAccessError(mayHaveCommitted ? "indeterminate" : "unavailable", "로그인 상태를 확인하지 못했습니다. 다시 연결해 주세요.", mayHaveCommitted);
      this.invalidate(); throw new OperatorAccessError("access", "로그인한 계정을 다시 확인해 주세요.", mayHaveCommitted);
    }
    this.actor = context.userId;
  }
  private failure(error: unknown, mutation: boolean): never {
    const value = error && typeof error === "object" ? error as Record<string, unknown> : {}, code = String(value.code ?? value.status ?? value.statusCode ?? "");
    if (code === "57014") throw new OperatorAccessError(mutation ? "cancelled" : "unavailable", mutation ? "서버가 이번 요청을 취소했습니다. 처리 범위를 다시 확인해 주세요." : "조회가 취소됐습니다. 입력과 미확인 요청은 유지했습니다.");
    if (["42501", "PGRST301", "PGRST302", "PGRST303", "401", "403"].includes(code)) throw new OperatorAccessError("access", "이 기관의 전체관리자 권한을 다시 확인해 주세요.");
    if (["40001", "23505", "409"].includes(code)) throw new OperatorAccessError("conflict", "다른 관리자의 변경과 충돌했습니다. 최신 임명 상태와 비교해 주세요.");
    if (code === "23514" && value.message === "reassign active named approver duties before revoking operator") throw new OperatorAccessError("invalid", "부원장·교육원장 결재 담당을 먼저 재지정하거나 해제한 뒤 전체관리자를 해제하세요.");
    if (code === "23514" && value.message === "last verified full operator must remain") throw new OperatorAccessError("invalid", "마지막 전체관리자는 해제할 수 없습니다. 먼저 다른 전체관리자를 임명하세요.");
    if (["22023", "22003", "23514", "23503", "23502", "54000"].includes(code)) throw new OperatorAccessError("invalid", "임명 대상·기대 버전·마지막 관리자 보호 조건을 확인해 주세요.");
    throw new OperatorAccessError(mutation ? "indeterminate" : "unavailable", mutation ? "전체관리자 저장 결과를 확인하지 못했습니다. 같은 요청으로 먼저 확인해 주세요." : "전체관리자 정보를 조회하지 못했습니다. 빈 목록으로 표시하지 않습니다.", mutation);
  }
  private context(input: OpsScope): Context {
    let scope: OpsScope;
    try { scope = parseOperatorScope(input); } catch { throw new OperatorAccessError("access", "로그인과 대상 기관을 먼저 확인해 주세요."); }
    if (this.disposed) throw new OperatorAccessError("access", "닫힌 전체관리자 연결입니다.");
    if (!same(this.selected, scope)) { this.invalidate(); this.selected = scope; }
    return { ...scope, generation: this.generation };
  }
  private async call(context: Context, name: string, extra: Record<string, unknown>, mutation = false): Promise<unknown> {
    await this.verify(context); this.current(context);
    let result;
    try { result = await this.client.rpc(name, { p_project_id: context.projectId, p_expected_actor_id: context.userId, ...extra }); }
    catch { this.current(context, mutation); this.failure(null, mutation); }
    this.current(context, mutation);
    if (result.error) this.failure(result.error, mutation);
    await this.verify(context, mutation);
    return result.data;
  }
  async read(input: OpsScope): Promise<OperatorAdmin> {
    const context = this.context(input), data = await this.call(context, "portal_operator_admin", {});
    try { return parseOperatorAdmin(data, { userId: context.userId, projectId: context.projectId }); }
    catch { throw new OperatorAccessError("unavailable", "전체관리자 응답의 기관·계정 정보를 확인하지 못했습니다."); }
  }
  async execute(input: OpsScope, requestId: string, rawCommand: OperatorCommand): Promise<OperatorReceipt> {
    let command: OperatorCommand;
    try { if (!operatorUUID(requestId)) throw new OperatorValidationError(); command = parseOperatorCommand(rawCommand); }
    catch (error) { throw new OperatorAccessError("invalid", error instanceof OperatorValidationError ? error.message : "저장할 임명 내용을 확인해 주세요."); }
    const context = this.context(input), id = requestId.toLowerCase();
    const data = await this.call(context, "portal_operator_command", { p_request_id: id, p_command: command }, true);
    try { return parseOperatorReceipt(data, { userId: context.userId, projectId: context.projectId }, command, id); }
    catch { throw new OperatorAccessError("indeterminate", "전체관리자 저장 응답을 확인하지 못했습니다. 같은 요청으로 먼저 확인해 주세요.", true); }
  }
}

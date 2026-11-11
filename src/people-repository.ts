import type { SupabaseClient } from "@supabase/supabase-js";
import type { PeopleCommand, PeopleReceipt, PeopleScope, PeopleSnapshot } from "./people-types";
import { peopleUUID, PeopleValidationError, parsePeopleCommand, parsePeopleReceipt, parsePeopleSnapshot } from "./people-model";

export type PeopleCloudErrorCode = "access" | "conflict" | "invalid" | "cancelled" | "unavailable" | "indeterminate";
export class PeopleCloudError extends Error {
 constructor(readonly code: PeopleCloudErrorCode, message: string, readonly mayHaveCommitted = false) { super(message); this.name = "PeopleCloudError"; }
}
export interface PeopleRepository {
 read(scope: PeopleScope): Promise<PeopleSnapshot>;
 execute(scope: PeopleScope, requestId: string, command: PeopleCommand): Promise<PeopleReceipt>;
 invalidate(): void;
 dispose?(): void;
}
type Context = PeopleScope & { generation: number };
const same = (a: PeopleScope | null, b: PeopleScope) => !!a && a.userId === b.userId && a.projectId === b.projectId;
/** Verified authentication plus project-scoped RPCs; no browser-persisted operational data. */
export class SupabasePeopleRepository implements PeopleRepository {
 private generation = 0;
 private disposed = false;
 private selected: PeopleScope | null = null;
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
  if (this.disposed || c.generation !== this.generation || !same(this.selected, c) || this.actor !== null && c.userId !== this.actor) throw new PeopleCloudError("access", "계정이나 프로젝트가 바뀌어 인물 자료 요청을 닫았습니다.", mayHaveCommitted);
 }
 private async verify(c: Context, mayHaveCommitted = false): Promise<void> {
  this.current(c, mayHaveCommitted);
  let result;
  try { result = await this.client.auth.getUser(); } catch { this.current(c, mayHaveCommitted); throw new PeopleCloudError(mayHaveCommitted ? "indeterminate" : "unavailable", "로그인 확인 연결이 중단되었습니다. 입력은 유지했습니다.", mayHaveCommitted); }
  this.current(c, mayHaveCommitted);
  if (result.error || !result.data.user || result.data.user.id.toLowerCase() !== c.userId) {
   if (result.error && result.error.status !== 401 && result.error.status !== 403 && result.error.name !== "AuthSessionMissingError") throw new PeopleCloudError(mayHaveCommitted ? "indeterminate" : "unavailable", "로그인 상태를 확인하지 못했습니다. 입력은 유지했습니다.", mayHaveCommitted);
   this.invalidate(); throw new PeopleCloudError("access", "로그인한 계정을 다시 확인해 주세요.", mayHaveCommitted);
  }
  this.actor = c.userId;
 }
 private async context(input: PeopleScope): Promise<Context> {
  if (this.disposed || !input || !peopleUUID(input.userId) || !peopleUUID(input.projectId)) throw new PeopleCloudError("access", "로그인과 프로젝트 참여를 먼저 확인해 주세요.");
  const scope = { userId: input.userId.toLowerCase(), projectId: input.projectId.toLowerCase() };
  if (!same(this.selected, scope)) { this.invalidate(); this.selected = scope; }
  const c = { ...scope, generation: this.generation }; await this.verify(c); return c;
 }
 private error(error: unknown, mutation: boolean): never {
  const value = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const code = String(value.code ?? value.status ?? value.statusCode ?? "");
  if (code === "57014") throw new PeopleCloudError(mutation ? "cancelled" : "unavailable", mutation ? "서버가 이번 요청을 취소했습니다. 처리 시간 초과인 대량 명부는 더 작은 파일로 나누어 다시 확인해 주세요." : "명부 조회가 취소됐습니다. 기존 입력과 미확인 저장은 유지했으니 다시 조회해 주세요.");
  if (["42501", "PGRST301", "PGRST302", "PGRST303", "401", "403"].includes(code)) throw new PeopleCloudError("access", "이 프로젝트의 운영담당자 권한을 확인해 주세요.");
  if (["40001", "23505", "409"].includes(code)) throw new PeopleCloudError("conflict", "다른 저장본 또는 명부 연결과 충돌했습니다. 최신 자료와 비교해 다시 저장하세요.");
  if (["22023", "22007", "23514", "23503", "23502"].includes(code)) throw new PeopleCloudError("invalid", "입력값·추가 항목·연결 대상를 확인해 주세요.");
  throw new PeopleCloudError(mutation ? "indeterminate" : "unavailable", mutation ? "저장 결과를 확인하지 못했습니다. 같은 요청으로 결과를 다시 확인해 주세요." : "인물 자료 연결을 확인하지 못했습니다. 조회 실패를 빈 명부으로 표시하지 않습니다.", mutation);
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
 async read(input: PeopleScope): Promise<PeopleSnapshot> {
  const c = await this.context({ ...input });
  const result = await this.rpc(c, "portal_people_read", {});
  try { return parsePeopleSnapshot(result, c.projectId); }
  catch { throw new PeopleCloudError("unavailable", "인물 자료 응답의 형식을 확인하지 못했습니다. 기존 입력은 유지했습니다."); }
 }
 async execute(input: PeopleScope, requestId: string, inputCommand: PeopleCommand): Promise<PeopleReceipt> {
  let command: PeopleCommand;
  try { if (!peopleUUID(requestId)) throw new PeopleValidationError(); command = parsePeopleCommand(inputCommand); }
  catch (error) { throw new PeopleCloudError("invalid", error instanceof PeopleValidationError ? error.message : "저장할 인물 정보를 확인해 주세요."); }
  const c = await this.context({ ...input });
  const result = await this.rpc(c, "portal_people_command", { p_request_id: requestId.toLowerCase(), p_command: command }, true);
  try { return parsePeopleReceipt(result, command, requestId); }
  catch { throw new PeopleCloudError("indeterminate", "저장 응답을 확인하지 못했습니다. 같은 요청으로 결과를 다시 확인해 주세요.", true); }
 }
}

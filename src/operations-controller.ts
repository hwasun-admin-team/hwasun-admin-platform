import type { OpsCommand, OpsScope, OpsViewState, OpsWorkspacePort } from "./operations-types";
import { opsUUID, OpsValidationError, parseOpsCommand, stableOpsJSON } from "./operations-model";
import { OpsCloudError, type OperationsRepository } from "./operations-repository";

type Pending = { id: string; signature: string; command: OpsCommand };
const same = (a: OpsScope | null, b: OpsScope) => !!a && a.userId === b.userId && a.projectId === b.projectId;
/** Shared transient workspace state. Components keep drafts; only verified reads supply rows. */
export class OperationsController implements OpsWorkspacePort {
 private value: OpsViewState = { phase: "disconnected", snapshot: null, busy: false, message: "로그인과 운영담당자 권한을 확인한 뒤 공동 원장을 이용하세요.", mutationOutcome: "none" };
 private scope: OpsScope | null = null;
 private listeners = new Set<() => void>();
 private generation = 0;
 private pending: Pending | null = null;
 private refreshPromise: Promise<boolean> | null = null;
 constructor(private readonly repository: OperationsRepository | null, private readonly newId: () => string = () => crypto.randomUUID()) {}
 state(): OpsViewState { return structuredClone(this.value); }
 get selectedScope(): OpsScope | null { return this.scope ? { ...this.scope } : null; }
 get hasPendingWork(): boolean { return this.value.busy || this.pending !== null; }
 subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
 private emit() { for (const listener of this.listeners) listener(); }
 private current(scope: OpsScope, token: number) { return token === this.generation && same(this.scope, scope); }
 connect(scope: OpsScope, loadNow = true) {
  if (!opsUUID(scope.userId) || !opsUUID(scope.projectId)) { this.disconnect(); return; }
  const next = { userId: scope.userId.toLowerCase(), projectId: scope.projectId.toLowerCase() };
  if (same(this.scope, next)) { if (loadNow && !this.value.snapshot && !this.value.busy) void this.refresh(); return; }
  this.disconnect(); this.scope = next;
  this.value = { phase: "loading", snapshot: null, busy: false, message: "공동 원장을 확인합니다.", mutationOutcome: "none" }; this.emit();
  if (loadNow) void this.refresh();
 }
 suspend() {
  this.generation++; this.repository?.invalidate(); this.refreshPromise = null;
  this.value = { phase: "loading", snapshot: null, busy: false, message: "계정과 프로젝트 권한을 다시 확인합니다.", mutationOutcome: this.pending ? "uncertain" : "none", ...(this.pending ? { pendingRequestId: this.pending.id } : {}) }; this.emit();
 }
 disconnect() {
  this.generation++; this.repository?.invalidate(); this.scope = null; this.pending = null; this.refreshPromise = null;
  this.value = { phase: "disconnected", snapshot: null, busy: false, message: "로그인과 운영담당자 권한을 확인한 뒤 공동 원장을 이용하세요.", mutationOutcome: "none" }; this.emit();
 }
 private failure(error: unknown, mutation: boolean) {
  if (error instanceof OpsCloudError && error.code === "access") { this.pending = null; this.value = { phase: "denied", snapshot: null, busy: false, message: error.message, mutationOutcome: "access" }; }
  else if (error instanceof OpsCloudError && ["conflict", "invalid"].includes(error.code) || error instanceof OpsValidationError) {
   this.pending = null; this.value.busy = false; this.value.mutationOutcome = error instanceof OpsCloudError && error.code === "conflict" ? "conflict" : "invalid"; delete this.value.pendingRequestId;
   this.value.message = error instanceof Error ? error.message : "입력값을 확인해 주세요.";
  } else {
   const uncertain = mutation && this.pending !== null;
   this.value = { ...this.value, phase: "unavailable", snapshot: null, busy: false, message: error instanceof OpsCloudError ? error.message : uncertain ? "저장 결과를 확인하지 못했습니다. 입력을 유지하고 같은 요청으로 다시 확인하세요." : "공동 원장의 조회를 확인하지 못했습니다. 빈 원장으로 표시하지 않습니다.", mutationOutcome: uncertain ? "uncertain" : this.value.mutationOutcome, ...(uncertain ? { pendingRequestId: this.pending!.id } : {}) };
  }
 }
 refresh(): Promise<boolean> {
  if (this.refreshPromise) return this.refreshPromise;
  if (!this.repository || !this.scope || this.value.busy) return Promise.resolve(false);
  const scope = { ...this.scope }, token = this.generation;
  this.value.busy = true; this.emit();
  const pending = (async () => {
   try { const snapshot = await this.repository!.read(scope); if (!this.current(scope, token)) return false; this.value = { ...this.value, phase: "ready", snapshot, message: this.pending ? "최신 자료를 조회했습니다. 결과 미확인 저장은 같은 요청으로 확인해야 합니다." : "현재 프로젝트의 공동 저장값을 확인했습니다." }; return true; }
   catch (error) { if (this.current(scope, token)) this.failure(error, false); return false; }
   finally { if (this.current(scope, token)) { this.value.busy = false; this.emit(); } }
  })();
  this.refreshPromise = pending; void pending.finally(() => { if (this.refreshPromise === pending) this.refreshPromise = null; }); return pending;
 }
 async execute(input: OpsCommand, requestedId?: string): Promise<boolean> {
  if (!this.repository || !this.scope || this.value.busy) return false;
  let command: OpsCommand, id: string, signature: string;
  try { command = parseOpsCommand(input); signature = stableOpsJSON(command); id = (requestedId ?? this.pending?.id ?? this.newId()).toLowerCase(); if (!opsUUID(id)) throw new OpsValidationError("저장 요청 번호를 확인해 주세요."); }
  catch (error) { if (this.pending) { this.value.message = "이전 저장 결과가 미확인입니다. 같은 요청의 원래 입력으로 먼저 확인하세요."; this.value.mutationOutcome = "uncertain"; this.value.pendingRequestId = this.pending.id; } else this.failure(error, false); this.emit(); return false; }
  if (this.pending && (this.pending.id !== id || this.pending.signature !== signature)) { this.value.message = "이전 저장 결과가 미확인입니다. 입력을 바꾸지 말고 같은 요청으로 먼저 확인하세요."; this.value.mutationOutcome = "uncertain"; this.value.pendingRequestId = this.pending.id; this.emit(); return false; }
  if (!this.pending) this.pending = { id, signature, command };
  const scope = { ...this.scope }, token = this.generation;
  this.value.busy = true; this.value.pendingRequestId = id; this.emit();
  let committed = false;
  try {
   await this.repository.execute(scope, id, command);
   if (!this.current(scope, token)) return false;
   committed = true; this.pending = null; this.value.mutationOutcome = "saved"; delete this.value.pendingRequestId;
   try { const snapshot = await this.repository.read(scope); if (!this.current(scope, token)) return false; this.value = { phase: "ready", snapshot, busy: true, message: "변경한 내용을 공동 원장에 저장했습니다.", mutationOutcome: "saved" }; }
   catch (error) { if (!this.current(scope, token)) return false; this.failure(error, false); if (this.value.phase === "denied") return false; this.value.message = "저장은 서버에서 확인했습니다. 최신 목록 조회는 다시 확인해 주세요."; this.value.mutationOutcome = "saved"; }
   return true;
  } catch (error) { if (this.current(scope, token)) this.failure(error, !committed); return false; }
  finally { if (this.current(scope, token)) { this.value.busy = false; this.emit(); } }
 }
}

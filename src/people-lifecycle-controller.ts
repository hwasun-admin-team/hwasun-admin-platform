import type { LifecycleCommand, LifecyclePort } from "./account-access-types";
import type { OpsScope } from "./operations-types";
type LifecycleState = ReturnType<LifecyclePort["state"]>;
import { accessUUID, AccessValidationError, parseLifecycleCommand, stableAccessJSON } from "./account-access-model";
import { AccountAccessError, type PeopleLifecycleRepository } from "./account-access-repository";

type Pending = { id: string; signature: string; command: LifecycleCommand };
const same = (a: OpsScope | null, b: OpsScope) => !!a && a.userId === b.userId && a.projectId === b.projectId;
/** Private directory state; components retain drafts and only verified reads populate personal rows. */
export class PeopleLifecycleController implements LifecyclePort {
  private value: LifecycleState = { phase: "disconnected", snapshot: null, busy: false, message: "로그인과 현재 프로젝트의 운영 권한을 확인한 뒤 인물 명부를 이용하세요.", mutationOutcome: "none" };
  private scope: OpsScope | null = null;
  private listeners = new Set<() => void>();
  private generation = 0;
  private pending: Pending | null = null;
  private refreshPromise: Promise<boolean> | null = null;
  constructor(private readonly repository: PeopleLifecycleRepository | null, private readonly onSaved?: (scope: OpsScope) => void | Promise<void>, private readonly newId: () => string = () => crypto.randomUUID()) {}
  state(): LifecycleState { return structuredClone(this.value); }
  get selectedScope(): OpsScope | null { return this.scope ? { ...this.scope } : null; }
  get hasPendingWork(): boolean { return this.value.busy || this.pending !== null; }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit() { for (const listener of this.listeners) listener(); }
  private current(scope: OpsScope, token: number) { return token === this.generation && same(this.scope, scope); }
  connect(scope: OpsScope, loadNow = true) {
    if (!accessUUID(scope.userId) || !accessUUID(scope.projectId)) { this.disconnect(); return; }
    const next = { userId: scope.userId.toLowerCase(), projectId: scope.projectId.toLowerCase() };
    if (same(this.scope, next)) { if (loadNow && !this.value.snapshot && !this.value.busy) void this.refresh(); return; }
    this.disconnect(); this.scope = next;
    this.value = { phase: "loading", snapshot: null, busy: false, message: "프로젝트의 명부 삭제·복구 상태를 확인합니다.", mutationOutcome: "none" }; this.emit();
    if (loadNow) void this.refresh();
  }
  suspend() {
    this.generation++; this.repository?.invalidate(); this.refreshPromise = null;
    this.value = { phase: this.scope ? "loading" : "disconnected", snapshot: null, busy: false, message: this.scope ? "계정과 프로젝트 권한을 다시 확인합니다." : "로그인과 프로젝트 참여를 확인해 주세요.", mutationOutcome: this.pending ? "uncertain" : "none", ...(this.pending ? { pendingRequestId: this.pending.id } : {}) }; this.emit();
  }
  disconnect() {
    this.generation++; this.repository?.invalidate(); this.scope = null; this.pending = null; this.refreshPromise = null;
    this.value = { phase: "disconnected", snapshot: null, busy: false, message: "로그인과 현재 프로젝트의 운영 권한을 확인한 뒤 인물 명부를 이용하세요.", mutationOutcome: "none" }; this.emit();
  }
  private failure(error: unknown, mutation: boolean) {
    if (error instanceof AccountAccessError && error.code === "access") {
      this.pending = null; this.value = { phase: "denied", snapshot: null, busy: false, message: error.message, mutationOutcome: "access" };
    } else if (error instanceof AccountAccessError && ["conflict", "invalid", "cancelled"].includes(error.code) || error instanceof AccessValidationError) {
      this.pending = null; this.value.busy = false; this.value.mutationOutcome = error instanceof AccountAccessError && error.code === "conflict" ? "conflict" : "invalid"; delete this.value.pendingRequestId;
      this.value.message = error instanceof Error ? error.message : "명부 삭제·복구 대상과 사유를 확인해 주세요.";
    } else {
      const uncertain = mutation && this.pending !== null;
      this.value = { ...this.value, phase: "unavailable", snapshot: null, busy: false, message: error instanceof AccountAccessError ? error.message : uncertain ? "저장 결과를 확인하지 못했습니다. 입력을 유지하고 같은 요청으로 다시 확인하세요." : "명부 조회를 확인하지 못했습니다. 빈 명부로 표시하지 않습니다.", mutationOutcome: uncertain ? "uncertain" : this.value.mutationOutcome, ...(uncertain ? { pendingRequestId: this.pending!.id } : {}) };
    }
  }
  refresh(): Promise<boolean> {
    if (this.refreshPromise) return this.refreshPromise;
    if (!this.repository || !this.scope || this.value.busy) return Promise.resolve(false);
    const scope = { ...this.scope }, token = this.generation;
    this.value.busy = true; this.emit();
    const pending = (async () => {
      try {
        const snapshot = await this.repository!.read(scope);
        if (!this.current(scope, token)) return false;
        this.value = { ...this.value, phase: "ready", snapshot, message: this.pending ? "명부를 조회했습니다. 결과 미확인 저장은 원래 요청으로 먼저 확인하세요." : "현재 명부의 삭제·복구 상태를 확인했습니다." };
        return true;
      } catch (error) { if (this.current(scope, token)) this.failure(error, false); return false; }
      finally { if (this.current(scope, token)) { this.value.busy = false; this.emit(); } }
    })();
    this.refreshPromise = pending;
    void pending.finally(() => { if (this.refreshPromise === pending) this.refreshPromise = null; });
    return pending;
  }
  async execute(input: LifecycleCommand, requestedId?: string): Promise<boolean> {
    if (!this.repository || !this.scope || this.value.busy) return false;
    let command: LifecycleCommand, id: string, signature: string;
    try {
      command = parseLifecycleCommand(input); signature = stableAccessJSON(command); id = (requestedId ?? this.pending?.id ?? this.newId()).toLowerCase();
      if (!accessUUID(id)) throw new AccessValidationError("저장 요청 번호를 확인해 주세요.");
    } catch (error) {
      if (this.pending) { this.value.message = "이전 저장 결과가 미확인입니다. 입력을 바꾸지 말고 같은 요청으로 먼저 확인하세요."; this.value.mutationOutcome = "uncertain"; this.value.pendingRequestId = this.pending.id; }
      else this.failure(error, false);
      this.emit(); return false;
    }
    if (this.pending && (this.pending.id !== id || this.pending.signature !== signature)) { this.value.message = "이전 저장 결과가 미확인입니다. 원래 입력과 같은 요청으로 먼저 확인하세요."; this.value.mutationOutcome = "uncertain"; this.value.pendingRequestId = this.pending.id; this.emit(); return false; }
    const confirmingPriorRequest = this.pending !== null;
    if (!this.pending) this.pending = { id, signature, command };
    const scope = { ...this.scope }, token = this.generation;
    this.value.busy = true; this.value.pendingRequestId = id; this.emit();
    let committed = false;
    try {
      const receipt = await this.repository.execute(scope, id, command);
      if (!this.current(scope, token)) return false;
      committed = true; this.pending = null; this.value.mutationOutcome = "saved"; delete this.value.pendingRequestId;
      try {
        const snapshot = await this.repository.read(scope);
        if (!this.current(scope, token)) return false;
        const message = command.type === "delete" ? `명부를 삭제하고 배정 ${receipt.endedEnrollments}건을 종료했습니다. 계정 연결 ${receipt.revokedAccounts}건은 해제했습니다.` : "명부를 복구했습니다. 이전 수강배정과 계정 권한은 자동으로 복원하지 않습니다.";
        this.value = { phase: "ready", snapshot, busy: true, message, mutationOutcome: "saved" };
      } catch (error) {
        if (!this.current(scope, token)) return false;
        this.failure(error, false); if (this.value.phase === "denied") return false;
        this.value.message = "저장은 서버에서 확인했습니다. 최신 명부 조회는 다시 확인해 주세요."; this.value.mutationOutcome = "saved";
      }
      if (this.onSaved) {
        try { await this.onSaved({ ...scope }); }
        catch { if (this.current(scope, token)) this.value.message = "명부 삭제·복구 저장은 확인했습니다. 연결 업무의 최신값은 다시 불러와 주세요."; }
      }
      return this.current(scope, token);
    } catch (error) {
      if (this.current(scope, token)) {
        // Cancelling a retry says nothing about an earlier request whose ACK was lost.
        if (confirmingPriorRequest && error instanceof AccountAccessError && error.code === "cancelled") {
          this.failure(new AccountAccessError("indeterminate", "이번 재확인 요청이 취소됐습니다. 이전 저장 결과는 아직 미확인이므로 원래 요청으로 다시 확인해 주세요.", true), true);
        } else this.failure(error, !committed);
      }
      return false;
    }
    finally { if (this.current(scope, token)) { this.value.busy = false; this.emit(); } }
  }
}

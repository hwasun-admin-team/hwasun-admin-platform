import type { OpsScope } from "./operations-types";
import type { OperatorCommand, OperatorPort, OperatorState } from "./operator-access-types";
import { operatorCommandSignature, operatorUUID, OperatorValidationError, parseOperatorCommand, parseOperatorScope } from "./operator-access-model";
import { OperatorAccessError, type OperatorAccessRepository } from "./operator-access-repository";

type Pending = { id: string; command: OperatorCommand; signature: string };
const initial = (): OperatorState => ({ phase: "disconnected", scope: null, snapshot: null, busy: false, message: "전체관리자 계정과 기관을 확인한 뒤 이용할 수 있습니다.", mutationOutcome: "none" });
const same = (a: OpsScope | null, b: OpsScope) => a?.userId === b.userId && a.projectId === b.projectId;

/** Project-bound checked snapshots and exact replay; a role card never grants authority. */
export class OperatorAccessController implements OperatorPort {
  private value = initial();
  private scope: OpsScope | null = null;
  private generation = 0;
  private pending: Pending | null = null;
  private refreshPromise: Promise<boolean> | null = null;
  private readonly listeners = new Set<() => void>();
  constructor(private readonly repository: OperatorAccessRepository | null, private readonly onSaved?: (scope: OpsScope, command: OperatorCommand) => void | Promise<void>, private readonly newId: () => string = () => crypto.randomUUID()) {}
  state(): OperatorState { return structuredClone(this.value); }
  get selectedScope(): OpsScope | null { return this.scope ? { ...this.scope } : null; }
  get hasPendingWork() { return this.value.busy || this.pending !== null; }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit() { for (const listener of this.listeners) listener(); }
  private current(scope: OpsScope, token: number) { return token === this.generation && same(this.scope, scope); }
  connect(input: OpsScope, loadNow = true) {
    let scope: OpsScope;
    try { scope = parseOperatorScope(input); } catch { this.disconnect(); return; }
    if (same(this.scope, scope)) { if (loadNow && !this.value.snapshot && !this.value.busy) void this.refresh(); return; }
    this.disconnect(); this.scope = scope;
    this.value = { ...initial(), phase: "loading", scope, message: "현재 기관의 전체관리자와 임명 대상을 확인합니다." }; this.emit();
    if (loadNow) void this.refresh();
  }
  suspend() {
    this.generation++; this.repository?.invalidate(); this.refreshPromise = null;
    this.value = { ...initial(), phase: this.scope ? "loading" : "disconnected", scope: this.scope ? { ...this.scope } : null, message: "전체관리자 권한을 다시 확인합니다.", mutationOutcome: this.pending ? "uncertain" : "none", ...(this.pending ? { pendingRequestId: this.pending.id } : {}) }; this.emit();
  }
  disconnect() {
    this.generation++; this.repository?.invalidate(); this.scope = null; this.pending = null; this.refreshPromise = null;
    this.value = initial(); this.emit();
  }
  private failure(error: unknown, mutation: boolean) {
    if (error instanceof OperatorAccessError && error.code === "access") {
      this.pending = null; this.value = { ...initial(), scope: this.scope ? { ...this.scope } : null, phase: "denied", message: error.message, mutationOutcome: "access" };
    } else if (!mutation && this.pending && (error instanceof OperatorValidationError || error instanceof OperatorAccessError && ["conflict", "invalid", "cancelled"].includes(error.code))) {
      this.value = { ...this.value, phase: "unavailable", snapshot: null, busy: false, mutationOutcome: "uncertain", pendingRequestId: this.pending.id, message: "최신 상태 조회를 완료하지 못했습니다. 이전 저장은 원래 요청으로 먼저 확인해 주세요." };
    } else if (error instanceof OperatorValidationError || error instanceof OperatorAccessError && ["conflict", "invalid", "cancelled"].includes(error.code)) {
      this.pending = null; this.value = { ...this.value, busy: false, message: error instanceof Error ? error.message : "임명 대상과 입력을 확인해 주세요.", mutationOutcome: error instanceof OperatorAccessError && error.code === "conflict" ? "conflict" : "invalid" }; delete this.value.pendingRequestId;
    } else {
      const uncertain = mutation && this.pending !== null;
      this.value = { ...this.value, phase: "unavailable", snapshot: null, busy: false, message: error instanceof OperatorAccessError ? error.message : uncertain ? "저장 결과를 확인하지 못했습니다. 원래 요청으로 먼저 확인해 주세요." : "전체관리자 조회를 확인하지 못했습니다. 빈 목록으로 표시하지 않습니다.", mutationOutcome: uncertain ? "uncertain" : this.value.mutationOutcome, ...(this.pending ? { pendingRequestId: this.pending.id } : {}) };
    }
  }
  refresh(): Promise<boolean> {
    if (this.refreshPromise) return this.refreshPromise;
    if (!this.repository || !this.scope || this.value.busy) return Promise.resolve(false);
    const scope = { ...this.scope }, token = this.generation;
    this.value = { ...this.value, phase: "loading", snapshot: null, busy: true }; this.emit();
    const work = (async () => {
      try {
        const snapshot = await this.repository!.read(scope);
        if (!this.current(scope, token)) return false;
        this.value = { ...this.value, phase: "ready", snapshot, message: this.pending ? "현재 임명 상태를 확인했습니다. 미확인 저장은 원래 요청으로 재확인해 주세요." : "현재 기관의 전체관리자와 임명 가능 계정을 확인했습니다." };
        return true;
      } catch (error) { if (this.current(scope, token)) this.failure(error, false); return false; }
      finally { if (this.current(scope, token)) { this.value.busy = false; this.emit(); } }
    })();
    this.refreshPromise = work; void work.finally(() => { if (this.refreshPromise === work) this.refreshPromise = null; }); return work;
  }
  private checkCurrentTarget(command: OperatorCommand) {
    const snapshot = this.value.snapshot;
    if (this.value.phase !== "ready" || !snapshot || !this.scope || snapshot.projectId !== this.scope.projectId || !snapshot.operators.some(row => row.userId === this.scope!.userId)) throw new OperatorValidationError("최신 전체관리자 목록을 먼저 확인해 주세요.");
    if (command.type === "appointOperator") {
      const candidate = snapshot.candidates.find(row => row.userId === command.userId);
      if (!candidate || candidate.revision !== command.expectedAccountRevision || candidate.operatorRevision !== command.expectedOperatorRevision) throw new OperatorValidationError("임명 대상의 최신 계정 상태와 버전을 다시 확인해 주세요.");
    } else {
      const operator = snapshot.operators.find(row => row.userId === command.userId);
      if (!operator || operator.revision !== command.expectedRevision) throw new OperatorValidationError("해제 대상의 최신 임명 버전을 다시 확인해 주세요.");
      if (snapshot.operators.length <= 1) throw new OperatorValidationError("마지막 전체관리자는 해제할 수 없습니다.");
    }
  }
  async execute(input: OperatorCommand, requestId?: string): Promise<boolean> {
    if (!this.repository || !this.scope || this.value.busy) return false;
    let command: OperatorCommand, id: string, signature: string;
    try {
      command = parseOperatorCommand(input); id = (requestId ?? this.pending?.id ?? this.newId()).toLowerCase(); if (!operatorUUID(id)) throw new OperatorValidationError(); signature = operatorCommandSignature(command);
      if (!this.pending) this.checkCurrentTarget(command);
    } catch (error) {
      if (this.pending) { this.value.mutationOutcome = "uncertain"; this.value.message = "미확인 임명 요청은 내용을 바꾸지 말고 원래 요청으로 먼저 확인해 주세요."; }
      else this.failure(error, false);
      this.emit(); return false;
    }
    if (this.pending && (this.pending.id !== id || this.pending.signature !== signature)) { this.value.mutationOutcome = "uncertain"; this.value.message = "이전 저장이 미확인입니다. 같은 대상·내용·요청 번호로 먼저 확인해 주세요."; this.emit(); return false; }
    const retrying = this.pending !== null;
    if (!this.pending) this.pending = { id, signature, command: structuredClone(command) };
    const scope = { ...this.scope }, token = this.generation;
    this.value.busy = true; this.value.pendingRequestId = id; this.emit(); let confirmed = false;
    try {
      await this.repository.execute(scope, id, structuredClone(this.pending.command));
      if (!this.current(scope, token)) return false;
      confirmed = true; this.pending = null;
      this.value = { ...this.value, snapshot: null, mutationOutcome: "saved", message: "전체관리자 변경을 서버에서 확인했습니다." }; delete this.value.pendingRequestId;
      try {
        const snapshot = await this.repository.read(scope);
        if (!this.current(scope, token)) return false;
        this.value = { ...this.value, phase: "ready", snapshot, message: "전체관리자 변경을 저장하고 최신 상태를 확인했습니다." };
      } catch (error) {
        if (!this.current(scope, token)) return false;
        this.failure(error, false); this.value.mutationOutcome = "saved";
        if (this.value.phase !== "denied") this.value.message = "변경 저장은 확인했습니다. 최신 전체관리자 목록은 다시 불러와 주세요.";
      }
      // A confirmed self-revocation can deny the follow-up read; root still must reload authority.
      if (this.onSaved) try { await this.onSaved({ ...scope }, structuredClone(command)); }
      catch { if (this.current(scope, token)) this.value.message = "저장은 확인했습니다. 연결된 업무 권한은 다시 불러와 주세요."; }
      return this.current(scope, token);
    } catch (error) {
      if (this.current(scope, token)) this.failure(retrying && error instanceof OperatorAccessError && error.code === "cancelled" ? new OperatorAccessError("indeterminate", "재확인 요청이 취소됐습니다. 이전 저장은 미확인이므로 같은 요청으로 다시 확인해 주세요.", true) : error, !confirmed);
      return false;
    } finally { if (this.current(scope, token)) { this.value.busy = false; this.emit(); } }
  }
}

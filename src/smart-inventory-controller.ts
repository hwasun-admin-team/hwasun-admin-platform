import { dispatchStoragePrefix, firstOutstandingDispatch, forgetDispatch, rememberDispatch, type DispatchRecovery } from "./inventory-dispatch-recovery";
import { opsUUID } from "./operations-model";
import { InventoryValidationError, parseInventoryCommand, stableInventoryJSON, usesStockExpiries } from "./smart-inventory-model";
import { parseInventoryCode, parseInventoryScan } from "./inventory-field-model";
import type { InventoryCodeResolve } from "./inventory-field-types";
import { InventoryCloudError, type InventoryLiveStatus } from "./smart-inventory-repository";
import type { InventoryCommand, InventoryReceipt, InventoryRepository, InventoryResolve, InventoryScope, InventorySnapshot } from "./smart-inventory-types";

export type SmartInventoryState = {
  phase: "disconnected" | "loading" | "ready" | "denied" | "unavailable";
  snapshot: InventorySnapshot | null;
  busy: boolean;
  resolving: boolean;
  message: string;
  mutationOutcome: "none" | "saved" | "conflict" | "invalid" | "uncertain" | "access";
  pendingRequestId: string | null;
  lastReceipt: InventoryReceipt | null;
  dispatchRecovery?: DispatchRecovery;
  recoveryStorageUnavailable?: boolean;
  live: InventoryLiveStatus | "paused";
};
export interface SmartInventoryPort {
  state(): SmartInventoryState;
  subscribe(listener: () => void): () => void;
  connect(scope: InventoryScope, loadNow?: boolean): void;
  suspend(): void;
  disconnect(): void;
  refresh(): Promise<boolean>;
  command(command: InventoryCommand, requestId?: string): Promise<boolean>;
  retry(): Promise<boolean>;
  checkDispatch(): Promise<void>;
  dismissDispatch(requestId: string): void;
  resolve(qr: string, kind?: "item" | "recipient"): Promise<InventoryResolve | null>;
  lookupCode(value: string): Promise<InventoryCodeResolve | null>;
  pause(): void;
  resume(): void;
  readonly hasPendingWork: boolean;
}
type Pending = { id: string; signature: string; command: InventoryCommand };
const same = (left: InventoryScope | null, right: InventoryScope) => !!left && left.userId === right.userId && left.projectId === right.projectId;
const empty = (): SmartInventoryState => ({ phase: "disconnected", snapshot: null, busy: false, resolving: false, message: "로그인과 프로젝트의 물품 업무 권한을 확인해 주세요.", mutationOutcome: "none", pendingRequestId: null, lastReceipt: null, live: "paused" });

/** One scope and one immutable pending mutation; components own their unsaved forms. */
export class SmartInventoryController implements SmartInventoryPort {
  private value = empty();
  private scope: InventoryScope | null = null;
  private generation = 0;
  private dispatchPrefix: string | null = null;
  private listeners = new Set<() => void>();
  private pending: Pending | null = null;
  private refreshPromise: Promise<boolean> | null = null;
  private stopSubscription: (() => void) | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private observing = false;
  private refreshQueued = false;
  private readonly pollInterval: number;
  private readonly onFocus = () => { if (this.active && !this.hidden()) this.invalidateView(); };
  private readonly onVisibility = () => {
    if (!this.active) return;
    if (this.hidden()) { this.stopConnections(); this.value.live = "paused"; this.emit(); }
    else { this.startConnections(); this.invalidateView(); }
  };

  constructor(private readonly repository: InventoryRepository | null, private readonly newId: () => string = () => crypto.randomUUID(), options: { pollIntervalMs?: number } = {}) {
    const interval = options.pollIntervalMs ?? 30000;
    this.pollInterval = Number.isFinite(interval) ? Math.min(300000, Math.max(5000, interval)) : 30000;
  }
  state(): SmartInventoryState { return structuredClone(this.value); }
  get selectedScope(): InventoryScope | null { return this.scope ? { ...this.scope } : null; }
  get hasPendingWork() { return this.value.busy || this.value.resolving || this.pending !== null; }
  pendingCommand(): InventoryCommand | null { return this.pending ? structuredClone(this.pending.command) : null; }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private emit() { for (const listener of this.listeners) listener(); }
  private current(scope: InventoryScope, token: number) { return this.generation === token && same(this.scope, scope); }
  private hidden() { return typeof document !== "undefined" && document.visibilityState === "hidden"; }

  connect(input: InventoryScope, loadNow = true) {
    if (!input || !opsUUID(input.userId) || !opsUUID(input.projectId)) { this.disconnect(); return; }
    const scope = { userId: input.userId.toLowerCase(), projectId: input.projectId.toLowerCase() };
    if (!same(this.scope, scope)) {
      this.disconnect();
      this.scope = scope;
      this.value = { ...empty(), phase: "loading", message: "현재 프로젝트의 물품 원장을 확인합니다." };
      this.emit();
    }
    this.active = loadNow;
    if (loadNow) {
      this.attachListeners();
      if (!this.value.snapshot && !this.value.busy) void this.refresh();
      else this.startConnections();
    } else { this.stopConnections(); this.detachListeners(); this.value.live = "paused"; }
  }
  suspend() {
    this.generation++;
    this.active = false;
    this.detachListeners();
    this.repository?.invalidate();
    this.refreshPromise = null;
    this.refreshQueued = false;
    this.stopConnections();
    this.value = { ...this.value, phase: "loading", snapshot: null, dispatchRecovery: undefined, busy: false, resolving: false, lastReceipt: null, live: "paused", mutationOutcome: this.pending ? "uncertain" : "none", pendingRequestId: this.pending?.id ?? null, message: "현재 계정과 프로젝트 권한을 다시 확인합니다. 미저장 입력은 이 창에 보존합니다." };
    this.emit();
  }
  disconnect() {
    this.generation++;
    this.active = false;
    this.stopConnections();
    this.detachListeners();
    this.repository?.invalidate();
    this.scope = null;
    this.dispatchPrefix = null;
    this.pending = null;
    this.refreshPromise = null;
    this.refreshQueued = false;
    this.value = empty();
    this.emit();
  }
  pause() {
    this.active = false;
    this.stopConnections();
    this.detachListeners();
    this.value.live = "paused";
    this.emit();
  }
  resume() {
    if (!this.scope) return;
    this.active = true;
    this.attachListeners();
    this.startConnections();
    if (!this.value.busy && !this.value.resolving) void this.refresh();
  }
  private attachListeners() {
    if (this.observing) return;
    this.observing = true;
    if (typeof window !== "undefined") {
      window.addEventListener("focus", this.onFocus);
      window.addEventListener("online", this.onFocus);
    }
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
  }
  private detachListeners() {
    if (!this.observing) return;
    this.observing = false;
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", this.onFocus);
      window.removeEventListener("online", this.onFocus);
    }
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
  }
  private stopConnections() {
    this.stopSubscription?.();
    this.stopSubscription = null;
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }
  private startConnections() {
    if (!this.active || !this.scope || !this.repository || this.hidden() || this.value.phase !== "ready") return;
    const scope = { ...this.scope }, token = this.generation;
    if (!this.stopSubscription) {
      this.value.live = this.repository.subscribe ? "connecting" : "polling";
      this.stopSubscription = this.repository.subscribe?.(scope, () => {
        if (this.current(scope, token) && this.active && !this.hidden()) this.invalidateView();
      }, status => {
        if (!this.current(scope, token) || !this.active || this.hidden()) return;
        this.value.live = status;
        this.emit();
      }) ?? (() => {});
    }
    this.schedulePoll();
  }
  private schedulePoll() {
    if (this.pollTimer !== null || !this.active || !this.scope || this.hidden()) return;
    const scope = { ...this.scope }, token = this.generation;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (!this.current(scope, token) || !this.active || this.hidden()) return;
      this.invalidateView();
      this.schedulePoll();
    }, this.pollInterval);
    if (typeof this.pollTimer === "object" && "unref" in this.pollTimer) this.pollTimer.unref();
  }
  private invalidateView() {
    if (!this.scope || !this.active || this.hidden()) return;
    if (this.value.busy || this.value.resolving) { this.refreshQueued = true; return; }
    void this.refresh();
  }
  private drainInvalidation() {
    if (!this.refreshQueued || !this.active || this.value.busy || this.value.resolving || this.hidden()) return;
    this.refreshQueued = false;
    void this.refresh();
  }
  private failure(error: unknown, mutation: boolean) {
    if (error instanceof InventoryCloudError && error.code === "access") {
      this.pending = null;
      this.active = false;
      this.detachListeners();
      this.stopConnections();
      this.value = { ...empty(), phase: "denied", message: error.message, mutationOutcome: "access", live: "unavailable" };
      return;
    }
    if (error instanceof InventoryValidationError || error instanceof InventoryCloudError && ["invalid", "conflict"].includes(error.code)) {
      if (mutation && this.pending?.command.type === "dispatch") forgetDispatch(this.dispatchPrefix, this.pending.id);
      this.pending = null;
      this.value.busy = false;
      this.value.resolving = false;
      this.value.mutationOutcome = error instanceof InventoryCloudError && error.code === "conflict" ? "conflict" : "invalid";
      this.value.pendingRequestId = null;
      this.value.message = error instanceof Error ? error.message : "입력값을 확인하세요.";
      return;
    }
    const uncertain = mutation && this.pending !== null;
    this.value = { ...this.value, phase: "unavailable", snapshot: null, dispatchRecovery: undefined, busy: false, resolving: false, live: "unavailable", mutationOutcome: uncertain ? "uncertain" : this.value.mutationOutcome, pendingRequestId: this.pending?.id ?? null, message: error instanceof InventoryCloudError ? error.message : uncertain ? "저장 결과를 확인하지 못했습니다. 같은 요청으로 먼저 확인하세요." : "물품 자료를 확인하지 못했습니다. 빈 재고로 표시하지 않습니다." };
    this.schedulePoll();
  }

  refresh(): Promise<boolean> {
    if (this.refreshPromise) return this.refreshPromise;
    if (!this.repository || !this.scope || this.value.busy || this.value.resolving) return Promise.resolve(false);
    const scope = { ...this.scope }, token = this.generation;
    this.value.busy = true;
    this.emit();
    let promise!: Promise<boolean>;
    promise = (async () => {
      try {
        const snapshot = await this.repository!.read(scope);
        if (!this.current(scope, token)) return false;
        const allowed = snapshot.permissions.read && snapshot.permissions.write && snapshot.permissions.recipients && !!this.repository?.lookupDispatch;
        const prefix = allowed ? this.dispatchPrefix ?? await dispatchStoragePrefix(scope) : null;
        if (!this.current(scope, token)) return false;
        this.dispatchPrefix = prefix;
        const recoveredId = firstOutstandingDispatch(prefix, this.pending?.id);
        const dispatchRecovery = recoveredId ? this.value.dispatchRecovery?.requestId === recoveredId
          ? this.value.dispatchRecovery : { requestId: recoveredId, status: "pending" as const } : undefined;
        this.value = { ...this.value, phase: "ready", snapshot, dispatchRecovery, message: this.pending ? "최신 원장을 확인했습니다. 결과 미확인 요청은 같은 입력으로 처리 여부를 확인하세요." : "", pendingRequestId: this.pending?.id ?? null };
        this.startConnections();
        return true;
      } catch (error) { if (this.current(scope, token)) this.failure(error, false); return false; }
      finally {
        if (this.current(scope, token)) { this.value.busy = false; this.emit(); }
        if (this.refreshPromise === promise) this.refreshPromise = null;
        this.drainInvalidation();
      }
    })();
    this.refreshPromise = promise;
    return promise;
  }
  async command(input: InventoryCommand, requestedId?: string): Promise<boolean> {
    if (!this.repository || !this.scope || this.value.busy || this.value.resolving) return false;
    let command: InventoryCommand, id: string, signature: string;
    try {
      command = parseInventoryCommand(input);
      id = (requestedId ?? this.pending?.id ?? this.newId()).toLowerCase();
      if (!opsUUID(id)) throw new InventoryValidationError("저장 요청 번호를 확인하세요.");
      signature = stableInventoryJSON(command);
    } catch (error) {
      if (this.pending) { this.value.mutationOutcome = "uncertain"; this.value.message = "이전 저장 결과가 미확인입니다. 같은 요청의 원래 입력으로 먼저 확인하세요."; }
      else this.failure(error instanceof Error ? new InventoryValidationError(error.message) : error, false);
      this.emit();
      return false;
    }
    if (this.pending && (this.pending.id !== id || this.pending.signature !== signature)) {
      this.value.message = "이전 저장 결과가 미확인입니다. 물품·수령인·수량을 바꾸지 말고 같은 요청으로 먼저 확인하세요.";
      this.value.mutationOutcome = "uncertain";
      this.emit(); return false;
    }
    if (!this.pending && (this.value.phase !== "ready" || !this.value.snapshot?.permissions.write || (command.type === "dispatch" || command.type === "issueRecipientQr" || command.type === "revokeRecipientQr") && !this.value.snapshot.permissions.recipients)) {
      this.value.message = "현재 물품 수정·수령인 확인 권한을 확인한 뒤 다시 진행하세요.";
      this.emit(); return false;
    }
    if (!this.pending && command.type === "correctTransactionLine") {
      const snapshot = this.value.snapshot!;
      const transaction = snapshot.transactions.find(row => row.entity === command.entity && row.record.id === command.id);
      if (!snapshot.lineCorrections || !transaction || transaction.voided || transaction.record.revision !== command.expectedRevision) {
        this.value.message = "최신 원장에서 정정할 입출고 전표를 다시 선택하세요.";
        this.emit(); return false;
      }
      if (transaction.entity === "movement" && command.entity === "movement" &&
          (transaction.record.data.kind === "adjust" ? command.learnerId !== transaction.record.data.learnerId : !command.learnerId || command.quantity < 1)) {
        this.value.message = "기존 이동 구분에 맞는 수량과 수령인을 확인하세요.";
        this.emit(); return false;
      }
      if (transaction.entity === "movement" && command.entity === "movement" && !snapshot.permissions.recipients &&
          (transaction.record.data.kind !== "adjust" || transaction.record.data.learnerId !== null || command.learnerId !== null)) {
        this.value.message = "이 출고·반납 내역을 정정하려면 수령인 조회 권한이 필요합니다.";
        this.emit(); return false;
      }
    }
    if (!this.pending && command.type === "saveReorderIntent" && !this.value.snapshot?.reorderIntents) {
      this.value.message = "추가 주문 의향을 지원하는 물품 원장을 먼저 확인하세요.";
      this.emit(); return false;
    }
    if (!this.pending && usesStockExpiries(command) && !this.value.snapshot?.stockExpiries) {
      this.value.message = "소비기한을 지원하는 물품 원장을 먼저 확인하세요.";
      this.emit(); return false;
    }
    if (!this.pending && "expectedInventoryRevision" in command && command.type !== "saveStockExpiry") {
      const snapshot = this.value.snapshot!;
      if (!snapshot.groups || !snapshot.quarterlyAudits || !snapshot.itemRegistrations) {
        this.value.message = "분류·위치 및 분기 실사가 적용된 물품 원장을 먼저 확인하세요.";
        this.emit(); return false;
      }
      if (command.type === "quarterAudit" && (command.method && !snapshot.auditPolicy ||
          snapshot.auditPolicy && command.method !== "scan" && !snapshot.auditPolicy.manualApproval)) {
        this.value.message = "관리자 수동 승인 권한 또는 QR·바코드 검수 연결을 확인하세요.";
        this.emit(); return false;
      }
      if (command.type === "quarterAudit" && !command.reason) {
        const item = snapshot.operations.items.find(row => row.id === command.itemId);
        if (item && item.data.location !== command.location) {
          this.failure(new InventoryValidationError("보관 위치 변경 사유를 입력하세요."), false);
          this.emit(); return false;
        }
      }
    }
    if (command.type === "dispatch" && !this.pending) {
      if (this.value.dispatchRecovery) return false;
      this.value.recoveryStorageUnavailable = !!this.repository.lookupDispatch && !rememberDispatch(this.dispatchPrefix, id);
    }
    this.pending ??= { id, signature, command };
    const scope = { ...this.scope }, token = this.generation;
    this.value.busy = true;
    this.value.lastReceipt = null;
    this.value.pendingRequestId = id;
    this.emit();
    let committed = false;
    try {
      const receipt = await this.repository.command(scope, id, this.pending.command);
      if (!this.current(scope, token)) return false;
      committed = true;
      if (command.type === "dispatch") { forgetDispatch(this.dispatchPrefix, id); this.value.recoveryStorageUnavailable = false; }
      this.pending = null;
      this.value.pendingRequestId = null;
      this.value.lastReceipt = receipt;
      this.value.mutationOutcome = "saved";
      try {
        const snapshot = await this.repository.read(scope);
        if (!this.current(scope, token)) return false;
        this.value = { ...this.value, phase: "ready", snapshot, message: "처리 결과를 서버와 최신 원장에서 확인했습니다." };
        this.startConnections();
      } catch (error) {
        if (!this.current(scope, token)) return false;
        this.failure(error, false);
        if (this.value.phase === "denied") return false;
        this.value.mutationOutcome = "saved";
        this.value.message = "서버 저장은 확인했습니다. 최신 목록은 다시 조회해 주세요.";
      }
      return true;
    } catch (error) { if (this.current(scope, token)) this.failure(error, !committed); return false; }
    finally { if (this.current(scope, token)) { this.value.busy = false; this.emit(); } this.drainInvalidation(); }
  }
  retry(): Promise<boolean> { return this.pending ? this.command(this.pending.command, this.pending.id) : Promise.resolve(false); }
  async checkDispatch() {
    const recovery = this.value.dispatchRecovery;
    const permissions = this.value.snapshot?.permissions;
    if (!this.repository?.lookupDispatch || !this.scope || !recovery || this.value.busy || this.value.resolving ||
      !permissions?.read || !permissions.write || !permissions.recipients) return;
    const scope = { ...this.scope }, token = this.generation;
    this.value.busy = true;
    this.emit();
    try {
      const result = await this.repository.lookupDispatch(scope, recovery.requestId);
      if (!this.current(scope, token)) return;
      if (result.movementId) {
        const snapshot = await this.repository.read(scope);
        if (!this.current(scope, token)) return;
        this.value.snapshot = snapshot;
        this.value.dispatchRecovery = snapshot.permissions.read && snapshot.permissions.write && snapshot.permissions.recipients
          ? { requestId: recovery.requestId, movementId: result.movementId, status: "found" } : undefined;
      } else this.value.dispatchRecovery = { requestId: recovery.requestId, status: "missing" };
    } catch (error) {
      if (!this.current(scope, token)) return;
      if (error instanceof InventoryCloudError && error.code === "access") this.failure(error, false);
      else this.value.dispatchRecovery = { requestId: recovery.requestId, status: "unavailable" };
    } finally {
      if (this.current(scope, token)) { this.value.busy = false; this.emit(); this.drainInvalidation(); }
    }
  }
  dismissDispatch(requestId: string) {
    const recovery = this.value.dispatchRecovery;
    if (recovery?.requestId !== requestId || this.value.busy || this.value.resolving ||
      !this.value.snapshot?.permissions.recipients || !this.value.snapshot.permissions.read || !this.value.snapshot.permissions.write ||
      (recovery.status !== "found" && recovery.status !== "missing")) return;
    forgetDispatch(this.dispatchPrefix, requestId);
    const next = firstOutstandingDispatch(this.dispatchPrefix, this.pending?.id);
    this.value.dispatchRecovery = next ? { requestId: next, status: "pending" } : undefined;
    this.emit();
  }
  async resolve(value: string, expectedKind?: "item" | "recipient"): Promise<InventoryResolve | null> {
    if (!this.repository || !this.scope || this.value.busy || this.value.resolving || this.pending) return null;
    let qr;
    try { qr = parseInventoryScan(value, this.scope.projectId, expectedKind); }
    catch (error) { this.value.message = error instanceof Error ? error.message : "QR을 다시 확인하세요."; this.emit(); return null; }
    if ("code" in qr) {
      const result = await this.lookupCode(value);
      if (!result || result.kind === "unregistered") return null;
      const { code: _code, ...item } = result;
      return item;
    }
    if (this.value.phase !== "ready" || !this.value.snapshot || qr.kind === "recipient" && !this.value.snapshot.permissions.recipients) {
      this.value.message = "현재 물품·수령인 열람 권한을 확인한 뒤 QR을 다시 스캔하세요."; this.emit(); return null;
    }
    const scope = { ...this.scope }, token = this.generation;
    this.value.resolving = true;
    this.emit();
    try {
      const result = await this.repository.resolve(scope, qr.kind, qr.value);
      if (!this.current(scope, token)) return null;
      this.value.message = qr.kind === "item" ? "물품과 현재 재고를 확인했습니다." : "현재 유효한 수령인 QR을 확인했습니다.";
      return result;
    } catch (error) { if (this.current(scope, token)) this.failure(error, false); return null; }
    finally { if (this.current(scope, token)) { this.value.resolving = false; this.emit(); } this.drainInvalidation(); }
  }
  async lookupCode(value: string): Promise<InventoryCodeResolve | null> {
    if (!this.repository || !this.scope || this.value.busy || this.value.resolving || this.pending) return null;
    let code: string;
    try { parseInventoryScan(value, this.scope.projectId, "item"); code = parseInventoryCode(value); }
    catch (error) { this.value.message = error instanceof Error ? error.message : "물품 코드를 다시 확인하세요."; this.emit(); return null; }
    if (this.value.phase !== "ready" || !this.value.snapshot) { this.value.message = "현재 물품 열람 권한을 확인한 뒤 다시 스캔하세요."; this.emit(); return null; }
    if (!this.repository.lookupCode) { this.value.message = "코드 조회 기능을 적용한 뒤 다시 진행하세요."; this.emit(); return null; }
    const scope = { ...this.scope }, token = this.generation;
    this.value.resolving = true; this.emit();
    try {
      const result = await this.repository.lookupCode(scope, code);
      if (!this.current(scope, token)) return null;
      this.value.message = result.kind === "unregistered" ? "미등록 코드입니다. 물품명·구분·수량을 검수한 뒤 입고를 확정하세요." : "코드와 현재 물품 재고를 확인했습니다.";
      return result;
    } catch (error) { if (this.current(scope, token)) this.failure(error, false); return null; }
    finally { if (this.current(scope, token)) { this.value.resolving = false; this.emit(); } this.drainInvalidation(); }
  }
}

export { SmartInventoryController as InventoryController };

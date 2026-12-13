import type { AccessCommand, AccessEntry, AccessPort, AccessState } from "./account-access-types";
import { accessUUID, AccessValidationError, parseAccessCommand, stableAccessJSON } from "./account-access-model";
import { AccountAccessError, type AccountAccessRepository } from "./account-access-repository";

type Pending = { id: string; projectId: string | null; signature: string; command: AccessCommand };
type View = { kind: "admin" | "programs"; projectId: string };
const initial = (): AccessState => ({ phase: "disconnected", actorId: null, entry: null, admin: null, programs: null, busy: false, message: "로그인 후 본인 계정 연결 상태를 확인할 수 있습니다.", mutationOutcome: "none" });
/** Identity-scoped entry remains available before institution membership or instructor approval. */
export class AccountAccessController implements AccessPort {
  private value: AccessState = initial();
  private actor: string | null = null;
  private project: string | null = null;
  private view: View | null = null;
  private generation = 0;
  private pending: Pending | null = null;
  private verifiedScopes = new Map<string, string>();
  private refreshPromise: Promise<boolean> | null = null;
  private readonly listeners = new Set<() => void>();
  constructor(private readonly repository: AccountAccessRepository | null, private readonly onSaved?: (actorId: string, projectId: string | null) => void | Promise<void>, private readonly newId: () => string = () => crypto.randomUUID()) {}
  state(): AccessState { return structuredClone(this.value); }
  get selectedActor() { return this.actor; }
  get selectedProject() { return this.project; }
  get hasPendingWork() { return this.value.busy || this.pending !== null; }
  /** Only the viewer's entry is being fetched. Pending writes, including
   * uncertain retries across a refresh, must continue to warn on exit. */
  get refreshingEntryOnly() {
    return this.value.busy && !!this.refreshPromise && !this.pending && !this.value.pendingRequestId && !this.view && !this.project;
  }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit() { for (const listener of this.listeners) listener(); }
  private current(actor: string, token: number) { return actor === this.actor && token === this.generation; }
  connectActor(actorId: string, loadNow = true) {
    if (!accessUUID(actorId)) { this.disconnect(); return; }
    const actor = actorId.toLowerCase();
    if (actor === this.actor) { if (loadNow && !this.value.entry && !this.value.busy) void this.refresh(); return; }
    this.disconnect(); this.actor = actor;
    this.value = { ...initial(), phase: "loading", actorId: actor, message: "본인 계정 연결과 업무 권한을 확인합니다." }; this.emit();
    if (loadNow) void this.refresh();
  }
  selectProject(projectId: string | null) {
    if (projectId !== null && !accessUUID(projectId)) { this.disconnect(); return; }
    const project = projectId?.toLowerCase() ?? null;
    if (project === this.project) return;
    this.generation++; this.repository?.invalidate(); this.project = project; this.view = null; this.pending = null; this.refreshPromise = null;
    this.value = { ...this.value, admin: null, programs: null, busy: false, mutationOutcome: "none" }; delete this.value.pendingRequestId; this.emit();
  }
  suspend() {
    this.generation++; this.repository?.invalidate(); this.refreshPromise = null;
    this.value = { ...initial(), phase: this.actor ? "loading" : "disconnected", actorId: this.actor, message: this.actor ? "계정 연결과 현재 업무 권한을 다시 확인합니다." : initial().message, mutationOutcome: this.pending ? "uncertain" : "none", ...(this.pending ? { pendingRequestId: this.pending.id } : {}) }; this.emit();
  }
  disconnect() {
    this.generation++; this.repository?.invalidate(); this.actor = null; this.project = null; this.view = null; this.pending = null; this.verifiedScopes.clear(); this.refreshPromise = null;
    this.value = initial(); this.emit();
  }
  private failure(error: unknown, mutation: boolean) {
    if (error instanceof AccountAccessError && error.code === "access") {
      this.pending = null; this.verifiedScopes.clear(); this.value = { ...initial(), phase: "denied", actorId: this.actor, message: error.message, mutationOutcome: "access" };
    } else if (error instanceof AccountAccessError && ["conflict", "invalid", "cancelled"].includes(error.code) || error instanceof AccessValidationError) {
      this.pending = null; this.value = { ...this.value, busy: false, mutationOutcome: error instanceof AccountAccessError && error.code === "conflict" ? "conflict" : "invalid", message: error instanceof Error ? error.message : "입력과 연결 대상을 확인해 주세요." }; delete this.value.pendingRequestId;
    } else {
      const uncertain = mutation && this.pending !== null;
      this.value = { ...this.value, phase: "unavailable", entry: null, admin: null, programs: null, busy: false, message: error instanceof AccountAccessError ? error.message : uncertain ? "저장 결과를 확인하지 못했습니다. 같은 요청으로 먼저 확인하세요." : "연결 상태 조회를 확인하지 못했습니다. 빈 상태로 표시하지 않습니다.", mutationOutcome: uncertain ? "uncertain" : this.value.mutationOutcome, ...(this.pending ? { pendingRequestId: this.pending.id } : {}) };
    }
  }
  private scopeSignature(entry: AccessEntry, projectId: string) { const project = entry.projects.find(p => p.id === projectId); return project ? stableAccessJSON({ mode: project.mode, permissions: project.permissions, instructorId: project.instructorId, canManage: project.canManage }) : null; }
  private acceptEntry(entry: AccessEntry, previous: AccessEntry | null) {
    if (this.pending?.projectId) {
      const prior = previous ? this.scopeSignature(previous, this.pending.projectId) : this.verifiedScopes.get(this.pending.projectId), next = this.scopeSignature(entry, this.pending.projectId);
      if (next === null || prior !== undefined && prior !== next) { this.pending = null; this.value.mutationOutcome = "none"; delete this.value.pendingRequestId; }
    }
    this.verifiedScopes = new Map(entry.projects.map(project => [project.id, this.scopeSignature(entry, project.id)!]));
    this.value.entry = entry;
  }
  private async readCurrentView(actor: string, token: number) {
    const view = this.view, entry = this.value.entry;
    if (!view || !entry) return;
    const project = entry.projects.find(p => p.id === view.projectId);
    if (!project || view.kind === "admin" && !project.canManage || view.kind === "programs" && project.mode !== "instructor") {
      this.view = null; this.value.admin = null; this.value.programs = null;
      this.value.message = "현재 계정에 허용된 업무 범위를 다시 확인해 주세요.";
      return;
    }
    const scope = { userId: actor, projectId: view.projectId };
    const result = view.kind === "admin" ? await this.repository!.readAdmin(scope) : await this.repository!.readPrograms(scope);
    if (!this.current(actor, token) || this.view?.kind !== view.kind || this.view.projectId !== view.projectId) return;
    if (view.kind === "admin") this.value.admin = result as NonNullable<AccessState["admin"]>;
    else this.value.programs = result as NonNullable<AccessState["programs"]>;
  }
  refresh(): Promise<boolean> {
    if (this.refreshPromise) return this.refreshPromise;
    if (!this.repository || !this.actor || this.value.busy) return Promise.resolve(false);
    const actor = this.actor, token = this.generation, previous = this.value.entry;
    this.value = { ...this.value, busy: true, admin: null, programs: null }; this.emit();
    const pending = (async () => {
      try {
        const entry = await this.repository!.readEntry(actor);
        if (!this.current(actor, token)) return false;
        this.acceptEntry(entry, previous); this.value.phase = "ready"; this.value.message = this.pending ? "계정 연결을 확인했습니다. 미확인 저장은 원래 요청으로 먼저 확인하세요." : "본인 계정 연결과 현재 업무 권한을 확인했습니다.";
        await this.readCurrentView(actor, token);
        return this.current(actor, token);
      } catch (error) { if (this.current(actor, token)) this.failure(error, false); return false; }
      finally { if (this.current(actor, token)) { this.value.busy = false; this.emit(); } }
    })();
    this.refreshPromise = pending; void pending.finally(() => { if (this.refreshPromise === pending) this.refreshPromise = null; }); return pending;
  }
  private loadView(kind: View["kind"], projectId: string): Promise<boolean> {
    if (!this.repository || !this.actor || !accessUUID(projectId)) return Promise.resolve(false);
    const project = projectId.toLowerCase();
    if (this.view?.kind === kind && this.view.projectId === project) {
      if (this.refreshPromise) return this.refreshPromise;
      if (this.value.phase === "ready" && (kind === "admin" ? this.value.admin : this.value.programs)) return Promise.resolve(true);
      return this.refresh();
    }
    if (this.value.busy && !this.refreshPromise) return Promise.resolve(false);
    this.generation++; this.repository.invalidate(); this.refreshPromise = null;
    if (this.project !== project) { this.pending = null; this.value.mutationOutcome = "none"; delete this.value.pendingRequestId; }
    this.project = project; this.view = { kind, projectId: project };
    this.value = { ...this.value, admin: null, programs: null, busy: false };
    return this.refresh();
  }
  loadAdmin(projectId: string) { return this.loadView("admin", projectId); }
  loadPrograms(projectId: string) { return this.loadView("programs", projectId); }
  async execute(input: AccessCommand, projectId: string | null, requestId?: string): Promise<boolean> {
    if (!this.repository || !this.actor || this.value.busy) return false;
    let command: AccessCommand, project: string | null, id: string, signature: string;
    try {
      command = parseAccessCommand(input); if (projectId !== null && !accessUUID(projectId)) throw new AccessValidationError(); project = projectId?.toLowerCase() ?? null;
      if (!["requestLink", "requestSignup", "cancelRequest"].includes(command.type) && project === null) throw new AccessValidationError("관리할 프로젝트를 선택해 주세요.");
      id = (requestId ?? this.pending?.id ?? this.newId()).toLowerCase(); if (!accessUUID(id)) throw new AccessValidationError(); signature = stableAccessJSON({ projectId: project, command });
    } catch (error) { if (this.pending) { this.value.message = "이전 저장이 미확인입니다. 원래 요청으로 먼저 확인하세요."; this.value.mutationOutcome = "uncertain"; } else this.failure(error, false); this.emit(); return false; }
    if (this.pending && (this.pending.id !== id || this.pending.signature !== signature)) { this.value.message = "이전 저장 결과가 미확인입니다. 입력·프로젝트를 바꾸지 말고 같은 요청으로 먼저 확인하세요."; this.value.mutationOutcome = "uncertain"; this.emit(); return false; }
    const confirmingPrior = this.pending !== null;
    if (!this.pending) this.pending = { id, projectId: project, signature, command };
    const actor = this.actor, token = this.generation;
    this.value.busy = true; this.value.pendingRequestId = id; this.emit(); let committed = false;
    try {
      await this.repository.execute(actor, project, id, command);
      if (!this.current(actor, token)) return false;
      committed = true; this.pending = null; this.value.mutationOutcome = "saved"; delete this.value.pendingRequestId;
      try {
        const previous = this.value.entry, entry = await this.repository.readEntry(actor);
        if (!this.current(actor, token)) return false;
        this.acceptEntry(entry, previous); this.value = { ...this.value, phase: "ready", admin: null, programs: null, message: "계정 연결·권한을 저장하고 현재 상태를 확인했습니다." };
        await this.readCurrentView(actor, token);
      } catch (error) {
        if (!this.current(actor, token)) return false;
        this.failure(error, false); if (this.value.phase === "denied") return false;
        this.value.mutationOutcome = "saved"; this.value.message = "저장은 서버에서 확인했습니다. 최신 연결 상태는 다시 조회해 주세요.";
      }
      if (this.onSaved) try { await this.onSaved(actor, project); } catch { if (this.current(actor, token)) this.value.message = "계정 저장은 확인했습니다. 연결된 업무 화면은 다시 불러와 주세요."; }
      return this.current(actor, token);
    } catch (error) {
      if (this.current(actor, token)) this.failure(confirmingPrior && error instanceof AccountAccessError && error.code === "cancelled" ? new AccountAccessError("indeterminate", "재확인 요청이 취소됐습니다. 이전 저장은 아직 미확인이므로 같은 요청으로 다시 확인하세요.", true) : error, !committed);
      return false;
    } finally { if (this.current(actor, token)) { this.value.busy = false; this.emit(); } }
  }
}
export { AccountAccessController as AccessController };

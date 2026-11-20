import { accessUUID } from "./account-access-model";
import { AccountAccessError } from "./account-access-repository";
import type { OpsScope } from "./operations-types";
import { inheritedRolePages, parseRolePageCommand } from "./role-page-access-model";
import type { RolePageAccessRepository } from "./role-page-access-repository";
import type { RolePageAccessCommand, RolePageAccessPort, RolePageAccessState, RolePageAccessSnapshot } from "./role-page-access-types";

const initial = (): RolePageAccessState => ({ phase: "disconnected", scope: null, snapshot: null, busy: false, mutationOutcome: "none", message: "" });
type Pending = { command: RolePageAccessCommand; id: string };
export class RolePageAccessController implements RolePageAccessPort {
  private value = initial();
  private generation = 0;
  private minimumRevision = 0;
  private reading: Promise<boolean> | null = null;
  private pending: Pending | null = null;
  private listeners = new Set<() => void>();
  constructor(private readonly repository: RolePageAccessRepository | null, private readonly newId: () => string = () => crypto.randomUUID()) {}
  state() { return structuredClone(this.value); }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit() { for (const listener of this.listeners) listener(); }
  disconnect() {
    this.generation++; this.minimumRevision = 0; this.reading = null; this.pending = null; this.repository?.invalidate();
    this.value = initial(); this.emit();
  }
  connect(scope: OpsScope): Promise<boolean> {
    if (!scope || !accessUUID(scope.userId) || !accessUUID(scope.projectId)) { this.disconnect(); return Promise.resolve(false); }
    const userId = scope.userId.toLowerCase(), projectId = scope.projectId.toLowerCase();
    if (this.value.scope?.userId !== userId || this.value.scope.projectId !== projectId) {
      this.disconnect();
      this.value.scope = { userId, projectId };
    } else if (this.value.phase === "ready") return Promise.resolve(true);
    return this.refresh();
  }
  private reportReadError(error: unknown) {
    const denied = error instanceof AccountAccessError && error.code === "access";
    if (denied) { this.pending = null; delete this.value.pendingRequestId; this.value.mutationOutcome = "access"; }
    this.value.phase = denied ? "denied" : "unavailable";
    this.value.snapshot = null;
    this.value.message = denied ? "현재 기관의 페이지 권한이 해제되었습니다." : "페이지 권한을 확인하지 못했습니다. 다시 조회해 주세요.";
  }
  private accept(snapshot: RolePageAccessSnapshot) {
    if (snapshot.revision < this.minimumRevision) throw new AccountAccessError("unavailable", "이전에 확인한 설정보다 오래된 응답입니다.");
    this.minimumRevision = snapshot.revision;
    this.value.phase = "ready"; this.value.snapshot = snapshot;
    if (!snapshot.canManage && this.pending) {
      this.pending = null; delete this.value.pendingRequestId; this.value.mutationOutcome = "access";
    }
  }
  refresh(): Promise<boolean> {
    if (this.reading) return this.reading;
    const { scope, busy } = this.value, repository = this.repository;
    if (!scope || !repository || busy) return Promise.resolve(false);
    const token = this.generation;
    this.value.phase = "loading"; this.value.snapshot = null; this.value.busy = true; this.emit();
    const read = (async () => {
      try {
        const fresh = await repository.read(scope);
        if (token !== this.generation) return false;
        this.accept(fresh);
        this.value.message = this.pending ? "미확인 저장은 같은 요청으로 다시 확인하세요." : "";
        return true;
      } catch (error) {
        if (token === this.generation) this.reportReadError(error);
        return false;
      } finally {
        if (token === this.generation) { this.reading = null; this.value.busy = false; this.emit(); }
      }
    })();
    this.reading = read;
    return read;
  }
  retry() { return this.pending ? this.save(this.pending.command, this.pending.id) : Promise.resolve(false); }
  async save(raw: RolePageAccessCommand, requestId?: string): Promise<boolean> {
    const { scope, snapshot, busy } = this.value, repository = this.repository;
    if (!scope || busy || !repository) return false;
    const prior = this.pending;
    let command: RolePageAccessCommand, id: string;
    try {
      command = parseRolePageCommand(raw);
      id = requestId ?? prior?.id ?? this.newId();
      if (!accessUUID(id)) throw new Error();
      id = id.toLowerCase();
      if (prior && (prior.id !== id || JSON.stringify(prior.command) !== JSON.stringify(command))) throw new Error();
      if (!prior) {
        if (!snapshot?.canManage || this.value.phase !== "ready") return false;
        if (command.expectedRevision !== snapshot.revision) throw new AccountAccessError("conflict", "페이지 설정이 변경되었습니다. 다시 조회해 주세요.");
        if (command.type !== "saveRolePages") {
          const userId = command.userId, person = snapshot.assignments?.find(row => row.userId === userId);
          if (!person || !(command.type === "assignPageRole" ? person.canAssign : person.canCustomize) || person.accountRevision !== command.expectedAccountRevision) throw new AccountAccessError("conflict", "대상 계정의 현재 역할과 권한을 다시 조회해 주세요.");
          if (command.type === "savePersonPages" && person.operatorVersion !== command.expectedOperatorVersion) {
            throw new AccountAccessError("conflict", "운영자 권한이 변경되었습니다. 다시 조회해 주세요.");
          }
          if (command.type === "savePersonPages") {
            const policy = snapshot.roles?.find(row => row.role === person.role);
            if (!policy) throw new AccountAccessError("conflict", "대상 계정의 역할 설정을 다시 조회해 주세요.");
            if (command.extraPages.some(page => policy.blockedPages.includes(page))) {
              throw new AccountAccessError("invalid", "역할에서 차단한 페이지는 개인에게 추가할 수 없습니다.");
            }
            const inherited = inheritedRolePages(person, policy);
            if (command.extraPages.some(page => inherited.has(page))) {
              throw new AccountAccessError("invalid", "이미 기본으로 표시되는 페이지입니다.");
            }
          }
        }
      }
    } catch (error) {
      this.value.mutationOutcome = prior ? "uncertain" : error instanceof AccountAccessError && error.code === "conflict" ? "conflict" : "invalid";
      this.value.message = prior ? "미확인 저장은 원래 요청으로 다시 확인해 주세요." : error instanceof AccountAccessError ? error.message : "저장할 역할과 페이지를 확인해 주세요.";
      this.emit(); return false;
    }
    const token = this.generation;
    this.pending = { id, command }; this.value.pendingRequestId = id;
    this.value.busy = true; this.emit();
    let acknowledged = false;
    try {
      const receipt = await repository.save(scope, id, command);
      if (token !== this.generation) return false;
      this.minimumRevision = Math.max(receipt.revision, this.minimumRevision);
      acknowledged = true; this.pending = null; delete this.value.pendingRequestId;
      this.value.mutationOutcome = "saved";
      const fresh = await repository.read(scope);
      if (token !== this.generation) return false;
      this.accept(fresh);
      this.value.message = command.type === "savePersonPages" ? "개인 추가 권한을 저장했습니다." : "저장한 역할과 페이지 설정을 확인했습니다.";
      return true;
    } catch (error) {
      if (token !== this.generation) return false;
      if (acknowledged) { this.reportReadError(error); return false; }
      const code = error instanceof AccountAccessError ? error.code : "indeterminate";
      if (code === "indeterminate" || code === "cancelled" && prior) {
        this.value.mutationOutcome = "uncertain"; this.value.phase = "unavailable"; this.value.snapshot = null;
        this.value.message = "저장 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요.";
      } else {
        this.pending = null; delete this.value.pendingRequestId;
        if (code === "access" || code === "unavailable") {
          this.value.mutationOutcome = "none";
          this.reportReadError(error);
        } else {
          this.value.mutationOutcome = code === "conflict" ? "conflict" : "invalid";
          this.value.message = error instanceof AccountAccessError ? error.message : "저장 내용을 확인해 주세요.";
          if (code === "conflict") { this.value.phase = "unavailable"; this.value.snapshot = null; }
        }
      }
      return false;
    } finally {
      if (token === this.generation) { this.value.busy = false; this.emit(); }
    }
  }
}

import { validateDutyPlan, type DutyPlan } from "./staff-duty-model";

export const DUTY_STORAGE_KEY = "hwasun.staff-duty-plan.v1";
const MAX_BYTES = 2 * 1024 * 1024;
const changedMessage = "다른 창에서 업무분장표를 변경했습니다. 현재 편집본을 파일로 내보낸 뒤 최신 저장본을 다시 확인해 주세요.";

export type DutySavedPlan = { revision: string; plan: DutyPlan };
export type DutyStorageScope = { userId: string; projectId: string };
export type DutyStorageLocks = { request<T>(name: string, action: () => T | Promise<T>): Promise<T> };
type BrowserStorage = Pick<Storage, "getItem" | "setItem">;

/** Only the caller's verified identity may supply this scope. */
export function dutyStorageKey(scope: DutyStorageScope): string {
  for (const value of [scope?.userId, scope?.projectId]) {
    if (typeof value !== "string" || !value || value.trim() !== value || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) {
      throw new Error("확인된 계정과 기관을 연결한 뒤 브라우저에 저장해 주세요.");
    }
  }
  return `${DUTY_STORAGE_KEY}:${encodeURIComponent(scope.projectId)}:${encodeURIComponent(scope.userId)}`;
}

function bounded(value: string): void {
  if (value.length > MAX_BYTES || new TextEncoder().encode(value).byteLength > MAX_BYTES) {
    throw new Error("업무분장 저장 파일은 2MB까지 사용할 수 있습니다. 기존 저장값은 덮어쓰지 않습니다.");
  }
}

/**
 * Browser-local planning storage; it does not write to the institution's DB.
 * Browser persistence uses saveExclusive: its read/check/write takes place inside
 * the same scoped Web Lock. Storage events still notify editors about new bases.
 */
export class DutyPlanStorage {
  readonly key: string;
  private readonly scope: DutyStorageScope;
  constructor(private readonly storage: BrowserStorage, scope: DutyStorageScope, private readonly locks?: DutyStorageLocks | null) {
    this.key = dutyStorageKey(scope);
    this.scope = { userId: scope.userId, projectId: scope.projectId };
  }

  /** No unlocked persistence fallback: unsupported browsers can export a file. */
  async saveExclusive(plan: DutyPlan, expectedRevision: string | null, stillCurrent: () => boolean = () => true): Promise<DutySavedPlan> {
    const checked = validateDutyPlan(plan);
    const locks = this.locks === undefined && typeof navigator !== "undefined" && navigator.locks
      ? { request: <T>(name: string, action: () => T | Promise<T>) => navigator.locks.request(name, () => action()) }
      : this.locks;
    if (!locks) throw new Error("이 브라우저는 안전한 여러 창 저장을 지원하지 않습니다. 편집본을 파일로 내보내 주세요.");
    if (!stillCurrent()) throw new Error("계정 또는 기관 연결이 변경됐습니다. 저장 상태를 다시 확인해 주세요.");
    return locks.request(this.key, () => {
      if (!stillCurrent()) throw new Error("계정 또는 기관 연결이 변경됐습니다. 저장 상태를 다시 확인해 주세요.");
      return this.save(checked, expectedRevision);
    });
  }

  read(): DutySavedPlan | null {
    let raw: string | null;
    try { raw = this.storage.getItem(this.key); }
    catch { throw new Error("이 브라우저의 업무분장 저장값을 읽을 수 없습니다. 저장소 사용 설정을 확인하고 편집본을 파일로 보관해 주세요."); }
    if (raw === null) return null;
    bounded(raw);
    let data: unknown;
    try { data = JSON.parse(raw); }
    catch { throw new Error("저장된 업무분장 파일의 형식을 읽지 못했습니다. 기존 자료를 덮어쓰지 않습니다."); }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("저장된 업무분장 파일의 형식을 확인해 주세요. 기존 자료를 덮어쓰지 않습니다.");
    }
    const envelope = data as Record<string, unknown>;
    if (envelope.storageVersion !== 2 || envelope.userId !== this.scope.userId || envelope.projectId !== this.scope.projectId || typeof envelope.revision !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(envelope.revision)) {
      throw new Error("지원하는 업무분장 저장 형식이 아닙니다. 기존 자료를 덮어쓰지 않습니다.");
    }
    let plan: DutyPlan;
    try { plan = validateDutyPlan(envelope.plan); }
    catch { throw new Error("저장된 업무분장표의 직책·업무·출처를 확인하지 못했습니다. 기존 자료를 덮어쓰지 않습니다."); }
    return { revision: envelope.revision, plan };
  }

  /** Synchronous core for in-memory tests; browser UI must call saveExclusive. */
  save(plan: DutyPlan, expectedRevision: string | null): DutySavedPlan {
    const checked = validateDutyPlan(plan);
    const current = this.read();
    if ((current?.revision ?? null) !== expectedRevision) throw new Error(changedMessage);
    const revision = crypto.randomUUID();
    const raw = JSON.stringify({ storageVersion: 2, ...this.scope, revision, plan: checked });
    bounded(raw);
    try { this.storage.setItem(this.key, raw); }
    catch { throw new Error("브라우저에 저장하지 못했습니다. 현재 편집본은 닫지 말고 파일로 내보내 주세요."); }
    let receipt: DutySavedPlan | null;
    try { receipt = this.read(); }
    catch { throw new Error("저장 결과를 다시 확인하지 못했습니다. 편집본을 파일로 내보낸 뒤 저장 상태를 확인해 주세요."); }
    if (!receipt || receipt.revision !== revision) throw new Error(changedMessage);
    return receipt;
  }
}

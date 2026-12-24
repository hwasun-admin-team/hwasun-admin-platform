import type { SupabaseClient } from "@supabase/supabase-js";
import type { FoundationBundleId } from "./foundation-catalog";
import { inspectFoundationFile } from "./foundation-file-import";

export const foundationBucket = "hwasun-foundation";
export const foundationMaxBytes = 20 * 1024 * 1024;
export type FoundationScope = { userId: string; projectId: string };
export type FoundationMetadata = {
  bundleId: FoundationBundleId; programId?: string; title: string;
  documentKind: "blankForm" | "guideline" | "schedule" | "ledger" | "evidence" | "personalRecord" | "signedCopy";
  revisionDate?: string; appliesFrom?: string; appliesTo?: string; referenceLocation?: string; reviewNote?: string;
  visibility: "operators" | "teaching"; academicYear?: number; semester?: 1 | 2;
};
export type FoundationItem = {
  id: string; projectId: string; filename: string; mime: string; size: number; revision: number;
  originalVersionId: string; currentVersionId: string; metadata: FoundationMetadata;
  reviewState: "draft" | "submitted" | "approved"; submittedBy: string | null; approvedBy: string | null; approvedRevision: number | null;
  createdBy: string; createdAt: string; updatedAt: string;
};
export type FoundationVersion = {
  id: string; itemId: string; version: number; filename: string; mime: string; size: number; sha256: string; path: string;
  metadata: FoundationMetadata; createdBy: string; createdAt: string;
};
export type FoundationOperator = { userId: string; canApprove: boolean; grantedBy: string; createdAt: string };
export type FoundationSnapshot = { role: "operator" | "teacher"; canApprove: boolean; items: FoundationItem[]; operators: FoundationOperator[] };
export type FoundationCloudErrorCode = "access" | "conflict" | "unavailable" | "indeterminate" | "contract";
export class FoundationCloudError extends Error {
  constructor(readonly code: FoundationCloudErrorCode, message: string, readonly mayHaveCommitted = false, readonly reason?: "not_initialized" | "denied") { super(message); this.name = "FoundationCloudError"; }
}
const uu = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): v is string => typeof v === "string" && uu.test(v);
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const stamp = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));
const safeText = (v: unknown, max: number, required = false): v is string => typeof v === "string" && v.length <= max && !/[\u0000-\u001f]/.test(v) && (!required || !!v.trim());
const bundles = new Set(["programs", "learners", "attendance", "contracts", "payments", "settlement", "operations"]);
const kinds = new Set(["blankForm", "guideline", "schedule", "ledger", "evidence", "personalRecord", "signedCopy"]);
const mimeByExt: Readonly<Record<string, string>> = { hwp: "application/x-hwp", hwpx: "application/vnd.hancom.hwpx", pdf: "application/pdf", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xls: "application/vnd.ms-excel", csv: "text/csv", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", heic: "image/heic" };
function fail(message = "자료 보관 응답의 형식을 확인하지 못했습니다. 원본과 미저장 내용을 유지해 주세요."): never { throw new FoundationCloudError("contract", message); }
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!obj(value) || Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k))) fail();
  return value;
}
function filenameMime(filename: unknown): string {
  if (!safeText(filename, 200, true) || /[\\/]/.test(filename)) return fail("파일 이름을 확인해 주세요.");
  const mime = mimeByExt[filename.split(".").at(-1)?.toLowerCase() || ""];
  return mime || fail("지원하는 문서·표·사진 형식을 선택해 주세요.");
}
const validDate = (v: string) => !v || /^\d{4}-\d\d-\d\d$/.test(v) && v >= "1900-01-01" && v <= "2200-12-31" && Number.isFinite(Date.parse(v + "T00:00:00Z")) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
export function parseFoundationMetadata(value: unknown): FoundationMetadata {
  if (!obj(value)) fail();
  const allowed = ["bundleId", "programId", "title", "documentKind", "revisionDate", "appliesFrom", "appliesTo", "referenceLocation", "reviewNote", "visibility", "academicYear", "semester"];
  if (Object.keys(value).some(k => !allowed.includes(k)) || !bundles.has(String(value.bundleId)) || !kinds.has(String(value.documentKind)) || !safeText(value.title, 300, true) || !["operators", "teaching"].includes(String(value.visibility))) fail("자료 묶음·종류·제목·접근 범위를 확인해 주세요.");
  for (const key of ["programId", "revisionDate", "appliesFrom", "appliesTo", "referenceLocation", "reviewNote"]) {
    if (Object.hasOwn(value, key) && !(key === "reviewNote" ? typeof value[key] === "string" && (value[key] as string).length <= 1000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value[key] as string) : safeText(value[key], key === "programId" ? 160 : key === "referenceLocation" ? 1000 : 300))) fail();
  }
  for (const key of ["revisionDate", "appliesFrom", "appliesTo"]) if (typeof value[key] === "string" && !validDate(value[key] as string)) fail("발행일과 적용 기간을 확인해 주세요.");
  if (value.appliesFrom && value.appliesTo && String(value.appliesFrom) > String(value.appliesTo)) fail("적용 시작일은 종료일보다 늦을 수 없습니다.");
  if (Object.hasOwn(value, "academicYear") && !integer(value.academicYear, 1900, 2200) || Object.hasOwn(value, "semester") && ![1, 2].includes(value.semester as number)) fail();
  if (value.visibility === "teaching" && (!["programs", "learners", "attendance"].includes(String(value.bundleId)) || !safeText(value.programId, 160, true))) fail("담당 교사 공유에는 교육 자료와 연결 프로그램을 확인해야 합니다.");
  // Reconstruct only approved fields; no claimed approval, actor or authority travels in metadata.
  return Object.fromEntries(allowed.filter(k => Object.hasOwn(value, k)).map(k => [k, value[k]])) as FoundationMetadata;
}
export function parseFoundationItem(value: unknown): FoundationItem {
  const v = exact(value, ["id", "projectId", "filename", "mime", "size", "revision", "originalVersionId", "currentVersionId", "metadata", "reviewState", "submittedBy", "approvedBy", "approvedRevision", "createdBy", "createdAt", "updatedAt"]);
  if (![v.id, v.projectId, v.originalVersionId, v.currentVersionId, v.createdBy].every(uuid) || filenameMime(v.filename) !== v.mime || !integer(v.size, 1, foundationMaxBytes) || !integer(v.revision, 1, 1000) || !["draft", "submitted", "approved"].includes(String(v.reviewState)) || ![v.submittedBy, v.approvedBy].every(a => a === null || uuid(a)) || !(v.approvedRevision === null || integer(v.approvedRevision, 1, 1000)) || !stamp(v.createdAt) || !stamp(v.updatedAt)) fail();
  if (v.reviewState === "draft" && (v.submittedBy !== null || v.approvedBy !== null || v.approvedRevision !== null) || v.reviewState === "submitted" && (!uuid(v.submittedBy) || v.approvedBy !== null || v.approvedRevision !== null) || v.reviewState === "approved" && (!uuid(v.submittedBy) || !uuid(v.approvedBy) || v.approvedRevision !== v.revision)) fail();
  return { ...v, metadata: parseFoundationMetadata(v.metadata) } as FoundationItem;
}
export function parseFoundationVersion(value: unknown): FoundationVersion {
  const v = exact(value, ["id", "itemId", "version", "filename", "mime", "size", "sha256", "path", "metadata", "createdBy", "createdAt"]);
  if (![v.id, v.itemId, v.createdBy].every(uuid) || !integer(v.version, 1, 1000) || filenameMime(v.filename) !== v.mime || !integer(v.size, 1, foundationMaxBytes) || typeof v.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(v.sha256) || typeof v.path !== "string" || !stamp(v.createdAt)) fail();
  const segments = v.path.split("/");
  if (segments.length !== 4 || !segments.every(uuid) || segments[1] !== v.createdBy || segments[2] !== v.itemId || segments[3] !== v.id) fail();
  return { ...v, metadata: parseFoundationMetadata(v.metadata) } as FoundationVersion;
}
function parseOperator(value: unknown): FoundationOperator {
  const v = exact(value, ["userId", "canApprove", "grantedBy", "createdAt"]);
  if (!uuid(v.userId) || !uuid(v.grantedBy) || typeof v.canApprove !== "boolean" || !stamp(v.createdAt)) fail();
  return v as FoundationOperator;
}
type Context = FoundationScope & { generation: number };
type ReadResult = FoundationSnapshot & { versions: FoundationVersion[] };
type Pending = { operationId: string; itemId: string; expectedRevision: number; signature: string; uploaded: boolean };
const hash = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer))).map(v => v.toString(16).padStart(2, "0")).join("");

/** Authenticated private originals/revisions. No signed or public file URLs are created. */
export class SupabaseFoundationRepository {
  private generation = 0;
  private disposed = false;
  private pending = new Map<string, Pending>();
  private observedActor: string | null = null;
  private readonly unsubscribe: () => void;
  constructor(private readonly client: SupabaseClient, private readonly newId: () => string = () => crypto.randomUUID()) {
    const { data } = client.auth.onAuthStateChange((event, session) => {
      const next = session?.user.id?.toLowerCase() ?? "";
      if (event === "SIGNED_OUT" || this.observedActor !== null && this.observedActor !== next) this.invalidate();
      this.observedActor = next;
    });
    this.unsubscribe = () => data.subscription.unsubscribe();
  }
  invalidate() { this.generation++; this.pending.clear(); }
  dispose() { if (!this.disposed) { this.invalidate(); this.disposed = true; this.unsubscribe(); } }
  private current(c: Context, mayHaveCommitted = false) {
    if (this.disposed || c.generation !== this.generation || this.observedActor !== null && c.userId !== this.observedActor) throw new FoundationCloudError("access", "계정·프로젝트가 바뀌어 자료 요청을 중단했습니다.", mayHaveCommitted, "denied");
  }
  private error(error: unknown, mayHaveCommitted = false): never {
    const code = obj(error) ? String(error.code ?? error.statusCode ?? error.status ?? "") : "";
    if (code === "P0002") throw new FoundationCloudError("access", "이 프로젝트의 보호 자료실을 먼저 시작해 주세요.", false, "not_initialized");
    if (["42501", "PGRST301", "PGRST302", "PGRST303", "401", "403"].includes(code)) throw new FoundationCloudError("access", "자료에 접근할 계정·프로젝트·담당 범위를 확인해 주세요.", mayHaveCommitted, "denied");
    if (["40001", "23505", "409"].includes(code)) throw new FoundationCloudError("conflict", "다른 저장본이 먼저 반영됐습니다. 최신 자료를 확인하고 새 개정본으로 저장해 주세요.");
    if (["22023", "22007", "23514"].includes(code)) throw new FoundationCloudError("contract", "자료의 형식·기간·연결 항목을 확인해 주세요.");
    throw new FoundationCloudError(mayHaveCommitted ? "indeterminate" : "unavailable", mayHaveCommitted ? "저장 결과를 확인하지 못했습니다. 원본을 유지하고 같은 요청으로 다시 확인해 주세요." : "자료실 연결을 확인하지 못했습니다. 원본을 유지하고 다시 시도해 주세요.", mayHaveCommitted);
  }
  private async context(scope: FoundationScope, previous?: Context): Promise<Context> {
    if (!scope || !uuid(scope.userId) || !uuid(scope.projectId) || this.disposed) throw new FoundationCloudError("access", "로그인과 프로젝트를 먼저 확인해 주세요.", false, "denied");
    const c = previous ?? { userId: scope.userId.toLowerCase(), projectId: scope.projectId.toLowerCase(), generation: this.generation };
    this.current(c);
    let result;
    try { result = await this.client.auth.getUser(); } catch { this.error(null); }
    this.current(c);
    if (result.error || result.data.user?.id.toLowerCase() !== c.userId) {
      if (result.error && result.error.status !== 401 && result.error.status !== 403 && result.error.name !== "AuthSessionMissingError") this.error(null);
      this.invalidate(); throw new FoundationCloudError("access", "로그인한 계정이 바뀌었습니다. 자료실을 다시 열어 주세요.", false, "denied");
    }
    return c;
  }
  private async rpc(c: Context, name: "portal_foundation_read" | "portal_foundation_command", args: Record<string, unknown>, mayHaveCommitted = false): Promise<unknown> {
    this.current(c);
    let result;
    try { result = await this.client.rpc(name, { p_project_id: c.projectId, p_expected_actor_id: c.userId, ...args }); }
    catch { this.current(c, mayHaveCommitted); this.error(null, mayHaveCommitted); }
    this.current(c, mayHaveCommitted);
    if (result.error) this.error(result.error, mayHaveCommitted);
    return result.data;
  }
  private async read(c: Context, itemId: string | null = null): Promise<ReadResult> {
    const value = exact(await this.rpc(c, "portal_foundation_read", { p_item_id: itemId }), ["contractVersion", "projectId", "role", "canApprove", "items", "versions", "operators"]);
    if (value.contractVersion !== "foundation-library-1" || value.projectId !== c.projectId || !["operator", "teacher"].includes(String(value.role)) || typeof value.canApprove !== "boolean" || !Array.isArray(value.items) || !Array.isArray(value.versions) || !Array.isArray(value.operators)) fail();
    const items = value.items.map(parseFoundationItem), versions = value.versions.map(parseFoundationVersion), operators = value.operators.map(parseOperator);
    if (new Set(items.map(i => i.id)).size !== items.length || items.some(i => i.projectId !== c.projectId || itemId !== null && i.id !== itemId) || new Set(versions.map(v => v.id)).size !== versions.length || versions.some(v => v.path.split("/")[0] !== c.projectId || v.itemId !== itemId) || new Set(operators.map(o => o.userId)).size !== operators.length || value.role === "teacher" && (value.canApprove || operators.length)) fail();
    if (itemId !== null && (items.length !== 1 || !versions.some(v => v.id === items[0].currentVersionId && v.version === items[0].revision))) fail();
    return { role: value.role as "operator" | "teacher", canApprove: value.canApprove, items, versions, operators };
  }
  async list(scope: FoundationScope): Promise<FoundationSnapshot> { const c = await this.context({ ...scope }); const { versions: _versions, ...snapshot } = await this.read(c); return snapshot; }
  async bootstrap(scope: FoundationScope): Promise<FoundationSnapshot> {
    const c = await this.context({ ...scope });
    const result = exact(await this.command(c, { type: "bootstrap" }), ["operator", "canApprove"]);
    if (result.operator !== true || typeof result.canApprove !== "boolean") fail();
    const { versions: _versions, ...snapshot } = await this.read(c); return snapshot;
  }
  async listOperators(scope: FoundationScope): Promise<FoundationOperator[]> { const snapshot = await this.list(scope); if (snapshot.role !== "operator") throw new FoundationCloudError("access", "운영자 권한을 확인해 주세요.", false, "denied"); return snapshot.operators; }
  private command(c: Context, command: Record<string, unknown>, requestId: string = this.newId(), mayHaveCommitted = false) {
    if (!uuid(requestId)) fail();
    return this.rpc(c, "portal_foundation_command", { p_request_id: requestId, p_command: command }, mayHaveCommitted);
  }
  async grantOperator(scope: FoundationScope, userId: string, canApprove = false): Promise<void> {
    if (!uuid(userId) || typeof canApprove !== "boolean") fail();
    const c = await this.context({ ...scope }); const result = exact(await this.command(c, { type: "grantOperator", userId, canApprove }), ["granted"]); if (result.granted !== true) fail();
  }
  async assignTeacher(scope: FoundationScope, userId: string, programId: string): Promise<void> {
    if (!uuid(userId) || !safeText(programId, 160, true)) fail();
    const c = await this.context({ ...scope }); const result = exact(await this.command(c, { type: "assignTeacher", userId, programId }), ["assigned"]); if (result.assigned !== true) fail();
  }
  async history(scope: FoundationScope, itemId: string): Promise<FoundationVersion[]> { if (!uuid(itemId)) fail(); const c = await this.context({ ...scope }); return (await this.read(c, itemId)).versions; }
  async download(scope: FoundationScope, itemId: string, versionId?: string,
    requireVersion?: (item: FoundationItem, version: FoundationVersion, role: FoundationSnapshot["role"]) => boolean,
  ): Promise<{ item: FoundationItem; version: FoundationVersion; bytes: Uint8Array }> {
    if (!uuid(itemId) || versionId !== undefined && !uuid(versionId)) fail();
    const c = await this.context({ ...scope }), snapshot = await this.read(c, itemId), item = snapshot.items[0], version = snapshot.versions.find(v => v.id === (versionId ?? item.currentVersionId));
    if (!version) throw new FoundationCloudError("access", "열람 가능한 자료 버전을 확인해 주세요.", false, "denied");
    // Additional use-specific checks can only reject a file. Preserve every
    // membership, storage and hash check for original and revision downloads.
    if (requireVersion && !requireVersion(structuredClone(item), structuredClone(version), snapshot.role))
      throw new FoundationCloudError("conflict", "자료의 승인 상태와 버전을 다시 확인해 주세요.");
    await this.context(c, c);
    let result;
    try { result = await this.client.storage.from(foundationBucket).download(version.path); } catch { this.error(null); }
    this.current(c);
    if (result.error || !result.data) this.error(result.error);
    if (result.data.size !== version.size) fail("저장된 원본 크기를 확인하지 못했습니다.");
    const bytes = new Uint8Array(await result.data.arrayBuffer()); this.current(c);
    if (bytes.byteLength !== version.size || await hash(bytes) !== version.sha256 || inspectFoundationFile(version.filename, bytes).mime !== version.mime) fail("저장된 원본의 무결성을 확인하지 못했습니다.");
    await this.context(c, c);
    const fresh = await this.read(c, itemId);
    const checked = fresh.versions.find(v => v.id === version.id && v.path === version.path && v.sha256 === version.sha256);
    if (!checked) throw new FoundationCloudError("access", "자료 접근 범위가 바뀌었습니다. 보관함을 다시 확인해 주세요.", false, "denied");
    if (requireVersion && !requireVersion(structuredClone(fresh.items[0]), structuredClone(checked), fresh.role))
      throw new FoundationCloudError("conflict", "자료의 승인 상태와 버전을 다시 확인해 주세요.");
    return { item, version, bytes };
  }
  private async review(scope: FoundationScope, itemId: string, expectedRevision: number, type: "submit" | "approve") {
    if (!uuid(itemId) || !integer(expectedRevision, 1, 1000)) fail();
    const c = await this.context({ ...scope });
    const raw = await this.command(c, { type, itemId, expectedRevision }, this.newId(), true);
    let item: FoundationItem;
    try { item = parseFoundationItem(raw); } catch { throw new FoundationCloudError("indeterminate", "확인·승인 결과를 확인하지 못했습니다. 같은 자료 버전을 다시 조회해 주세요.", true); }
    if (item.projectId !== c.projectId || item.id !== itemId || item.revision !== expectedRevision || item.reviewState !== (type === "submit" ? "submitted" : "approved")) fail();
    return item;
  }
  submit(scope: FoundationScope, itemId: string, expectedRevision: number): Promise<FoundationItem> { return this.review(scope, itemId, expectedRevision, "submit"); }
  approve(scope: FoundationScope, itemId: string, expectedRevision: number): Promise<FoundationItem> { return this.review(scope, itemId, expectedRevision, "approve"); }
  uploadNew(scope: FoundationScope, file: File, metadata: FoundationMetadata, operationId?: string, newItemId?: string): Promise<FoundationItem> {
    return this.write(scope, null, 0, file, metadata, operationId, newItemId);
  }
  uploadRevision(scope: FoundationScope, itemId: string, expectedRevision: number, file: File, metadata: FoundationMetadata, operationId?: string): Promise<FoundationItem> { if (!uuid(itemId) || !integer(expectedRevision, 1, 999)) fail(); return this.write(scope, itemId, expectedRevision, file, metadata, operationId); }
  private async write(scope: FoundationScope, existingId: string | null, expectedRevision: number, file: File, metadataInput: FoundationMetadata, operationId?: string, newItemId?: string): Promise<FoundationItem> {
    const metadata = parseFoundationMetadata(metadataInput), mime = filenameMime(file.name);
    if (!integer(file.size, 1, foundationMaxBytes) || operationId !== undefined && !uuid(operationId) || newItemId !== undefined && !uuid(newItemId)) fail();
    const c = await this.context({ ...scope }), bytes = new Uint8Array(await file.arrayBuffer()); this.current(c);
    if (bytes.byteLength !== file.size || inspectFoundationFile(file.name, bytes).mime !== mime) fail("확장자와 실제 자료 형식이 일치하는지 확인해 주세요.");
    const sha256 = await hash(bytes); this.current(c);
    const itemId = existingId ?? newItemId;
    const signature = JSON.stringify({ filename: file.name, size: file.size, sha256, mime, metadata, itemId, expectedRevision });
    const key = `${c.userId}:${c.projectId}:${operationId ?? signature}`;
    let pending = this.pending.get(key);
    if (pending && pending.signature !== signature) throw new FoundationCloudError("conflict", "같은 요청 번호에 다른 자료를 사용할 수 없습니다.");
    if (!pending) { if (this.pending.size >= 100) throw new FoundationCloudError("unavailable", "보류 중인 저장 요청을 먼저 확인해 주세요."); const requestId = operationId ?? this.newId(); pending = { operationId: requestId, itemId: itemId ?? requestId, expectedRevision, signature, uploaded: false }; this.pending.set(key, pending); }
    if (!uuid(pending.operationId) || !uuid(pending.itemId)) fail();
    const path = `${c.projectId}/${c.userId}/${pending.itemId}/${pending.operationId}`;
    const prepared = exact(await this.command(c, { type: "prepare", itemId: pending.itemId, expectedRevision, filename: file.name, mime, size: bytes.byteLength, sha256, metadata }, pending.operationId), ["uploadId", "path", "committed"]);
    if (prepared.uploadId !== pending.operationId || prepared.path !== path || typeof prepared.committed !== "boolean") fail();
    if (!prepared.committed && !pending.uploaded) {
      await this.context(c, c);
      let uploaded;
      try { uploaded = await this.client.storage.from(foundationBucket).upload(path, new Blob([new Uint8Array(bytes).buffer], { type: mime }), { contentType: mime, upsert: false, cacheControl: "0" }); }
      catch { this.current(c); this.error(null); }
      this.current(c);
      if (uploaded.error) {
        // A lost upload response may leave the immutable object. Accept only exact bytes
        // at the reserved path; never upsert or delete a potentially committed version.
        const previous = await this.client.storage.from(foundationBucket).download(path); this.current(c);
        if (previous.error || !previous.data || previous.data.size !== bytes.byteLength || await hash(new Uint8Array(await previous.data.arrayBuffer())) !== sha256) this.error(uploaded.error);
      }
      pending.uploaded = true;
    }
    await this.context(c, c);
    const raw = await this.command(c, { type: "commit" }, pending.operationId, true);
    let item: FoundationItem;
    try { item = parseFoundationItem(raw); }
    catch { throw new FoundationCloudError("indeterminate", "저장 응답을 확인하지 못했습니다. 같은 요청을 다시 확인하거나 보관함을 새로고침해 주세요.", true); }
    this.current(c, true);
    if (item.projectId !== c.projectId || item.id !== pending.itemId || item.revision !== expectedRevision + 1 || item.currentVersionId !== pending.operationId || item.filename !== file.name || item.mime !== mime || item.size !== bytes.byteLength || JSON.stringify(item.metadata) !== JSON.stringify(metadata) || expectedRevision === 0 && item.originalVersionId !== pending.operationId) throw new FoundationCloudError("indeterminate", "저장 버전 확인이 필요합니다. 원본을 유지하고 보관함에서 확인해 주세요.", true);
    this.pending.delete(key); return item;
  }
}

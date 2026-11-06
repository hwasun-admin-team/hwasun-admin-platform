import type { SupabaseClient } from "@supabase/supabase-js";

export const documentBucket = "hwasun-documents";
export const documentMaxBytes = 20 * 1024 * 1024;
export type DocumentScope = { userId: string; projectId: string };
export type DocumentRecord = {
  id: string; projectId: string; filename: string; mime: string; size: number; revision: number;
  originalVersionId: string; currentVersionId: string; createdAt: string; updatedAt: string; createdBy: string;
};
export type DocumentVersion = {
  id: string; documentId: string; version: number; filename: string; mime: string; size: number;
  sha256: string; path: string; createdAt: string; createdBy: string;
};
export interface DocumentCloudRepository {
  list(scope: DocumentScope): Promise<DocumentRecord[]>;
  upload(scope: DocumentScope, file: File): Promise<DocumentRecord>;
  load(scope: DocumentScope, documentId: string, versionId?: string): Promise<{ document: DocumentRecord; version: DocumentVersion; bytes: Uint8Array }>;
  save(scope: DocumentScope, documentId: string, expectedRevision: number, bytes: Uint8Array, filename: string, mime: string): Promise<DocumentRecord>;
  history(scope: DocumentScope, documentId: string): Promise<DocumentVersion[]>;
  invalidate(): void;
  dispose(): void;
}
export type DocumentCloudErrorCode = "access" | "conflict" | "unavailable" | "indeterminate" | "contract";
export class DocumentCloudError extends Error {
  constructor(readonly code: DocumentCloudErrorCode, message: string, readonly mayHaveCommitted = false) {
    super(message); this.name = "DocumentCloudError";
  }
}
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): v is string => typeof v === "string" && uuidPattern.test(v);
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const positive = (v: unknown, max: number): v is number => Number.isInteger(v) && Number(v) > 0 && Number(v) <= max;
const stamp = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));
function fail(message = "문서 저장 형식을 확인하지 못했습니다. 원본과 미저장 내용을 보관해 주세요."): never { throw new DocumentCloudError("contract", message); }
export function documentMime(filename: string): string {
  if (!filename.trim() || filename.length > 200 || /[\\/\u0000-\u001f]/.test(filename)) return fail("파일 이름은 200자 이내이며 경로 문자를 포함할 수 없습니다.");
  const ext = filename.split(".").at(-1)?.toLowerCase();
  if (ext === "hwpx") return "application/vnd.hancom.hwpx";
  if (ext === "hwp") return "application/x-hwp";
  if (ext === "pdf") return "application/pdf";
  return fail("HWP, HWPX 또는 PDF 문서를 선택해 주세요.");
}
function metadata(v: Record<string, unknown>) {
  if (typeof v.filename !== "string" || !positive(v.size, documentMaxBytes) || documentMime(v.filename) !== v.mime) fail();
}
export function parseDocumentRecord(v: unknown): DocumentRecord {
  if (!obj(v) || Object.keys(v).length !== 11 || !uuid(v.id) || !uuid(v.projectId) || !uuid(v.originalVersionId) || !uuid(v.currentVersionId) || !uuid(v.createdBy) || !positive(v.revision, 1000) || !stamp(v.createdAt) || !stamp(v.updatedAt)) fail();
  metadata(v);
  return structuredClone(v) as unknown as DocumentRecord;
}
function parseVersion(v: unknown, projectId: string): DocumentVersion {
  if (!obj(v) || Object.keys(v).length !== 10 || !uuid(v.id) || !uuid(v.documentId) || !uuid(v.createdBy) || !positive(v.version, 1000) || !stamp(v.createdAt) || typeof v.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(v.sha256) || v.path !== `${projectId}/${v.createdBy}/${v.documentId}/${v.id}`) fail();
  metadata(v);
  return structuredClone(v) as unknown as DocumentVersion;
}
type Snapshot = { documents: DocumentRecord[]; versions: DocumentVersion[] };
function parseSnapshot(v: unknown, projectId: string): Snapshot {
  if (!obj(v) || Object.keys(v).length !== 5 || v.contractVersion !== "document-library-1" || v.projectId !== projectId || !["coordinator", "developer", "reviewer"].includes(String(v.role)) || !Array.isArray(v.documents) || !Array.isArray(v.versions)) fail();
  const documents = v.documents.map(parseDocumentRecord), versions = v.versions.map(x => parseVersion(x, projectId));
  if (documents.some(d => d.projectId !== projectId) || new Set(documents.map(d => d.id)).size !== documents.length || new Set(versions.map(v => v.id)).size !== versions.length || versions.some(v => !documents.some(d => d.id === v.documentId && v.version <= d.revision))) fail();
  return { documents, versions };
}
async function hash(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}
function validateBytes(bytes: Uint8Array, mime: string) {
  if (!positive(bytes.byteLength, documentMaxBytes)) fail("문서 크기는 0바이트보다 크고 20MB 이하여야 합니다.");
  const starts = (...values: number[]) => values.every((n, i) => bytes[i] === n);
  if (mime === "application/pdf" && !new TextDecoder("latin1").decode(bytes.slice(0, 1024)).includes("%PDF-")) fail("PDF 파일의 내용을 확인해 주세요.");
  if (mime === "application/vnd.hancom.hwpx" && !starts(0x50, 0x4b, 0x03, 0x04)) fail("HWPX ZIP 문서의 내용을 확인해 주세요.");
  if (mime === "application/x-hwp" && !starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) fail("HWP 문서의 내용을 확인해 주세요.");
}
type Context = DocumentScope & { generation: number };
export class SupabaseDocumentCloudRepository implements DocumentCloudRepository {
  private generation = 0;
  private disposed = false;
  private observedActor: string | null = null;
  private readonly unsubscribe: () => void;
  constructor(private readonly client: SupabaseClient, private readonly newId: () => string = () => crypto.randomUUID()) {
    const { data } = client.auth.onAuthStateChange((event, session) => {
      const next = session?.user.id?.toLowerCase() ?? "";
      if (event === "SIGNED_OUT" || (this.observedActor !== null && this.observedActor !== next)) this.invalidate();
      this.observedActor = next;
    });
    this.unsubscribe = () => data.subscription.unsubscribe();
  }
  invalidate() { this.generation++; }
  dispose() { if (!this.disposed) { this.disposed = true; this.invalidate(); this.unsubscribe(); } }
  private current(c: Context, mayHaveCommitted = false) {
    if (this.disposed || c.generation !== this.generation || (this.observedActor !== null && c.userId !== this.observedActor))
      throw new DocumentCloudError("access", "계정 또는 프로젝트가 바뀌어 이전 문서 응답을 폐기했습니다.", mayHaveCommitted);
  }
  private async context(scope: DocumentScope, previous?: Context): Promise<Context> {
    if (!scope || !uuid(scope.userId) || !uuid(scope.projectId) || this.disposed) throw new DocumentCloudError("access", "로그인과 프로젝트 참여 권한을 먼저 확인해 주세요.");
    const c = previous ?? { userId: scope.userId.toLowerCase(), projectId: scope.projectId.toLowerCase(), generation: this.generation };
    this.current(c);
    let response;
    try { response = await this.client.auth.getUser(); } catch { this.current(c); throw new DocumentCloudError("unavailable", "로그인 연결을 확인하지 못했습니다. 원본을 보관하고 다시 확인해 주세요."); }
    this.current(c);
    if (response.error || response.data.user?.id.toLowerCase() !== c.userId) {
      if (response.error && response.error.status !== 401 && response.error.status !== 403 && response.error.name !== "AuthSessionMissingError") throw new DocumentCloudError("unavailable", "로그인 연결을 확인하지 못했습니다.");
      this.invalidate(); throw new DocumentCloudError("access", "로그인한 계정이 바뀌었거나 세션이 종료되었습니다.");
    }
    return c;
  }
  private error(error: { code?: string; statusCode?: string | number }, sent = false): never {
    if (["42501", "PGRST301", "PGRST302", "PGRST303", "401", "403"].includes(String(error.code ?? error.statusCode ?? ""))) throw new DocumentCloudError("access", "현재 계정의 문서 접근·저장 권한을 다시 확인해 주세요.", sent);
    if (["40001", "23505", "409"].includes(String(error.code ?? error.statusCode ?? ""))) throw new DocumentCloudError("conflict", "다른 사용자가 먼저 저장했습니다. 최신 문서와 내 수정본을 비교해 주세요.");
    if (error.code === "22023" || error.code === "23514") fail("문서 파일 또는 저장 요청을 확인해 주세요. 원본을 보관합니다.");
    throw new DocumentCloudError(sent ? "indeterminate" : "unavailable", sent ? "저장 결과를 확인하지 못했습니다. 원본과 내 수정본을 유지하고 보관함을 다시 불러와 저장 버전을 확인해 주세요." : "문서를 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요.", sent);
  }
  private async rpc(c: Context, operation: string, args: Record<string, unknown>, sent = false): Promise<unknown> {
    this.current(c, sent);
    let result;
    try { result = await this.client.rpc(operation, { p_project_id: c.projectId, p_expected_actor_id: c.userId, ...args }); }
    catch { this.current(c, sent); throw new DocumentCloudError(sent ? "indeterminate" : "unavailable", sent ? "저장 응답을 확인하지 못했습니다. 수정본을 유지하고 보관함에서 저장 버전을 다시 확인해 주세요." : "문서 연결을 확인하지 못했습니다. 다시 시도해 주세요.", sent); }
    this.current(c, sent);
    if (result.error) this.error(result.error, sent);
    return result.data;
  }
  private async read(c: Context, documentId: string | null): Promise<Snapshot> {
    const data = await this.rpc(c, "portal_document_read", { p_document_id: documentId });
    return parseSnapshot(data, c.projectId);
  }
  async list(scope: DocumentScope): Promise<DocumentRecord[]> {
    const c = await this.context({ ...scope });
    return (await this.read(c, null)).documents;
  }
  async history(scope: DocumentScope, documentId: string): Promise<DocumentVersion[]> {
    if (!uuid(documentId)) fail();
    const c = await this.context({ ...scope });
    return (await this.read(c, documentId)).versions;
  }
  async load(scope: DocumentScope, documentId: string, versionId?: string) {
    if (!uuid(documentId) || (versionId !== undefined && !uuid(versionId))) fail();
    const c = await this.context({ ...scope }), snapshot = await this.read(c, documentId);
    const document = snapshot.documents.find(d => d.id === documentId);
    if (!document) throw new DocumentCloudError("conflict", "문서를 찾지 못했습니다. 보관함을 다시 확인해 주세요.");
    const version = snapshot.versions.find(v => v.id === (versionId ?? document.currentVersionId));
    if (!version || !snapshot.versions.some(v => v.id === document.originalVersionId && v.version === 1)) fail();
    await this.context(c, c);
    let result;
    try { result = await this.client.storage.from(documentBucket).download(version.path); }
    catch { this.current(c); throw new DocumentCloudError("unavailable", "문서 원본을 내려받지 못했습니다. 다시 시도해 주세요."); }
    this.current(c);
    if (result.error) this.error(result.error);
    if (!result.data || result.data.size !== version.size) fail("문서 파일 크기가 저장 기록과 다릅니다. 원본을 확인해 주세요.");
    const bytes = new Uint8Array(await result.data.arrayBuffer());
    this.current(c);
    if (await hash(bytes) !== version.sha256) fail("문서 파일이 저장된 원본 기록과 일치하지 않습니다. 이 파일을 덮어쓰지 마세요.");
    this.current(c); await this.context(c, c);
    return { document, version, bytes };
  }
  async upload(scope: DocumentScope, file: File): Promise<DocumentRecord> {
    const filename = file.name, mime = documentMime(filename);
    if (!positive(file.size, documentMaxBytes)) fail("문서 크기는 0바이트보다 크고 20MB 이하여야 합니다.");
    const c = await this.context({ ...scope }), bytes = new Uint8Array(await file.arrayBuffer());
    this.current(c);
    return this.write(c, this.newId(), 0, bytes, filename, mime);
  }
  async save(scope: DocumentScope, documentId: string, expectedRevision: number, bytes: Uint8Array, filename: string, mime: string): Promise<DocumentRecord> {
    if (!uuid(documentId) || !positive(expectedRevision, 999) || !(bytes instanceof Uint8Array) || documentMime(filename) !== mime) fail();
    const copy = new Uint8Array(bytes), c = await this.context({ ...scope });
    return this.write(c, documentId, expectedRevision, copy, filename, mime);
  }
  private async cleanup(c: Context, uploadId: string, path: string) {
    // Only an acknowledged cancellation enables DELETE. Never remove after an uncertain commit.
    try {
      await this.context(c, c);
      const result = await this.rpc(c, "portal_document_command", { p_upload_id: uploadId, p_command: { type: "cancel" } });
      if (!obj(result) || result.cancelled !== true) return;
      this.current(c);
      await this.client.storage.from(documentBucket).remove([path]);
    } catch { /* Private cancelled orphans require later administrator cleanup; no public exposure. */ }
  }
  private async write(c: Context, documentId: string, expectedRevision: number, bytes: Uint8Array, filename: string, mime: string): Promise<DocumentRecord> {
    if (!uuid(documentId) || documentMime(filename) !== mime) fail();
    validateBytes(bytes, mime);
    const sha256 = await hash(bytes), uploadId = this.newId();
    if (!uuid(uploadId)) fail();
    this.current(c);
    const prepared = await this.rpc(c, "portal_document_command", { p_upload_id: uploadId, p_command: { type: "prepare", documentId, expectedRevision, filename, mime, size: bytes.byteLength, sha256 } });
    const path = `${c.projectId}/${c.userId}/${documentId}/${uploadId}`;
    if (!obj(prepared) || prepared.uploadId !== uploadId || prepared.path !== path) fail();
    try {
      await this.context(c, c);
      const uploaded = await this.client.storage.from(documentBucket).upload(path, new Blob([new Uint8Array(bytes).buffer], { type: mime }), { contentType: mime, upsert: false, cacheControl: "0" });
      this.current(c);
      if (uploaded.error) this.error(uploaded.error);
    } catch (error) { await this.cleanup(c, uploadId, path); throw error instanceof DocumentCloudError ? error : new DocumentCloudError("unavailable", "파일 전송을 마치지 못했습니다. 원본을 유지하고 다시 시도해 주세요."); }
    await this.context(c, c);
    let result: unknown;
    try { result = await this.rpc(c, "portal_document_command", { p_upload_id: uploadId, p_command: { type: "commit" } }, true); }
    catch (error) {
      // Explicit CAS/validation failure is known to be rolled back; uncertain network results
      // retain the private upload so cleanup can never erase a successfully committed version.
      if (error instanceof DocumentCloudError && !error.mayHaveCommitted && error.code !== "access") await this.cleanup(c, uploadId, path);
      throw error;
    }
    try {
      const record = parseDocumentRecord(result);
      if (record.projectId !== c.projectId || record.id !== documentId || record.currentVersionId !== uploadId || record.revision !== expectedRevision + 1 || record.filename !== filename || record.mime !== mime || record.size !== bytes.byteLength || (expectedRevision === 0 && record.originalVersionId !== uploadId)) fail();
      this.current(c, true); return record;
    } catch (error) { throw error instanceof DocumentCloudError && error.code === "access" ? error : new DocumentCloudError("indeterminate", "저장 확인 기록을 읽지 못했습니다. 수정본을 유지하고 보관함에서 저장 버전을 확인해 주세요.", true); }
  }
}

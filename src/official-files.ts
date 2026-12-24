import type { SupabaseClient } from "@supabase/supabase-js";
import { accessUUID } from "./account-access-model";
import { foundationFileAccept, foundationFileLimit, inspectFoundationFile } from "./foundation-file-import";

export type OfficialFileKind = "main" | "attachment";
export type OfficialFile = {
  id: string; kind: OfficialFileKind; name: string; mime: string; size: number; sha256: string;
};
export const officialFileAccept = foundationFileAccept;
export const officialFileLimit = foundationFileLimit;
export const officialTotalLimit = 50 * 1024 * 1024;
export const officialFileCount = 11; // One main PDF followed by at most ten enclosures.
const bucket = "hwasun-incoming-official";
const messages = {
  invalid: "파일 이름, 크기와 형식을 확인해 주세요.",
  denied: "공문과 첨부 자료를 열 수 있는 권한을 다시 확인해 주세요.",
  stale: "연결된 파일이 변경되었습니다. 최신 공문을 다시 열어 주세요.",
  failed: "공문 자료 전송을 확인하지 못했습니다. 원본을 유지하고 다시 시도해 주세요.",
  integrity: "공문에 등록된 정보와 파일이 일치하지 않습니다. 원본을 확인해 주세요.",
};
export class OfficialFileError extends Error {
  constructor(readonly code: keyof typeof messages, message = messages[code]) {
    super(message);
    this.name = "OfficialFileError";
  }
}
function fail(code: OfficialFileError["code"], message?: string): never {
  throw new OfficialFileError(code, message);
}
function reject(error: unknown, status?: number): never {
  const e = error as { name?: string; code?: unknown; status?: unknown; statusCode?: unknown } | null;
  const codes = [e?.code, e?.status, e?.statusCode, status].map(String);
  if (e?.name === "AuthSessionMissingError" ||
      codes.some(c => ["401","403","42501","28000","PGRST301","PGRST302","PGRST303"].includes(c))) fail("denied");
  if (codes.some(c => ["40001","23505","55000"].includes(c))) fail("stale");
  if (codes.some(c => ["413","415","22023","23514"].includes(c))) fail("invalid");
  fail("failed");
}
function exact(data: unknown, keys: string[]) {
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      Object.keys(data).length !== keys.length || keys.some(k => !Object.hasOwn(data, k))) fail("integrity");
  return data as Record<string, unknown>;
}
function uuid(value: string) {
  return accessUUID(value) ? value.toLowerCase() : fail("invalid");
}

const validName = (s: unknown): s is string => typeof s === "string" && !!s && s.length <= 200 &&
  s.trim() === s && !/[/\\:\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(s);
const validSize = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= officialFileLimit;
const extensions = new Set(officialFileAccept.split(","));
const supported = (name: string) => extensions.has(name.slice(name.lastIndexOf(".")).toLowerCase());

async function read(file: Blob, name: string, kind: OfficialFileKind, local: boolean) {
  const invalid = (message: string) => local ? fail("invalid", message) : fail("integrity");
  if (!validName(name) || !validSize(file?.size) || (kind !== "main" && kind !== "attachment"))
    invalid("파일 이름은 200자 이내, 크기는 1바이트 이상 20 MB 이하로 선택해 주세요.");
  if (kind === "main" && !/\.pdf$/i.test(name)) invalid("공문 본문은 PDF 파일로 선택해 주세요.");
  if (!supported(name)) invalid("붙임은 한글, PDF, 엑셀, CSV 또는 사진 파일로 선택해 주세요.");
  let bytes: ArrayBuffer;
  try { bytes = await file.arrayBuffer(); }
  catch { return invalid("원본 파일을 읽지 못했습니다. 다시 선택해 주세요."); }
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== file.size) invalid("파일 크기가 달라졌습니다. 다시 선택해 주세요.");
  try {
    const { mime } = inspectFoundationFile(name, new Uint8Array(bytes));
    return { bytes, mime };
  } catch { return invalid("파일의 실제 형식과 확장자가 일치하는지 확인해 주세요."); }
}

/** Local-only check. Dropping a file must never trigger a storage reservation. */
export async function inspectOfficialFile(file: File, kind: OfficialFileKind): Promise<void> {
  await read(file, file?.name, kind, true);
}

function metadata(value: unknown, kind: OfficialFileKind): OfficialFile {
  const v = exact(value, ["id", "kind", "name", "mime", "size", "sha256"]);
  if (!accessUUID(v.id) || v.id !== v.id.toLowerCase() || !validName(v.name) || !supported(v.name) ||
      !validSize(v.size) || v.kind !== kind || (kind !== "main" && kind !== "attachment") ||
      typeof v.mime !== "string" || !/^[a-z]+\/[a-z0-9.+-]{1,110}$/.test(v.mime) ||
      typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.sha256) ||
      (kind === "main" && (!/\.pdf$/i.test(v.name) || v.mime !== "application/pdf"))) fail("integrity");
  return { id: v.id, kind, name: v.name, mime: v.mime, size: v.size, sha256: v.sha256 };
}

export function officialFiles(client: SupabaseClient, scope: { projectId: string; userId: string }, active: () => boolean) {
  const { projectId, userId } = scope;
  function current() {
    if (!active() || !accessUUID(projectId) || !accessUUID(userId) ||
        scope.projectId !== projectId || scope.userId !== userId) fail("denied");
  }
  async function guarded<T>(work: () => PromiseLike<T>): Promise<T> {
    current();
    let result: T;
    try { result = await work(); }
    catch (error) {
      current();
      if (error instanceof OfficialFileError) throw error;
      reject(error);
    }
    current();
    return result;
  }
  async function call(op: "listFiles" | "prepareFile" | "cancelFile", entry: string, fields: object = {}) {
    const id = uuid(entry);
    const { data, error, status } = await guarded(() => client.rpc("portal_office_ledgers_v1", {
      p_project_id: projectId, p_expected_actor_id: userId, p_kind: "official", p_command: { op, id, ...fields },
    }));
    if (error || status >= 400) reject(error, status);
    return data as unknown;
  }
  const pathOf = (id: string) => projectId + "/" + uuid(id);
  // Storage has no actor argument, so check the live account before each operation.
  async function storage() {
    const { data, error } = await guarded(() => client.auth.getUser());
    if (error) reject(error);
    if (data?.user?.id !== userId) fail("denied");
    return client.storage.from(bucket);
  }
  async function digest(bytes: ArrayBuffer) {
    const hash = await guarded(() => crypto.subtle.digest("SHA-256", bytes));
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  }
  async function list(recordId: string): Promise<OfficialFile[]> {
    const { files } = exact(await call("listFiles", recordId), ["files"]);
    if (!Array.isArray(files) || files.length > officialFileCount) fail("integrity");
    const seen = new Set<string>();
    let total = 0;
    const result = files.map((item, i) => {
      const { path, ...fields } = exact(item, ["id", "name", "mime", "size", "sha256", "path"]);
      const kind = i ? "attachment" : "main";
      const file = metadata({ ...fields, kind }, kind);
      total += file.size;
      if (path !== pathOf(file.id) || seen.has(file.id) || total > officialTotalLimit) fail("integrity");
      seen.add(file.id);
      return file;
    });
    current();
    return result;
  }
  async function readVerified(file: OfficialFile) {
    const store = await storage();
    const { data, error } = await guarded(() => store.download(pathOf(file.id), {}, { cache: "no-store" }));
    if (error) reject(error);
    if (!data || data.size !== file.size) fail("integrity");
    const { bytes, mime } = await guarded(() => read(data, file.name, file.kind, false));
    if (mime !== file.mime || await digest(bytes) !== file.sha256) fail("integrity");
    return bytes;
  }
  async function accessible(recordId: string, file: OfficialFile) {
    const found = (await list(recordId)).find(other => other.id === file.id);
    if (!found) fail("denied");
    if (found.kind !== file.kind || found.name !== file.name || found.mime !== file.mime ||
        found.size !== file.size || found.sha256 !== file.sha256) fail("stale");
  }

  return {
    list,
    // The ledger save links all prepared ids in one transaction. A lost response
    // retries the same file id. No upload may overwrite an existing original.
    async prepare(recordId: string, file: File, kind: OfficialFileKind, fileId: string): Promise<OfficialFile> {
      current();
      const entry = uuid(recordId), id = uuid(fileId), name = file?.name;
      const { bytes, mime } = await guarded(() => read(file, name, kind, true));
      const sha256 = await digest(bytes), size = bytes.byteLength;
      const item = { id, kind, name, mime, size, sha256 };
      const prepared = exact(await call("prepareFile", entry, { fileId: id, name, mime, size, sha256 }), ["id", "path"]);
      const path = pathOf(id);
      if (prepared.id !== id || prepared.path !== path) fail("integrity");
      const store = await storage();
      try {
        const { data, error } = await guarded(() => store.upload(path, new Blob([bytes], { type: mime }),
          { upsert: false, cacheControl: "0", contentType: mime }));
        if (error) reject(error);
        if (data?.path !== path) fail("integrity");
      } catch (error) {
        if (!(error instanceof OfficialFileError) || error.code !== "failed") throw error;
        // A collision or ambiguous network failure only counts as success when
        // the bytes of the already-staged private object match this selection.
        await readVerified(item);
      }
      current();
      return item;
    },
    async cancel(recordId: string, fileId: string): Promise<void> {
      current();
      const id = uuid(fileId);
      // The server refuses to cancel linked files. Never delete on uncertain ACK.
      const ack = exact(await call("cancelFile", recordId, { fileId: id }), ["id"]);
      if (ack.id !== id) fail("integrity");
      const store = await storage();
      const { error } = await guarded(() => store.remove([pathOf(id)]));
      if (error) reject(error);
      current();
    },
    async download(recordId: string, value: OfficialFile): Promise<File> {
      current();
      const file = metadata(value, value?.kind);
      await accessible(recordId, file);
      const bytes = await readVerified(file);
      // The reader may have lost team membership while the file transferred.
      await accessible(recordId, file);
      current();
      return new File([bytes], file.name, { type: file.mime });
    },
  };
}
export type OfficialFilesApi = ReturnType<typeof officialFiles>;

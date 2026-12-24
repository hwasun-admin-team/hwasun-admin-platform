import type { SupabaseClient } from "@supabase/supabase-js";
import { accessUUID } from "./account-access-model";
import { foundationFileLimit, inspectFoundationFile } from "./foundation-file-import";

export type WorkFolder = { id: string; name: string; scope: "private" | "shared"; revision: number };
export type WorkFile = {
  id: string; folderId: string; title: string; name: string; mime: string; size: number;
  sha256: string; path: string; uploadedAt: string; revision: number;
};
export type WorkIndex = { canManage: boolean; folders: WorkFolder[]; files: WorkFile[] };
export type FormVersion={version:number;file:WorkFile};
export type FormEntry={id:string;group:string;title:string;description:string;rank:number;revision:number;versions:FormVersion[]};
export type FormUpdate=Omit<FormEntry,"versions"|"revision">&{expectedRevision:number;fileId:string|null};
export interface WorkFormsApi {
  catalog():Promise<FormEntry[]>;
  catalogFolder():Promise<WorkFolder>;
  saveTemplate(cmd:FormUpdate):Promise<FormEntry>;
  removeVersion(entry:FormEntry,version:number):Promise<FormEntry>;
  downloadVersion(entry:FormEntry,version:number):Promise<File>;
  list(): Promise<WorkIndex>;
  createFolder(name: string, scope: WorkFolder["scope"], id: string): Promise<WorkFolder>;
  renameFolder(folder: WorkFolder, name: string): Promise<WorkFolder>;
  deleteFolder(folder: WorkFolder): Promise<void>;
  upload(folder: WorkFolder, file: File, title: string, id: string): Promise<WorkFile>;
  cancel(id: string): Promise<void>;
  renameFile(file: WorkFile, title: string): Promise<WorkFile>;
  archiveFile(file: WorkFile): Promise<void>;
  download(file: WorkFile): Promise<Blob>;
}

const messages = {
  denied: "현재 계정의 기관과 문서양식 권한을 다시 확인해 주세요.",
  stale: "폴더나 파일 정보가 변경되었습니다. 목록을 새로고침해 주세요.",
  invalid: "이름과 파일 형식을 확인해 주세요.",
  failed: "서식함에서 처리 결과를 확인하지 못했습니다. 원본을 유지하고 다시 시도해 주세요.",
  duplicate: "같은 범위에 이미 있는 폴더입니다. 다른 이름을 입력해 주세요.",
  nonempty: "파일이 남아 있는 폴더는 삭제할 수 없습니다.",
  pending: "파일 전송을 확인하지 못했습니다. 같은 파일로 재시도하거나 업로드를 취소해 주세요.",
  integrity: "원본과 저장된 파일 정보가 일치하지 않습니다. 파일을 다시 확인해 주세요.",
};
export class WorkFormsError extends Error {
  constructor(readonly code: keyof typeof messages, message = messages[code]) {
    super(message);
    this.name = "WorkFormsError";
  }
}
const bucket = "hwasun-work-forms";
function fail(code: WorkFormsError["code"], message?: string): never {
  throw new WorkFormsError(code, message);
}

// Never echo PostgREST details, object names or provider errors to the screen.
function rejectRequest(error: unknown): never {
  const info = error as { code?: unknown; status?: unknown; statusCode?: unknown; name?: unknown } | null;
  const codes = [info?.code, info?.status, info?.statusCode].map(String);
  if (info?.name === "AuthSessionMissingError" ||
      codes.some(code => ["401", "403", "42501", "PGRST301", "PGRST302", "PGRST303"].includes(code))) fail("denied");
  if (codes.includes("40001")) fail("stale");
  if (codes.includes("23505")) fail("duplicate");
  if (codes.includes("23503")) fail("nonempty");
  if (codes.includes("55000")) fail("pending");
  if (codes.some(code => ["22023", "23514", "413", "415"].includes(code))) fail("invalid");
  fail("failed");
}

function exact(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      keys.some(key => !Object.hasOwn(value, key))) fail("integrity");
  return value as Record<string, unknown>;
}
const positive = (v: unknown, max = 2147483647): v is number =>
  typeof v === "number" && Number.isInteger(v) && v > 0 && v <= max;
const clean = (v: unknown, max: number): v is string =>
  typeof v === "string" && !!v && v.trim() === v && Array.from(v).length <= max && !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(v);
function label(value: string, max: number) {
  if (typeof value !== "string" || !clean(value.trim(), max)) fail("invalid", "이름은 1자 이상 " + max + "자 이내로 입력해 주세요.");
  return value.trim();
}
function idOf(id: string) {
  if (!accessUUID(id)) fail("invalid");
  return id.toLowerCase();
}
function changesTo(item: WorkFolder | WorkFile) {
  if (!positive(item.revision, 2147483646)) fail("invalid");
  return { id: idOf(item.id), expectedRevision: item.revision };
}
function parseFolder(value: unknown): WorkFolder {
  const v = exact(value, ["id", "name", "scope", "revision"]);
  if (!accessUUID(v.id) || !clean(v.name, 60) || !positive(v.revision) ||
      (v.scope !== "private" && v.scope !== "shared")) fail("integrity");
  return { id: v.id, name: v.name, scope: v.scope, revision: v.revision };
}

const fileFields = ["id", "folderId", "name", "title", "mime", "size", "sha256", "path", "uploadedAt", "revision"];
function parseFile(value: unknown, project: string): WorkFile {
  const v = exact(value, fileFields);
  if (!accessUUID(v.id) || !accessUUID(v.folderId) || v.path !== project + "/" + v.id ||
      !clean(v.name, 200) || /[/\\]/.test(v.name) || !clean(v.title, 120) || !clean(v.mime, 127) ||
      !positive(v.size, foundationFileLimit) || !positive(v.revision) ||
      typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.sha256) ||
      typeof v.uploadedAt !== "string" || !/^\d{4}-\d\d-\d\dT/.test(v.uploadedAt) || !Number.isFinite(Date.parse(v.uploadedAt))) fail("integrity");
  return { id: v.id, folderId: v.folderId, name: v.name, title: v.title, mime: v.mime, path: v.path,
    size: v.size, sha256: v.sha256, uploadedAt: v.uploadedAt, revision: v.revision };
}

type StoredContent = Pick<WorkFile, "id" | "folderId" | "name" | "mime" | "size" | "sha256">;
function sameContent(a: StoredContent, b: StoredContent) {
  return a.id === b.id && a.folderId === b.folderId && a.name === b.name && a.mime === b.mime &&
    a.size === b.size && a.sha256 === b.sha256;
}

export function workFormsApi(client: SupabaseClient, scope: { userId: string; projectId: string }, active: () => boolean): WorkFormsApi {
  const { userId, projectId } = scope;
  function current() {
    if (!active() || !accessUUID(userId) || !accessUUID(projectId) || scope.userId !== userId || scope.projectId !== projectId)
      fail("denied");
  }
  async function guarded<T>(task: () => PromiseLike<T>): Promise<T> {
    current();
    let result: T;
    try { result = await task(); } catch (error) { current(); rejectRequest(error); }
    current();
    return result;
  }
  async function call(op: string, fields: object = {}): Promise<unknown> {
    const { data, error } = await guarded(() => client.rpc("portal_work_forms_v1", {
      p_project_id: projectId, p_expected_actor_id: userId, p_command: { op, ...fields },
    }));
    if (error) rejectRequest(error);
    return data;
  }
  async function acknowledge(op: "cancel" | "archiveFile" | "deleteFolder", fields: { id: string }) {
    if (exact(await call(op, fields), ["id"]).id !== fields.id) fail("integrity");
  }
  async function list(): Promise<WorkIndex> {
    const data = exact(await call("list"), ["canManage", "folders", "files"]);
    if (typeof data.canManage !== "boolean" || !Array.isArray(data.folders) || !Array.isArray(data.files)) fail("integrity");
    const folders = data.folders.map(parseFolder);
    const files = data.files.map(value => parseFile(value, projectId));
    const known = new Set(folders.map(folder => folder.id));
    if (known.size !== folders.length || files.some(file => !known.has(file.folderId)) ||
        new Set(files.map(file => file.id)).size !== files.length) fail("integrity");
    return { canManage: data.canManage, folders, files };
  }

  // Storage calls do not accept p_expected_actor_id. Verify the session before each transfer.
  async function storage() {
    const { data, error } = await guarded(() => client.auth.getUser());
    if (error) rejectRequest(error);
    if (data?.user?.id !== userId) fail("denied");
    return client.storage.from(bucket);
  }
  async function inspect(blob: Blob, name: string, forUpload: boolean) {
    let bytes: ArrayBuffer;
    try {
      bytes = await guarded(() => blob.arrayBuffer());
      if (bytes.byteLength !== blob.size) fail("integrity");
    } catch (error) {
      // No reservation exists yet. Let the user replace an unreadable local file.
      if (!forUpload || error instanceof WorkFormsError && error.code === "denied") throw error;
      fail("invalid", "파일을 읽지 못했습니다. 원본을 다시 선택해 주세요.");
    }
    let mime: string;
    try { mime = inspectFoundationFile(name, new Uint8Array(bytes)).mime; }
    catch {
      if (!forUpload) fail("integrity");
      fail("invalid", "지원하는 파일인지 확인해 주세요. 확장자와 실제 형식이 일치하는 원본을 선택하세요.");
    }
    const digest = await guarded(() => crypto.subtle.digest("SHA-256", bytes));
    const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    return { bytes, mime, sha256 };
  }
  async function readVerified(path: string, file: Pick<StoredContent, "size" | "mime" | "name" | "sha256">) {
    const store = await storage();
    const { data, error } = await guarded(() => store.download(path, {}, { cache: "no-store" }));
    if (error) rejectRequest(error);
    if (!data || data.size !== file.size) fail("integrity");
    const { mime, sha256 } = await inspect(data, file.name, false);
    if (mime !== file.mime || sha256 !== file.sha256) fail("integrity");
    return data.slice(0, data.size, mime);
  }
  function parseEntry(value:unknown):FormEntry {
    const o=exact(value,["id","group","title","description","rank","revision","versions"]);
    if(!clean(o.id,100)||!clean(o.group,60)||!clean(o.title,120)||o.description!==""&&!clean(o.description,300)||
       !positive(o.revision)||typeof o.rank!=="number"||!Number.isInteger(o.rank)||o.rank<0||o.rank>1000000||!Array.isArray(o.versions))
      fail("integrity");
    let last=Infinity;
    const versions=o.versions.map(v=>{
      const version=exact(v,["version","file"]);
      if(!positive(version.version)||version.version>=last)fail("integrity");
      last=version.version;
      return {version:version.version,file:parseFile(version.file,projectId)};
    });
    if(accessUUID(o.id)&&!versions.length)fail("integrity");
    return {id:o.id,title:o.title,group:o.group,description:o.description,rank:o.rank,revision:o.revision,versions};
  }
  async function catalog():Promise<FormEntry[]> {
    const {items}=exact(await call("catalog"),["items"]);
    if(!Array.isArray(items))fail("integrity");
    const result=items.map(parseEntry);
    if(new Set(result.map(r=>r.id)).size!==result.length)fail("integrity");
    return result;
  }
  async function assertAccessible(file: WorkFile) {
    const found = (await list()).files.find(row => row.id === file.id);
    if (!found) fail("denied");
    if (!sameContent(found, file) || found.uploadedAt !== file.uploadedAt) fail("integrity");
    if (found.revision !== file.revision || found.title !== file.title) fail("stale");
  }

  return {
    list,
    catalog,
    async catalogFolder(){
      const folder=parseFolder(await call("catalogFolder"));
      if(folder.scope!=="shared")fail("integrity");
      return folder;
    },
    async saveTemplate(cmd){
      const item=parseEntry(await call("saveTemplate",cmd));
      if(item.id!==cmd.id||item.title!==cmd.title||item.group!==cmd.group||item.description!==cmd.description||
         item.rank!==cmd.rank||item.revision!==cmd.expectedRevision+1||cmd.fileId&&item.versions[0]?.file.id!==cmd.fileId)fail("integrity");
      return item;
    },
    async removeVersion(entry,version){
      if(!entry.versions.slice(1).some(v=>v.version===version))fail("invalid");
      const item=parseEntry(await call("removeVersion",{id:entry.id,version,expectedRevision:entry.revision}));
      if(item.id!==entry.id||item.revision!==entry.revision+1||item.versions.some(v=>v.version===version)||
        item.versions[0]?.file.id!==entry.versions[0].file.id)fail("integrity");
      return item;
    },
    async downloadVersion(entry,version){
      const expected=entry.versions.find(v=>v.version===version)?.file;
      if(!expected)fail("stale");
      async function recheck(){
        const item=(await catalog()).find(it=>it.id===entry.id);
        const actual=item?.versions.find(v=>v.version===version)?.file;
        if(!actual||!expected||item?.revision!==entry.revision||!sameContent(actual,expected))fail("stale");
      }
      await recheck();
      const blob=await readVerified(expected.path,expected);
      await recheck();current();
      return new File([blob],expected.name,{type:expected.mime});
    },
    async createFolder(name, scope, id) {
      if (scope !== "private" && scope !== "shared") fail("invalid");
      const fields = { id: idOf(id), scope, name: label(name, 60) };
      const folder = parseFolder(await call("createFolder", fields));
      if (folder.id !== fields.id || folder.scope !== scope || folder.name !== fields.name) fail("integrity");
      return folder;
    },
    async renameFolder(folder, name) {
      const fields = { ...changesTo(folder), name: label(name, 60) };
      const updated = parseFolder(await call("renameFolder", fields));
      if (updated.id !== fields.id || updated.scope !== folder.scope || updated.name !== fields.name ||
          updated.revision !== fields.expectedRevision + 1) fail("integrity");
      return updated;
    },
    async deleteFolder(folder) {
      await acknowledge("deleteFolder", changesTo(folder));
    },
    async upload(folder, file, title, id) {
      const name = label(file.name, 200);
      if (/[/\\]/.test(name) || !positive(file.size, foundationFileLimit))
        fail("invalid", "경로가 없는 파일을 선택해 주세요. 빈 파일과 20 MB를 넘는 파일은 올릴 수 없습니다.");
      const request = { id: idOf(id), folderId: idOf(folder.id), name, title: label(title, 120), size: file.size };
      const { bytes, mime, sha256 } = await inspect(file, name, true);
      const fields = { ...request, mime, sha256 };
      const path = projectId + "/" + fields.id;
      const prepared = exact(await call("prepare", fields), ["path", "file"]);
      if (prepared.path !== path) fail("integrity");
      let saved = prepared.file;
      if (saved === null) {
        const store = await storage();
        try {
          const result = await guarded(() => store.upload(path, new Blob([bytes], { type: mime }),
            { contentType: mime, upsert: false, cacheControl: "0" }));
          if (result.error) rejectRequest(result.error);
          if (result.data?.path !== path) fail("integrity");
        } catch (error) {
          // A duplicate path or a lost response may mean these bytes are already there.
          // Never overwrite them or commit another file that merely has the same size.
          if (!(error instanceof WorkFormsError) || error.code !== "failed") throw error;
          await readVerified(path, fields);
        }
        try { saved = await call("commit", { id: fields.id }); }
        catch (error) {
          if (!(error instanceof WorkFormsError) || error.code !== "failed") throw error;
          saved = await call("commit", { id: fields.id });
        }
      }
      const result = parseFile(saved, projectId);
      if (!sameContent(result, fields) || result.title !== fields.title) fail("integrity");
      return result;
    },
    async cancel(id) {
      const fields = { id: idOf(id) };
      try { await acknowledge("cancel", fields); }
      catch (e) {
        // A lost prepare request can leave no reservation. Recheck access
        // before closing, and never issue a storage removal without an ACK.
        if (!(e instanceof WorkFormsError) || e.code !== "denied") throw e;
        const current = await list();
        if (current.files.some(f => f.id === fields.id)) fail("stale");
        return;
      }
      const store = await storage();
      const { error } = await guarded(() => store.remove([projectId + "/" + fields.id]));
      if (error) rejectRequest(error);
    },
    async renameFile(file, title) {
      const original = parseFile(file, projectId);
      const fields = { ...changesTo(original), title: label(title, 120) };
      const updated = parseFile(await call("renameFile", fields), projectId);
      if (!sameContent(updated, original) || updated.uploadedAt !== original.uploadedAt || updated.title !== fields.title ||
          updated.revision !== fields.expectedRevision + 1) fail("integrity");
      return updated;
    },
    async archiveFile(file) {
      await acknowledge("archiveFile", changesTo(parseFile(file, projectId)));
    },
    async download(input) {
      const file = parseFile(input, projectId);
      await assertAccessible(file);
      const blob = await readVerified(file.path, file);
      await assertAccessible(file);
      current();
      return blob;
    },
  };
}

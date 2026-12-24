import { createHash, randomUUID } from "node:crypto";
import { workTemplates } from "../../src/work-forms-catalog";
import { expect, type Page, type Route } from "@playwright/test";
import type { WorkFile, WorkFolder } from "../../src/work-forms-api";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";

type Command = { op: string; id?: string; expectedRevision?: number; scope?: WorkFolder["scope"];
  group?: string; description?: string; rank?: number; version?: number; fileId?: string | null } &
  Partial<Pick<WorkFile, "folderId" | "title" | "name" | "mime" | "size" | "sha256">>;
type CatalogItem = {
  id: string; title: string; group: string; description: string; rank: number; revision: number;
  versions: {version:number;file:WorkFile}[];
};
const view = "documents-templates";
const bucket = "hwasun-work-forms";
const error = (route: Route, code: string, status = 400) =>
  route.fulfill({ status, json: { code, message: "Synthetic work forms error", statusCode: String(status) } });

/** Synthetic account, policy, RPC and object storage. All state belongs to this test only. */
export async function setupForms(page: Page, role: "operator" | "staff" | "denied" = "operator") {
  const service = rolePageRouteService("staff");
  const canManage = role === "operator";
  const actor = canManage ? "operator" : "staff";
  if (role === "staff") service.policies.set("staff", ["dashboard-staff", view]);
  if (role === "denied") service.blockedPages.set("staff", [view]);
  const base = await service.attach(page);
  const folders: WorkFolder[] = [], files: WorkFile[] = [];
  const catalog: CatalogItem[] = [], catalogFiles: WorkFile[] = [];
  const staging: WorkFolder = { id:randomUUID(), name:"서식 판본 "+randomUUID(), scope:"shared", revision:1 };
  const published = (id:string) => catalog.some(item => item.versions.some(v => v.file.id === id));
  const storage = new Map<string, Buffer>();
  const pending = new Map<string, WorkFile>(), cancelled = new Set<string>(), archived = new Set<string>();
  const calls: string[] = [], commands: Command[] = [];
  let failUpload = false, denied = false, denyOnce = false;
  const writable = (folder?: WorkFolder) => !!folder && (folder.scope === "private" || canManage);
  function forbidden(route: Route) {
    const account = base.accounts.get(ids.staff);
    const token = route.request().headers().authorization?.split(".")[1];
    const tokenActor = token && JSON.parse(Buffer.from(token, "base64url").toString()).sub;
    const block = denyOnce || denied || role === "denied" ||
      tokenActor !== ids[actor] ||
      service.blockedPages.get(actor)?.includes(view) ||
      (!canManage && (account?.status !== "active" || !account.permissions.documents.read));
    denyOnce = false;
    return block;
  }

  await page.route("**/rest/v1/rpc/portal_work_forms_v1", async route => {
    const req = route.request(), data = req.postDataJSON(), cmd: Command = data.p_command;
    expect(req.method()).toBe("POST");
    expect(data).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids[actor], p_command: cmd });
    calls.push(cmd.op);
    commands.push(cmd);
    const ok = (json: unknown) => route.fulfill({ json });
    const refused = () => error(route, "42501", 403);
    const stale = () => error(route, "40001", 409);
    if (forbidden(route)) return refused();
    if (cmd.op === "list") return ok({ canManage, folders, files });
    if (cmd.op === "catalog") return ok({ items: [...catalog].sort((a,b) => a.rank-b.rank || a.id.localeCompare(b.id)) });
    if (cmd.op === "catalogFolder") return canManage ? ok(staging) : refused();
    const id = cmd.id;
    if (!id) return error(route, "22023");
    if (cmd.op === "saveTemplate" || cmd.op === "removeVersion") {
      if (!canManage) return refused();
      const item = catalog.find(t=>t.id===id);
      if (cmd.op === "removeVersion") {
        if (!item || item.revision !== cmd.expectedRevision) return stale();
        const index = item.versions.findIndex(v=>v.version===cmd.version);
        if (index < 1) return stale();
        const [removed] = item.versions.splice(index,1);
        archived.add(removed.file.id);
        item.revision++;
        return ok(item);
      }
      const { title, group, description, rank, expectedRevision, fileId } = cmd;
      const builtIn = workTemplates.some(t=>t.id===id);
      if (!title || !group || typeof description!=="string" || typeof rank!=="number" || !Number.isInteger(rank) || rank<0 ||
          !builtIn && (!/^[a-f0-9-]{36}$/.test(id) || !item && !fileId)) return error(route,"22023");
      if ((item?.revision ?? 0) !== expectedRevision) {
        if (item && expectedRevision!==undefined && fileId && item.revision === expectedRevision+1 && item.versions[0]?.file.id===fileId &&
            item.title===title && item.group===group && item.description===description && item.rank===rank) return ok(item);
        return stale();
      }
      const versions = item?.versions ?? [];
      if (fileId !== null) {
        const file = catalogFiles.find(f=>f.id===fileId);
        if (!file || archived.has(file.id) || published(file.id)) return refused();
        versions.unshift({version:(versions[0]?.version??0)+1,file});
      }
      const updated = { id,title,group,description,rank,revision:expectedRevision+1,versions };
      if (item) Object.assign(item,updated);
      else catalog.push(updated);
      return ok(updated);
    }
    const saved = files.find(file => file.id === id) ?? catalogFiles.find(file => file.id === id);
    const reserved = pending.get(id);
    const folderId = cmd.folderId ?? saved?.folderId ?? reserved?.folderId ?? id;
    const folder = folderId === staging.id ? staging : folders.find(row => row.id === folderId);
    if (folder === staging && (!canManage || ["deleteFolder","renameFolder","renameFile"].includes(cmd.op) ||
        cmd.op === "archiveFile" && published(id))) return refused();
    if (cmd.op === "createFolder" || cmd.op === "renameFolder") {
      const scope = cmd.scope ?? folder?.scope;
      const name = cmd.name;
      if (!name || !scope || name.trim() !== name || name.length > 60) return error(route, "22023");
      if (scope === "shared" && !canManage) return refused();
      if (folders.some(row => row.id !== id && row.name.toLowerCase() === name.toLowerCase() && row.scope === scope))
        return error(route, "23505", 409);
      if (cmd.op === "createFolder") {
        if (folder) return folder.name === name && folder.scope === scope ? ok(folder) : stale();
        const created = { id, scope, name, revision: 1 };
        folders.push(created);
        return ok(created);
      }
      if (!folder || !writable(folder)) return refused();
      if (folder.revision !== cmd.expectedRevision) return stale();
      folder.name = name;
      folder.revision++;
      return ok(folder);
    }
    if (cmd.op === "cancel" && cancelled.has(id)) return ok({ id });
    if (archived.has(id) || cancelled.has(id)) return stale();
    if (!folder || !writable(folder)) return refused();
    if (cmd.op === "deleteFolder") {
      if (folder.revision !== cmd.expectedRevision) return stale();
      if (files.some(file => file.folderId === id)) return error(route, "23503", 409);
      for (const row of pending.values()) {
        if (row.folderId === id) { cancelled.add(row.id); pending.delete(row.id); }
      }
      folders.splice(folders.indexOf(folder), 1);
      return ok({ id });
    }
    if (cmd.op === "prepare") {
      const { title, name, mime, size, sha256, folderId } = cmd;
      if (!title || !name || !mime || !size || !sha256 || !folderId) return error(route, "22023");
      const path = ids.project + "/" + id;
      const record = saved ?? reserved;
      if (record && (record.sha256 !== sha256 || record.title !== title || record.name !== name ||
          record.size !== size || record.mime !== mime || record.folderId !== folderId)) return stale();
      if (!record) pending.set(id, { id, name, title, folderId, size, mime, sha256, path, uploadedAt: "", revision: 1 });
      return ok({ path, file: saved ?? null });
    }
    if (cmd.op === "cancel") {
      if (saved || !reserved) return stale();
      cancelled.add(id);
      pending.delete(id);
      return ok({ id });
    }
    if (cmd.op === "commit") {
      if (saved) return ok(saved);
      if (!reserved || !storage.has(reserved.path)) return error(route, "55000");
      reserved.uploadedAt = new Date().toISOString();
      (folder === staging ? catalogFiles : files).unshift(reserved);
      pending.delete(id);
      return ok(reserved);
    }
    if (!saved || saved.revision !== cmd.expectedRevision) return stale();
    if (cmd.op === "renameFile" && cmd.title) {
      saved.title = cmd.title;
      saved.revision++;
      return ok(saved);
    }
    if (cmd.op === "archiveFile") {
      archived.add(id);
      const store = folder === staging ? catalogFiles : files;
      store.splice(store.indexOf(saved), 1);
      return ok({ id });
    }
    return error(route, "22023");
  });

  await page.route("**/storage/v1/object/**", async route => {
    const req = route.request(), url = new URL(req.url());
    const prefix = "/storage/v1/object/" + bucket;
    if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) return error(route, "42501", 403);
    const method = req.method();
    calls.push(method === "GET" ? "download" : method === "DELETE" ? "remove" : "upload");
    if (forbidden(route)) return error(route, "42501", 403);
    if (method === "DELETE") {
      const paths = req.postDataJSON().prefixes as string[];
      if (paths.length !== 1 || !paths[0].startsWith(ids.project + "/") || !cancelled.has(paths[0].split("/")[1]))
        return error(route, "42501", 403);
      storage.delete(paths[0]);
      return route.fulfill({ json: [] });
    }
    const path = url.pathname.slice(prefix.length + 1), id = path.split("/")[1];
    if (path !== ids.project + "/" + id) return error(route, "42501", 403);
    const row = pending.get(id) ?? files.find(file => file.id === id) ?? catalogFiles.find(file=>file.id===id);
    if (archived.has(id) || row?.folderId === staging.id && !canManage && !published(id)) return error(route,"42501",403);
    if (!row) return error(route, "42501", 403);
    if (method === "GET") {
      const body = storage.get(path);
      if (!body) return error(route, "not_found", 404);
      return route.fulfill({ body, contentType: row.mime, headers: { "cache-control": "no-store" } });
    }
    if (method !== "POST" || !pending.has(id) || req.headers()["x-upsert"] === "true") return error(route, "42501", 403);
    if (failUpload) { failUpload = false; return error(route, "upload_failed", 400); }
    if (storage.has(path)) return error(route, "Duplicate", 409);
    const data = await new Response(Uint8Array.from(req.postDataBuffer()!), {
      headers: { "content-type": req.headers()["content-type"] },
    }).formData();
    const blob = data.get("");
    if (!blob || typeof blob === "string") return error(route, "22023");
    const bytes = Buffer.from(await blob.arrayBuffer());
    expect(blob.type).toBe(row.mime);
    expect(bytes.length).toBe(row.size);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(row.sha256);
    storage.set(path, bytes);
    return route.fulfill({ json: { Id: id, Key: bucket + "/" + path } });
  });

  await loginAccessActor(page, actor);
  await page.goto("/?view=documents-templates");
  return {
    calls, commands, folders, files, storage, service, base, catalog, catalogFiles, staging, archived,
    failNextUpload() { failUpload = true; },
    denyNext() { denyOnce = true; },
    setDenied(value: boolean) { denied = value; },
  };
}

import { createHash, randomUUID } from "node:crypto";
import type { Page, Route } from "@playwright/test";
import type {
  DocumentRecord,
  DocumentVersion,
} from "../../src/document-cloud-repository";
import {
  actors,
  educationOrigin,
  mockSharedEducation,
  projects,
} from "./education-shared-fixture";
import { pdfFormFixture } from "../document-support/files";

type Role = "coordinator" | "developer" | "reviewer";
type Prepared = {
  projectId: string;
  actorId: string;
  id: string;
  revision: number;
  filename: string;
  mime: string;
  size: number;
  sha256: string;
  path: string;
};
const stamp = "2026-11-06T01:00:00.000Z";
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const clone = <T>(v: T): T => structuredClone(v);
/** Entire HTTP fixture is generated test data and never contacts a real Supabase service. */
export async function mockDocuments(page: Page, role: Role = "coordinator") {
  const portal = await mockSharedEducation(page, role);
  const records = new Map<string, DocumentRecord>();
  const versions = new Map<string, DocumentVersion[]>();
  const objects = new Map<string, Buffer>();
  const pending = new Map<string, Prepared>();
  const reads: { projectId: string; documentId: string | null }[] = [],
    commands: Record<string, unknown>[] = [],
    unexpected: string[] = [];
  let deny = false,
    loseCommit = false,
    holdRead = false,
    releaseRead: (() => void) | undefined;
  const accessible = (actor: string, project: string) =>
    !deny &&
    ((actor === actors.a &&
      [projects.first, projects.second].includes(
        project as typeof projects.first,
      )) ||
      (actor === actors.b && project === projects.other));
  const response = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  const error = (route: Route, code = "42501", status = 403) =>
    response(
      route,
      { code, message: "synthetic document fixture result" },
      status,
    );
  await page.route(
    `${educationOrigin}/rest/v1/rpc/portal_document_*`,
    async (route) => {
      const path = new URL(route.request().url()).pathname,
        body = route.request().postDataJSON();
      const project = body.p_project_id as string,
        actor = body.p_expected_actor_id as string;
      if (!accessible(actor, project)) return error(route);
      if (path.endsWith("portal_document_read")) {
        const documentId: string | null = body.p_document_id;
        reads.push({ projectId: project, documentId });
        const selected = [...records.values()].filter(
          (d) =>
            d.projectId === project && (!documentId || documentId === d.id),
        );
        const result = {
          contractVersion: "document-library-1",
          projectId: project,
          role,
          documents: clone(selected),
          versions: documentId ? clone(versions.get(documentId) ?? []) : [],
        };
        if (holdRead) {
          holdRead = false;
          await new Promise<void>((resolve) => {
            releaseRead = resolve;
          });
        }
        return response(route, result);
      }
      if (!path.endsWith("portal_document_command")) {
        unexpected.push(path);
        return route.abort("failed");
      }
      commands.push(clone(body));
      if (role === "reviewer") return error(route);
      const command = body.p_command,
        uploadId: string = body.p_upload_id;
      if (command.type === "prepare") {
        const existing = records.get(command.documentId);
        if ((existing?.revision ?? 0) !== command.expectedRevision)
          return error(route, "40001", 409);
        const path = `${project}/${actor}/${command.documentId}/${uploadId}`;
        pending.set(uploadId, {
          projectId: project,
          actorId: actor,
          id: command.documentId,
          revision: command.expectedRevision,
          filename: command.filename,
          mime: command.mime,
          size: command.size,
          sha256: command.sha256,
          path,
        });
        return response(route, { uploadId, path });
      }
      const prepared = pending.get(uploadId);
      if (!prepared) return error(route, "22023", 400);
      if (command.type === "cancel") {
        pending.delete(uploadId);
        return response(route, { cancelled: true });
      }
      if (command.type !== "commit") return error(route, "22023", 400);
      const bytes = objects.get(prepared.path),
        previous = records.get(prepared.id);
      if ((previous?.revision ?? 0) !== prepared.revision)
        return error(route, "40001", 409);
      if (
        !bytes ||
        bytes.byteLength !== prepared.size ||
        digest(bytes) !== prepared.sha256
      )
        return error(route, "22023", 400);
      const version: DocumentVersion = {
        id: uploadId,
        documentId: prepared.id,
        version: prepared.revision + 1,
        filename: prepared.filename,
        mime: prepared.mime,
        size: prepared.size,
        sha256: prepared.sha256,
        path: prepared.path,
        createdAt: stamp,
        createdBy: actor,
      };
      const record: DocumentRecord = {
        id: prepared.id,
        projectId: project,
        filename: prepared.filename,
        mime: prepared.mime,
        size: prepared.size,
        revision: version.version,
        originalVersionId: previous?.originalVersionId ?? uploadId,
        currentVersionId: uploadId,
        createdAt: previous?.createdAt ?? stamp,
        updatedAt: stamp,
        createdBy: previous?.createdBy ?? actor,
      };
      records.set(record.id, record);
      versions.set(record.id, [...(versions.get(record.id) ?? []), version]);
      pending.delete(uploadId);
      if (loseCommit) {
        loseCommit = false;
        return route.abort("failed");
      }
      return response(route, clone(record));
    },
  );
  await page.route(`${educationOrigin}/storage/v1/**`, async (route) => {
    const request = route.request(),
      path = decodeURIComponent(new URL(request.url()).pathname);
    const prefix = "/storage/v1/object/hwasun-documents/";
    if (!path.startsWith(prefix)) {
      unexpected.push(path);
      return route.abort("failed");
    }
    const objectPath = path.slice(prefix.length);
    const actor = objectPath.split("/")[1],
      project = objectPath.split("/")[0];
    if (!accessible(actor, project)) return error(route);
    if (request.method() === "GET") {
      const bytes = objects.get(objectPath);
      return bytes
        ? route.fulfill({ contentType: "application/pdf", body: bytes })
        : error(route, "404", 404);
    }
    if (request.method() !== "POST") {
      unexpected.push(`${request.method()} ${path}`);
      return route.abort("failed");
    }
    const raw = request.postDataBuffer()!,
      boundary = request.headers()["content-type"].split("boundary=")[1];
    const marker = Buffer.from(`--${boundary}`);
    let cursor = 0,
      file: Buffer | undefined;
    while ((cursor = raw.indexOf(marker, cursor)) >= 0) {
      const headerStart = cursor + marker.length + 2,
        contentStart = raw.indexOf("\r\n\r\n", headerStart);
      if (contentStart < 0) break;
      const headers = raw.subarray(headerStart, contentStart).toString();
      const end = raw.indexOf(marker, contentStart + 4);
      if (end < 0) break;
      if (headers.includes('filename="'))
        file = raw.subarray(contentStart + 4, end - 2);
      cursor = end;
    }
    if (!file) return error(route, "22023", 400);
    objects.set(objectPath, Buffer.from(file));
    return response(route, {
      Id: randomUUID(),
      Key: `hwasun-documents/${objectPath}`,
    });
  });
  return {
    portal,
    records,
    versions,
    objects,
    reads,
    commands,
    unexpected,
    seed(
      projectId = projects.first,
      filename = "shared-document.pdf",
      bytes = pdfFormFixture("SHARED_ORIGINAL"),
    ) {
      const id = randomUUID(),
        versionId = randomUUID(),
        path = `${projectId}/${actors.a}/${id}/${versionId}`;
      const version: DocumentVersion = {
        id: versionId,
        documentId: id,
        version: 1,
        filename,
        mime: "application/pdf",
        size: bytes.length,
        sha256: digest(bytes),
        path,
        createdAt: stamp,
        createdBy: actors.a,
      };
      const record: DocumentRecord = {
        id,
        projectId,
        filename,
        mime: version.mime,
        size: bytes.length,
        revision: 1,
        originalVersionId: versionId,
        currentVersionId: versionId,
        createdAt: stamp,
        updatedAt: stamp,
        createdBy: actors.a,
      };
      records.set(id, record);
      versions.set(id, [version]);
      objects.set(path, bytes);
      return record;
    },
    concurrentSave(id: string) {
      const record = records.get(id)!;
      const versionId = randomUUID(),
        path = `${record.projectId}/${actors.a}/${id}/${versionId}`,
        bytes = pdfFormFixture("CONCURRENT_SAVED_VALUE");
      const version: DocumentVersion = {
        id: versionId,
        documentId: id,
        version: record.revision + 1,
        filename: record.filename,
        mime: record.mime,
        size: bytes.length,
        sha256: digest(bytes),
        path,
        createdAt: stamp,
        createdBy: actors.a,
      };
      versions.get(id)!.push(version);
      objects.set(path, bytes);
      record.currentVersionId = versionId;
      record.revision++;
      record.size = bytes.length;
    },
    revoke(value = true) {
      deny = value;
      portal.revokeMembership(value);
    },
    loseNextCommitResponse() {
      loseCommit = true;
    },
    holdNextRead() {
      holdRead = true;
    },
    hasHeldRead() {
      return !!releaseRead;
    },
    releaseRead() {
      releaseRead?.();
      releaseRead = undefined;
    },
  };
}

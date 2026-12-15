import {createHash} from "node:crypto";
import {expect,type Page} from "@playwright/test";
import type {FoundationMetadata} from "../../src/foundation-cloud-repository";
// Intercept all three archive steps. Verify the bytes and the immutable item linked by receive.
export async function mockReceiptArchive(page: Page, file: { name: string; mimeType: string; buffer: Buffer },
  origin: string, projectId: string, actor: string, at: string) {
  type Prepared = { itemId: string; metadata: FoundationMetadata; id: string; path: string };
  let record: Prepared | undefined;
  const audit = { steps: [] as string[], itemId: "" };
  await page.route(origin + "/rest/v1/rpc/portal_foundation_command", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ p_project_id: projectId, p_expected_actor_id: actor });
    const id = body.p_request_id, cmd = body.p_command;
    audit.steps.push(cmd.type);
    if (cmd.type === "prepare") {
      expect(cmd).toMatchObject({ filename: file.name, mime: file.mimeType, size: file.buffer.length,
        sha256: createHash("sha256").update(file.buffer).digest("hex"),
        metadata: { documentKind: "evidence", bundleId: "operations", visibility: "operators" } });
      const path = [projectId, actor, cmd.itemId, id].join("/");
      record = { itemId: cmd.itemId, path, id, metadata: cmd.metadata };
      return route.fulfill({ json: { uploadId: id, path, committed: false } });
    }
    expect(cmd.type).toBe("commit");
    expect(id).toBe(record?.id);
    expect(audit.steps).toEqual(["prepare", "upload", "commit"]);
    audit.itemId = record!.itemId;
    return route.fulfill({ json: {
      id: audit.itemId, projectId, filename: file.name, mime: file.mimeType, size: file.buffer.length,
      revision: 1, originalVersionId: id, currentVersionId: id, metadata: record!.metadata,
      reviewState: "draft", submittedBy: null, approvedBy: null, approvedRevision: null,
      createdBy: actor, createdAt: at, updatedAt: at,
    } });
  });
  const path = "/storage/v1/object/hwasun-foundation/";
  await page.route(origin + path + "**", route => {
    expect(route.request().method()).toBe("POST");
    expect(new URL(route.request().url()).pathname).toBe(path + record?.path);
    expect(route.request().postDataBuffer()?.includes(file.buffer)).toBe(true);
    audit.steps.push("upload");
    return route.fulfill({ json: { Key: path + record!.path } });
  });
  return audit;
}

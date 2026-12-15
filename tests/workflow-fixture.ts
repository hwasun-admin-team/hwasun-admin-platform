import type { Page } from "@playwright/test";
import type { FoundationItem, FoundationMetadata } from "../src/foundation-cloud-repository";
import { accessFixtureIds as ids } from "./account-access-route-fixture";
import { rolePageRouteService } from "./role-page-route-fixture";

export function exampleRecord(n: number, meta: Partial<FoundationMetadata> = {}): FoundationItem {
  const versionId = "98000000-0000-4000-8001-" + String(n).padStart(12, "0");
  return {
    id: "98000000-0000-4000-8000-" + String(n).padStart(12, "0"), projectId: ids.project,
    filename: `sample-${n}.pdf`, mime: "application/pdf", size: 320, revision: 1,
    originalVersionId: versionId, currentVersionId: versionId,
    metadata: { bundleId: "operations", title: "시험 기록", documentKind: "evidence", visibility: "operators", ...meta },
    reviewState: "draft", submittedBy: null, approvedBy: null, approvedRevision: null, createdBy: ids.operator,
    createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  };
}

/** A browser-local institution with no upstream requests, storage reads or writes. */
export async function workflowFixture(page: Page, items: FoundationItem[] = []) {
  await page.context().route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
  const policy = rolePageRouteService("education");
  const api = await policy.attach(page.context());
  const reads: Record<string, unknown>[] = [];
  const mutations: string[] = [];
  const files: string[] = [];
  await page.route("**/rpc/portal_foundation_read", route => {
    const body = route.request().postDataJSON();
    reads.push(body);
    if (body.p_project_id !== ids.project || body.p_expected_actor_id !== ids.operator || body.p_item_id !== null)
      return route.fulfill({ status: 403, json: { code: "42501" } });
    return route.fulfill({ json: {
      contractVersion: "foundation-library-1", projectId: ids.project, role: "operator", canApprove: false,
      items, versions: [], operators: [],
    } });
  });
  await page.route("**/rpc/portal_foundation_command", route => {
    mutations.push(route.request().method());
    return route.abort();
  });
  await page.route("**/storage/v1/**", route => { files.push(route.request().method()); return route.abort(); });
  return { policy, api, reads, mutations, files };
}

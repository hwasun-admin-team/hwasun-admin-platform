import { expect, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import type { FoundationItem, FoundationVersion } from "../src/foundation-cloud-repository";
import { accessFixtureIds as ids, loginAccessActor } from "./account-access-route-fixture";
import { pdfFormFixture } from "./document-support/files";
import { goTo } from "./ui-navigation";
import { exampleRecord, workflowFixture } from "./workflow-fixture";

export function approvedSample(n: number, title: string): FoundationItem {
  const form = exampleRecord(n, { title, documentKind: "blankForm", revisionDate: "2025-02-20",
    appliesFrom: "2025-03-01", appliesTo: "2100-12-31", reviewNote: "검토 메모 제외" });
  return { ...form, currentVersionId: "98000000-0000-4000-8002-" + String(n).padStart(12, "0"),
    revision: 2, reviewState: "approved", approvedRevision: 2, submittedBy: ids.staff, approvedBy: ids.operator };
}

export async function templateScenario(page: Page, width = 1366, more: FoundationItem[] = []) {
  await page.setViewportSize({ width, height: width < 760 ? 780 : 768 });
  const bytes = pdfFormFixture("");
  const current = { ...approvedSample(1, "시설 점검표"), size: bytes.byteLength };
  const previous = { ...current.metadata, title: "지난 자료", appliesTo: "2025-03-02" };
  const all = [
    current, exampleRecord(2, { title: "미검토 양식", documentKind: "blankForm" }),
    { ...approvedSample(3, "서명 원문"), metadata: { ...current.metadata, documentKind: "signedCopy" as const, title: "서명 원문" } },
    { ...approvedSample(4, "지난 자료"), metadata: previous }, ...more,
  ];
  const fixture = await workflowFixture(page, all);
  const version: FoundationVersion = {
    id: current.currentVersionId, itemId: current.id, version: 2, filename: current.filename, mime: current.mime,
    size: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex"),
    path: [ids.project, ids.operator, current.id, current.currentVersionId].join("/"),
    metadata: current.metadata, createdBy: ids.operator, createdAt: current.createdAt,
  };
  const flags = { change: "none" as "none" | "before" | "after" | "corrupt", details: 0, fetched: 0, downloads: 0 };
  page.on("download", () => flags.downloads++);
  await page.route("**/rpc/portal_foundation_read", route => {
    const body = route.request().postDataJSON();
    if (body.p_item_id === null) return route.fallback();
    expect(body).toEqual({ p_item_id: current.id, p_project_id: ids.project, p_expected_actor_id: ids.operator });
    flags.details++;
    const changed = flags.change === "before" || (flags.change === "after" && flags.fetched > 0);
    const item = changed ? { ...current, reviewState: "draft", approvedRevision: null, submittedBy: null, approvedBy: null } : current;
    return route.fulfill({ json: { contractVersion: "foundation-library-1", projectId: ids.project,
      role: "operator", canApprove: false, items: [item], versions: [version], operators: [] } });
  });
  await page.route("**/storage/v1/object/**", route => {
    expect(route.request().method()).toBe("GET");
    expect(new URL(route.request().url()).pathname.endsWith("/hwasun-foundation/" + version.path)).toBe(true);
    flags.fetched++;
    const data = Buffer.from(bytes);
    if (flags.change === "corrupt") data[data.byteLength - 2] ^= 1;
    return route.fulfill({ contentType: "application/pdf", body: data });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "문서양식");
  const shelf = page.locator("[data-template-shelf]");
  const copy = shelf.getByRole("button", { name: /시설 점검표 2판 작성용 사본 받기/ });
  await expect(copy).toBeVisible();
  return { ...fixture, current, flags, bytes, all, shelf, copy };
}

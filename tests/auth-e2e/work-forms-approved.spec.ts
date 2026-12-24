import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { setupForms } from "./work-forms-fixture";

test("승인본 조회 재시도 후 빈 서식만 받고, 전송 중 승인이 취소되면 사본을 내주지 않는다", async ({ page }) => {
  const state = await setupForms(page);
  const panel = page.locator(".wf-approved");
  const id = randomUUID(), versionId = randomUUID();
  const createdAt = "2026-01-01T00:00:00Z";
  const bytes = Buffer.from("%PDF-1.7\nSYNTHETIC APPROVED FORM\n%%EOF\n");
  const content = {
    createdBy: ids.operator, createdAt, filename: "합성 원본.pdf", mime: "application/pdf", size: bytes.length,
    metadata: { bundleId: "operations", title: "승인된 빈 점검표", documentKind: "blankForm", visibility: "operators" },
  };
  const item = {
    ...content, id, projectId: ids.project, originalVersionId: versionId, currentVersionId: versionId,
    revision: 1, reviewState: "approved", submittedBy: ids.operator, approvedBy: ids.staff,
    approvedRevision: 1, updatedAt: createdAt,
  };
  const signed = {
    ...item, id: randomUUID(), originalVersionId: randomUUID(),
    metadata: { ...content.metadata, title: "제외할 서명본", documentKind: "signedCopy" },
  };
  signed.currentVersionId = signed.originalVersionId;
  const version = {
    ...content, id: versionId, itemId: id, version: 1, sha256: createHash("sha256").update(bytes).digest("hex"),
    path: [ids.project, ids.operator, id, versionId].join("/"),
  };
  let failList = true, revoked = false, reads = 0, transfers = 0;
  const downloads: string[] = [];
  page.on("download", download => downloads.push(download.suggestedFilename()));
  await page.route("**/rest/v1/rpc/portal_foundation_read", async route => {
    const body = route.request().postDataJSON();
    expect(body).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids.operator, p_item_id: body.p_item_id === null ? null : id });
    if (body.p_item_id === null && failList) {
      failList = false;
      return route.fulfill({ status: 400, json: { code: "P0002", message: "synthetic diagnostic" } });
    }
    const current = revoked ? { ...item, reviewState: "submitted", approvedBy: null, approvedRevision: null } : item;
    if (body.p_item_id) reads++;
    return route.fulfill({ json: {
      contractVersion: "foundation-library-1", projectId: ids.project, role: "operator", canApprove: false,
      items: body.p_item_id ? [current] : [current, signed], versions: body.p_item_id ? [version] : [], operators: [],
    } });
  });
  await page.route("**/storage/v1/object/hwasun-foundation/**", async route => {
    expect(route.request().method()).toBe("GET");
    expect(new URL(route.request().url()).pathname).toBe("/storage/v1/object/hwasun-foundation/" + version.path);
    // The second transfer still returns correct bytes. Its final approval check must block the save.
    if (++transfers === 2) revoked = true;
    return route.fulfill({ body: bytes, contentType: content.mime, headers: { "cache-control": "no-store" } });
  });

  await page.locator(".wf-app").getByRole("button", { name: /기관 공유\s*\d+/ }).click();
  await panel.getByRole("button", { name: "승인본 확인" }).click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel).not.toContainText("synthetic diagnostic");
  await panel.getByRole("button", { name: "다시 확인" }).click();
  await expect(panel).toContainText(content.metadata.title);
  await expect(panel).not.toContainText(signed.metadata.title);
  const copy = panel.getByRole("button", { name: "작성용 사본 받기" });
  await expect(copy).toHaveCount(1);
  const [download] = await Promise.all([page.waitForEvent("download"), copy.click()]);
  expect(download.suggestedFilename()).toBe(content.metadata.title + "_" + id.slice(-8) + "_1판_작성용.pdf");
  expect(await readFile(await download.path())).toEqual(bytes);
  expect(reads).toBe(2);

  await copy.click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(copy).toHaveCount(0);
  await panel.getByRole("button", { name: "다시 확인" }).click();
  await expect(panel).toContainText("열람할 수 있는 승인본이 없습니다.");
  expect(reads).toBe(4);
  expect(transfers).toBe(2);
  expect(downloads).toEqual([download.suggestedFilename()]);
  expect(state.commands.every(command => ["list","catalog"].includes(command.op))).toBe(true);
});

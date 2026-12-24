import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";

test("sidebar grants open useful summaries without requesting private records, and blocks take precedence", async ({ page }) => {
  const service = rolePageRouteService();
  service.extras.set(ids.teacher, ["education-students", "operations-meetings", "operations-inventory", "evaluation-feedback"]);
  service.roleExceptions.set("instructor", ["finance-overview"]);
  const api = await service.attach(page);
  await loginAccessActor(page, "teacher");
  await expect(page.locator('#admin-sidebar [data-go="예산현황"]').first()).toContainText("예산·회계");
  await expect(page.locator('#admin-sidebar [data-go="회의 관리"]').first()).toContainText("기관운영");
  const reads: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (/\/rest\/v1\/rpc\/portal_(people|operations|inventory|foundation|meeting|evaluation|account_admin|operator_admin)/.test(path)) reads.push(path);
  });
  for (const [pageName, view] of [
    ["교육생", "education-students"], ["예산현황", "finance-overview"],
    ["회의 관리", "operations-meetings"], ["구매·물품", "operations-inventory"],
    ["만족도·모니터링", "evaluation-feedback"],
  ]) {
    await page.locator(`#admin-sidebar [data-go="${pageName}"]`).first().click();
    const overview = page.locator(`[data-page-overview="${view}"]`);
    await expect(overview).toBeVisible();
    await expect(overview).toContainText("업무 안내");
    await expect(overview).toContainText("조회 전용");
    await expect(overview.locator("table, input, textarea")).toHaveCount(0);
    await expect(page.locator("#role-page-access-gate, #operations-inventory, #meeting-workspace, #people-workspace, #evaluation-workspace")).toHaveCount(0);
  }
  service.blockedPages.set("instructor", ["education-students"]);
  await page.locator('#admin-sidebar [data-go="교육생"]').first().click();
  await expect(page.locator("#role-page-access-gate")).toContainText("차단");
  await expect(page.locator('#admin-sidebar [data-go="교육생"], [data-page-overview]')).toHaveCount(0);
  expect(reads).toEqual([]);
  expect(api.unexpected).toEqual([]);
});

test("공유자료 opens the protected library without requiring the separate foundation menu", async ({ page }) => {
  const service = rolePageRouteService();
  service.policies.set("education", ["dashboard-staff", "documents-library", "education-journal"]);
  const api = await service.attach(page);
  await loginAccessActor(page, "staff");
  const read = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/rpc/portal_foundation_read"));
  await page.locator('#admin-sidebar [data-go="공유자료"]').first().click();
  expect((await read).ok()).toBe(true);
  await expect(page.locator("#foundation-library")).toBeVisible();
  await expect(page.locator('#admin-sidebar [data-go="기초자료 연결"], #foundation-intake, #document-workroom')).toHaveCount(0);
  expect(api.unexpected).toEqual([]);
});

import { expect, test } from "@playwright/test";
import { staffDutyPage, staffDutyView } from "../../src/staff-duty-access";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";

for (const mobile of [false, true]) test(`approved staff open common duties without reading personnel data (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const service = rolePageRouteService("education");
  await service.attach(page);
  let rosterReads = 0;
  page.on("request", request => { if (request.url().includes("/rpc/portal_staff_directory_")) rosterReads++; });

  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  await expect(page).toHaveURL(new RegExp(`view=${staffDutyView}`));
  await expect(page.getByRole("region", { name: "공통업무 통합 업무분장" })).toContainText("이 브라우저에만 저장");
  await expect(page.locator("#staff-duty-workspace").getByRole("heading", { name: staffDutyPage })).toBeVisible();
  await expect(page.locator("#staff-directory-workspace")).toHaveCount(0);
  expect(rosterReads).toBe(0);

  service.failRead(ids.staff, "42501");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator("#staff-duty-workspace")).toHaveCount(0);
  expect(rosterReads).toBe(0);
});

test("outsiders cannot use the direct common duties address", async ({ page }) => {
  const service = rolePageRouteService();
  await service.attach(page);
  await page.goto(`/?view=${staffDutyView}`);
  await expect(page.locator("#staff-duty-workspace")).toHaveCount(0);
  await loginAccessActor(page, "teacher");
  await page.goto(`/?view=${staffDutyView}`);
  await expect(page.getByText("현재 기관에서 승인된 내부직원 계정만 이용할 수 있습니다.")).toBeVisible();
  await expect(page.locator("#staff-duty-workspace")).toHaveCount(0);
});

test("verified director opens the personal checklist from home without reading personnel data", async ({ page }) => {
  const service = rolePageRouteService();
  await service.attach(page);
  let rosterReads = 0;
  page.on("request", request => { if (request.url().includes("/rpc/portal_staff_directory_")) rosterReads++; });
  await loginAccessActor(page, "operator");
  await page.goto("/");
  const checklist = page.getByRole("link", { name: /오늘의 업무 체크리스트/ });
  await expect(checklist).toHaveAttribute("href", `?view=${staffDutyView}&dutyView=personal`);
  await checklist.click();
  await expect(page).toHaveURL(new RegExp(`view=${staffDutyView}&dutyView=personal`));
  await expect(page.getByRole("region", { name: "공통업무 통합 업무분장" })).toBeVisible();
  expect(rosterReads).toBe(0);
});

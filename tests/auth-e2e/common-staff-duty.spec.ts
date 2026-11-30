import { expect, test, type Page } from "@playwright/test";
import { staffDutyPage, staffDutyView } from "../../src/staff-duty-access";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";

async function emptyPersonalDuties(page: Page, isManager: boolean) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/rest/v1/rpc/portal_staff_duty_list_v1", route => {
    expect(route.request().postDataJSON()).toEqual({
      p_project_id: ids.project, p_expected_actor_id: isManager ? ids.operator : ids.staff, p_view: "mine",
    });
    return route.fulfill({ json: {
      canManage: isManager, actorName: "시험 계정", actorTeam: isManager ? null : "교육팀", assignees: [], tasks: [],
    } });
  });
}

for (const mobile of [false, true]) test(`approved staff open common duties without reading personnel data (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const service = rolePageRouteService("education");
  await service.attach(page);
  await emptyPersonalDuties(page, false);
  let rosterReads = 0;
  page.on("request", request => { if (request.url().includes("/rpc/portal_staff_directory_")) rosterReads++; });

  await loginAccessActor(page, "staff");
  await goTo(page, staffDutyPage);
  await expect(page).toHaveURL(new RegExp(`view=${staffDutyView}`));
  const workspace = page.getByRole("region", { name: "공통업무 통합 업무분장" });
  await expect(workspace.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
  await expect(workspace.getByRole("button", { name: "내 업무 등록" })).toBeEnabled();
  await expect(page.locator("#staff-duty-workspace")).toBeHidden();
  await workspace.getByRole("button", { name: "업무분장표", exact: true }).click();
  await expect(page.locator("#staff-duty-workspace")).toContainText("브라우저 초안");
  await expect(workspace.getByRole("tab", { name: "직책별 미리보기" })).toHaveCount(0);
  await expect(page.locator("#staff-directory-workspace")).toHaveCount(0);
  expect(rosterReads).toBe(0);

  service.failRead(ids.staff, "42501");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(workspace).toHaveCount(0);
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
  await emptyPersonalDuties(page, true);
  let rosterReads = 0;
  page.on("request", request => { if (request.url().includes("/rpc/portal_staff_directory_")) rosterReads++; });
  await loginAccessActor(page, "operator");
  await page.goto("/");
  const checklist = page.getByRole("link", { name: /오늘의 업무 체크리스트/ });
  await expect(checklist).toHaveAttribute("href", `?view=${staffDutyView}&dutyView=personal`);
  await checklist.click();
  await expect(page).toHaveURL(new RegExp(`view=${staffDutyView}&dutyView=personal`));
  await expect(page.getByRole("region", { name: "공통업무 통합 업무분장" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
  expect(rosterReads).toBe(0);
});

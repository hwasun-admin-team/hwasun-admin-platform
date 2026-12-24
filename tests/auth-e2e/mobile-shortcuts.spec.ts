import { expect, test } from "@playwright/test";
import { scenario, seedCase } from "./staff-workflow-fixture";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";

test("shortcut settings use current workspace access, replacing revoked destinations without losing valid slots", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const service = rolePageRouteService("staff");
  await service.attach(page);
  // Only the timetable has a matching data permission. The other extra
  // pages can present access guidance in the full menu.
  service.extras.set(ids.staff, ["education-calendar", "operations-inventory", "settings-access"]);
  const saved = ["시간표", "사용자·권한", "구매·물품", "내 계정"];
  const key = "hwasun.shortcuts.v1." + ids.project + "." + ids.staff;
  await page.addInitScript(({key, saved}) => localStorage.setItem(key, JSON.stringify(saved)), {key, saved});
  await loginAccessActor(page, "staff");
  const quick = page.getByRole("navigation", { name: "빠른 업무 메뉴" });
  const gear = quick.getByRole("button", {name: "설정", exact: true});
  const dialog = page.getByRole("dialog", {name: "하단 바로가기 설정"});
  await expect(quick.getByRole("button")).toHaveText(["시간표", "업무 홈", "캘린더", "내 계정", "설정"]);
  await gear.click();
  await expect(dialog.locator(".shortcut-list")).toContainText("시간표");
  await expect(dialog).not.toContainText(/물품관리|사용자·권한|도서관리|관리 업무실|월중행사표/);
  await dialog.getByLabel("바로가기 메뉴 검색").fill("물품");
  await expect(dialog).toContainText("일치하는 메뉴가 없습니다.");
  await page.keyboard.press("Escape");

  service.blockedPages.set("staff", ["education-calendar", "common-staff-duties"]);
  await page.reload();
  await expect(quick.getByRole("button")).toHaveCount(5);
  await expect(quick).not.toContainText(/시간표|물품관리|캘린더|사용자·권한/);
  await expect(quick.getByRole("button").nth(3)).toHaveText("내 계정");
  await gear.click();
  await expect(dialog).not.toContainText(/시간표|물품관리|캘린더|사용자·권한|도서관리/);
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), key)).toEqual(saved);
});

test("operator shortcuts open the personal calendar, support menu changes and keep the dashboard compact", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await scenario(page, "operator", [seedCase(false)]);
  const quick = page.getByRole("navigation", { name: "빠른 업무 메뉴" });
  await expect(quick.getByRole("button")).toHaveText(["업무 홈", "물품관리", "캘린더", "알림", "설정"]);
  await expect(quick.locator('[data-go="알림"] [data-icon="bell"]')).toBeVisible();
  await quick.getByText("업무 홈", {exact:true}).click();
  await expect(page.locator(".admin-dashboard")).toBeVisible();
  await expect(page.locator(".admin-breadcrumb,.admin-environment-note,.admin-data-caption,.release-inspector")).toHaveCount(0);
  await expect(page.locator("#workspace-route")).not.toBeVisible();
  const menu = page.locator("#admin-menu-toggle");
  await expect(menu.locator("+ #portal-logout")).toBeVisible();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const widths = await quick.getByRole("button").evaluateAll(nodes => nodes.map(button => button.getBoundingClientRect().width));
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1);
    if (process.env.SHORTCUT_QA) await page.screenshot({ path: process.env.SHORTCUT_QA + "/main-" + width + ".png" });
  }
  await quick.getByText("캘린더", {exact:true}).click();
  await expect(page.getByRole("region", { name:"업무 캘린더", exact:true })).toBeVisible();
  await expect(page).toHaveURL(/dutyView=personal/);
  await expect(quick.locator('[aria-current="page"]')).toHaveText("캘린더");
  const editor = page.getByRole("dialog",{name:"하단 바로가기 설정"});
  const gear = quick.getByText("설정", { exact:true });
  await gear.click();
  await editor.getByRole("button", {name: /2번 자리/}).click();
  await expect(editor).toBeVisible();
  if (process.env.SHORTCUT_QA) await page.screenshot({ path: process.env.SHORTCUT_QA + "/settings.png" });
  await editor.getByLabel("바로가기 메뉴 검색").fill("월중행사");
  await expect(editor.locator(".shortcut-list button")).toHaveText(["학사일정"]);
  await editor.getByLabel("바로가기 메뉴 검색").clear();
  await editor.locator(".shortcut-list").getByRole("button",{name:/^알림/}).click();
  await expect(editor.getByRole("button",{name:/4번 자리 물품관리/})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(quick.getByRole("button")).toHaveText(["업무 홈", "물품관리", "캘린더", "알림", "설정"]);
  await gear.click();
  await editor.getByRole("button", {name: /2번 자리/}).click();
  await editor.getByLabel("바로가기 메뉴 검색").fill("시간표");
  await editor.locator(".shortcut-list").getByRole("button", {name:"시간표",exact:true}).click();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (!key.startsWith("hwasun.shortcuts.")) return original.call(this, key, value);
      Storage.prototype.setItem = original;
      throw new Error("Storage unavailable");
    };
  });
  await editor.getByText("저장", {exact:true}).click();
  await expect(editor.getByRole("status")).toContainText("다시 시도");
  await expect(quick.getByRole("button")).toHaveText(["업무 홈", "물품관리", "캘린더", "알림", "설정"]);
  await editor.getByText("저장", {exact:true}).click();
  await expect(quick.getByRole("button")).toHaveText(["업무 홈", "시간표", "캘린더", "알림", "설정"]);
  await page.reload();
  await expect(quick.getByRole("button")).toHaveText(["업무 홈", "시간표", "캘린더", "알림", "설정"]);
});

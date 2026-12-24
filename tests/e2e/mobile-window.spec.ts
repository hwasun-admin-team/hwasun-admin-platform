import { expect, test } from "@playwright/test";

test("the live mobile home keeps its quick menu within the pane on resize and scroll", async ({ page, hasTouch }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.stack || error.message));
  await page.goto("/mobile.html");
  const pane = page.locator('iframe[title="화순 행정망 휴대전화 화면"]');
  const app = pane.contentFrame();
  const menu = app.getByRole("navigation", { name: "빠른 업무 메뉴" });
  await expect(app.getByRole("heading", { name: "오늘의 기관 운영" })).toBeVisible({ timeout: 30000 });
  await expect(menu.getByRole("button")).toHaveText(["업무 홈", "물품관리", "학사일정", "알림", "설정"]);
  for (const [width, height] of [[1149, 909], [1280, 720], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const rect = (await pane.boundingBox())!;
    expect(rect.width).toBe(Math.min(390, width));
    expect(rect.height).toBe(Math.min(844, height));
    expect(rect.y + rect.height).toBeLessThanOrEqual(height);
    for (const button of await menu.getByRole("button").all()) {
      await expect(button).toBeInViewport({ ratio: 1 });
    }
    await app.locator("body").evaluate(body => body.ownerDocument.defaultView!.scrollTo(0, body.scrollHeight));
    await expect.poll(() => menu.evaluate(nav => {
      const doc = nav.ownerDocument;
      return doc.defaultView!.scrollY > 0 &&
        doc.documentElement.scrollWidth <= doc.documentElement.clientWidth &&
        Math.abs(nav.getBoundingClientRect().bottom - doc.documentElement.clientHeight) < 1 &&
        Array.from(nav.querySelectorAll("button")).every(button => {
          const r = button.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44 && button.contains(doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
    })).toBe(true);
  }
  const gear = menu.getByRole("button", { name: "설정", exact: true });
  const edit = app.getByRole("dialog", { name: "하단 바로가기 설정" });
  await gear.click();
  await edit.getByRole("button", {name: /3번 자리/}).click();
  await edit.getByLabel("바로가기 메뉴 검색").fill("시간표");
  await edit.getByRole("button", {name: "시간표", exact: true}).click();
  await edit.getByRole("button", {name: "저장", exact: true}).click();
  await expect(gear).toBeFocused();
  await expect(menu.getByRole("button")).toHaveText(["업무 홈", "물품관리", "시간표", "알림", "설정"]);
  await page.reload();
  const schedule = menu.getByRole("button", { name: "시간표", exact: true });
  await schedule.focus();
  await schedule.press("Enter");
  await expect(app.getByRole("heading", { name: "시간표", exact: true, level: 1 })).toBeVisible();
  const home = menu.getByRole("button", { name: "업무 홈" });
  if (hasTouch) await home.tap();
  else await home.click();
  await expect(app.getByRole("heading", { name: "오늘의 기관 운영" })).toBeVisible();
  await expect(page).toHaveURL(/\/mobile\.html$/);
  await gear.click();
  await edit.getByRole("button", {name: "기본값 복원"}).click();
  await edit.getByRole("button", {name: "저장", exact: true}).click();
  await expect(menu.getByRole("button")).toHaveText(["업무 홈", "물품관리", "학사일정", "알림", "설정"]);
  expect(errors).toEqual([]);
});

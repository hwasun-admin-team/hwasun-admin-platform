import { expect, test, type Page } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { libraryFixture } from "./library-fixture";

async function openLibrary(page: Page) {
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  const workspace = page.locator("#operations-library .library-workspace");
  await expect(workspace.getByRole("searchbox", { name: "도서 찾기" })).toBeVisible();
  return { workspace, service };
}

test("좁은 화면은 다크 모드에서도 밝은 도서대장을 유지하고 PC에서는 기존 설정을 따른다", async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  await page.emulateMedia({ colorScheme: "light" });
  const { workspace } = await openLibrary(page);
  const palette = () => workspace.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.backgroundColor, style.color, style.getPropertyValue("--lb-surface"), style.getPropertyValue("--lb-accent")];
  });
  const light = await palette();
  expect(light[0]).toBe("rgb(255, 255, 255)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(workspace).toHaveCSS("color-scheme", "dark");
  expect(await palette()).not.toEqual(light);
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await palette()).toEqual(light);
});

test.describe("모바일 도서관리", () => {
  test.use({ colorScheme: "dark", isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
  test("가로·세로 모두 검색과 등록 창에 밝은 배경과 진한 글씨를 쓴다", async ({ page }) => {
    const { workspace, service } = await openLibrary(page);
    const search = workspace.getByRole("searchbox", { name: "도서 찾기" });
    const dialog = page.getByRole("dialog", { name: "새 도서 간단 등록" });
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await expect(search).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await workspace.getByRole("button", { name: "새 도서 간단 등록" }).click();
      await expect(dialog).toBeVisible();
      for (const target of [workspace, dialog, dialog.getByLabel("도서명", { exact: true })]) {
        await expect(target).toHaveCSS("background-color", "rgb(255, 255, 255)");
        await expect(target).toHaveCSS("color", "rgb(24, 41, 70)");
      }
      await dialog.getByRole("button", { name: "닫기" }).click();
      await expect(dialog).toBeHidden();
    }
    expect(service.commands).toEqual([]);
  });
});

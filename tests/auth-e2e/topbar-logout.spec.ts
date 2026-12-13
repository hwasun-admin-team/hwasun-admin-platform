import { expect, test } from "@playwright/test";
import { scenario, seedCase } from "./staff-workflow-fixture";

for (const { actor, width } of [
  { actor: "operator", width: 1109 },
  { actor: "staff", width: 320 },
] as const) {
  test(`the ${actor} can sign out from the calendar header at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await scenario(page, actor, [seedCase(false)]);
    const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
    await expect(calendar).toBeVisible();

    const logout = page.getByRole("navigation", { name: "계정 메뉴" })
      .getByRole("button", { name: "로그아웃 (상단 메뉴)", exact: true });
    await expect(logout).toBeEnabled();
    const bounds = (await logout.boundingBox())!;
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect((await page.locator(".admin-topbar").boundingBox())!.height).toBeLessThanOrEqual(84);

    const [request] = await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname === "/auth/v1/logout"),
      logout.click(),
    ]);
    expect(new URL(request.url()).searchParams.get("scope")).toBe("local");
    await expect(page).toHaveURL(url => url.searchParams.get("view") === "account");
    const login = page.locator("#login-form");
    await expect(login.getByRole("button", { name: "로그인", exact: true })).toBeEnabled();
    await expect(login.getByLabel("이메일", { exact: true })).toBeFocused();
    await expect(calendar).toHaveCount(0);
    await expect(logout).toHaveCount(0);
  });
}

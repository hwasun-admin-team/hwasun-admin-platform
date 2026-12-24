import { expect, test } from "@playwright/test";
import { mockVerifiedAccessQueue } from "../verified-access-queue-route-fixture";

for (const width of [901, 1440]) test("desktop entry guide retains its height and highlights only the selected step at " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 901 ? 768 : 1000 });
  const api = await mockVerifiedAccessQueue(page);
  await page.goto("/?view=account");
  const steps = page.locator(".entry-guide-step");
  await expect(steps).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready);
  const layout = () => page.locator(".access-entry, .access-entry-guide, .auth-panel, .confirmation-resend").evaluateAll(nodes =>
    nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height];
    }));
  const colors = () => steps.locator(".entry-step-number").evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundColor));
  const initial = await layout(), neutral = (await colors())[0];
  expect(initial).toHaveLength(4);
  expect(await colors()).toEqual([neutral, neutral, neutral]);
  for (const active of [0, 1, 2, -1]) {
    await steps.nth(active === -1 ? 2 : active).click();
    await expect(page.locator(".entry-step-tip:visible")).toHaveCount(active === -1 ? 0 : 1);
    await expect(steps.nth(1).getByText("필수", { exact: true })).toBeVisible();
    expect((await colors()).map(color => color !== neutral)).toEqual([0, 1, 2].map(index => index === active));
    expect(await layout()).toEqual(initial);
  }
  expect(api.signups).toEqual([]);
  expect(api.calls).toEqual([]);
});

test("signup formats typing and pasted numbers and edits across separators without jumping to the end", async ({ page }) => {
  const api = await mockVerifiedAccessQueue(page);
  await page.goto("/?view=signup", { waitUntil: "networkidle" });
  const phone = page.locator("#signup-phone");
  await phone.pressSequentially("01012340000");
  await expect(phone).toHaveValue("010-1234-0000");
  await phone.evaluate((field: HTMLInputElement) => field.setSelectionRange(4, 4));
  await phone.press("Backspace");
  await expect(phone).toHaveValue("011-234-0000");
  expect(await phone.evaluate((field: HTMLInputElement) => field.selectionStart)).toBe(2);
  await phone.press("0");
  await expect(phone).toHaveValue("010-1234-0000");
  await phone.evaluate((field: HTMLInputElement) => field.setSelectionRange(3, 3));
  await phone.press("Delete");
  await expect(phone).toHaveValue("010-2340-000");
  await phone.press("1");
  await expect(phone).toHaveValue("010-1234-0000");
  await phone.evaluate((field: HTMLInputElement) => field.setSelectionRange(4, 8));
  await phone.pressSequentially("5678");
  await expect(phone).toHaveValue("010-5678-0000");
  await phone.fill("+82 2 0000 0001");
  await expect(phone).toHaveValue("02-0000-0001");
  await phone.fill("0610000001");
  await expect(phone).toHaveValue("061-000-0001");
  await phone.fill("010-ABC");
  await expect(phone).toHaveValue("010-ABC");
  expect(api.signups).toEqual([]);
  expect(api.calls).toEqual([]);
});

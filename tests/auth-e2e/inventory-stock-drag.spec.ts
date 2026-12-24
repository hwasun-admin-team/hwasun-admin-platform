import { expect, test } from "@playwright/test";
import { mockInventoryReview, openInventoryReview, reviewNames } from "./inventory-review-fixture";

test("the move handle supports keyboard choice and dragging selected items to a closed group", async ({ page }) => {
  const fixture = await mockInventoryReview(page);
  await openInventoryReview(page);
  const stock = page.locator(".si-stock-browser");
  await stock.getByRole("button", { name: "정보 수정", exact: true }).click();
  await stock.getByRole("button", { name: "지출분류별", exact: true }).click();
  const grip = stock.getByRole("button", { name: reviewNames[0] + " 이동", exact: true });
  await grip.focus();
  await page.keyboard.press("Enter");
  const destination = stock.getByRole("combobox", { name: "옮길 분류", exact: true });
  await expect(destination).toBeFocused();
  await expect(stock.getByRole("checkbox", { name: reviewNames[0] + " 선택", exact: true })).toBeChecked();
  expect(fixture.attempts).toHaveLength(0);
  await stock.getByRole("checkbox", { name: reviewNames[1] + " 선택", exact: true }).check();
  const target = stock.locator('details[data-stock-drop-value="행정 >"]');
  await target.locator(":scope > summary").evaluate(node => node.scrollIntoView({ block: "center" }));
  const start = (await grip.boundingBox())!, end = (await target.locator(":scope > summary").boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 8, start.y + start.height / 2);
  await page.mouse.move(end.x + 35, end.y + 16);
  await page.mouse.move(end.x + 36, end.y + 16);
  await expect(target).toHaveClass(/is-drop-target/);
  await expect(stock.locator(".si-stock-drag-preview")).toHaveAttribute("data-count", "2종");
  await expect(target).toHaveAttribute("open", "");
  await page.mouse.up();
  await expect(stock.locator(".portal-status-toast").filter({ hasText: "이동 완료 · 2종 · 행정" })).toBeVisible();
  expect(fixture.attempts).toHaveLength(1);
});

test.describe("touch inventory moves", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("a dragged grip previews its destination, cancels cleanly and moves the item on release", async ({ page, context }) => {
    const fixture = await mockInventoryReview(page);
    await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    await stock.getByRole("button", { name: "정보 수정", exact: true }).click();
    await stock.getByRole("button", { name: "보관 위치별", exact: true }).click();
    const grip = stock.getByRole("button", { name: reviewNames[0] + " 이동", exact: true });
    const target = stock.locator(".si-stock-location").filter({ has: page.locator(":scope > summary strong", { hasText: "합성 새 선반" }) });
    const origin = stock.locator('.si-stock-location[data-stock-drop-value="합성 선반 A"]');
    await origin.locator(":scope > summary strong").click();
    await grip.scrollIntoViewIfNeeded();
    await target.locator("summary").scrollIntoViewIfNeeded();
    const from = (await grip.boundingBox())!, to = (await target.locator("summary").boundingBox())!;
    const cdp = await context.newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchCancel" | "touchEnd", x?: number, y?: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y: y!, id: 1 }] });
    const beginDrag = async () => {
      await touch("touchStart", from.x + from.width / 2, from.y + from.height / 2);
      await touch("touchMove", to.x + 42, to.y + to.height / 2);
      await expect(stock.locator(".si-stock-drag-preview")).toHaveText(reviewNames[0]);
      await expect(stock.locator(".si-stock-drag-preview")).toBeVisible();
      await expect(target).toHaveClass(/is-drop-target/);
    };
    await beginDrag();
    await touch("touchCancel");
    await expect(stock.locator(".si-stock-drag-preview")).toBeHidden();
    await expect(stock.locator(".is-drop-target, .is-drag-source")).toHaveCount(0);
    expect(fixture.attempts).toHaveLength(0);
    await beginDrag();
    await touch("touchEnd");
    await expect(stock.locator(".portal-status-toast").filter({ hasText: "이동 완료 · 1종 · 합성 새 선반" })).toBeVisible();
    await expect(target.locator(".si-stock-item > summary")).toContainText(reviewNames[0]);
    expect(fixture.attempts).toHaveLength(1);
  });
});

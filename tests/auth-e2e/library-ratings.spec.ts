import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { bookTitle, libraryFixture, rankedLibraryFixture } from "./library-fixture";

for (const width of [320, 1149]) {
  test(`cycles book recommendations from the status header, independent of KDC and loans at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    const fixture = await libraryFixture(page);
    const book = fixture.books[0];
    Object.assign(book, { classificationCode: 301, kdcClassification: "010", verified: true, loaned: true });
    await loginAccessActor(page, "operator");
    await page.goto("/?view=operations-library");
    const open = page.getByRole("button", { name: "도서 번호 1 " + bookTitle, exact: true });
    const dialog = page.getByRole("dialog", { name: "도서 확인" });
    const rating = dialog.locator(".lb-rating");
    const status = dialog.locator(".lb-detail-state .lb-status");
    await open.click();
    await expect(status).toHaveText("대여 중");
    await expect(rating).toHaveText("★권장도서");
    const before = await rating.boundingBox();
    await rating.press("Space");
    await expect(rating).toHaveText("★★추천도서");
    await expect(dialog.getByText("기존 라벨 분류")).toHaveCount(0);
    const [a,b] = await Promise.all([rating.boundingBox(), status.boundingBox()]);
    expect(a!.x + a!.width).toBeLessThanOrEqual(b!.x);
    expect(Math.abs(a!.y + a!.height/2 - b!.y - b!.height/2)).toBeLessThan(2);
    await rating.click();
    await expect(rating).toHaveText("기본도서");
    await expect(rating.locator("span")).toHaveCount(0);
    const basic = await rating.boundingBox();
    for (const box of [a!, basic!]) {
      expect(Math.abs(box.y - before!.y)).toBeLessThan(2);
      expect(Math.abs(box.x - before!.x)).toBeLessThan(2);
    }
    await expect(dialog.getByRole("button", { name: "변경 저장" })).toBeInViewport();
    await dialog.getByRole("button", { name: "변경 저장" }).click();
    await expect(dialog).not.toBeVisible();
    expect(fixture.commands[0]).toMatchObject({ recommendationLevel: 0 });
    expect(fixture.commands[0]).not.toHaveProperty("classificationCode");
    await page.reload();
    await open.click();
    await expect(rating).toHaveText("기본도서");
    await rating.click();
    await expect(rating).toHaveText("★권장도서");
    await rating.click();
    await expect(rating).toHaveText("★★추천도서");
    await dialog.getByRole("button", { name: "변경 저장" }).click();
    await expect(dialog).not.toBeVisible();
    expect(book).toMatchObject({ loaned: true, classificationCode: 301, kdcClassification: "010", recommendationLevel: 2 });
    await open.click();
    await expect(rating).toHaveText("★★추천도서");
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });
}

test("two-star books come first and staff markings are separate from reader counts", async ({ page }) => {
  const fixture = await rankedLibraryFixture(page);
  fixture.books[3].recommendationLevel = 2;
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  const row = page.locator(".lb-book-row").first();
  await expect(row).toContainText(fixture.books[3].title);
  await expect(row).toContainText("★★ 추천도서");
  await expect(row).not.toContainText("독자 추천");
});

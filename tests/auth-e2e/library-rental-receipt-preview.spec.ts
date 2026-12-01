import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { loginAccessActor } from "../account-access-route-fixture";
import { libraryFixture } from "./library-fixture";

test("discovers and prints the clearly marked rental sample before selecting any book", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { commands } = await libraryFixture(page);
  await page.addInitScript(() => {
    window.print = () => { document.documentElement.dataset.rentalSamplePrinted = "yes"; };
  });
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  await page.getByRole("button", { name: "대여·반납", exact: true }).click();

  const desk = page.getByRole("region", { name: "도서 대여·반납" });
  const summary = desk.getByText("A4 대여 확인증 양식", { exact: true });
  const preview = desk.getByRole("group", { name: "A4 예시 미리보기" });
  await expect(summary).toBeVisible();
  await expect(preview).toBeHidden();
  await summary.focus();
  await summary.press("Enter");
  await expect(preview).toBeVisible();
  await expect(preview.getByText("예시 · 실제 대여 기록 아님", { exact: true })).toHaveCount(2);
  await expect(desk.getByRole("button", { name: "A4 대여 안내서 인쇄", exact: true })).toHaveCount(0);

  await desk.getByRole("button", { name: "A4 예시 인쇄", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-rental-sample-printed", "yes");
  const output = page.locator("body > .lib-rental-receipt");
  const copies = output.locator(".lib-rental-receipt-copy");
  await expect(copies).toHaveCount(2);
  await expect(copies.nth(0)).toContainText("대여 담당자 보관용");
  await expect(copies.nth(1)).toContainText("대여자 보관용");
  await expect(output.getByText("예시 · 실제 대여 기록 아님", { exact: true })).toHaveCount(2);
  await expect(output.getByText("가상 이용자", { exact: true })).toHaveCount(2);
  await expect(output.getByRole("heading", { name: "도서 대여 확인증", exact: true, includeHidden: true })).toHaveCount(2);
  for (const copy of await copies.all()) {
    await expect(copy.locator(".lib-rental-receipt-book")).toHaveCount(3);
    await expect(copy.locator(".lib-rental-book-due time")).toHaveCount(3);
    await expect(copy.locator("footer img")).toHaveAttribute("alt", "화순장애인평생교육원");
    await expect(copy).toContainText("최대 3권");
  }
  expect(commands).toHaveLength(0);

  const pdf = await PDFDocument.load(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
  expect(pdf.getPageCount()).toBe(1);
  const { width, height } = pdf.getPage(0).getSize();
  expect(Math.abs(width - 210 * 72 / 25.4)).toBeLessThan(1);
  expect(Math.abs(height - 297 * 72 / 25.4)).toBeLessThan(1);

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(output).toHaveCount(0);
  await summary.press("Enter");
  await expect(preview).toBeHidden();
});

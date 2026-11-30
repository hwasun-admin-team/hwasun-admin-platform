import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { bookTitle, copyIds, libraryFixture } from "./library-fixture";

test("initial physical confirmation is available directly from the book ledger", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");

  const book = page.getByRole("button", { name: `도서 번호 2 ${bookTitle}`, exact: true });
  await expect(book).toBeVisible();
  await expect(page.getByRole("button", { name: "기존 번호표 대조" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "새 도서 간단 등록" })).toBeVisible();

  await book.click();
  const detail = page.getByRole("dialog", { name: "도서 확인" });
  await expect(detail.getByRole("button", { name: "카메라로 스캔" })).toBeEnabled();
  const barcode = detail.getByRole("textbox", { name: "실물 바코드" });
  await barcode.fill("PHYSICAL-BOOK-0002");
  await barcode.press("Enter");

  await expect.poll(() => service.books[1].barcode).toBe("PHYSICAL-BOOK-0002");
  expect(service.books[1].verified).toBe(true);
  expect(service.commands).toEqual([expect.objectContaining({ op: "verify", id: copyIds[1], barcode: "PHYSICAL-BOOK-0002" })]);
});

import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { bookTitle, copyIds, libraryFixture } from "./library-fixture";

test("a staff member can flag and clear a recheck from the book editor", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");

  const filters = page.getByRole("group", { name: "도서 상태" });
  const rechecks = filters.getByRole("button", { name: /재확인 필요/ });
  const book = page.getByRole("button", { name: `도서 번호 1 ${bookTitle}`, exact: true });
  const sibling = page.getByRole("button", { name: `도서 번호 2 ${bookTitle}`, exact: true });
  const dialog = page.getByRole("dialog", { name: "도서 확인" });

  await book.click();
  await dialog.getByRole("button", { name: "도서 정보 수정" }).click();
  await dialog.getByRole("button", { name: "재확인 요청", exact: true }).click();
  await dialog.getByRole("combobox", { name: "재확인할 항목" }).selectOption("other");
  const save = dialog.getByRole("button", { name: "재확인 저장" });
  await expect(save).toBeDisabled();
  await dialog.getByRole("textbox", { name: "재확인 내용" }).fill("표지에 적힌 권차 확인");
  await save.click();

  await expect(dialog).toBeHidden();
  await expect(book.getByText("재확인 필요", { exact: true })).toHaveClass(/lb-needs-recheck/);
  await expect(rechecks).toContainText("1");
  await rechecks.click();
  await expect(book).toBeVisible();
  await expect(sibling).toHaveCount(0);
  expect(service.catalogQueries.at(-1)?.status).toBe("recheck");

  await book.click();
  await expect(dialog.getByText(/표지에 적힌 권차 확인/)).toBeVisible();
  await dialog.getByRole("button", { name: "재확인 사유 수정" }).click();
  await expect(dialog.getByRole("combobox", { name: "재확인할 항목" })).toHaveValue("other");
  await dialog.getByRole("combobox", { name: "재확인할 항목" }).selectOption("barcode");
  await expect(dialog.getByRole("textbox", { name: "재확인 내용" })).toHaveCount(0);
  await save.click();

  await book.click();
  await expect(dialog.getByText(/재확인할 항목.*바코드·ISBN/)).toBeVisible();
  await dialog.getByRole("button", { name: "재확인 사유 수정" }).click();
  await dialog.getByRole("button", { name: "재확인 완료" }).click();
  await expect(rechecks).toContainText("0");
  await expect(book).toHaveCount(0);
  await filters.getByRole("button", { name: /전체 도서/ }).click();
  await expect(book.getByText("대여 가능", { exact: true })).toBeVisible();

  expect(service.commands).toEqual([
    { op: "recheck", id: copyIds[0], revision: 1, reason: "other", note: "표지에 적힌 권차 확인" },
    { op: "recheck", id: copyIds[0], revision: 2, reason: "barcode" },
    { op: "recheck", id: copyIds[0], revision: 3, reason: null },
  ]);
  expect(service.books[0]).toMatchObject({ verified: true, loaned: false, recheckReason: null, recheckNote: null });
});

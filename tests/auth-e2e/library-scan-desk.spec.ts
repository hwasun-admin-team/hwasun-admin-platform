import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { bookQR, borrower, copyIds, libraryFixture } from "./library-fixture";

test("scan desk selects a copy, records only confirmed loans and returns, and advances after commit", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const service = await libraryFixture(page);
  service.books[1].title = "두 번째 책";
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  const detail = page.getByRole("region", { name: "선택한 도서" });
  const search = page.getByRole("searchbox", { name: "도서 찾기" });
  const actions = detail.getByRole("button", { name: "대여 처리" });
  await expect(actions).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: /두 번째 책 선택/ }).click();
  await expect(detail).toContainText("두 번째 책");
  await expect(detail.getByRole("button", { name: "실물 확인" })).toBeVisible();
  await detail.getByRole("button", { name: "이전 책" }).click();
  await actions.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: new RegExp(borrower.name) }).check();
  await dialog.getByLabel("승인자 이름", { exact: true }).fill("가상 승인자");
  expect(service.commands).toHaveLength(0);
  await dialog.getByRole("button", { name: "대여 확정" }).click();
  await expect(detail).toContainText("두 번째 책");
  await expect(search).toBeFocused();
  await search.fill(bookQR(copyIds[0]));
  await search.press("Enter");
  await expect(page.locator(".lb-book-row")).toHaveCount(1);
  await expect(detail).toContainText(borrower.name);
  const advance = detail.getByRole("switch", { name: "완료 후 다음 책" });
  await expect(advance).toBeChecked();
  await advance.click();
  await expect(advance).not.toBeChecked();
  await detail.getByRole("button", { name: "반납 처리" }).click();
  const confirm = dialog.getByRole("button", { name: "반납 확정" });
  await expect(confirm).toBeVisible();
  expect(service.commands).toHaveLength(1);
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(detail).toContainText("대여 가능");
  await expect(detail).not.toContainText(borrower.name);
  expect(service.commands).toMatchObject([
    { op: "loan", id: copyIds[0], bookSelection: "ledger" },
    { op: "return", id: copyIds[0], bookSelection: "serial" },
  ]);
  expect(service.commands[1]).not.toHaveProperty("review");
  expect(service.commands[1]).not.toHaveProperty("recommend");
  expect(service.feedbackByLoan.size).toBe(0);
});

test("scan desk refuses a QR from a different project and a changed return target", async ({ page }) => {
  const service = await libraryFixture(page);
  service.books[0].loaned = true;
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  const search = page.getByRole("searchbox", { name: "도서 찾기" });
  await expect(page.locator(".lb-desk-detail")).toBeVisible();
  await search.fill(bookQR(copyIds[0], ids.otherProject));
  await search.press("Enter");
  await expect(page.locator(".lb-catalog > .lb-error")).toContainText("현재 프로젝트");
  await expect(page.locator(".lb-desk-detail")).toHaveCount(0);
  await page.getByRole("button", { name: "조건 초기화" }).click();
  const start = page.getByRole("button", { name: "반납 처리" });
  await expect(start).toBeVisible();
  service.books[0].bookNumber = "3";
  Object.assign(service.books[1], { bookNumber: "1", verified: true, loaned: true });
  await start.click();
  const dialog = page.getByRole("dialog", { name: "도서 반납" });
  await expect(dialog.getByRole("alert")).toContainText("도서 번호가 변경");
  await expect(dialog.getByRole("button", { name: "반납 확정" })).toHaveCount(0);
  expect(service.commands).toHaveLength(0);
});

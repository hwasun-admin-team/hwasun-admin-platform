import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { borrower, copyIds, libraryFixture, rankedLibraryFixture } from "./library-fixture";

async function openCatalog(page: Page) {
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  return page.getByRole("region", { name: "선택한 도서" });
}

test("promotes books recommended by readers and staff, then loaned copies, without hiding the rest", async ({ page }) => {
  const service = await rankedLibraryFixture(page);
  await openCatalog(page);
  await expect(page.locator(".lb-desk-brand")).toHaveText("도서 찾기");
  const filters = page.getByRole("group", { name: "도서 상태" }).getByRole("button");
  const rows = page.locator(".lb-book-row");
  const titles = (...numbers: number[]) => numbers.map(number => service.books[number - 1].title);
  await expect(filters.nth(0)).toContainText(/추천 도서\s*5권/);
  await expect(filters.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(filters.nth(1)).toContainText(/전체 도서\s*6권/);
  await expect(rows).toHaveCount(6);
  await expect(rows).toContainText(titles(5, 3, 2, 6, 1, 4));
  await expect(rows.first()).toContainText("추천 1건");
  await expect(rows.nth(1)).toContainText("★ 권장도서");
  await expect(rows.nth(4)).toContainText("대여 7회");
  await expect(rows.last().locator("..")).toContainText("다른 도서");
  expect(service.readingQueries[0]).toMatchObject({ kind: "ranking", sort: "recommendations", offset: 0 });

  const search = page.getByRole("searchbox", { name: "도서 찾기" });
  await search.fill(service.books[3].title);
  await search.press("Enter");
  await expect(filters.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(service.books[3].title);
  await search.clear();
  await expect(rows).toHaveCount(6);
  await page.getByRole("combobox", { name: "도서 정렬" }).selectOption("loans");
  await expect(rows).toContainText(titles(1, 5, 3, 2, 4, 6));
  expect(service.readingQueries.at(-1)).toMatchObject({ kind: "ranking", sort: "loans", offset: 0 });
  expect(service.commands).toHaveLength(0);
});

test("a catalog with no recommendations falls back once and respects manual selection", async ({ page }) => {
  const service = await libraryFixture(page);
  await openCatalog(page);
  const filters = page.getByRole("group", { name: "도서 상태" });
  const recommended = filters.getByRole("button", { name: /추천 도서/ });
  const all = filters.getByRole("button", { name: /전체 도서/ });
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".lb-book-row")).toHaveCount(2);
  expect(service.catalogQueries.at(-1)).toMatchObject({ status: "all", sort: "serial" });
  await recommended.press("Enter");
  await expect(recommended).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".lb-book-row")).toHaveCount(2);
  await expect(recommended).toContainText("0권");
});

test("a confirmed return publishes optional feedback only for that copy, without the borrower's name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await libraryFixture(page);
  const loanId = randomUUID();
  service.books[0].loaned = true;
  service.history.set(copyIds[0], [{
    id: loanId, borrowerName: borrower.name, loanedAt: new Date().toISOString(),
    returnedAt: null, bookSelection: "qr", rentalKind: "qr",
  }]);
  const detail = await openCatalog(page);
  const info = detail.getByRole("button", { name: "책 소개·후기" });
  const reviews = page.getByRole("dialog", { name: "책 소개·후기" });
  const stats = reviews.getByRole("table", { name: "대여·후기 통계" }).getByRole("cell");
  const empty = reviews.getByText("아직 남겨진 후기가 없어요.", { exact: true });
  await expect(detail).toContainText(borrower.name);
  await expect(detail.getByRole("button", { name: "선택한 도서 QR 라벨 받기" })).toHaveCount(0);
  await info.click();
  await expect(empty).toBeVisible();
  await expect(stats).toHaveText(["1회", "0건", "0건"]);
  await expect(reviews).not.toContainText(borrower.name);
  await reviews.getByRole("button", { name: "닫기" }).click();
  await detail.getByRole("switch", { name: "완료 후 다음 책" }).click();
  await detail.getByRole("button", { name: "반납 처리" }).click();
  const dialog = page.getByRole("dialog", { name: "도서 반납" });
  const review = "숲의 사계절이 생생하게 느껴져요.";
  await dialog.getByRole("textbox", { name: "한 줄 서평 (선택)" }).fill(`  ${review}  `);
  const recommend = dialog.getByRole("switch", { name: "이 책을 추천해요" });
  await expect(recommend).not.toBeChecked();
  await recommend.press("Space");
  await expect(recommend).toBeChecked();
  expect(service.commands).toHaveLength(0);
  expect(service.feedbackByLoan.size).toBe(0);
  await dialog.getByRole("button", { name: "반납 확정" }).click();
  await expect(dialog).toBeHidden();
  await expect(detail).toContainText("대여 가능");
  expect(service.commands).toEqual([expect.objectContaining({ op: "return", id: copyIds[0], review, recommend: true })]);
  expect(service.feedbackByLoan.get(loanId)).toEqual({ review, recommend: true });
  await page.reload();
  await info.click();
  await expect(stats).toHaveText(["1회", "1건", "1건"]);
  await expect(reviews.getByRole("list", { name: "한 줄 서평" })).toContainText(review);
  await expect(reviews).not.toContainText(borrower.name);
  await reviews.getByRole("button", { name: "닫기" }).click();
  await page.locator(".lb-book-row").nth(1).click();
  await info.click();
  await expect(empty).toBeVisible();
  await expect(stats).toHaveText(["0회", "0건", "0건"]);
  expect(service.readingQueries.at(-1)).toMatchObject({ kind: "reviews", id: copyIds[1], offset: 0 });
});

test("a rejected review stays editable, closing can be cancelled and returning without feedback still works", async ({ page }) => {
  const service = await libraryFixture(page);
  service.books[0].loaned = true;
  service.history.set(copyIds[0], [{
    id: randomUUID(), borrowerName: borrower.name, loanedAt: new Date().toISOString(),
    returnedAt: null, bookSelection: "serial", rentalKind: "manual",
  }]);
  await page.route("**/rpc/portal_library_return_review_v1", route =>
    route.fulfill({ status: 400, json: { code: "22023", message: "library_invalid_review" } }));
  const detail = await openCatalog(page);
  await detail.getByRole("button", { name: "반납 처리" }).click();
  const dialog = page.getByRole("dialog", { name: "도서 반납" });
  const field = dialog.getByRole("textbox", { name: /한 줄 서평/ });
  const confirm = dialog.getByRole("button", { name: "반납 확정" });
  await field.fill("수정이 필요한 한 줄 후기");
  page.once("dialog", prompt => prompt.dismiss());
  await field.press("Escape");
  await expect(dialog).toBeVisible();
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("200자 이내");
  await expect(field).toHaveValue("수정이 필요한 한 줄 후기");
  await field.clear();
  await confirm.click();
  await expect(dialog).toBeHidden();
  expect(service.commands).toHaveLength(1);
  expect(service.commands[0]).not.toHaveProperty("review");
  expect(service.commands[0]).not.toHaveProperty("recommend");
  expect(service.feedbackByLoan.size).toBe(0);
});

test("a temporary ranking outage leaves the ordinary ledger available for search and retry", async ({ page }) => {
  await rankedLibraryFixture(page);
  let unavailable = true;
  await page.route("**/rpc/portal_library_reading_v1", route => unavailable
    ? route.fulfill({ status: 503, json: { code: "XX000", message: "synthetic unavailable" } })
    : route.fallback());
  await openCatalog(page);
  await expect(page.getByText(/추천 순위를 불러오지 못해/)).toBeVisible();
  await expect(page.getByRole("button", { name: /전체 도서/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".lb-book-row")).toHaveCount(6);
  unavailable = false;
  await page.getByRole("button", { name: /추천 도서/ }).click();
  await expect(page.locator(".lb-book-row").first()).toContainText("추천 1건");
  await expect(page.getByText(/추천 순위를 불러오지 못해/)).toHaveCount(0);
});

test("reader feedback can be retried and paged without duplicate writes", async ({ page }) => {
  const service = await rankedLibraryFixture(page);
  const book = service.books[0];
  service.history.get(book.id)!.forEach((loan, i) => {
    service.feedbackByLoan.set(loan.id, { review: `가상 서평 ${i + 1}`, recommend: false });
  });
  let failed = false;
  await page.route("**/rpc/portal_library_reading_v1", route => {
    const q = route.request().postDataJSON().p_query;
    if (q.kind !== "reviews" || failed) return route.fallback();
    failed = true;
    return route.fulfill({ status: 503, json: { code: "XX000", message: "synthetic unavailable" } });
  });
  const detail = await openCatalog(page);
  await page.getByRole("button", { name: `1번 ${book.title} 선택` }).click();
  await detail.getByRole("button", { name: "책 소개·후기" }).click();
  const dialog = page.getByRole("dialog", { name: "책 소개·후기" });
  await dialog.getByRole("button", { name: "후기 다시 조회" }).click();
  const entries = dialog.getByRole("listitem");
  await expect(entries).toHaveCount(5);
  await expect(entries.first()).toHaveText("가상 서평 1");
  await dialog.getByRole("button", { name: "다음 후기" }).click();
  await expect(entries).toHaveText(["가상 서평 6", "가상 서평 7"]);
  expect(service.readingQueries.at(-1)).toEqual({ kind: "reviews", id: book.id, offset: 5, limit: 5 });
  expect(service.commands).toHaveLength(0);
});
